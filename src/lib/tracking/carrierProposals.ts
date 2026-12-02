/**
 * Proposed shipment changes from a carrier tracking summary. Pure: nothing is applied here; the
 * trader reviews each proposal and the UI applies the ones he accepts through the store.
 *
 * Rules:
 *  - a field is proposed only when the carrier gives a value and it differs from the shipment's
 *    (compared without case, spacing or "MV" prefixes); a value is never proposed as empty, so a
 *    known value is never replaced by nothing;
 *  - vessel_imo only when it passes the IMO check digit (isValidImo);
 *  - dates are the carrier's local calendar day of the event (YYYY-MM-DD as written);
 *  - an estimated date is not proposed once the matching actual date is known (from the carrier or
 *    already on the shipment): the estimate is history by then;
 *  - conflict = true when the proposal would overwrite a value that normally does not change: the
 *    vessel, IMO, voyage, shipping line, or an actual date. A revised ETD/ETA is not a conflict.
 * Note for the caller: like planTrackingUpdate (updates.ts), keep original_eta when applying the
 * first estimated_arrival change, so ETA slippage stays measurable.
 */
import type { Shipment } from '../domain/schemas';
import { isValidImo } from '../engine/identifiers';
import { describeEvent, eventDay, type Classifier, type DcsaEvent, type DcsaEventCode, type Sourced, type TrackingSummary } from './dcsa';
import { normaliseImo } from './links';

export const PROPOSAL_FIELDS = [
  'vessel_name',
  'vessel_imo',
  'voyage_number',
  'estimated_departure',
  'actual_departure',
  'estimated_arrival',
  'actual_arrival',
  'shipping_line',
] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];

export type ProposalEvidence = {
  /** Readable summary, e.g. "ACT DEPA 2026-11-01T04:30:00+00:00 at CIABJ (Abidjan Vridi Terminal)". */
  text: string;
  /** The carrier event behind the value; null for shipping_line (it comes from the API called). */
  time: string | null;
  classifier: Classifier | null;
  kind: DcsaEventCode | null;
  locode: string | null;
  locationName: string | null;
  eventIndex: number | null;
};

export type TrackingProposal = {
  field: ProposalField;
  current: string | null;
  proposed: string;
  evidence: ProposalEvidence;
  conflict: boolean;
  /** Why the trader should look twice, when there is a reason. */
  note: string | null;
};

export type ProposalOptions = {
  /** Shipping line of the carrier API that returned the events (CARRIER_APIS[key].shippingLine). */
  shippingLine?: string | null;
  /** Name of that API, for the shipping_line evidence. */
  sourceName?: string | null;
};

type ShipmentFields = Pick<Shipment, ProposalField>;

const IDENTITY_FIELDS: ProposalField[] = ['vessel_name', 'vessel_imo', 'voyage_number', 'shipping_line', 'actual_departure', 'actual_arrival'];

function fromEvent(ev: DcsaEvent): ProposalEvidence {
  return { text: describeEvent(ev), time: ev.time, classifier: ev.classifier, kind: ev.kind, locode: ev.locode, locationName: ev.locationName, eventIndex: ev.index };
}

const collapse = (s: string) => s.trim().replace(/\s+/g, ' ');
const textKey = (s: string) => collapse(s).toUpperCase();
const vesselKey = (s: string) => textKey(s).replace(/^(M\/V|M\.V\.|MV|M\/S|MS)\s+/, '');
const voyageKey = (s: string) => textKey(s).replace(/\s+/g, '');
const lineKey = (s: string) => textKey(s).replace(/[^A-Z0-9]/g, '');

/** Shipping line names are equivalent when one contains the other ("Maersk" / "Maersk Line"). */
function sameLine(a: string, b: string): boolean {
  const x = lineKey(a);
  const y = lineKey(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

/**
 * Proposed changes to one shipment from a carrier summary (see summarise in dcsa.ts).
 * Returns an empty list when the carrier confirms everything already recorded.
 */
export function trackingProposals(summary: TrackingSummary, shipment: ShipmentFields, opts: ProposalOptions = {}): TrackingProposal[] {
  const out: TrackingProposal[] = [];
  const push = (field: ProposalField, proposed: string | null, same: (current: string) => boolean, evidence: ProposalEvidence | null, note: string | null = null) => {
    if (!proposed || !evidence) return;
    const current = shipment[field] ?? null;
    if (current !== null && same(current)) return;
    const conflict = current !== null && IDENTITY_FIELDS.includes(field);
    out.push({ field, current, proposed, evidence, conflict, note });
  };

  // Vessel and voyage.
  const name = summary.vessel.name;
  const imo = summary.vessel.imo;
  const validImo = imo && isValidImo(imo.value) ? imo.value.replace(/^IMO\s*/i, '').trim() : null;
  const nameChanges = !!name && !!shipment.vessel_name && vesselKey(shipment.vessel_name) !== vesselKey(name.value);
  let vesselNote: string | null = null;
  if (nameChanges && summary.transhipmentPorts.length) vesselNote = `The cargo may have changed vessel at transhipment (${summary.transhipmentPorts.join(', ')}).`;
  if (nameChanges && shipment.vessel_imo && !validImo) {
    vesselNote = `${vesselNote ? `${vesselNote} ` : ''}The carrier gives no valid IMO for this vessel: the recorded IMO ${shipment.vessel_imo} belongs to the previous vessel; check it.`;
  }
  push('vessel_name', name ? collapse(name.value) : null, (c) => vesselKey(c) === vesselKey(name!.value), name ? fromEvent(name.event) : null, vesselNote);
  push('vessel_imo', validImo, (c) => (normaliseImo(c) ?? c.trim()) === validImo, imo ? fromEvent(imo.event) : null);
  push('voyage_number', summary.voyage ? collapse(summary.voyage.value) : null, (c) => voyageKey(c) === voyageKey(summary.voyage!.value), summary.voyage ? fromEvent(summary.voyage.event) : null);

  // Dates.
  const day = (s: Sourced<string> | null) => (s ? eventDay(s.value) : null);
  const dateEvidence = (s: Sourced<string> | null) => (s ? fromEvent(s.event) : null);
  const departed = !!summary.atd || !!shipment.actual_departure;
  const arrived = !!summary.ata || !!shipment.actual_arrival;
  if (!departed) push('estimated_departure', day(summary.etd), (c) => c === day(summary.etd), dateEvidence(summary.etd));
  push('actual_departure', day(summary.atd), (c) => c === day(summary.atd), dateEvidence(summary.atd));
  if (!arrived) {
    const note = summary.eta?.event.classifier === 'PLN' ? 'Planned date from the schedule: the carrier has not issued an estimate yet.' : null;
    push('estimated_arrival', day(summary.eta), (c) => c === day(summary.eta), dateEvidence(summary.eta), note);
  }
  push('actual_arrival', day(summary.ata), (c) => c === day(summary.ata), dateEvidence(summary.ata));

  // Shipping line: the carrier whose API answered.
  const line = opts.shippingLine ? collapse(opts.shippingLine) : null;
  if (line) {
    const source = opts.sourceName ?? line;
    push('shipping_line', line, (c) => sameLine(c, line), { text: `Events returned by the ${source} Track & Trace API`, time: null, classifier: null, kind: null, locode: null, locationName: null, eventIndex: null });
  }
  return out;
}
