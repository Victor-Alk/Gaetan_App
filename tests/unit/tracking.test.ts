import { describe, expect, it } from 'vitest';
import { addDays } from '@/lib/dates';
import { buildDemoDb } from '@/lib/demo/seed';
import { blankRow } from '@/lib/domain/fields';
import type { Shipment, TrackingEvent } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { readSettings } from '@/lib/settings';
import { estimatePosition, etaHistory, freeTimeStatus } from '@/lib/tracking/estimate';
import { marineTrafficUrl, normaliseImo, normaliseMmsi, safeExternalUrl, validContainerNumber, vesselFinderEmbedUrl, vesselFinderUrl } from '@/lib/tracking/links';
import { PORTS } from '@/lib/tracking/ports';
import { haversineNm, pointAtDistance, routeForPorts, seaRoute, splitRoute } from '@/lib/tracking/searoute';
import { planTrackingUpdate } from '@/lib/tracking/updates';
import { trackedVoyages } from '@/lib/tracking/voyages';

const TODAY = '2026-12-01';

function shipment(values: Partial<Shipment>): Shipment {
  return blankRow('shipments', {
    shipment_id: 'SH-T1',
    deal_id: 'DL-T1',
    shipment_status: 'awaiting_loading',
    port_of_loading: 'CIABJ',
    port_of_discharge: 'VNSGN',
    created_at: `${TODAY}T00:00:00Z`,
    updated_at: `${TODAY}T00:00:00Z`,
    record_version: 1,
    archived: false,
    ...values,
  });
}

function etaEvent(id: string, reported: string, eta: string, created = `${reported}T09:00:00Z`): TrackingEvent {
  return blankRow('trackingEvents', {
    event_id: id,
    shipment_id: 'SH-T1',
    deal_id: 'DL-T1',
    event_type: 'eta_update',
    event_date: reported,
    value: eta,
    source: 'email',
    created_at: created,
    updated_at: created,
    record_version: 1,
    archived: false,
  });
}

const names = (r: ReturnType<typeof seaRoute>) => (r ? r.passages.map((p) => p.en) : []);

