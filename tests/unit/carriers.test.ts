/**
 * Carrier Track & Trace: DCSA parsing, summary, fetch error mapping and shipment proposals.
 *
 * Fixtures are built by hand from the published DCSA examples (T&T 2.2.0 on SwaggerHub, the
 * Hapag-Lloyd 2.3.3 and CMA CGM 2.2.0 portal examples, and the DCSA 3.0 event domain). They are
 * NOT real carrier answers: no carrier API was called with credentials. Vessel names, IMO numbers
 * (valid check digits), voyages and references are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankRow } from '@/lib/domain/fields';
import type { Shipment } from '@/lib/domain/schemas';
import { trackingProposals, type TrackingProposal } from '@/lib/tracking/carrierProposals';
import { CARRIER_APIS, CarrierTrackingError, carrierTrackingLink, fetchCarrierEvents, type CarrierKey } from '@/lib/tracking/carriers';
import {
  carrierSessionSnapshot,
  clearAllCarrierCredentials,
  getCachedCarrierToken,
  getCarrierCredentials,
  hasCarrierCredentials,
  maskedCarrierCredential,
  setCachedCarrierToken,
  setCarrierCredentials,
} from '@/lib/tracking/carrierSession';
import { eventDay, parseDcsaEvents, portCode, summarise, type DcsaEvent, type TrackingSummary } from '@/lib/tracking/dcsa';

// ---------------------------------------------------------------------------
// Fixture builders (DCSA 2.2 field names)
// ---------------------------------------------------------------------------

type Leg = { imo: string | number | null; name: string; exportVoyage: string; importVoyage: string };
const LEG1: Leg = { imo: '9321483', name: 'ATLANTIC CASHEW', exportVoyage: '2611E', importVoyage: '2610W' };
const LEG2: Leg = { imo: '9700005', name: 'MEKONG TRADER', exportVoyage: '2647N', importVoyage: '2646S' };
const PLACES: Record<string, string> = { CIABJ: 'Abidjan Vridi Terminal', SGSIN: 'Singapore Pasir Panjang', VNSGN: 'Cat Lai Terminal' };

function transportCall22(port: string, leg: Leg) {
  return {
    transportCallID: `TC-${port}-${leg.exportVoyage}`,
    carrierServiceCode: 'WAX',
    exportVoyageNumber: leg.exportVoyage,
    importVoyageNumber: leg.importVoyage,
    UNLocationCode: port,
    facilityTypeCode: 'POTE',
    modeOfTransport: 'VESSEL',
    location: { locationName: PLACES[port], UNLocationCode: port },
    vessel: { ...(leg.imo !== null ? { vesselIMONumber: leg.imo } : {}), vesselName: leg.name, vesselFlag: 'LR', vesselOperatorCarrierCode: 'CMDU', vesselOperatorCarrierCodeListProvider: 'NMFTA' },
  };
}

function transport22(code: 'ARRI' | 'DEPA', classifier: string, time: string, port: string, leg: Leg, created = '2026-10-01T10:00:00Z') {
  return {
    eventID: `T-${code}-${classifier}-${port}-${time}`,
    eventCreatedDateTime: created,
    eventType: 'TRANSPORT',
    eventClassifierCode: classifier,
    eventDateTime: time,
    transportEventTypeCode: code,
    transportCall: transportCall22(port, leg),
    documentReferences: [{ documentReferenceType: 'BKG', documentReferenceValue: 'ABJ0123456' }],
    references: [{ referenceType: 'FF', referenceValue: 'TD-2026-0042' }],
  };
}

function equipment22(code: string, classifier: string, time: string, port: string, leg: Leg | null, container = 'CMAU1234564', empty = 'LADEN', created = '2026-10-01T10:00:00Z') {
  return {
    eventID: `E-${code}-${classifier}-${port}-${time}`,
    eventCreatedDateTime: created,
    eventType: 'EQUIPMENT',
    eventClassifierCode: classifier,
    eventDateTime: time,
    equipmentEventTypeCode: code,
    equipmentReference: container,
    ISOEquipmentCode: '22G1',
    emptyIndicatorCode: empty,
    eventLocation: { locationName: PLACES[port] ?? 'Abidjan depot', UNLocationCode: port },
    ...(leg ? { transportCall: transportCall22(port, leg) } : {}),
    references: [{ referenceType: 'EQ', referenceValue: container }],
    seals: [{ sealNumber: 'SL123456', sealSource: 'CAR', sealType: 'BLT' }],
  };
}

/**
 * Raw cashew nuts, Abidjan → Ho Chi Minh City, transhipment in Singapore. State: departed from
 * Abidjan on 1 November; second leg and arrival still planned or estimated. DCSA 2.2 naming.
 */
