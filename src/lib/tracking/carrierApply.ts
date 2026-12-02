/**
 * Pure helpers for the carrier tracking panel (src/components/tracking/carrier/): which carrier a
 * shipping line names, checking a typed reference before any call, the milestone timeline of a
 * carrier answer, and the shipment patch plus tracking events for the proposals the trader ticked.
 *
 * Nothing here calls a carrier, reads credentials or logs. Applying follows updates.ts: the ETA,
 * departure and arrival go through planTrackingUpdate, so original_eta is kept on the first ETA
 * change and the status moves the same way as with a manual update.
 */
import type { Shipment, TrackingEvent } from '../domain/schemas';
import { isValidImo, normaliseContainerNumber } from '../engine/identifiers';
import type { Lang } from '../format';
import type { ProposalField, TrackingProposal } from './carrierProposals';
import { CARRIER_APIS, type CarrierKey, type TrackingReferences } from './carriers';
import { EVENT_KIND_LABELS, eventDay, portCode, type Classifier, type DcsaEvent, type DcsaEventCode, type TrackingSummary } from './dcsa';
import { validContainerNumber } from './links';
import { PORTS } from './ports';
import { planTrackingUpdate } from './updates';

// ---------------------------------------------------------------------------
// Carrier choice
// ---------------------------------------------------------------------------

/** Carriers offered in the panel: the three APIs, plus MSC (its public tracking page only). */
export type CarrierChoice = CarrierKey | 'msc';
export const CARRIER_CHOICES: CarrierChoice[] = ['maersk', 'cmacgm', 'hapag', 'msc'];

export function isApiCarrier(c: CarrierChoice | null | undefined): c is CarrierKey {
  return !!c && c in CARRIER_APIS;
}

/**
 * The carrier a shipping line name points to ("Maersk Line", "CMA-CGM", "Hapag Lloyd AG", "MSC"),
 * or null. Only the line name is used: a container's owner prefix does not reliably name the
 * carrier (leased and shipper-owned boxes).
 */
export function guessCarrier(shippingLine: string | null | undefined): CarrierChoice | null {
  const s = (shippingLine ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!s) return null;
  if (s.includes('MAERSK')) return 'maersk';
  if (s.includes('CMACGM')) return 'cmacgm';
  if (s.includes('HAPAG') || s.startsWith('HLAG')) return 'hapag';
  if (s === 'MSC' || s.startsWith('MSCMEDITERRANEAN') || s.includes('MEDITERRANEANSHIPPING')) return 'msc';
  return null;
}

// ---------------------------------------------------------------------------
// References and credentials, checked before any call
// ---------------------------------------------------------------------------

export type ReferenceKind = 'container' | 'bl' | 'booking';
export type ReferenceProblem = 'empty' | 'container_format' | 'container_check_digit' | 'document_format';

/**
 * A reference as it will be sent, or why it would be refused. Containers: ISO 6346 (owner code,
 * category U/J/Z/R, serial, check digit). B/L and booking numbers: letters, digits and dashes, 4 to
 * 35 characters, spaces removed (the same rule fetchCarrierEvents applies).
 */
export function checkReference(kind: ReferenceKind, raw: string | null | undefined): { value: string | null; problem: ReferenceProblem | null } {
  const text = (raw ?? '').trim();
  if (!text) return { value: null, problem: 'empty' };
  if (kind === 'container') {
    const n = normaliseContainerNumber(text);
    if (!/^[A-Z]{3}[UJZR]\d{7}$/.test(n)) return { value: null, problem: 'container_format' };
    const valid = validContainerNumber(n);
    return valid ? { value: valid, problem: null } : { value: null, problem: 'container_check_digit' };
  }
  const d = text.toUpperCase().replace(/\s+/g, '');
  return /^[A-Z0-9][A-Z0-9-]{3,34}$/.test(d) ? { value: d, problem: null } : { value: null, problem: 'document_format' };
}

export function referencesFor(kind: ReferenceKind, value: string): TrackingReferences {
  if (kind === 'container') return { containerNumber: value };
  if (kind === 'bl') return { blNumber: value };
  return { bookingNumber: value };
}

