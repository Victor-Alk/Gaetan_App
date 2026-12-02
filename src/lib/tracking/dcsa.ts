/**
 * DCSA Track & Trace (T&T) event payloads: tolerant parsing and a shipment-level summary.
 * Pure: no I/O, no logging. Nothing here changes a shipment; see carrierProposals.ts.
 *
 * Field names checked on 2026-12-02 against:
 *  - DCSA T&T 2.2.0, https://api.swaggerhub.com/apis/dcsaorg/DCSA_TNT/2.2.0, and its Event domain
 *    https://api.swaggerhub.com/domains/dcsaorg/EVENT_DOMAIN/1.0.4. GET /v2/events returns a JSON
 *    array. Every event has eventType (SHIPMENT | TRANSPORT | EQUIPMENT), eventClassifierCode
 *    (PLN | EST | ACT), eventDateTime ("the local date and time where the event took place or will
 *    take place") and eventCreatedDateTime. Transport events: transportEventTypeCode (ARRI | DEPA)
 *    and transportCall { UNLocationCode, exportVoyageNumber, importVoyageNumber, carrierVoyageNumber
 *    (deprecated: the export voyage), modeOfTransport (VESSEL | RAIL | TRUCK | BARGE), location
 *    { locationName, UNLocationCode }, vessel { vesselIMONumber, vesselName } }. Equipment events:
 *    equipmentEventTypeCode (LOAD, DISC, GTIN, GTOT, STUF, STRP, PICK, DROP, INSP, RSEA, RMVD),
 *    equipmentReference, emptyIndicatorCode (EMPTY | LADEN), eventLocation, transportCall.
 *    The deprecated eventTypeCode is still accepted when the specific code is missing.
 *  - Hapag-Lloyd "DCSA Track & Trace API specification 2.3.3" (api-portal.hlag.com, read 2026-12-02):
 *    the same event fields; `references` is { references: [{ type, value }] }. References are not used.
 *  - DCSA Event domain 3.0.0 (T&T 3.x), https://api.swaggerhub.com/domains/dcsaorg/EVENT_DOMAIN/3.0.0:
 *    events may be wrapped as { metadata: { eventType, eventCreatedDateTime, … }, payload: { … } };
 *    vessel.name instead of vessel.vesselName; transportCall.carrierExportVoyageNumber and
 *    carrierImportVoyageNumber; location { locationType, UNLocationCode, locationName }.
 * Any field may be missing in practice: missing values become null, never a guess.
 */
import { isISODate } from '../dates';
import { isValidImo, normaliseContainerNumber } from '../engine/identifiers';
import { findPort } from './ports';

export const CLASSIFIERS = ['PLN', 'EST', 'ACT'] as const;
export type Classifier = (typeof CLASSIFIERS)[number];

export const DCSA_EVENT_TYPES = ['TRANSPORT', 'EQUIPMENT', 'SHIPMENT'] as const;
export type DcsaEventType = (typeof DCSA_EVENT_TYPES)[number];

export const TRANSPORT_EVENT_CODES = ['ARRI', 'DEPA'] as const;
export const EQUIPMENT_EVENT_CODES = ['LOAD', 'DISC', 'GTIN', 'GTOT', 'STUF', 'STRP', 'PICK', 'DROP', 'INSP', 'RSEA', 'RMVD'] as const;
export const SHIPMENT_EVENT_CODES = ['RECE', 'DRFT', 'PENA', 'PENU', 'REJE', 'APPR', 'ISSU', 'SURR', 'SUBM', 'VOID', 'CONF', 'REQS', 'CMPL', 'HOLD', 'RELS'] as const;
export type TransportEventCode = (typeof TRANSPORT_EVENT_CODES)[number];
export type EquipmentEventCode = (typeof EQUIPMENT_EVENT_CODES)[number];
export type ShipmentEventCode = (typeof SHIPMENT_EVENT_CODES)[number];
export type DcsaEventCode = TransportEventCode | EquipmentEventCode | ShipmentEventCode;

export const MODES = ['VESSEL', 'RAIL', 'TRUCK', 'BARGE'] as const;
export type TransportMode = (typeof MODES)[number];