const VOYAGE_22 = [
  /* 0 */ equipment22('GTOT', 'ACT', '2026-10-20T08:10:00+00:00', 'CIABJ', null, 'CMAU1234564', 'EMPTY'),
  /* 1 */ equipment22('GTIN', 'ACT', '2026-10-28T09:15:00+00:00', 'CIABJ', LEG1),
  /* 2 */ transport22('DEPA', 'PLN', '2026-10-30T18:00:00+00:00', 'CIABJ', LEG1, '2026-10-01T10:00:00Z'),
  /* 3 */ transport22('DEPA', 'EST', '2026-11-01T06:00:00+00:00', 'CIABJ', LEG1, '2026-10-25T07:00:00Z'),
  /* 4 */ equipment22('LOAD', 'ACT', '2026-10-31T22:40:00+00:00', 'CIABJ', LEG1),
  /* 5 */ transport22('DEPA', 'ACT', '2026-11-01T04:30:00+00:00', 'CIABJ', LEG1, '2026-11-01T05:00:00Z'),
  /* 6 */ transport22('ARRI', 'PLN', '2026-11-24T08:00:00+08:00', 'SGSIN', LEG1),
  /* 7 */ transport22('ARRI', 'EST', '2026-11-25T14:00:00+08:00', 'SGSIN', LEG1, '2026-11-15T09:00:00Z'),
  /* 8 */ equipment22('DISC', 'PLN', '2026-11-26T02:00:00+08:00', 'SGSIN', LEG1),
  /* 9 */ equipment22('LOAD', 'PLN', '2026-11-29T10:00:00+08:00', 'SGSIN', LEG2),
  /* 10 */ transport22('DEPA', 'PLN', '2026-11-29T20:00:00+08:00', 'SGSIN', LEG2),
  /* 11 */ transport22('ARRI', 'PLN', '2026-12-02T10:00:00+07:00', 'VNSGN', LEG2, '2026-10-01T10:00:00Z'),
  /* 12 */ transport22('ARRI', 'EST', '2026-12-04T16:00:00+07:00', 'VNSGN', LEG2, '2026-11-20T09:00:00Z'),
  /* 13: an older estimate listed later in the payload; the more recent one (12) must win */
  /* 13 */ transport22('ARRI', 'EST', '2026-12-03T20:00:00+07:00', 'VNSGN', LEG2, '2026-11-10T09:00:00Z'),
  /* 14 */ equipment22('DISC', 'PLN', '2026-12-05T08:00:00+07:00', 'VNSGN', LEG2),
  /* 15 */ {
    eventID: 'S-ISSU',
    eventCreatedDateTime: '2026-11-02T10:00:00Z',
    eventType: 'SHIPMENT',
    eventClassifierCode: 'ACT',
    eventDateTime: '2026-11-02T10:00:00Z',
    shipmentEventTypeCode: 'ISSU',
    documentID: 'CMDUABJ0123456',
    documentTypeCode: 'TRD',
  },
];

// Hapag-Lloyd 2.3.3 shape (portal example): references as { references: [{ type, value }] }.
function hl(event: Record<string, unknown>) {
  const { references: _drop, documentReferences: _drop2, seals: _drop3, ...rest } = event;
  return { ...rest, references: { references: [{ type: 'CR', value: 'TD-2026-0042' }] } };
}
const LEG1_NUMERIC_IMO: Leg = { ...LEG1, imo: 9321483 }; // the 2.2 spec example gives the IMO as a number
const LEG2_NO_IMO: Leg = { ...LEG2, imo: null };

/** The same voyage later on: transhipped in Singapore onto a vessel sent without IMO, then arrived. */
const VOYAGE_HL = [
  /* 0 */ hl(equipment22('LOAD', 'ACT', '2026-10-31T22:40:00Z', 'CIABJ', LEG1_NUMERIC_IMO, 'HLXU1234561')),
  /* 1 */ hl(transport22('DEPA', 'ACT', '2026-11-01T04:30:00Z', 'CIABJ', LEG1_NUMERIC_IMO)),
  /* 2 */ hl(equipment22('DISC', 'ACT', '2026-11-26T03:15:00+08:00', 'SGSIN', LEG1, 'HLXU1234561')),
  /* 3 */ hl(equipment22('LOAD', 'ACT', '2026-11-29T11:05:00+08:00', 'SGSIN', LEG2_NO_IMO, 'HLXU1234561')),
  /* 4 */ hl(transport22('DEPA', 'ACT', '2026-11-29T21:40:00+08:00', 'SGSIN', LEG2_NO_IMO)),
  /* 5 */ hl(transport22('ARRI', 'EST', '2026-12-03T18:00:00+07:00', 'VNSGN', LEG2_NO_IMO, '2026-11-30T08:00:00Z')),
  /* 6 */ hl(transport22('ARRI', 'ACT', '2026-12-03T21:10:00+07:00', 'VNSGN', LEG2_NO_IMO, '2026-12-03T14:20:00Z')),
  /* 7 */ hl(equipment22('DISC', 'ACT', '2026-12-04T03:00:00+07:00', 'VNSGN', LEG2_NO_IMO, 'HLXU1234561')),
];

/** DCSA 3.0 event domain shape: { metadata, payload }, vessel.name, carrier*VoyageNumber, typed location. */
const VOYAGE_30 = [
  {
    metadata: { eventID: 'm1', eventCreatedDateTime: '2026-11-01T05:00:00Z', eventType: 'TRANSPORT' },
    payload: {
      eventClassifierCode: 'ACT',
      eventDateTime: '2026-11-01T04:30:00+00:00',
      transportEventTypeCode: 'DEPA',
      transportCall: {
        transportCallReference: 'TC-CIABJ',
        carrierExportVoyageNumber: '2611E',
        carrierImportVoyageNumber: '2610W',
        modeOfTransport: 'VESSEL',
        location: { locationType: 'UNLO', locationName: 'Abidjan Vridi Terminal', UNLocationCode: 'CIABJ' },
        vessel: { vesselIMONumber: '9321483', name: 'ATLANTIC CASHEW' },
      },
      references: [{ type: 'FF', value: 'TD-2026-0042' }],
    },
  },
  {
    metadata: { eventID: 'm2', eventCreatedDateTime: '2026-11-20T09:00:00Z', eventType: 'TRANSPORT' },
    payload: {
      eventClassifierCode: 'EST',
      eventDateTime: '2026-12-04T16:00:00+07:00',
      transportEventTypeCode: 'ARRI',
      transportCall: {
        carrierExportVoyageNumber: '2647N',
        carrierImportVoyageNumber: '2646S',
        modeOfTransport: 'VESSEL',
        location: { locationType: 'UNLO', UNLocationCode: 'VNSGN' },
        vessel: { vesselIMONumber: '9700005', name: 'MEKONG TRADER' },
      },
    },
  },
];