/** Why a typed credential would be refused before any call (credentials travel in HTTP headers: printable ASCII, no spaces). */
export function credentialProblem(raw: string | null | undefined): 'empty' | 'characters' | null {
  const s = (raw ?? '').trim();
  if (!s) return 'empty';
  return /^[\x21-\x7E]+$/.test(s) ? null : 'characters';
}

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

export type Milestone = {
  key: string;
  kind: DcsaEventCode;
  /** Best knowledge for this step: ACT if it happened, else the latest EST, else the latest PLN. */
  classifier: Classifier;
  /** eventDateTime of the event shown, as the carrier wrote it (local time of the place). */
  time: string;
  locode: string | null;
  locationName: string | null;
  vesselName: string | null;
  voyage: string | null;
  /** Containers the shown event covers (equipment events), in payload order. */
  containers: string[];
  /** Equipment moved empty (e.g. the empty box collected for stuffing). */
  empty: boolean;
  /** At a port between the first loading and the last discharge. */
  transhipment: boolean;
  /** The planned time, when the shown estimate or actual falls on another day. */
  plannedTime: string | null;
  /** Holds the latest actual event of the answer: where the cargo is now. */
  latest: boolean;
};

const KIND_ORDER: Partial<Record<DcsaEventCode, number>> = { GTOT: 0, PICK: 1, STUF: 2, DROP: 3, GTIN: 4, INSP: 5, RSEA: 6, LOAD: 7, DEPA: 8, ARRI: 9, DISC: 10, RMVD: 11, STRP: 12 };

function instant(t: string | null): number {
  const n = t ? Date.parse(t) : Number.NaN;
  return Number.isNaN(n) ? Number.NEGATIVE_INFINITY : n;
}

function latestBy(evts: DcsaEvent[], key: (e: DcsaEvent) => number): DcsaEvent | null {
  let best: DcsaEvent | null = null;
  for (const e of evts) if (!best || key(e) > key(best) || (key(e) === key(best) && e.index > best.index)) best = e;
  return best;
}

/**
 * One line per step of the journey (transport and equipment events; shipment events such as
 * "B/L issued" are left out). Events of the same step at the same place are grouped: several
 * containers loaded, or a plan followed by estimates and the actual. Sorted by time.
 */