describe('sea routes', () => {
  it.each([
    ['CIABJ', 'VNSGN'],
    ['CIABJ', 'INTUT'],
    ['CIABJ', 'NLRTM'],
    ['CIABJ', 'DEHAM'],
    ['CISPY', 'INCOK'],
  ])('%s → %s has a finite route', (a, b) => {
    const r = seaRoute(a, b);
    expect(r).not.toBeNull();
    expect(Number.isFinite(r!.distanceNm)).toBe(true);
    expect(r!.distanceNm).toBeGreaterThan(0);
    expect(r!.points[0]).toEqual([r!.from.lon, r!.from.lat]);
    expect(r!.points[r!.points.length - 1]).toEqual([r!.to.lon, r!.to.lat]);
    expect(r!.cumulativeNm).toHaveLength(r!.points.length);
  });

  it('Abidjan → Ho Chi Minh City goes round the Cape of Good Hope, not through Suez', () => {
    const r = seaRoute('CIABJ', 'VNSGN')!;
    expect(names(r)).toContain('Cape of Good Hope');
    expect(names(r)).toContain('Strait of Malacca');
    expect(names(r)).not.toContain('Suez Canal');
    // Published figures: Abidjan → Cape ≈ 2,700 nm, Cape Agulhas → north of Sumatra ≈ 4,900 nm
    // (great circle), Malacca + Singapore ≈ 650 nm, Singapore → Ho Chi Minh City ≈ 650 nm, so the
    // Cape route is about 9,000 nm. (The brief suggested 10,000–13,500 nm; that range is longer
    // than the geography allows for this route, see the report.)
    expect(r.distanceNm).toBeGreaterThan(8500);
    expect(r.distanceNm).toBeLessThan(10000);
  });

  it('Abidjan → Rotterdam goes up the Atlantic coast and through the Channel', () => {
    const r = seaRoute('CIABJ', 'NLRTM')!;
    expect(r.distanceNm).toBeGreaterThan(3800);
    expect(r.distanceNm).toBeLessThan(4800);
    expect(names(r)).toEqual(expect.arrayContaining(['English Channel', 'Strait of Dover']));
    expect(names(r)).not.toContain('Strait of Gibraltar');
  });

  it('Tuticorin is reached on the east side of the tip of India (Gulf of Mannar)', () => {
    const r = seaRoute('CIABJ', 'INTUT')!;
    expect(r.via).toContain('Gulf of Mannar');
    expect(r.via).toContain('Off Cape Comorin');
  });

  it('routes through the transhipment port', () => {
    const r = seaRoute('CIABJ', 'VNSGN', 'SGSIN')!;
    expect(r.transhipment?.code).toBe('SGSIN');
    expect(r.transhipmentIndex).not.toBeNull();
    expect(r.points[r.transhipmentIndex!]).toEqual([r.transhipment!.lon, r.transhipment!.lat]);
    expect(r.via).toContain('Singapore');
    const direct = seaRoute('CIABJ', 'VNSGN')!;
    expect(r.distanceNm).toBeGreaterThanOrEqual(direct.distanceNm - 1);
    const viaColombo = seaRoute('CIABJ', 'INCOK', 'LKCMB')!;
    expect(viaColombo.via).toContain('Colombo');
  });

  it('prefers the Cape for West Africa ↔ Asia even when Suez would be shorter', () => {
    const r = seaRoute('SNDKR', 'AEJEA')!;
    expect(r.rule).toBe('cape_preferred');
    expect(names(r)).toContain('Cape of Good Hope');
    expect(names(r)).not.toContain('Suez Canal');
    // Not a West African port: shortest route, through Suez.
    expect(names(seaRoute('NLRTM', 'SGSIN'))).toContain('Suez Canal');
  });

  it('every catalogue port can be reached from Abidjan', () => {
    for (const p of PORTS) {
      if (p.code === 'CIABJ') continue;
      expect(seaRoute('CIABJ', p.code), p.code).not.toBeNull();
    }
  });

  it('accepts port names as well as codes, and reports unknown ports', () => {
    expect(seaRoute('Abidjan', 'Ho Chi Minh')?.to.code).toBe('VNSGN');
    expect(seaRoute('CIABJ', 'Atlantis')).toBeNull();
    expect(routeForPorts('CIABJ', 'Atlantis').issue).toBe('pod_unknown');
    expect(routeForPorts(null, 'VNSGN').issue).toBe('pol_missing');
    const ts = routeForPorts('CIABJ', 'VNSGN', 'Nowhere');
    expect(ts.route).not.toBeNull();
    expect(ts.transhipmentUnknown).toBe(true);
  });

  it('splits a route at the vessel position without gaps', () => {
    const r = seaRoute('CIABJ', 'DEHAM')!;
    const { travelled, remaining, position } = splitRoute(r, 0.4);
    expect(travelled[travelled.length - 1]).toEqual(position);
    expect(remaining[0]).toEqual(position);
    const sailed = travelled.slice(1).reduce((sum, p, i) => sum + haversineNm(travelled[i], p), 0);
    expect(sailed).toBeCloseTo(0.4 * r.distanceNm, 0);
  });
});