const parsed22 = () => parseDcsaEvents(VOYAGE_22).events;
const byIndex = (events: DcsaEvent[], i: number) => events.find((e) => e.index === i)!;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

describe('parseDcsaEvents', () => {
  it('reads a DCSA 2.2 payload: transport, equipment and shipment events', () => {
    const { events, issues } = parseDcsaEvents(VOYAGE_22);
    expect(issues).toEqual([]);
    expect(events).toHaveLength(16);
    expect(byIndex(events, 5)).toEqual({
      index: 5,
      eventType: 'TRANSPORT',
      kind: 'DEPA',
      classifier: 'ACT',
      time: '2026-11-01T04:30:00+00:00',
      createdAt: '2026-11-01T05:00:00Z',
      locode: 'CIABJ',
      locationName: 'Abidjan Vridi Terminal',
      vesselName: 'ATLANTIC CASHEW',
      vesselImo: '9321483',
      voyage: '2611E',
      importVoyage: '2610W',
      mode: 'VESSEL',
      containerNumber: null,
      emptyIndicator: null,
    });
    const gateOut = byIndex(events, 0);
    expect(gateOut).toMatchObject({ eventType: 'EQUIPMENT', kind: 'GTOT', locode: 'CIABJ', containerNumber: 'CMAU1234564', emptyIndicator: 'EMPTY', vesselName: null, mode: null });
    expect(byIndex(events, 15)).toMatchObject({ eventType: 'SHIPMENT', kind: 'ISSU', locode: null });
  });

  it('reads the Hapag-Lloyd 2.3.3 shape and a numeric IMO the same way', () => {
    const { events, issues } = parseDcsaEvents(VOYAGE_HL);
    expect(issues).toEqual([]);
    expect(events[1]).toMatchObject({ kind: 'DEPA', classifier: 'ACT', locode: 'CIABJ', vesselName: 'ATLANTIC CASHEW', vesselImo: '9321483', voyage: '2611E' });
    expect(events[4]).toMatchObject({ kind: 'DEPA', locode: 'SGSIN', vesselName: 'MEKONG TRADER', vesselImo: null, voyage: '2647N' });
  });

  it('reads the DCSA 3.0 shape (metadata/payload, vessel.name, carrierExportVoyageNumber) like 2.2', () => {
    const v30 = parseDcsaEvents(VOYAGE_30);
    expect(v30.issues).toEqual([]);
    const pick = (e: DcsaEvent) => ({ kind: e.kind, classifier: e.classifier, time: e.time, createdAt: e.createdAt, locode: e.locode, vesselName: e.vesselName, vesselImo: e.vesselImo, voyage: e.voyage, importVoyage: e.importVoyage, mode: e.mode });
    expect(pick(v30.events[0])).toEqual(pick(byIndex(parsed22(), 5)));
    expect(pick(v30.events[1])).toEqual(pick(byIndex(parsed22(), 12)));
  });

  it('accepts the deprecated eventTypeCode and an { events: [...] } wrapper', () => {
    const legacy = { ...transport22('ARRI', 'EST', '2026-12-04T16:00:00+07:00', 'VNSGN', LEG2), transportEventTypeCode: undefined, eventTypeCode: 'ARRI' };
    const { events } = parseDcsaEvents({ events: [legacy] });
    expect(events[0]).toMatchObject({ eventType: 'TRANSPORT', kind: 'ARRI', locode: 'VNSGN' });
  });

  it('skips unreadable events and says how many, without guessing', () => {
    const bad = [
      42,
      { ...transport22('DEPA', 'PLN', '2026-10-30T18:00:00Z', 'CIABJ', LEG1), eventClassifierCode: 'REQ' },
      { ...transport22('DEPA', 'PLN', '2026-10-30T18:00:00Z', 'CIABJ', LEG1), eventDateTime: '30/10/2026' },
      { ...transport22('DEPA', 'PLN', '2026-10-30T18:00:00Z', 'CIABJ', LEG1), eventType: 'WEATHER', transportEventTypeCode: undefined },
      { ...transport22('DEPA', 'PLN', '2026-10-30T18:00:00Z', 'CIABJ', LEG1), transportEventTypeCode: 'BUNK' },
      transport22('DEPA', 'EST', '2026-11-01T06:00:00Z', 'CIABJ', { ...LEG1, imo: '9321484' }),
    ];
    const { events, issues } = parseDcsaEvents(bad);
    expect(events).toHaveLength(1);
    expect(events[0].vesselImo).toBe('9321484'); // kept as sent; flagged, and never proposed
    expect(issues).toEqual([
      '1 item(s) ignored: not an event.',
      '1 event(s) ignored: event type not recognised.',
      '1 event(s) ignored: event code missing or not recognised.',
      '1 event(s) ignored: classifier is not PLN, EST or ACT.',
      '1 event(s) ignored: date and time missing or unreadable.',
      'The carrier gives IMO 9321484, which fails the IMO check digit; it is not used.',
    ]);
  });

  it('rejects a payload that is not a list of events', () => {
    expect(parseDcsaEvents({ message: 'hello' })).toEqual({ events: [], issues: ['The carrier response is not a list of DCSA events.'] });
    expect(parseDcsaEvents('nope').events).toEqual([]);
  });

  it('keeps the carrier local day of an event', () => {
    expect(eventDay('2026-12-04T03:00:00+07:00')).toBe('2026-12-04');
    expect(eventDay('2026-02-30T00:00:00Z')).toBeNull();
    expect(eventDay(null)).toBeNull();
  });

  it('resolves port codes, aliases and names, never by fuzzy match on a code', () => {
    expect(portCode('VNSGN')).toBe('VNSGN');
    expect(portCode('VNCLI')).toBe('VNSGN');
    expect(portCode('Ho Chi Minh City')).toBe('VNSGN');
    expect(portCode('abidjan')).toBe('CIABJ');
    expect(portCode('MYTPP')).toBe('MYTPP'); // well-formed, not in the catalogue
    expect(portCode('Somewhere upriver')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

describe('summarise', () => {
  it('departed: ETD/ATD at Abidjan, latest-issued ETA at Ho Chi Minh City, vessel of the leg under way', () => {
    const s = summarise(parsed22());
    expect(s.issues).toEqual([]);
    expect(s.portOfLoading).toBe('CIABJ');
    expect(s.portOfDischarge).toBe('VNSGN');
    expect(s.transhipmentPorts).toEqual(['SGSIN']);
    expect(s.containerNumbers).toEqual(['CMAU1234564']);
    expect(s.vessel.name).toMatchObject({ value: 'ATLANTIC CASHEW', event: { index: 5 } });
    expect(s.vessel.imo).toMatchObject({ value: '9321483', event: { index: 5 } });
    expect(s.voyage).toMatchObject({ value: '2611E', event: { index: 5 } });
    expect(s.etd).toMatchObject({ value: '2026-11-01T06:00:00+00:00', event: { index: 3, classifier: 'EST' } });
    expect(s.atd).toMatchObject({ value: '2026-11-01T04:30:00+00:00', event: { index: 5 } });
    expect(s.eta).toMatchObject({ value: '2026-12-04T16:00:00+07:00', event: { index: 12, classifier: 'EST' } });
    expect(s.ata).toBeNull();
    expect(s.gatedInAt?.event.index).toBe(1);
    expect(s.loadedAt?.event.index).toBe(4);
    expect(s.dischargedAt).toBeNull();
    expect(s.lastMilestone?.index).toBe(5);
  });

  it('arrived after transhipment: vessel of the second leg, missing IMO stays missing', () => {
    const s = summarise(parseDcsaEvents(VOYAGE_HL).events, { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN' });
    expect(s.issues).toEqual([]);
    expect(s.vessel.name).toMatchObject({ value: 'MEKONG TRADER', event: { index: 4 } });
    expect(s.vessel.imo).toBeNull();
    expect(s.voyage?.value).toBe('2647N');
    expect(s.atd?.event.index).toBe(1);
    expect(s.eta?.event.index).toBe(5);
    expect(s.ata).toMatchObject({ value: '2026-12-03T21:10:00+07:00', event: { index: 6 } });
    expect(s.dischargedAt?.event.index).toBe(7);
    expect(s.lastMilestone?.index).toBe(7);
    expect(s.transhipmentPorts).toEqual(['SGSIN']);
  });

  it('before anything actual: the vessel of the best estimate for the departure from the port of loading', () => {
    const planned = parsed22().filter((e) => e.classifier !== 'ACT');
    const s = summarise(planned);
    expect(s.vessel.name?.value).toBe('ATLANTIC CASHEW');
    expect(s.vessel.name?.event.index).toBe(3);
    expect(s.atd).toBeNull();
    expect(s.lastMilestone).toBeNull();
  });

  it('a later estimate on another vessel (vessel swap) replaces the planned vessel', () => {
    const swapped: Leg = { imo: '9506291', name: 'GULF OF GUINEA', exportVoyage: '2613E', importVoyage: '2612W' };
    const raw = [transport22('DEPA', 'PLN', '2026-10-30T18:00:00Z', 'CIABJ', LEG1, '2026-10-01T00:00:00Z'), transport22('DEPA', 'EST', '2026-11-03T18:00:00Z', 'CIABJ', swapped, '2026-10-26T00:00:00Z')];
    const s = summarise(parseDcsaEvents(raw).events);
    expect(s.vessel.name?.value).toBe('GULF OF GUINEA');
    expect(s.voyage?.value).toBe('2613E');
    expect(s.etd?.value).toBe('2026-11-03T18:00:00Z');
  });

  it('PLN is used for the ETA only when no EST exists', () => {
    const noEst = parsed22().filter((e) => !(e.kind === 'ARRI' && e.classifier === 'EST' && e.locode === 'VNSGN'));
    expect(summarise(noEst).eta).toMatchObject({ value: '2026-12-02T10:00:00+07:00', event: { classifier: 'PLN', index: 11 } });
  });

  it("matches the shipment's ports by name or alias", () => {
    for (const pod of ['VNSGN', 'VNCLI', 'Ho Chi Minh City']) {
      const s = summarise(parsed22(), { portOfLoading: 'Abidjan', portOfDischarge: pod });
      expect(s.portOfDischarge).toBe('VNSGN');
      expect(s.eta?.event.index).toBe(12);
      expect(s.issues).toEqual([]);
    }
  });

  it('gives no dates for a shipment port the carrier does not call, and says so', () => {
    const s = summarise(parsed22(), { portOfDischarge: 'INTUT' });
    expect(s.portOfDischarge).toBeNull();
    expect(s.eta).toBeNull();
    expect(s.ata).toBeNull();
    expect(s.transhipmentPorts).toEqual(['SGSIN']);
    expect(s.issues).toEqual(["The shipment's port of discharge INTUT does not appear in the carrier's events (carrier: VNSGN); no dates are given for it."]);
  });

  it('falls back to the carrier port when the shipment port is free text it cannot read', () => {
    const s = summarise(parsed22(), { portOfDischarge: 'Somewhere upriver' });
    expect(s.portOfDischarge).toBe('VNSGN');
    expect(s.issues[0]).toContain('is not a recognised port');
  });

  it('flags containers of one booking loaded on different vessels', () => {
    const raw = [
      equipment22('LOAD', 'ACT', '2026-10-31T22:40:00Z', 'CIABJ', LEG1, 'CMAU1234564'),
      equipment22('LOAD', 'ACT', '2026-11-07T10:00:00Z', 'CIABJ', LEG2, 'TCLU7654320'),
    ];
    const s = summarise(parseDcsaEvents(raw).events);
    expect(s.containerNumbers).toEqual(['CMAU1234564', 'TCLU7654320']);
    expect(s.loadedAt?.event.containerNumber).toBe('TCLU7654320');
    expect(s.issues).toEqual(['Containers were loaded at CIABJ on 2 different vessels; the vessel shown is the latest.']);
  });

  it('an empty list gives an empty summary', () => {
    const s = summarise([]);
    expect(s.vessel).toEqual({ name: null, imo: null });
    expect(s.etd).toBeNull();
    expect(s.issues).toEqual(['No event names a vessel.']);
  });
});

// ---------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------

function shipment(values: Partial<Shipment> = {}): Shipment {
  return blankRow('shipments', {
    shipment_id: 'SH-T1',
    deal_id: 'DL-T1',
    shipment_status: 'departed',
    port_of_loading: 'CIABJ',
    port_of_discharge: 'VNSGN',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    record_version: 1,
    archived: false,
    ...values,
  });
}

const fieldsOf = (ps: TrackingProposal[]) => ps.map((p) => p.field);
const departedSummary = (opts = {}) => summarise(parsed22(), { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN', ...opts });
const arrivedSummary = () => summarise(parseDcsaEvents(VOYAGE_HL).events, { portOfLoading: 'CIABJ', portOfDischarge: 'VNSGN' });

describe('trackingProposals', () => {
  it('fills an empty shipment, with evidence for every value', () => {
    const ps = trackingProposals(departedSummary(), shipment(), { shippingLine: CARRIER_APIS.cmacgm.shippingLine, sourceName: 'CMA CGM' });
    expect(fieldsOf(ps)).toEqual(['vessel_name', 'vessel_imo', 'voyage_number', 'actual_departure', 'estimated_arrival', 'shipping_line']);
    const get = (f: string) => ps.find((p) => p.field === f)!;
    expect(get('vessel_name')).toMatchObject({ current: null, proposed: 'ATLANTIC CASHEW', conflict: false });
    expect(get('vessel_imo').proposed).toBe('9321483');
    expect(get('voyage_number').proposed).toBe('2611E');
    expect(get('actual_departure')).toMatchObject({
      proposed: '2026-11-01',
      evidence: { time: '2026-11-01T04:30:00+00:00', classifier: 'ACT', kind: 'DEPA', locode: 'CIABJ', locationName: 'Abidjan Vridi Terminal', eventIndex: 5 },
    });
    expect(get('actual_departure').evidence.text).toBe('ACT DEPA 2026-11-01T04:30:00+00:00 at CIABJ (Abidjan Vridi Terminal)');
    expect(get('estimated_arrival')).toMatchObject({ proposed: '2026-12-04', conflict: false, evidence: { classifier: 'EST', locode: 'VNSGN', eventIndex: 12 } });
    expect(get('shipping_line')).toMatchObject({ proposed: 'CMA CGM', evidence: { text: 'Events returned by the CMA CGM Track & Trace API', time: null } });
    expect(ps.every((p) => p.proposed !== null && p.proposed !== '')).toBe(true);
  });

  it('proposes nothing when the shipment already says the same (case, spacing, MV prefix, IMO prefix)', () => {
    const s = shipment({
      vessel_name: 'MV Atlantic  Cashew',
      vessel_imo: 'IMO 9321483',
      voyage_number: '2611 e',
      actual_departure: '2026-11-01',
      estimated_arrival: '2026-12-04',
      shipping_line: 'CMA-CGM',
    });
    expect(trackingProposals(departedSummary(), s, { shippingLine: 'CMA CGM' })).toEqual([]);
  });

  it('a revised ETA is a proposal, not a conflict', () => {
    const ps = trackingProposals(departedSummary(), shipment({ estimated_arrival: '2026-12-02' }));
    expect(ps.find((p) => p.field === 'estimated_arrival')).toMatchObject({ current: '2026-12-02', proposed: '2026-12-04', conflict: false, note: null });
  });

  it('never proposes an empty value over a known one', () => {
    // The shipment's port of discharge is not called by the carrier: no ETA, so nothing replaces the recorded one.
    const s = departedSummary({ portOfDischarge: 'INTUT' });
    const ps = trackingProposals(s, shipment({ port_of_discharge: 'INTUT', estimated_arrival: '2026-12-01' }));
    expect(fieldsOf(ps)).not.toContain('estimated_arrival');
    // The second leg has no IMO: the recorded IMO is kept (no proposal), and the vessel change is flagged.
    const arrived = trackingProposals(arrivedSummary(), shipment({ vessel_name: 'ATLANTIC CASHEW', vessel_imo: '9321483' }));
    expect(fieldsOf(arrived)).not.toContain('vessel_imo');
  });

  it('a vessel change after transhipment is a conflict, with the stale IMO pointed out', () => {
    const ps = trackingProposals(arrivedSummary(), shipment({ vessel_name: 'ATLANTIC CASHEW', vessel_imo: '9321483', voyage_number: '2611E' }));
    const vessel = ps.find((p) => p.field === 'vessel_name')!;
    expect(vessel).toMatchObject({ current: 'ATLANTIC CASHEW', proposed: 'MEKONG TRADER', conflict: true });
    expect(vessel.note).toBe(
      'The cargo may have changed vessel at transhipment (SGSIN). The carrier gives no valid IMO for this vessel: the recorded IMO 9321483 belongs to the previous vessel; check it.',
    );
    expect(ps.find((p) => p.field === 'voyage_number')).toMatchObject({ current: '2611E', proposed: '2647N', conflict: true });
  });

  it('an IMO failing the check digit is never proposed', () => {
    const raw = [transport22('DEPA', 'ACT', '2026-11-01T04:30:00Z', 'CIABJ', { ...LEG1, imo: '9321484' })];
    const ps = trackingProposals(summarise(parseDcsaEvents(raw).events), shipment());
    expect(fieldsOf(ps)).toContain('vessel_name');
    expect(fieldsOf(ps)).not.toContain('vessel_imo');
  });

  it('estimates are not proposed once the actual is known; a different recorded actual is a conflict', () => {
    const ps = trackingProposals(arrivedSummary(), shipment({ estimated_arrival: '2026-12-01', actual_arrival: '2026-12-02', estimated_departure: '2026-10-29' }));
    expect(fieldsOf(ps)).not.toContain('estimated_arrival');
    expect(fieldsOf(ps)).not.toContain('estimated_departure');
    expect(ps.find((p) => p.field === 'actual_arrival')).toMatchObject({ current: '2026-12-02', proposed: '2026-12-03', conflict: true });
  });

  it('an ETD is proposed before departure; a planned-only ETA carries a note', () => {
    const planned = parsed22().filter((e) => e.classifier !== 'ACT' && !(e.kind === 'ARRI' && e.classifier === 'EST'));
    const ps = trackingProposals(summarise(planned), shipment({ shipment_status: 'awaiting_departure' }));
    expect(ps.find((p) => p.field === 'estimated_departure')).toMatchObject({ proposed: '2026-11-01', evidence: { classifier: 'EST' } });
    expect(ps.find((p) => p.field === 'estimated_arrival')).toMatchObject({
      proposed: '2026-12-02',
      note: 'Planned date from the schedule: the carrier has not issued an estimate yet.',
    });
  });

  it('shipping line names are compared loosely ("Maersk Line" = "Maersk"), a different line is a conflict', () => {
    const s: TrackingSummary = summarise([]);
    expect(trackingProposals(s, shipment({ shipping_line: 'Maersk Line' }), { shippingLine: 'Maersk' })).toEqual([]);
    expect(trackingProposals(s, shipment({ shipping_line: 'MSC' }), { shippingLine: 'Maersk' })[0]).toMatchObject({ field: 'shipping_line', conflict: true });
  });
});

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

const HL_CREDS = { clientId: 'hl-client-id-0001', clientSecret: 'hl-SECRET-value-9999' };
const CMA_CREDS = { apiKey: 'cma-KEY-value-7777' };
const MAERSK_CREDS = { consumerKey: 'mk-consumer-key-5555', clientSecret: 'mk-SECRET-value-3333' };
const SECRETS = [HL_CREDS.clientSecret, CMA_CREDS.apiKey, MAERSK_CREDS.clientSecret, 'tok-ACCESS-1234'];

type Call = { url: string; init: RequestInit };
function mockFetch(...responses: (() => Response)[]) {
  const calls: Call[] = [];
  let i = 0;
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const make = responses[Math.min(i++, responses.length - 1)];
    return make();
  });
  return { fn, calls };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const status = (code: number, headers: Record<string, string> = {}) => () => new Response(code === 204 ? null : '', { status: code, headers });
const headersOf = (c: Call) => c.init.headers as Record<string, string>;

async function failure(p: Promise<unknown>): Promise<CarrierTrackingError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(CarrierTrackingError);
    return e as CarrierTrackingError;
  }
  throw new Error('expected a CarrierTrackingError');
}

describe('fetchCarrierEvents', () => {
  const consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
  beforeEach(() => {
    clearAllCarrierCredentials();
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) consoleSpies.push(vi.spyOn(console, m).mockImplementation(() => {}));
  });
  afterEach(() => {
    for (const s of consoleSpies) {
      expect(s).not.toHaveBeenCalled(); // nothing is ever logged
      s.mockRestore();
    }
    consoleSpies.length = 0;
  });

  it('Hapag-Lloyd: documented URL and X-IBM headers; events parsed', async () => {
    const { fn, calls } = mockFetch(json(VOYAGE_HL));
    const r = await fetchCarrierEvents('hapag', { containerNumber: 'hlxu 123456-1' }, HL_CREDS, fn);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.hlag.com/hlag/external/v2/events/?equipmentReference=HLXU1234561');
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].init.credentials).toBe('omit');
    expect(headersOf(calls[0])).toEqual({ Accept: 'application/json', 'X-IBM-Client-Id': HL_CREDS.clientId, 'X-IBM-Client-Secret': HL_CREDS.clientSecret });
    expect(r.carrier).toBe('hapag');
    expect(r.events).toHaveLength(8);
    expect(r.issues).toEqual([]);
    expect(r.requestUrl).not.toContain(HL_CREDS.clientSecret);
  });

  it('CMA CGM: keyId header, limit=500, B/L and booking parameter names', async () => {
    const { fn, calls } = mockFetch(json(VOYAGE_22));
    await fetchCarrierEvents('cmacgm', { blNumber: ' cmduabj0123456 ', bookingNumber: 'ABJ0123456' }, CMA_CREDS, fn);
    const url = new URL(calls[0].url);
    expect(`${url.origin}${url.pathname}`).toBe('https://apis.cma-cgm.net/operation/trackandtrace/v1/events');
    expect(Object.fromEntries(url.searchParams)).toEqual({ transportDocumentReference: 'CMDUABJ0123456', carrierBookingReference: 'ABJ0123456', limit: '500' });
    expect(headersOf(calls[0])).toEqual({ Accept: 'application/json', keyId: CMA_CREDS.apiKey });
  });

  it('Maersk: client-credentials token first, then bearer + Consumer-Key; the token is reused in the session', async () => {
    const { fn, calls } = mockFetch(json({ access_token: 'tok-ACCESS-1234', token_type: 'Bearer', expires_in: 7199 }), json(VOYAGE_22), json(VOYAGE_22));
    const now = () => Date.parse('2026-12-02T08:00:00Z');
    await fetchCarrierEvents('maersk', { containerNumber: 'CMAU1234564' }, MAERSK_CREDS, fn, { now });
    await fetchCarrierEvents('maersk', { bookingNumber: '262000001' }, MAERSK_CREDS, fn, { now });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.maersk.com/customer-identity/oauth/v2/access_token',
      'https://api.maersk.com/track-and-trace-private/events?equipmentReference=CMAU1234564',
      'https://api.maersk.com/track-and-trace-private/events?carrierBookingReference=262000001',
    ]);
    expect(calls[0].init.method).toBe('POST');
    expect(headersOf(calls[0])).toMatchObject({ 'Content-Type': 'application/x-www-form-urlencoded', 'Consumer-Key': MAERSK_CREDS.consumerKey, 'Cache-Control': 'no-cache' });
    expect(Object.fromEntries(new URLSearchParams(calls[0].init.body as string))).toEqual({
      grant_type: 'client_credentials',
      client_id: MAERSK_CREDS.consumerKey,
      client_secret: MAERSK_CREDS.clientSecret,
    });
    expect(headersOf(calls[1])).toEqual({ Accept: 'application/json', 'Consumer-Key': MAERSK_CREDS.consumerKey, Authorization: 'Bearer tok-ACCESS-1234' });
    // Changing the credentials drops the cached token.
    setCarrierCredentials('maersk', MAERSK_CREDS);
    expect(getCachedCarrierToken('maersk', MAERSK_CREDS.consumerKey, now())).toBeNull();
  });

  it.each([
    [401, 'auth_refused'],
    [403, 'auth_refused'],
    [404, 'not_found'],
    [204, 'not_found'],
    [500, 'server_error'],
    [503, 'server_error'],
    [418, 'unexpected_payload'],
  ] as const)('HTTP %i → %s', async (code, expected) => {
    const { fn } = mockFetch(status(code));
    const err = await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, HL_CREDS, fn));
    expect(err.code).toBe(expected);
    expect(err.status).toBe(code);
    expect(err.carrier).toBe('hapag');
  });

  it('429 → rate_limited with Retry-After', async () => {
    const { fn } = mockFetch(status(429, { 'Retry-After': '30' }));
    const err = await failure(fetchCarrierEvents('cmacgm', { containerNumber: 'CMAU1234564' }, CMA_CREDS, fn));
    expect(err).toMatchObject({ code: 'rate_limited', status: 429, retryAfterSeconds: 30 });
  });

  it('400 → bad_request, keeping only the DCSA reason code, never the body text', async () => {
    const body = { httpMethod: 'GET', errors: [{ reason: 'invalidQuery', message: `echo ${HL_CREDS.clientSecret}` }], statusCode: 400 };
    const { fn } = mockFetch(json(body, 400));
    const err = await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, HL_CREDS, fn));
    expect(err.code).toBe('bad_request');
    expect(err.message).toBe('Hapag-Lloyd rejected the request (HTTP 400: invalidQuery).');
  });

  it('a fetch failure (offline or CORS) → network, without the underlying message', async () => {
    const fn = vi.fn(async () => {
      throw new TypeError(`Failed to fetch: header value ${HL_CREDS.clientSecret}`);
    });
    const err = await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, HL_CREDS, fn));
    expect(err.code).toBe('network');
    expect(err.message).not.toContain(HL_CREDS.clientSecret);
  });

  it('unexpected payloads: not JSON, not a list, nothing readable; an empty list is not found', async () => {
    const html = () => new Response('<html>Maintenance</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    for (const [make, code] of [
      [html, 'unexpected_payload'],
      [json({ result: 'ok' }), 'unexpected_payload'],
      [json([{ foo: 1 }, 2]), 'unexpected_payload'],
      [json([]), 'not_found'],
    ] as const) {
      const { fn } = mockFetch(make);
      expect((await failure(fetchCarrierEvents('cmacgm', { containerNumber: 'CMAU1234564' }, CMA_CREDS, fn))).code).toBe(code);
    }
  });

  it('a full page is flagged as possibly cut', async () => {
    const page = Array.from({ length: 100 }, (_, i) => transport22('ARRI', 'EST', `2026-12-04T16:${String(i % 60).padStart(2, '0')}:00+07:00`, 'VNSGN', LEG2));
    const { fn } = mockFetch(json(page));
    const r = await fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, HL_CREDS, fn);
    expect(r.issues).toEqual(['Hapag-Lloyd returned 100 events, its page size: later events may be missing.']);
  });

  it('checks references and credentials before sending anything', async () => {
    const { fn } = mockFetch(json(VOYAGE_22));
    expect((await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234562' }, HL_CREDS, fn))).code).toBe('invalid_reference');
    expect((await failure(fetchCarrierEvents('hapag', { blNumber: 'HL/12?x' }, HL_CREDS, fn))).code).toBe('invalid_reference');
    expect((await failure(fetchCarrierEvents('hapag', { containerNumber: '  ' }, HL_CREDS, fn))).code).toBe('missing_reference');
    expect((await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, { clientId: 'x' }, fn))).code).toBe('missing_credentials');
    expect((await failure(fetchCarrierEvents('hapag', { containerNumber: 'HLXU1234561' }, { clientId: 'x', clientSecret: 'a b\r\nX-Evil: 1' }, fn))).code).toBe('missing_credentials');
    expect((await failure(fetchCarrierEvents('maersk', { containerNumber: 'CMAU1234564' }, { consumerKey: 'k' }, fn))).code).toBe('missing_credentials');
    expect(fn).not.toHaveBeenCalled();
  });

  it('Maersk: a refused token → auth_refused; 404 explains the customer-code rule; a token answer without token → unexpected_payload', async () => {
    let m = mockFetch(json({ error: 'invalid_client' }, 401));
    expect((await failure(fetchCarrierEvents('maersk', { containerNumber: 'CMAU1234564' }, MAERSK_CREDS, m.fn))).code).toBe('auth_refused');
    expect(m.calls).toHaveLength(1);

    m = mockFetch(json({ access_token: 'tok-ACCESS-1234', expires_in: 7199 }), status(404));
    const nf = await failure(fetchCarrierEvents('maersk', { containerNumber: 'CMAU1234564' }, MAERSK_CREDS, m.fn));
    expect(nf.code).toBe('not_found');
    expect(nf.message).toContain('customer code is a party');

    clearAllCarrierCredentials();
    m = mockFetch(json({ token_type: 'Bearer' }));
    expect((await failure(fetchCarrierEvents('maersk', { containerNumber: 'CMAU1234564' }, MAERSK_CREDS, m.fn))).code).toBe('unexpected_payload');
  });

  it('no error ever carries a credential', async () => {
    const cases: [CarrierKey, Record<string, string>, () => Response][] = [
      ['hapag', HL_CREDS, status(401)],
      ['hapag', HL_CREDS, json({ errors: [{ reason: HL_CREDS.clientSecret, message: HL_CREDS.clientSecret }] }, 400)],
      ['cmacgm', CMA_CREDS, status(429)],
      ['cmacgm', CMA_CREDS, () => new Response(`not json ${CMA_CREDS.apiKey}`, { status: 200 })],
      ['maersk', MAERSK_CREDS, json({ error: MAERSK_CREDS.clientSecret }, 401)],
    ];
    for (const [key, creds, make] of cases) {
      clearAllCarrierCredentials();
      const { fn } = mockFetch(make);
      const err = await failure(fetchCarrierEvents(key, { containerNumber: 'CMAU1234564' }, creds, fn));
      const dump = `${err.message} ${JSON.stringify(err)} ${String(err)}`;
      for (const s of SECRETS) expect(dump).not.toContain(s);
    }
  });
});