/** One carrier event, normalised. */
export type DcsaEvent = {
  /** Position in the carrier's payload (0-based), to point back at the source. */
  index: number;
  eventType: DcsaEventType;
  /** ARRI, DEPA, LOAD, DISC, GTIN, … */
  kind: DcsaEventCode;
  classifier: Classifier;
  /** eventDateTime exactly as sent (ISO 8601, normally with the local UTC offset). */
  time: string;
  /** eventCreatedDateTime as sent: when the carrier issued this event (used to pick the latest estimate). */
  createdAt: string | null;
  /** UN/LOCODE (5 characters), uppercase. */
  locode: string | null;
  locationName: string | null;
  vesselName: string | null;
  /** As sent, digits only (not yet checked: proposals validate it with isValidImo). */
  vesselImo: string | null;
  /** Export voyage of the transport call (voyage the vessel leaves on). */
  voyage: string | null;
  /** Import voyage of the transport call (voyage the vessel arrives on). */
  importVoyage: string | null;
  mode: TransportMode | null;
  /** Equipment events only: the container number, uppercase without spaces. */
  containerNumber: string | null;
  emptyIndicator: 'EMPTY' | 'LADEN' | null;
};

export type DcsaParseResult = { events: DcsaEvent[]; issues: string[] };

export const EVENT_KIND_LABELS: Partial<Record<DcsaEventCode, { en: string; fr: string }>> = {
  ARRI: { en: 'Vessel arrival', fr: 'Arrivée du navire' },
  DEPA: { en: 'Vessel departure', fr: 'Départ du navire' },
  LOAD: { en: 'Loaded on board', fr: 'Chargé à bord' },
  DISC: { en: 'Discharged', fr: 'Déchargé' },
  GTIN: { en: 'Gate in', fr: 'Entrée au terminal' },
  GTOT: { en: 'Gate out', fr: 'Sortie du terminal' },
  STUF: { en: 'Stuffed', fr: 'Empoté' },
  STRP: { en: 'Stripped', fr: 'Dépoté' },
  PICK: { en: 'Picked up', fr: 'Enlevé' },
  DROP: { en: 'Dropped off', fr: 'Déposé' },
  INSP: { en: 'Inspected', fr: 'Inspecté' },
  RSEA: { en: 'Resealed', fr: 'Rescellé' },
  RMVD: { en: 'Removed', fr: 'Retiré' },
};

export const CLASSIFIER_LABELS: Record<Classifier, { en: string; fr: string }> = {
  PLN: { en: 'planned', fr: 'prévu' },
  EST: { en: 'estimated', fr: 'estimé' },
  ACT: { en: 'actual', fr: 'réel' },
};

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function obj(v: unknown): Obj | null {
  return isObj(v) ? v : null;
}

/** A trimmed non-empty string; numbers are accepted (the 2.2 spec example gives the IMO as a number). */
function str(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s ? s : null;
}

function upper(v: unknown): string | null {
  const s = str(v);
  return s ? s.toUpperCase() : null;
}

function first(...values: unknown[]): string | null {
  for (const v of values) {
    const s = str(v);
    if (s) return s;
  }
  return null;
}

const LOCODE_RE = /^[A-Z]{2}[A-Z2-9]{3}$/;

function locodeOf(...values: unknown[]): string | null {
  for (const v of values) {
    const s = upper(v)?.replace(/\s+/g, '');
    if (s && LOCODE_RE.test(s)) return s;
  }
  return null;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): T | null {
  const s = upper(v);
  return s && (list as readonly string[]).includes(s) ? (s as T) : null;
}

function readableTime(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s) || !isISODate(s.slice(0, 10))) return null;
  return Number.isNaN(Date.parse(s)) ? null : s;
}

/** DCSA 3.x wraps each event as { metadata, payload }; 2.x events are flat. */
function flatten(raw: Obj): Obj {
  const payload = obj(raw.payload);
  const metadata = obj(raw.metadata);
  if (!payload && !metadata) return raw;
  return { ...raw, ...(metadata ?? {}), ...(payload ?? {}) };
}

function eventTypeOf(e: Obj): DcsaEventType | null {
  const declared = oneOf(DCSA_EVENT_TYPES, e.eventType);
  if (declared) return declared;
  if (str(e.transportEventTypeCode)) return 'TRANSPORT';
  if (str(e.equipmentEventTypeCode)) return 'EQUIPMENT';
  if (str(e.shipmentEventTypeCode)) return 'SHIPMENT';
  const legacy = upper(e.eventTypeCode);
  if (legacy && (TRANSPORT_EVENT_CODES as readonly string[]).includes(legacy)) return 'TRANSPORT';
  if (legacy && (EQUIPMENT_EVENT_CODES as readonly string[]).includes(legacy)) return 'EQUIPMENT';
  if (legacy && (SHIPMENT_EVENT_CODES as readonly string[]).includes(legacy)) return 'SHIPMENT';
  return null;
}