describe('position estimate (from the schedule)', () => {
  const route = seaRoute('CIABJ', 'VNSGN')!;

  it('is at the port of loading before departure', () => {
    const e = estimatePosition(shipment({ estimated_departure: '2026-12-10', estimated_arrival: '2027-01-12' }), route, TODAY);
    expect(e.phase).toBe('not_departed');
    expect(e.progress).toBe(0);
    expect([e.lon, e.lat]).toEqual([route.from.lon, route.from.lat]);
    expect(e.basis).toBe('schedule');
  });

  it('is about halfway along the route halfway through the voyage', () => {
    const s = shipment({ shipment_status: 'in_transit', actual_departure: '2026-11-01', estimated_arrival: '2026-12-31' });
    const e = estimatePosition(s, route, TODAY); // 30 of 60 days
    expect(e.phase).toBe('at_sea');
    expect(e.progress).toBeCloseTo(0.5, 5);
    const middle = pointAtDistance(route, route.distanceNm / 2).point;
    expect(e.lon).toBeCloseTo(middle[0], 6);
    expect(e.lat).toBeCloseTo(middle[1], 6);
    expect(e.distanceRemainingNm).toBeCloseTo(route.distanceNm / 2, 3);
    expect(e.impliedSpeedKn).toBeCloseTo(route.distanceNm / (60 * 24), 6);
    expect(e.etaConsistent).toBe(true);
    expect(e.daysToEta).toBe(30);
  });

  it('is at the port of discharge after arrival', () => {
    const s = shipment({ shipment_status: 'arrived', actual_departure: '2026-10-01', actual_arrival: '2026-11-03', estimated_arrival: '2026-11-02' });
    const e = estimatePosition(s, route, TODAY);
    expect(e.phase).toBe('arrived');
    expect(e.progress).toBe(1);
    expect([e.lon, e.lat]).toEqual([route.to.lon, route.to.lat]);
  });

  it('flags an ETA that would need an implausible speed', () => {
    const fast = estimatePosition(shipment({ shipment_status: 'departed', actual_departure: '2026-11-28', estimated_arrival: '2026-12-08' }), route, TODAY);
    expect(fast.impliedSpeedKn!).toBeGreaterThan(22);
    expect(fast.etaConsistent).toBe(false);
    const slow = estimatePosition(shipment({ shipment_status: 'departed', actual_departure: '2026-11-01', estimated_arrival: '2027-03-01' }), route, TODAY);
    expect(slow.impliedSpeedKn!).toBeLessThan(6);
    expect(slow.etaConsistent).toBe(false);
  });

  it('marks a passed ETA without arrival', () => {
    const e = estimatePosition(shipment({ shipment_status: 'in_transit', actual_departure: '2026-10-20', estimated_arrival: '2026-11-25' }), route, TODAY);
    expect(e.phase).toBe('eta_passed');
    expect(e.progress).toBe(1);
    expect(e.daysToEta).toBe(-6);
  });

  it('uses the typical speed when departed without an ETA', () => {
    const e = estimatePosition(shipment({ shipment_status: 'in_transit', actual_departure: '2026-11-21' }), route, TODAY, { defaultSpeedKn: 14 });
    expect(e.method).toBe('assumed_speed');
    expect(e.distanceSailedNm).toBeCloseTo(10 * 24 * 14, 6);
    expect(e.impliedSpeedKn).toBeNull();
  });
});

describe('ETA history and slip', () => {
  it('measures the slip from the original ETA', () => {
    const s = shipment({ shipment_status: 'in_transit', actual_departure: '2026-11-19', original_eta: '2026-12-19', estimated_arrival: '2026-12-22' });
    const h = etaHistory(s, [etaEvent('TE-2', '2026-11-29', '2026-12-22'), etaEvent('TE-1', '2026-11-19', '2026-12-19')]);
    expect(h.slipDays).toBe(3);
    expect(h.points.map((p) => [p.kind, p.eta, p.changeDays])).toEqual([
      ['original', '2026-12-19', null],
      ['update', '2026-12-22', 3],
    ]);
  });

  it('takes the first reported ETA as original when none is stored, and stops counting slip on arrival', () => {
    const s = shipment({ shipment_status: 'arrived', actual_departure: '2026-10-01', estimated_arrival: '2026-11-05', actual_arrival: '2026-11-06' });
    const h = etaHistory(s, [etaEvent('TE-1', '2026-10-01', '2026-11-01'), etaEvent('TE-2', '2026-10-20', '2026-11-05')]);
    expect(h.originalEta).toBe('2026-11-01');
    expect(h.slipDays).toBeNull();
    expect(h.arrivalDelayDays).toBe(5);
  });

  it('ignores ETA events whose value is not a date', () => {
    const s = shipment({ estimated_arrival: '2026-12-20' });
    const bad = { ...etaEvent('TE-9', '2026-11-20', 'next week') };
    expect(etaHistory(s, [bad]).points).toHaveLength(0);
  });
});

