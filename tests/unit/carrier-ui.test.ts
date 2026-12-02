/**
 * Pure helpers behind the carrier tracking panel: carrier guess, reference and credential checks,
 * milestones, proposal notes, and the shipment patch written when the trader applies proposals.
 *
 * No network: the carrier answer is a hand-built DCSA 2.2 payload (invented vessels, IMO numbers
 * with valid check digits, invented references). It is NOT a real carrier response.
 */
import { describe, expect, it } from 'vitest';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Shipment } from '@/lib/domain/schemas';
import { containerCheckDigit } from '@/lib/engine/identifiers';
import { ConflictError, TradeStore, type NewRow } from '@/lib/store/store';
import { buildMilestones, checkReference, credentialProblem, guessCarrier, placeName, planCarrierApply, proposalNotes, referencesFor } from '@/lib/tracking/carrierApply';
import { trackingProposals, type TrackingProposal } from '@/lib/tracking/carrierProposals';
import { CARRIER_APIS } from '@/lib/tracking/carriers';
import { parseDcsaEvents, summarise } from '@/lib/tracking/dcsa';

const box = (first10: string) => `${first10}${containerCheckDigit(first10)}`;
const BOX1 = box('MSKU123456');
const BOX2 = box('MSKU765432');
const TODAY = '2026-12-02';

type Leg = { imo: string | null; name: string; out: string; in: string };
const LEG1: Leg = { imo: '9321483', name: 'ATLANTIC CASHEW', out: '2611E', in: '2610W' };
const LEG2: Leg = { imo: '9700005', name: 'MEKONG TRADER', out: '2647N', in: '2646S' };

function call(port: string, leg: Leg) {
  return { UNLocationCode: port, exportVoyageNumber: leg.out, importVoyageNumber: leg.in, modeOfTransport: 'VESSEL', location: { UNLocationCode: port, locationName: `${port} terminal` }, vessel: { ...(leg.imo ? { vesselIMONumber: leg.imo } : {}), vesselName: leg.name } };
}
const tr = (code: 'ARRI' | 'DEPA', cls: string, time: string, port: string, leg: Leg, created = '2026-10-01T10:00:00Z') => ({
  eventType: 'TRANSPORT',
  eventClassifierCode: cls,
  eventDateTime: time,
  eventCreatedDateTime: created,
  transportEventTypeCode: code,
  transportCall: call(port, leg),
});
const eq = (code: string, cls: string, time: string, port: string, leg: Leg | null, container: string, empty = 'LADEN') => ({
  eventType: 'EQUIPMENT',
  eventClassifierCode: cls,
  eventDateTime: time,
  eventCreatedDateTime: '2026-10-01T10:00:00Z',
  equipmentEventTypeCode: code,
  equipmentReference: container,
  emptyIndicatorCode: empty,
  eventLocation: { UNLocationCode: port, locationName: `${port} depot` },
  ...(leg ? { transportCall: call(port, leg) } : {}),
});

/** Two containers, Abidjan → Singapore (transhipment) → Ho Chi Minh City; sailed, not arrived. */
const ANSWER = [
  /* 0 */ eq('GTOT', 'ACT', '2026-10-20T08:00:00+00:00', 'CIABJ', null, BOX1, 'EMPTY'),
  /* 1 */ eq('GTIN', 'ACT', '2026-10-28T09:00:00+00:00', 'CIABJ', LEG1, BOX1),
  /* 2 */ eq('GTIN', 'ACT', '2026-10-28T11:30:00+00:00', 'CIABJ', LEG1, BOX2),
  /* 3 */ eq('LOAD', 'ACT', '2026-10-31T22:40:00+00:00', 'CIABJ', LEG1, BOX1),
  /* 4 */ eq('LOAD', 'ACT', '2026-10-31T23:10:00+00:00', 'CIABJ', LEG1, BOX2),
  /* 5 */ tr('DEPA', 'PLN', '2026-10-30T18:00:00+00:00', 'CIABJ', LEG1),
  /* 6 */ tr('DEPA', 'ACT', '2026-11-01T04:30:00+00:00', 'CIABJ', LEG1, '2026-11-01T05:00:00Z'),
  /* 7 */ tr('ARRI', 'ACT', '2026-11-25T14:00:00+08:00', 'SGSIN', LEG1, '2026-11-25T07:00:00Z'),
  /* 8 */ eq('DISC', 'ACT', '2026-11-26T02:00:00+08:00', 'SGSIN', LEG1, BOX1),
  /* 9 */ eq('LOAD', 'PLN', '2026-11-29T10:00:00+08:00', 'SGSIN', LEG2, BOX1),
  /* 10 */ tr('DEPA', 'PLN', '2026-11-29T20:00:00+08:00', 'SGSIN', LEG2),
  /* 11 */ tr('ARRI', 'PLN', '2026-12-02T10:00:00+07:00', 'VNSGN', LEG2),
  /* 12 */ tr('ARRI', 'EST', '2026-12-04T16:00:00+07:00', 'VNSGN', LEG2, '2026-11-20T09:00:00Z'),
  /* 13 */ { eventType: 'SHIPMENT', eventClassifierCode: 'ACT', eventDateTime: '2026-11-02T10:00:00Z', shipmentEventTypeCode: 'ISSU' },
];