export function buildMilestones(events: DcsaEvent[], summary: TrackingSummary): Milestone[] {
  const groups = new Map<string, DcsaEvent[]>();
  for (const e of events) {
    if (e.eventType === 'SHIPMENT') continue;
    const place = e.locode ?? e.locationName?.toUpperCase() ?? '?';
    const discriminator = e.eventType === 'TRANSPORT' ? (e.vesselImo ?? e.vesselName?.toUpperCase() ?? '') : e.emptyIndicator === 'EMPTY' ? 'EMPTY' : 'LADEN';
    const key = `${e.kind}|${place}|${discriminator}`;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const latestIndex = summary.lastMilestone?.index ?? null;
  const out: Milestone[] = [];
  for (const [key, list] of groups) {
    const acts = list.filter((e) => e.classifier === 'ACT');
    const ests = list.filter((e) => e.classifier === 'EST');
    const plns = list.filter((e) => e.classifier === 'PLN');
    const issued = (e: DcsaEvent) => instant(e.createdAt);
    const shown = acts.length ? latestBy(acts, (e) => instant(e.time)) : ests.length ? latestBy(ests, issued) : latestBy(plns, issued);
    if (!shown) continue;
    const sameClass = list.filter((e) => e.classifier === shown.classifier);
    const plan = latestBy(plns, issued);
    const code = portCode(shown.locode);
    out.push({
      key,
      kind: shown.kind,
      classifier: shown.classifier,
      time: shown.time,
      locode: shown.locode,
      locationName: shown.locationName ?? list.find((e) => e.locationName)?.locationName ?? null,
      vesselName: shown.vesselName ?? list.find((e) => e.vesselName)?.vesselName ?? null,
      voyage: (shown.kind === 'ARRI' || shown.kind === 'DISC' ? (shown.importVoyage ?? shown.voyage) : (shown.voyage ?? shown.importVoyage)) ?? null,
      containers: [...new Set(sameClass.map((e) => e.containerNumber).filter((c): c is string => !!c))],
      empty: shown.emptyIndicator === 'EMPTY',
      transhipment: !!code && summary.transhipmentPorts.includes(code),
      plannedTime: plan && shown.classifier !== 'PLN' && eventDay(plan.time) !== eventDay(shown.time) ? plan.time : null,
      latest: latestIndex !== null && list.some((e) => e.index === latestIndex),
    });
  }
  return out.sort((a, b) => instant(a.time) - instant(b.time) || (KIND_ORDER[a.kind] ?? 99) - (KIND_ORDER[b.kind] ?? 99));
}

/** Port name for a UN/LOCODE from the catalogue ("Singapore"), else the carrier's location name, else the code. */
export function placeName(locode: string | null, locationName: string | null): string | null {
  const code = portCode(locode);
  const port = code ? PORTS.find((p) => p.code === code) : null;
  if (port) return port.name.split(' (')[0];
  return locationName ?? locode;
}

// ---------------------------------------------------------------------------
// Proposals: labels, notes, and the patch to apply
// ---------------------------------------------------------------------------

export const PROPOSAL_FIELD_LABELS: Record<ProposalField, { en: string; fr: string }> = {
  vessel_name: { en: 'Vessel', fr: 'Navire' },
  vessel_imo: { en: 'IMO number', fr: 'Numéro IMO' },
  voyage_number: { en: 'Voyage', fr: 'Voyage' },
  estimated_departure: { en: 'Departure (ETD)', fr: 'Départ prévu (ETD)' },
  actual_departure: { en: 'Departed (ATD)', fr: 'Parti (ATD)' },
  estimated_arrival: { en: 'Arrival (ETA)', fr: 'Arrivée prévue (ETA)' },
  actual_arrival: { en: 'Arrived (ATA)', fr: 'Arrivé (ATA)' },
  shipping_line: { en: 'Shipping line', fr: 'Compagnie maritime' },
};

export const DATE_FIELDS: ProposalField[] = ['estimated_departure', 'actual_departure', 'estimated_arrival', 'actual_arrival'];

export type ProposalNote = 'transhipment_vessel' | 'stale_imo' | 'planned_only';

/**
 * Reasons to look twice at a proposal, as codes the UI words in both languages (the same
 * conditions as the English notes of carrierProposals.ts).
 */
export function proposalNotes(p: TrackingProposal, summary: TrackingSummary, shipment: Pick<Shipment, 'vessel_imo'>): ProposalNote[] {
  const notes: ProposalNote[] = [];
  // A vessel proposal with a current value means the name changes.
  if (p.field === 'vessel_name' && p.current !== null) {
    if (summary.transhipmentPorts.length) notes.push('transhipment_vessel');
    const carrierImo = summary.vessel.imo?.value ?? null;
    if (shipment.vessel_imo && !(carrierImo && isValidImo(carrierImo))) notes.push('stale_imo');
  }
  if ((p.field === 'estimated_arrival' || p.field === 'estimated_departure') && p.evidence.classifier === 'PLN') notes.push('planned_only');
  return notes;
}

/** Key for remembering which proposal the trader ticked: a changed proposal comes back unticked. */
export const proposalKey = (p: TrackingProposal) => `${p.field}:${p.proposed}`;

export type CarrierApplyPlan = {
  patch: Partial<Shipment>;
  /** Tracking events to insert (source "carrier"), in the order things happened. */
  events: Partial<TrackingEvent>[];
  fields: ProposalField[];
};

const IDENTITY: ProposalField[] = ['shipping_line', 'vessel_name', 'vessel_imo', 'voyage_number'];
const NOTE_WORDS: Partial<Record<ProposalField, { en: string; fr: string }>> = {
  shipping_line: { en: 'line', fr: 'compagnie' },
  vessel_name: { en: 'vessel', fr: 'navire' },
  vessel_imo: { en: 'IMO', fr: 'IMO' },
  voyage_number: { en: 'voyage', fr: 'voyage' },
};

/**
 * The shipment patch and tracking events for the proposals the trader accepted.
 *  - vessel, IMO, voyage, shipping line: written as proposed; one "note" event lists them;
 *  - ETD: written, with an "etd_update" event (value = new ETD, dated today);
 *  - ATD, ETA, ATA: planned by planTrackingUpdate (updates.ts) in that order, so the first ETA
 *    change keeps the ETA shown before it as original_eta and the status moves to "departed" or
 *    "arrived" as with a manual update. The ETA event is dated today (when it was received); the
 *    departure and arrival events on the day they happened.
 * Every event names the carrier event it comes from in its notes.
 *
 * @param effectiveEta the ETA shown before the update (the shipment's, or the booking's when the
 *   shipment has none), as TrackingUpdateForm passes it.
 */
export function planCarrierApply(shipment: Shipment, effectiveEta: string | null, accepted: TrackingProposal[], opts: { carrier: CarrierKey; today: string; lang: Lang }): CarrierApplyPlan {
  const name = CARRIER_APIS[opts.carrier].name;
  const fr = opts.lang === 'fr';
  const from = (detail: string) => (fr ? `Selon l'API Track & Trace de ${name} : ${detail}` : `From the ${name} Track & Trace API: ${detail}`);

  const byField = new Map<ProposalField, TrackingProposal>();
  for (const p of accepted) if (!byField.has(p.field)) byField.set(p.field, p);

  let cur: Shipment = { ...shipment };
  const patch: Partial<Shipment> = {};
  const merge = (p: Partial<Shipment>) => {
    Object.assign(patch, p);
    cur = { ...cur, ...p };
  };
  const base = { shipment_id: shipment.shipment_id, deal_id: shipment.deal_id, latitude: null, longitude: null, source: 'carrier' as const };
  const events: Partial<TrackingEvent>[] = [];

  // Vessel, IMO, voyage, line.
  const changes: string[] = [];
  for (const f of IDENTITY) {
    const p = byField.get(f);
    if (!p) continue;
    merge({ [f]: p.proposed } as Partial<Shipment>);
    const label = NOTE_WORDS[f]?.[fr ? 'fr' : 'en'] ?? f;
    const was = p.current ? (fr ? ` (avant : ${p.current})` : ` (was ${p.current})`) : '';
    changes.push(`${label} ${p.proposed}${was}`);
  }
  if (changes.length) {
    events.push({ ...base, event_type: 'note', event_date: opts.today, value: null, location: null, notes: from(`${changes.join(', ')}.`) });
  }

  // Estimated departure.
  const etd = byField.get('estimated_departure');
  if (etd) {
    merge({ estimated_departure: etd.proposed });
    events.push({ ...base, event_type: 'etd_update', event_date: opts.today, value: etd.proposed, location: etd.evidence.locode ?? cur.port_of_loading, notes: from(etd.evidence.text) });
  }

  // Actual departure, ETA, actual arrival: the same rules as a manual update.
  const step = (type: 'departure' | 'eta_update' | 'arrival', p: TrackingProposal) => {
    const date = type === 'eta_update' ? opts.today : p.proposed;
    const planned = planTrackingUpdate(cur, effectiveEta, { type, date, value: type === 'eta_update' ? p.proposed : null, latitude: null, longitude: null, notes: null }, opts.today);
    merge(planned.patch);
    events.push({ ...planned.event, location: p.evidence.locode ?? planned.event.location ?? null, source: 'carrier', notes: from(p.evidence.text) });
  };
  const atd = byField.get('actual_departure');
  if (atd) step('departure', atd);
  const eta = byField.get('estimated_arrival');
  if (eta) step('eta_update', eta);
  const ata = byField.get('actual_arrival');
  if (ata) step('arrival', ata);

  if (byField.size) patch.last_update = opts.today;
  return { patch, events, fields: [...byField.keys()] };
}

/** Readable kind of a DCSA event code, in one language (falls back to the code). */
export function kindLabel(kind: DcsaEventCode, lang: Lang): string {
  return EVENT_KIND_LABELS[kind]?.[lang] ?? kind;
}