describe('free time at destination', () => {
  it('counts down from the arrival date', () => {
    const f = freeTimeStatus(shipment({ shipment_status: 'arrived', actual_arrival: '2026-11-27', free_time_days: 7 }), TODAY);
    expect(f.endDate).toBe('2026-12-04');
    expect(f.daysRemaining).toBe(3);
    expect(f.state).toBe('ending_soon');
    expect(freeTimeStatus(shipment({ shipment_status: 'arrived', actual_arrival: '2026-11-27', free_time_days: 14 }), TODAY).state).toBe('running');
  });

  it('reports days beyond free time without inventing a cost', () => {
    const f = freeTimeStatus(shipment({ shipment_status: 'arrived', actual_arrival: '2026-11-10', free_time_days: 10 }), TODAY);
    expect(f.state).toBe('over');
    expect(f.daysOver).toBe(11);
    expect(Object.keys(f)).not.toContain('cost');
  });

  it('projects from the ETA before arrival, and stops once delivered', () => {
    const p = freeTimeStatus(shipment({ shipment_status: 'in_transit', estimated_arrival: '2026-12-20', free_time_days: 14 }), TODAY);
    expect(p.state).toBe('projected');
    expect(p.endDate).toBe(addDays('2026-12-20', 14));
    expect(freeTimeStatus(shipment({ shipment_status: 'delivered', actual_arrival: '2026-11-01', free_time_days: 7 }), TODAY).state).toBe('closed');
    expect(freeTimeStatus(shipment({ shipment_status: 'arrived', actual_arrival: '2026-11-27' }), TODAY).state).toBe('days_unknown');
  });
});

describe('external links', () => {
  it('builds vessel links only from a valid IMO', () => {
    expect(normaliseImo('IMO 9506291')).toBe('9506291');
    expect(vesselFinderUrl('9506291')).toBe('https://www.vesselfinder.com/vessels/details/9506291');
    expect(marineTrafficUrl('IMO9506291')).toBe('https://www.marinetraffic.com/en/ais/details/ships/imo:9506291');
    for (const bad of ['9506292', '950629', '95062911', 'abc', '', null, '9506291/../x']) {
      expect(vesselFinderUrl(bad)).toBeNull();
      expect(marineTrafficUrl(bad)).toBeNull();
    }
  });

  it('accepts only plausible ship MMSIs', () => {
    expect(normaliseMmsi('563 012 345')).toBe('563012345');
    expect(normaliseMmsi('123456789')).toBeNull(); // ship MMSIs start with 2–7
    expect(normaliseMmsi('56301234')).toBeNull();
    expect(normaliseMmsi('5630123456')).toBeNull();
  });

  it('builds the VesselFinder embed URL only from validated identifiers', () => {
    const url = vesselFinderEmbedUrl({ imo: '9506291', embeddingPage: 'https://example.test/tracking/' })!;
    expect(url.startsWith('https://www.vesselfinder.com/aismap?')).toBe(true);
    expect(url).toContain('&imo=9506291&');
    expect(url).not.toContain('mmsi=');
    expect(url).toContain('ra=https%3A%2F%2Fexample.test%2Ftracking%2F');
    expect(vesselFinderEmbedUrl({ mmsi: '563012345' })).toContain('&mmsi=563012345&');
    expect(vesselFinderEmbedUrl({ imo: '9506291";alert(1);//' })).toBeNull();
    expect(vesselFinderEmbedUrl({ mmsi: '<script>' })).toBeNull();
    expect(vesselFinderEmbedUrl({})).toBeNull();
    expect(vesselFinderEmbedUrl({ imo: '9506291', height: 99999, zoom: 40 })).toMatch(/zoom=18&.*height=800&/);
    expect(vesselFinderEmbedUrl({ imo: '9506291', height: 100 })).toContain('height=400&'); // VesselFinder minimum
  });

  it('checks container numbers and user links', () => {
    expect(validContainerNumber('MSKU 907032-3')).toBe('MSKU9070323');
    expect(validContainerNumber('MSKU9070324')).toBeNull();
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('https://example.com/track?b=1')).toBe('https://example.com/track?b=1');
  });
});