// ---------------------------------------------------------------------------
// Session and links
// ---------------------------------------------------------------------------

describe('carrier session (memory only)', () => {
  beforeEach(() => clearAllCarrierCredentials());

  it('stores, masks and forgets credentials; a new value drops the cached token', () => {
    setCarrierCredentials('hapag', { clientId: ' id-1234 ', clientSecret: 'secret-5678' });
    expect(hasCarrierCredentials('hapag')).toBe(true);
    expect(getCarrierCredentials('hapag')).toEqual({ clientId: 'id-1234', clientSecret: 'secret-5678' });
    expect(maskedCarrierCredential('hapag')).toBe('••••1234');
    expect(carrierSessionSnapshot()).toEqual({ carriers: ['hapag'], masked: { hapag: '••••1234' } });
    setCachedCarrierToken('hapag', 'id-1234', 'tok', Date.parse('2026-12-02T10:00:00Z'));
    expect(getCachedCarrierToken('hapag', 'id-1234', Date.parse('2026-12-02T09:00:00Z'))).toBe('tok');
    expect(getCachedCarrierToken('hapag', 'id-1234', Date.parse('2026-12-02T10:00:01Z'))).toBeNull();
    expect(getCachedCarrierToken('hapag', 'other-id', Date.parse('2026-12-02T09:00:00Z'))).toBeNull();
    setCarrierCredentials('hapag', { clientId: '', clientSecret: '' });
    expect(hasCarrierCredentials('hapag')).toBe(false);
    expect(getCachedCarrierToken('hapag', 'id-1234', Date.parse('2026-12-02T09:00:00Z'))).toBeNull();
  });
});

describe('carrierTrackingLink', () => {
  it('Maersk: number pre-filled only when it passes the check digit', () => {
    expect(carrierTrackingLink('maersk', 'cmau 123456 4')).toBe('https://www.maersk.com/tracking/CMAU1234564');
    expect(carrierTrackingLink('maersk', 'CMAU1234565')).toBe('https://www.maersk.com/tracking/');
    expect(carrierTrackingLink('maersk', null)).toBe('https://www.maersk.com/tracking/');
  });

  it('other carriers: their tracking page without pre-fill; unknown carrier: null', () => {
    expect(carrierTrackingLink('hapag', 'HLXU1234561')).toBe('https://www.hapag-lloyd.com/en/online-business/track/track-by-container-solution.html');
    expect(carrierTrackingLink('cmacgm', 'CMAU1234564')).toBe('https://www.cma-cgm.com/ebusiness/tracking');
    expect(carrierTrackingLink('msc', 'CMAU1234564')).toBe('https://www.msc.com/en/track-a-shipment');
    expect(carrierTrackingLink('one', 'CMAU1234564')).toBeNull();
  });
});