function codeOf(type: DcsaEventType, e: Obj): DcsaEventCode | null {
  switch (type) {
    case 'TRANSPORT':
      return oneOf(TRANSPORT_EVENT_CODES, e.transportEventTypeCode) ?? oneOf(TRANSPORT_EVENT_CODES, e.eventTypeCode);
    case 'EQUIPMENT':
      return oneOf(EQUIPMENT_EVENT_CODES, e.equipmentEventTypeCode) ?? oneOf(EQUIPMENT_EVENT_CODES, e.eventTypeCode);
    case 'SHIPMENT':
      return oneOf(SHIPMENT_EVENT_CODES, e.shipmentEventTypeCode) ?? oneOf(SHIPMENT_EVENT_CODES, e.eventTypeCode);
  }
}

function imoOf(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const digits = s.replace(/^IMO[\s:#.]*/i, '').replace(/\s+/g, '');
  return digits || null;
}

/**
 * Reads a carrier's T&T response. Accepts a bare array (the DCSA format), an object with an
 * `events` array, or a single event. Events that cannot be read are skipped and counted in
 * `issues`; nothing is guessed.
 */
export function parseDcsaEvents(json: unknown): DcsaParseResult {
  let items: unknown[];
  if (Array.isArray(json)) items = json;
  else if (isObj(json) && Array.isArray(json.events)) items = json.events;
  else if (isObj(json) && (json.eventType !== undefined || json.eventClassifierCode !== undefined || isObj(json.payload))) items = [json];
  else return { events: [], issues: ['The carrier response is not a list of DCSA events.'] };

  const skipped = { notObject: 0, type: 0, code: 0, classifier: 0, time: 0 };
  const badImos = new Set<string>();
  const events: DcsaEvent[] = [];

  items.forEach((item, index) => {
    if (!isObj(item)) {
      skipped.notObject++;
      return;
    }
    const e = flatten(item);
    const eventType = eventTypeOf(e);
    if (!eventType) {
      skipped.type++;
      return;
    }
    const kind = codeOf(eventType, e);
    if (!kind) {
      skipped.code++;
      return;
    }
    const classifier = oneOf(CLASSIFIERS, e.eventClassifierCode);
    if (!classifier) {
      skipped.classifier++;
      return;
    }
    const time = readableTime(e.eventDateTime);
    if (!time) {
      skipped.time++;
      return;
    }
    const call = obj(e.transportCall);
    const callLocation = obj(call?.location);
    const eventLocation = obj(e.eventLocation);
    const vessel = obj(call?.vessel);
    // Equipment events happen at eventLocation; the transport call is the vessel call they relate to.
    const locode =
      eventType === 'EQUIPMENT'
        ? locodeOf(eventLocation?.UNLocationCode, call?.UNLocationCode, callLocation?.UNLocationCode)
        : locodeOf(call?.UNLocationCode, callLocation?.UNLocationCode, eventLocation?.UNLocationCode);
    const locationName =
      eventType === 'EQUIPMENT' ? first(eventLocation?.locationName, callLocation?.locationName) : first(callLocation?.locationName, eventLocation?.locationName);
    const vesselName = first(vessel?.vesselName, vessel?.name, call?.vesselName);
    const vesselImo = imoOf(vessel?.vesselIMONumber ?? call?.vesselIMONumber);
    if (vesselImo && !isValidImo(vesselImo)) badImos.add(vesselImo);
    const equipment = eventType === 'EQUIPMENT' ? str(e.equipmentReference) : null;

    events.push({
      index,
      eventType,
      kind,
      classifier,
      time,
      createdAt: readableTime(e.eventCreatedDateTime),
      locode,
      locationName,
      vesselName,
      vesselImo,
      voyage: first(call?.exportVoyageNumber, call?.carrierExportVoyageNumber, call?.carrierVoyageNumber),
      importVoyage: first(call?.importVoyageNumber, call?.carrierImportVoyageNumber),
      mode: oneOf(MODES, call?.modeOfTransport),
      containerNumber: equipment ? normaliseContainerNumber(equipment) : null,
      emptyIndicator: oneOf(['EMPTY', 'LADEN'] as const, e.emptyIndicatorCode),
    });
  });

  const issues: string[] = [];
  if (skipped.notObject) issues.push(`${skipped.notObject} item(s) ignored: not an event.`);
  if (skipped.type) issues.push(`${skipped.type} event(s) ignored: event type not recognised.`);
  if (skipped.code) issues.push(`${skipped.code} event(s) ignored: event code missing or not recognised.`);
  if (skipped.classifier) issues.push(`${skipped.classifier} event(s) ignored: classifier is not PLN, EST or ACT.`);
  if (skipped.time) issues.push(`${skipped.time} event(s) ignored: date and time missing or unreadable.`);
  for (const imo of badImos) issues.push(`The carrier gives IMO ${imo}, which fails the IMO check digit; it is not used.`);
  return { events, issues };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

/** A value with the carrier event it comes from. */
export type Sourced<T> = { value: T; event: DcsaEvent };

export type TrackingSummary = {
  /** UN/LOCODEs used for the summary (the shipment's ports when given and found, otherwise the carrier's). */
  portOfLoading: string | null;
  portOfDischarge: string | null;
  transhipmentPorts: string[];
  containerNumbers: string[];
  /** Vessel of the latest sea leg the cargo is on (or, before loading, the first planned one). */
  vessel: { name: Sourced<string> | null; imo: Sourced<string> | null };
  voyage: Sourced<string> | null;
  /** eventDateTime strings. Estimates: latest EST, else latest PLN. Actuals: ACT. */
  etd: Sourced<string> | null;
  atd: Sourced<string> | null;
  eta: Sourced<string> | null;
  ata: Sourced<string> | null;
  gatedInAt: Sourced<string> | null;
  loadedAt: Sourced<string> | null;
  dischargedAt: Sourced<string> | null;
  /** Latest actual (ACT) transport or equipment event. */
  lastMilestone: DcsaEvent | null;
  issues: string[];
};

export type SummaryOptions = {
  /** The shipment's port of loading (UN/LOCODE or a port name known to ports.ts). */
  portOfLoading?: string | null;
  /** The shipment's port of discharge (UN/LOCODE or a port name known to ports.ts). */
  portOfDischarge?: string | null;
};

/** The calendar day of an event as written by the carrier (its local date), or null. */
export function eventDay(time: string | null | undefined): string | null {
  if (!time) return null;
  const d = time.slice(0, 10);
  return isISODate(d) ? d : null;
}

/** "ACT DEPA 2026-11-01T04:30:00+00:00 at CIABJ (Abidjan Vridi Terminal)". */
export function describeEvent(ev: DcsaEvent): string {
  const place = ev.locode ? ` at ${ev.locode}${ev.locationName ? ` (${ev.locationName})` : ''}` : ev.locationName ? ` at ${ev.locationName}` : '';
  return `${ev.classifier} ${ev.kind} ${ev.time}${place}`;
}

/**
 * A port as a UN/LOCODE: a known port (ports.ts, including aliases such as VNCLI for VNSGN), or any
 * well-formed UN/LOCODE. Free text that is not a known port gives null.
 */
export function portCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const compact = value.trim().toUpperCase().replace(/\s+/g, '');
  if (LOCODE_RE.test(compact)) {
    const p = findPort(compact);
    // Locode-shaped input: accept only exact code or alias matches, never findPort's fuzzy name match.
    return p && (p.code === compact || p.aliases.includes(compact)) ? p.code : compact;
  }
  return findPort(value)?.code ?? null;
}

function instant(t: string | null): number {
  if (!t) return Number.NEGATIVE_INFINITY;
  const n = Date.parse(t);
  return Number.isNaN(n) ? Number.NEGATIVE_INFINITY : n;
}

/** Latest in time (ties: later in the payload). */
function latestInTime(evts: DcsaEvent[]): DcsaEvent | null {
  let best: DcsaEvent | null = null;
  for (const e of evts) {
    if (!best || instant(e.time) > instant(best.time) || (instant(e.time) === instant(best.time) && e.index > best.index)) best = e;
  }
  return best;
}

function earliestInTime(evts: DcsaEvent[]): DcsaEvent | null {
  let best: DcsaEvent | null = null;
  for (const e of evts) {
    if (!best || instant(e.time) < instant(best.time) || (instant(e.time) === instant(best.time) && e.index < best.index)) best = e;
  }
  return best;
}

/** Most recently issued (eventCreatedDateTime; ties and missing values: later in the payload). */
function latestIssued(evts: DcsaEvent[]): DcsaEvent | null {
  let best: DcsaEvent | null = null;
  for (const e of evts) {
    const a = instant(e.createdAt);
    const b = best ? instant(best.createdAt) : Number.NEGATIVE_INFINITY;
    if (!best || a > b || (a === b && e.index > best.index)) best = e;
  }
  return best;
}

/** The latest EST if any, otherwise the latest PLN. */
function bestEstimate(evts: DcsaEvent[]): DcsaEvent | null {
  return latestIssued(evts.filter((e) => e.classifier === 'EST')) ?? latestIssued(evts.filter((e) => e.classifier === 'PLN'));
}

function actual(evts: DcsaEvent[]): DcsaEvent | null {
  return latestIssued(evts.filter((e) => e.classifier === 'ACT'));
}

const hasVessel = (e: DcsaEvent) => !!(e.vesselName || e.vesselImo);
/** A move onto or off a vessel, or a vessel call. */
const isVesselMove = (e: DcsaEvent) =>
  (e.kind === 'LOAD' || e.kind === 'DISC' || e.kind === 'ARRI' || e.kind === 'DEPA') && (e.mode === 'VESSEL' || (e.mode === null && hasVessel(e)));
/** Not explicitly a rail, truck or barge move. */
const notLand = (e: DcsaEvent) => e.mode === null || e.mode === 'VESSEL';

function vesselKey(e: DcsaEvent): string | null {
  if (e.vesselImo) return `IMO:${e.vesselImo}`;
  if (e.vesselName) return `NAME:${e.vesselName.toUpperCase()}`;
  return null;
}

function sameVessel(a: DcsaEvent, b: DcsaEvent): boolean {
  if (a.vesselImo && b.vesselImo) return a.vesselImo === b.vesselImo;
  return !!a.vesselName && !!b.vesselName && a.vesselName.toUpperCase() === b.vesselName.toUpperCase();
}

/** The voyage the cargo travels on at this call: export voyage when leaving, import voyage when arriving. */
function cargoVoyage(e: DcsaEvent): string | null {
  return e.kind === 'ARRI' || e.kind === 'DISC' ? (e.importVoyage ?? e.voyage) : (e.voyage ?? e.importVoyage);
}

const sourced = (e: DcsaEvent | null): Sourced<string> | null => (e ? { value: e.time, event: e } : null);

/**
 * Summarises carrier events for one shipment. Ports given in `opts` are matched against the
 * events by UN/LOCODE; a given port that does not appear in the events yields no dates for it
 * (and an issue) rather than dates from another port.
 */
export function summarise(events: DcsaEvent[], opts: SummaryOptions = {}): TrackingSummary {
  const issues: string[] = [];
  const physical = events.filter((e) => e.eventType !== 'SHIPMENT');
  const vesselMoves = physical.filter(isVesselMove);
  const at = (port: string | null) => (e: DcsaEvent) => !!port && portCode(e.locode) === port;

  const inferredPol = portCode(earliestInTime(vesselMoves.filter((e) => e.kind === 'LOAD' || e.kind === 'DEPA'))?.locode);
  const inferredPod = portCode(latestInTime(vesselMoves.filter((e) => e.kind === 'DISC' || e.kind === 'ARRI'))?.locode);

  const resolve = (given: string | null | undefined, inferred: string | null, label: string): string | null => {
    if (!given || !given.trim()) return inferred;
    const code = portCode(given);
    if (!code) {
      issues.push(`The shipment's ${label} "${given}" is not a recognised port; the carrier's (${inferred ?? 'unknown'}) is used.`);
      return inferred;
    }
    if (physical.some(at(code))) return code;
    issues.push(`The shipment's ${label} ${code} does not appear in the carrier's events (carrier: ${inferred ?? 'unknown'}); no dates are given for it.`);
    return null;
  };
  const pol = resolve(opts.portOfLoading, inferredPol, 'port of loading');
  const pod = resolve(opts.portOfDischarge, inferredPod, 'port of discharge');

  // Departure and arrival.
  const departuresAtPol = physical.filter((e) => e.eventType === 'TRANSPORT' && e.kind === 'DEPA' && notLand(e) && at(pol)(e));
  const arrivalsAtPod = physical.filter((e) => e.eventType === 'TRANSPORT' && e.kind === 'ARRI' && notLand(e) && at(pod)(e));
  const etd = bestEstimate(departuresAtPol);
  const atd = actual(departuresAtPol);
  const eta = bestEstimate(arrivalsAtPod);
  const ata = actual(arrivalsAtPod);

  // Container milestones at the ports. With several containers, the last one counts.
  const actualAt = (kind: DcsaEventCode, port: string | null, extra: (e: DcsaEvent) => boolean = () => true) =>
    latestInTime(physical.filter((e) => e.eventType === 'EQUIPMENT' && e.kind === kind && e.classifier === 'ACT' && at(port)(e) && extra(e)));
  const gatedIn = actualAt('GTIN', pol, (e) => e.emptyIndicator !== 'EMPTY');
  const loaded = actualAt('LOAD', pol, notLand);
  const discharged = actualAt('DISC', pod, notLand);

  // Vessel of the latest sea leg: the vessel of the latest actual loading or departure; before
  // anything actual, the best estimate for the departure from the port of loading (or the earliest).
  const withVessel = vesselMoves.filter(hasVessel);
  const outbound = withVessel.filter((e) => e.kind === 'LOAD' || e.kind === 'DEPA');
  const vesselEvent =
    latestInTime(outbound.filter((e) => e.classifier === 'ACT')) ??
    bestEstimate(outbound.filter(at(pol))) ??
    earliestInTime(outbound) ??
    earliestInTime(withVessel);

  let name: Sourced<string> | null = null;
  let imo: Sourced<string> | null = null;
  let voyage: Sourced<string> | null = null;
  if (vesselEvent) {
    // Fill a missing name, IMO or voyage from other events about the same vessel (most recent first).
    const same = [vesselEvent, ...withVessel.filter((e) => e !== vesselEvent && sameVessel(e, vesselEvent)).sort((a, b) => instant(b.createdAt) - instant(a.createdAt) || b.index - a.index)];
    const nameEv = same.find((e) => e.vesselName);
    const imoEv = same.find((e) => e.vesselImo);
    const voyageEv = same.find((e) => cargoVoyage(e));
    name = nameEv ? { value: nameEv.vesselName as string, event: nameEv } : null;
    imo = imoEv ? { value: imoEv.vesselImo as string, event: imoEv } : null;
    voyage = voyageEv ? { value: cargoVoyage(voyageEv) as string, event: voyageEv } : null;
  } else {
    issues.push('No event names a vessel.');
  }

  const loadedVessels = new Set(physical.filter((e) => e.kind === 'LOAD' && e.classifier === 'ACT' && at(pol)(e)).map(vesselKey).filter(Boolean));
  if (loadedVessels.size > 1) issues.push(`Containers were loaded at ${pol} on ${loadedVessels.size} different vessels; the vessel shown is the latest.`);

  // Ports between the first loading and the last discharge (the carrier's ends are excluded too, so a
  // mismatched shipment port does not turn the carrier's port of discharge into a "transhipment").
  const ends = new Set([pol, pod, inferredPol, inferredPod].filter(Boolean));
  const transhipmentPorts: string[] = [];
  for (const e of [...vesselMoves].sort((a, b) => instant(a.time) - instant(b.time))) {
    const code = portCode(e.locode);
    if (code && !ends.has(code) && !transhipmentPorts.includes(code)) transhipmentPorts.push(code);
  }

  const containerNumbers = [...new Set(events.map((e) => e.containerNumber).filter((c): c is string => !!c))];

  return {
    portOfLoading: pol,
    portOfDischarge: pod,
    transhipmentPorts,
    containerNumbers,
    vessel: { name, imo },
    voyage,
    etd: sourced(etd),
    atd: sourced(atd),
    eta: sourced(eta),
    ata: sourced(ata),
    gatedInAt: sourced(gatedIn),
    loadedAt: sourced(loaded),
    dischargedAt: sourced(discharged),
    lastMilestone: latestInTime(physical.filter((e) => e.classifier === 'ACT')),
    issues,
  };
}