describe('tracking updates', () => {
  it('an ETA update keeps the first ETA as original', () => {
    const s = shipment({ shipment_status: 'in_transit', estimated_arrival: '2026-12-19' });
    const { event, patch } = planTrackingUpdate(s, s.estimated_arrival, { type: 'eta_update', date: TODAY, value: '2026-12-22', latitude: null, longitude: null, notes: null }, TODAY);
    expect(patch).toMatchObject({ estimated_arrival: '2026-12-22', original_eta: '2026-12-19', last_update: TODAY });
    expect(event).toMatchObject({ event_type: 'eta_update', value: '2026-12-22', location: 'VNSGN', source: 'manual' });
    const again = planTrackingUpdate({ ...s, original_eta: '2026-12-15' }, '2026-12-19', { type: 'eta_update', date: TODAY, value: '2026-12-25', latitude: null, longitude: null, notes: null }, TODAY);
    expect(again.patch.original_eta).toBeUndefined();
  });

  it('departure and arrival set the dates and statuses without moving a status back', () => {
    const dep = planTrackingUpdate(shipment({ shipment_status: 'container_loaded' }), null, { type: 'departure', date: '2026-11-30', value: null, latitude: null, longitude: null, notes: null }, TODAY);
    expect(dep.patch).toMatchObject({ actual_departure: '2026-11-30', shipment_status: 'departed' });
    const late = planTrackingUpdate(shipment({ shipment_status: 'in_transit' }), null, { type: 'departure', date: '2026-11-30', value: null, latitude: null, longitude: null, notes: null }, TODAY);
    expect(late.patch.shipment_status).toBeUndefined();
    const arr = planTrackingUpdate(shipment({ shipment_status: 'in_transit' }), null, { type: 'arrival', date: TODAY, value: null, latitude: null, longitude: null, notes: null }, TODAY);
    expect(arr.patch).toMatchObject({ actual_arrival: TODAY, shipment_status: 'arrived' });
  });

  it('a transhipment fills an empty transhipment port with its code', () => {
    const { patch, event } = planTrackingUpdate(shipment({ shipment_status: 'in_transit' }), null, { type: 'transhipment', date: TODAY, value: 'Singapore', latitude: null, longitude: null, notes: null }, TODAY);
    expect(patch.transhipment_port).toBe('SGSIN');
    expect(event.location).toBe('SGSIN');
  });
});

describe('demo voyages', () => {
  it('lists departed shipments and confirmed bookings of open deals', () => {
    const db = buildDemoDb(TODAY);
    const index = buildIndex(db);
    const settings = readSettings(db.settings, TODAY);
    const voyages = trackedVoyages(index, TODAY, settings);
    const byRef = new Map(voyages.map((v) => [v.shipment.shipment_reference, v]));
    expect(voyages).toHaveLength(8);
    expect(byRef.get('DEMO-2026-0031-1')?.status).toBe('delayed'); // ETA slipped 3 days
    expect(byRef.get('DEMO-2026-0031-1')?.eta.slipDays).toBe(3);
    expect(byRef.get('DEMO-2026-0037-B')?.status).toBe('preparing'); // confirmed booking, not sailed
    expect(byRef.get('DEMO-2026-0039-1')?.freeTime.state).toBe('ending_soon');
    expect(byRef.has('DEMO-2026-0034-1')).toBe(false); // booking only requested
    expect(byRef.has('DEMO-2026-0028-1')).toBe(false); // archived deal
    for (const v of voyages) {
      expect(v.routing.route, v.shipment.shipment_reference ?? '').not.toBeNull();
      if (v.status === 'in_transit' || v.status === 'delayed') expect(v.estimate?.etaConsistent).toBe(true);
    }
  });
});