function shipment(values: Partial<Shipment> = {}): Shipment {
  return blankRow('shipments', {
    shipment_id: 'SH-T1',
    deal_id: 'DL-T1',
    shipment_status: 'loading_scheduled',
    port_of_loading: 'CIABJ',
    port_of_discharge: 'VNSGN',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    record_version: 1,
    ...values,
  });
}

const summary = () => summarise(parseDcsaEvents(ANSWER).events, { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN' });
const proposalsFor = (s: Shipment) => trackingProposals(summary(), s, { shippingLine: CARRIER_APIS.maersk.shippingLine, sourceName: CARRIER_APIS.maersk.name });
const pick = (ps: TrackingProposal[], ...fields: string[]) => ps.filter((p) => fields.includes(p.field));

describe('guessCarrier', () => {
  it('recognises the carrier from the shipping line name', () => {
    expect(guessCarrier('Maersk Line')).toBe('maersk');
    expect(guessCarrier('MAERSK A/S')).toBe('maersk');
    expect(guessCarrier('CMA-CGM')).toBe('cmacgm');
    expect(guessCarrier('cma cgm')).toBe('cmacgm');
    expect(guessCarrier('Hapag Lloyd AG')).toBe('hapag');
    expect(guessCarrier('MSC')).toBe('msc');
    expect(guessCarrier('MSC Mediterranean Shipping Company')).toBe('msc');
  });
  it('returns null for unknown or empty lines (no guess from look-alikes)', () => {
    expect(guessCarrier('Atlantic Demo Line')).toBeNull();
    expect(guessCarrier(null)).toBeNull();
    expect(guessCarrier('')).toBeNull();
    expect(guessCarrier('MSCX Logistics')).toBeNull();
  });
});

describe('checkReference', () => {
  it('accepts a container number with a correct ISO 6346 check digit, in any spacing or case', () => {
    expect(checkReference('container', BOX1)).toEqual({ value: BOX1, problem: null });
    const spaced = `${BOX1.slice(0, 4).toLowerCase()} ${BOX1.slice(4, 10)}-${BOX1.slice(10)}`;
    expect(checkReference('container', spaced)).toEqual({ value: BOX1, problem: null });
  });
  it('refuses a wrong check digit, a wrong format, and an empty value', () => {
    const wrong = `${BOX1.slice(0, 10)}${(Number(BOX1[10]) + 1) % 10}`;
    expect(checkReference('container', wrong)).toEqual({ value: null, problem: 'container_check_digit' });
    expect(checkReference('container', 'MSKU12345')).toEqual({ value: null, problem: 'container_format' });
    expect(checkReference('container', 'MSKX1234565')).toEqual({ value: null, problem: 'container_format' });
    expect(checkReference('container', '  ')).toEqual({ value: null, problem: 'empty' });
    expect(checkReference('bl', null)).toEqual({ value: null, problem: 'empty' });
  });
  it('B/L and booking numbers: letters, digits, dashes, 4 to 35 characters; spaces removed', () => {
    expect(checkReference('bl', ' maeu 123456789 ')).toEqual({ value: 'MAEU123456789', problem: null });
    expect(checkReference('booking', 'DMB-260031')).toEqual({ value: 'DMB-260031', problem: null });
    expect(checkReference('bl', 'ABC')).toEqual({ value: null, problem: 'document_format' });
    expect(checkReference('booking', 'DMB/260031')).toEqual({ value: null, problem: 'document_format' });
    expect(checkReference('bl', 'X'.repeat(36))).toEqual({ value: null, problem: 'document_format' });
  });
  it('maps each kind to the DCSA reference fetchCarrierEvents expects', () => {
    expect(referencesFor('container', BOX1)).toEqual({ containerNumber: BOX1 });
    expect(referencesFor('bl', 'MAEU1')).toEqual({ blNumber: 'MAEU1' });
    expect(referencesFor('booking', 'B1')).toEqual({ bookingNumber: 'B1' });
  });
});

describe('credentialProblem', () => {
  it('flags empty values and values that cannot travel in an HTTP header', () => {
    expect(credentialProblem('abc-DEF_123.xyz')).toBeNull();
    expect(credentialProblem('  abc  ')).toBeNull();
    expect(credentialProblem('')).toBe('empty');
    expect(credentialProblem(null)).toBe('empty');
    expect(credentialProblem('abc def')).toBe('characters');
    expect(credentialProblem('clé')).toBe('characters');
  });
});

describe('buildMilestones', () => {
  const s = summary();
  const ms = buildMilestones(parseDcsaEvents(ANSWER).events, s);
  const find = (kind: string, port: string) => ms.filter((m) => m.kind === kind && m.locode === port);

  it('one line per step and place, in time order, without shipment events', () => {
    expect(ms.map((m) => `${m.kind}@${m.locode}`)).toEqual(['GTOT@CIABJ', 'GTIN@CIABJ', 'LOAD@CIABJ', 'DEPA@CIABJ', 'ARRI@SGSIN', 'DISC@SGSIN', 'LOAD@SGSIN', 'DEPA@SGSIN', 'ARRI@VNSGN']);
    expect(ms.some((m) => (m.kind as string) === 'ISSU')).toBe(false);
  });
  it('groups the containers of one step and shows the last one', () => {
    const [load] = find('LOAD', 'CIABJ');
    expect(load).toMatchObject({ classifier: 'ACT', time: '2026-10-31T23:10:00+00:00', containers: [BOX1, BOX2], vesselName: 'ATLANTIC CASHEW', voyage: '2611E' });
    const [gtot] = find('GTOT', 'CIABJ');
    expect(gtot).toMatchObject({ empty: true, containers: [BOX1] });
  });
  it('prefers the actual, then the latest estimate, and keeps the plan when the day moved', () => {
    const [dep] = find('DEPA', 'CIABJ');
    expect(dep).toMatchObject({ classifier: 'ACT', time: '2026-11-01T04:30:00+00:00', plannedTime: '2026-10-30T18:00:00+00:00' });
    const [arr] = find('ARRI', 'VNSGN');
    expect(arr).toMatchObject({ classifier: 'EST', time: '2026-12-04T16:00:00+07:00', plannedTime: '2026-12-02T10:00:00+07:00', voyage: '2646S' });
    const [load2] = find('LOAD', 'SGSIN');
    expect(load2).toMatchObject({ classifier: 'PLN', plannedTime: null });
  });
  it('marks the transhipment port and the latest actual event', () => {
    expect(ms.filter((m) => m.transhipment).map((m) => m.locode)).toEqual(['SGSIN', 'SGSIN', 'SGSIN', 'SGSIN']);
    expect(ms.filter((m) => m.latest).map((m) => `${m.kind}@${m.locode}`)).toEqual(['DISC@SGSIN']);
  });
  it('names places from the port catalogue, else from the carrier', () => {
    expect(placeName('SGSIN', 'SGSIN terminal')).toBe('Singapore');
    expect(placeName('VNSGN', null)).toBe('Ho Chi Minh City');
    expect(placeName('ZZXXX', 'Somewhere depot')).toBe('Somewhere depot');
    expect(placeName(null, null)).toBeNull();
  });
});

describe('proposalNotes', () => {
  it('warns about a vessel change at transhipment and an IMO left from the previous vessel', () => {
    const noImo = summarise(
      parseDcsaEvents(ANSWER.map((e) => (e.eventType === 'TRANSPORT' || e.eventType === 'EQUIPMENT' ? JSON.parse(JSON.stringify(e).replace(/"vesselIMONumber":"\d+",?/g, '')) : e))).events,
      { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN' },
    );
    const s = shipment({ vessel_name: 'OLD VESSEL', vessel_imo: '9321483' });
    const p = trackingProposals(noImo, s).find((x) => x.field === 'vessel_name')!;
    expect(proposalNotes(p, noImo, s)).toEqual(['transhipment_vessel', 'stale_imo']);
  });
  it('says when an ETA is only the planned date', () => {
    const planned = summarise(parseDcsaEvents(ANSWER.filter((_, i) => i !== 12)).events, { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN' });
    const s = shipment();
    const eta = trackingProposals(planned, s).find((x) => x.field === 'estimated_arrival')!;
    expect(eta.evidence.classifier).toBe('PLN');
    expect(proposalNotes(eta, planned, s)).toEqual(['planned_only']);
  });
});

describe('planCarrierApply', () => {
  it('ETA: new estimate, the ETA shown before kept as original_eta, an eta_update event from the carrier', () => {
    const s = shipment({ shipment_status: 'in_transit', actual_departure: '2026-11-01', estimated_arrival: null });
    const eta = pick(proposalsFor(s), 'estimated_arrival');
    const plan = planCarrierApply(s, '2026-11-30', eta, { carrier: 'maersk', today: TODAY, lang: 'en' });
    expect(plan.patch).toEqual({ estimated_arrival: '2026-12-04', original_eta: '2026-11-30', last_update: TODAY });
    expect(plan.events).toHaveLength(1);
    expect(plan.events[0]).toMatchObject({ event_type: 'eta_update', event_date: TODAY, value: '2026-12-04', location: 'VNSGN', source: 'carrier', shipment_id: 'SH-T1', deal_id: 'DL-T1' });
    expect(plan.events[0].notes).toBe('From the Maersk Track & Trace API: EST ARRI 2026-12-04T16:00:00+07:00 at VNSGN (VNSGN terminal)');
  });

  it('ETA: an original ETA already recorded is never replaced', () => {
    const s = shipment({ shipment_status: 'in_transit', actual_departure: '2026-11-01', estimated_arrival: '2026-12-01', original_eta: '2026-11-28' });
    const plan = planCarrierApply(s, '2026-12-01', pick(proposalsFor(s), 'estimated_arrival'), { carrier: 'maersk', today: TODAY, lang: 'en' });
    expect(plan.patch.original_eta).toBeUndefined();
    expect(plan.patch.estimated_arrival).toBe('2026-12-04');
  });

  it('departure: actual date and status "departed", event dated the day it happened, at the carrier port', () => {
    const s = shipment({ shipment_status: 'loading_scheduled' });
    const plan = planCarrierApply(s, null, pick(proposalsFor(s), 'actual_departure'), { carrier: 'maersk', today: TODAY, lang: 'fr' });
    expect(plan.patch).toEqual({ actual_departure: '2026-11-01', shipment_status: 'departed', last_update: TODAY });
    expect(plan.events[0]).toMatchObject({ event_type: 'departure', event_date: '2026-11-01', location: 'CIABJ', source: 'carrier' });
    expect(plan.events[0].notes).toMatch(/^Selon l'API Track & Trace de Maersk : ACT DEPA 2026-11-01/);
  });

  it('a status further along is never moved back; arrival stays "delivered" when delivered', () => {
    const s = shipment({ shipment_status: 'arrived' });
    const depart = planCarrierApply(s, null, pick(proposalsFor(s), 'actual_departure'), { carrier: 'maersk', today: TODAY, lang: 'en' });
    expect(depart.patch.shipment_status).toBeUndefined();

    const proposal: TrackingProposal = { field: 'actual_arrival', current: null, proposed: '2026-12-03', conflict: false, note: null, evidence: { text: 'ACT ARRI 2026-12-03T21:10:00+07:00 at VNSGN', time: '2026-12-03T21:10:00+07:00', classifier: 'ACT', kind: 'ARRI', locode: 'VNSGN', locationName: null, eventIndex: 6 } };
    const delivered = planCarrierApply(shipment({ shipment_status: 'delivered' }), null, [proposal], { carrier: 'hapag', today: TODAY, lang: 'en' });
    expect(delivered.patch).toEqual({ actual_arrival: '2026-12-03', last_update: TODAY });
    const inTransit = planCarrierApply(shipment({ shipment_status: 'in_transit' }), null, [proposal], { carrier: 'hapag', today: TODAY, lang: 'en' });
    expect(inTransit.patch.shipment_status).toBe('arrived');
    expect(inTransit.events[0]).toMatchObject({ event_type: 'arrival', event_date: '2026-12-03', location: 'VNSGN' });
  });

  it('several proposals at once: identity note first, then departure and ETA in the order they happened', () => {
    const s = shipment();
    const all = proposalsFor(s);
    expect(all.map((p) => p.field)).toEqual(['vessel_name', 'vessel_imo', 'voyage_number', 'actual_departure', 'estimated_arrival', 'shipping_line']);
    const plan = planCarrierApply(s, null, all, { carrier: 'maersk', today: TODAY, lang: 'fr' });
    expect(plan.patch).toEqual({
      shipping_line: 'Maersk',
      vessel_name: 'ATLANTIC CASHEW',
      vessel_imo: '9321483',
      voyage_number: '2611E',
      actual_departure: '2026-11-01',
      shipment_status: 'departed',
      estimated_arrival: '2026-12-04',
      original_eta: '2026-12-04',
      last_update: TODAY,
    });
    expect(plan.events.map((e) => e.event_type)).toEqual(['note', 'departure', 'eta_update']);
    expect(plan.events[0].notes).toBe("Selon l'API Track & Trace de Maersk : compagnie Maersk, navire ATLANTIC CASHEW, IMO 9321483, voyage 2611E.");
  });

  it('an identity change records what it replaced', () => {
    const s = shipment({ vessel_name: 'OLD VESSEL', shipment_status: 'in_transit' });
    const plan = planCarrierApply(s, null, pick(proposalsFor(s), 'vessel_name'), { carrier: 'maersk', today: TODAY, lang: 'en' });
    expect(plan.patch).toEqual({ vessel_name: 'ATLANTIC CASHEW', last_update: TODAY });
    expect(plan.events[0].notes).toBe('From the Maersk Track & Trace API: vessel ATLANTIC CASHEW (was OLD VESSEL).');
  });

  it('ETD: written with an etd_update event', () => {
    const proposal: TrackingProposal = { field: 'estimated_departure', current: '2026-10-29', proposed: '2026-10-30', conflict: false, note: null, evidence: { text: 'EST DEPA 2026-10-30T18:00:00+00:00 at CIABJ', time: '2026-10-30T18:00:00+00:00', classifier: 'EST', kind: 'DEPA', locode: 'CIABJ', locationName: null, eventIndex: 5 } };
    const plan = planCarrierApply(shipment(), null, [proposal], { carrier: 'cmacgm', today: TODAY, lang: 'en' });
    expect(plan.patch).toEqual({ estimated_departure: '2026-10-30', last_update: TODAY });
    expect(plan.events[0]).toMatchObject({ event_type: 'etd_update', event_date: TODAY, value: '2026-10-30', location: 'CIABJ', source: 'carrier' });
  });

  it('nothing ticked: nothing to write', () => {
    expect(planCarrierApply(shipment(), null, [], { carrier: 'maersk', today: TODAY, lang: 'en' })).toEqual({ patch: {}, events: [], fields: [] });
  });

  it('writes through the store as the panel does: valid rows, activity logged with source carrier:<key>, version checked', () => {
    const store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T09:00:00Z`) });
    const ctx = { actor: 'user' as const, source: 'carrier:maersk' };
    const s = store.insert('shipments', shipment() as unknown as NewRow<'shipments'>, { actor: 'system', source: 'test' });
    const plan = planCarrierApply(s, null, proposalsFor(s), { carrier: 'maersk', today: TODAY, lang: 'en' });
    store.transaction((tx) => {
      for (const e of plan.events) tx.insert('trackingEvents', blankRow('trackingEvents', e) as unknown as NewRow<'trackingEvents'>, ctx);
      tx.update('shipments', s.shipment_id, plan.patch, { ...ctx, expectedVersion: s.record_version });
    });
    const db = store.getDb();
    const saved = db.shipments.find((x) => x.shipment_id === s.shipment_id)!;
    expect(saved).toMatchObject({ vessel_name: 'ATLANTIC CASHEW', vessel_imo: '9321483', estimated_arrival: '2026-12-04', original_eta: '2026-12-04', shipment_status: 'departed' });
    expect(db.trackingEvents.map((e) => [e.event_type, e.source])).toEqual([
      ['note', 'carrier'],
      ['departure', 'carrier'],
      ['eta_update', 'carrier'],
    ]);
    const logged = db.activityLog.filter((l) => l.entity_id === s.shipment_id && l.source === 'carrier:maersk').map((l) => l.field);
    expect(logged).toEqual(expect.arrayContaining(['vessel_name', 'vessel_imo', 'voyage_number', 'actual_departure', 'estimated_arrival', 'shipping_line']));
    // A second apply on the old version is refused.
    expect(() => store.update('shipments', s.shipment_id, { voyage_number: 'X' }, { ...ctx, expectedVersion: s.record_version })).toThrow(ConflictError);
  });
});
