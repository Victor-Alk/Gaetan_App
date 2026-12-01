/**
 * Links to public vessel and container tracking services, and the VesselFinder live-map embed.
 *
 * Every link and embed is built only from a validated identifier (IMO with a correct check digit,
 * MMSI of 9 digits). Unvalidated text is never put into a URL or into the embed.
 */
import { isValidImo, isValidContainerNumber, normaliseContainerNumber } from '../engine/identifiers';

/** IMO number as 7 digits if valid ("IMO 9506291", "9506291" → "9506291"), otherwise null. */
export function normaliseImo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/^\s*IMO[\s:#.]*/i, '').replace(/\s+/g, '');
  return /^\d{7}$/.test(s) && isValidImo(s) ? s : null;
}

/**
 * MMSI as 9 digits if plausible for a ship, otherwise null. Ship station MMSIs start with a
 * Maritime Identification Digit from 2 to 7 (ITU-R M.585). The number itself cannot be checked
 * offline: only its format.
 */
export function normaliseMmsi(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(/^\s*MMSI[\s:#.]*/i, '').replace(/\s+/g, '');
  return /^[2-7]\d{8}$/.test(s) ? s : null;
}

/** VesselFinder vessel page. URL format verified on 2026-12-01. */
export function vesselFinderUrl(imo: string | null | undefined): string | null {
  const v = normaliseImo(imo);
  return v ? `https://www.vesselfinder.com/vessels/details/${v}` : null;
}

/**
 * MarineTraffic vessel page by IMO.
 * NOTE: this URL format has NOT been verified (MarineTraffic may redirect or require sign-in).
 */
export function marineTrafficUrl(imo: string | null | undefined): string | null {
  const v = normaliseImo(imo);
  return v ? `https://www.marinetraffic.com/en/ais/details/ships/imo:${v}` : null;
}

/**
 * Public container tracking pages. The container owner prefix does not reliably identify the
 * carrier offline, so the user copies the container number and pastes it on the carrier's page.
 * No query-string URLs are built (none were verified).
 */
export const CARRIER_TRACKING_PAGES: { key: string; name: string; url: string }[] = [
  { key: 'maersk', name: 'Maersk', url: 'https://www.maersk.com/tracking/' },
  { key: 'msc', name: 'MSC', url: 'https://www.msc.com/en/track-a-shipment' },
  { key: 'cmacgm', name: 'CMA CGM', url: 'https://www.cma-cgm.com/ebusiness/tracking' },
  { key: 'hapag', name: 'Hapag-Lloyd', url: 'https://www.hapag-lloyd.com/en/online-business/track/track-by-container-solution.html' },
];

/** Container number in canonical form if it passes the ISO 6346 check digit, otherwise null. */
export function validContainerNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return isValidContainerNumber(raw) ? normaliseContainerNumber(raw) : null;
}

/** A user-entered tracking link, only if it is a plain http(s) URL. */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export type VesselId = { imo: string | null; mmsi: string | null };

/** Validated identifiers of a vessel (either may be null). */
export function vesselIds(imo: string | null | undefined, mmsi: string | null | undefined): VesselId {
  return { imo: normaliseImo(imo), mmsi: normaliseMmsi(mmsi) };
}

/**
 * URL of VesselFinder's free embeddable AIS map for one vessel.
 *
 * The official snippet (verified at https://www.vesselfinder.com/embed on 2026-12-01) is a config
 * block plus https://www.vesselfinder.com/aismap.js. That script only document.write()s an iframe
 * to https://www.vesselfinder.com/aismap?… built from the config (read on 2026-12-01). We build the
 * same iframe URL directly, so VesselFinder's code runs in its own origin and never in ours, and no
 * third-party script is executed in a TradeDesk document.
 *
 * Parameters as the script writes them: zoom, lat, lon ("undefined" when not set), width, height
 * (minimum 400), names, imo or mmsi, track, fleet=false, fleet_name=false,
 * fleet_hide_old_positions=false, clicktoact=false, store_pos=true, ra (embedding page).
 * Returns null unless the IMO (7 digits with a correct check digit) or the MMSI is valid.
 */
export function vesselFinderEmbedUrl(opts: { imo?: string | null; mmsi?: string | null; height?: number; zoom?: number | null; showTrack?: boolean; embeddingPage?: string | null }): string | null {
  const imo = normaliseImo(opts.imo);
  const mmsi = imo ? null : normaliseMmsi(opts.mmsi);
  if (!imo && !mmsi) return null;
  const height = Math.round(Math.min(800, Math.max(400, opts.height ?? 400)));
  const zoom = opts.zoom === null || opts.zoom === undefined ? 'undefined' : String(Math.round(Math.min(18, Math.max(3, opts.zoom))));
  const params = [
    `zoom=${zoom}`,
    'lat=undefined',
    'lon=undefined',
    'width=100%25',
    `height=${height}`,
    'names=false',
    imo ? `imo=${imo}` : `mmsi=${mmsi}`,
    `track=${opts.showTrack ? 'true' : 'false'}`,
    'fleet=false',
    'fleet_name=false',
    'fleet_hide_old_positions=false',
    'clicktoact=false',
    'store_pos=true',
    `ra=${encodeURIComponent(opts.embeddingPage ?? 'tradedesk')}`,
  ];
  return `https://www.vesselfinder.com/aismap?${params.join('&')}`;
}
