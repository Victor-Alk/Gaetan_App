/**
 * Checks that every sea lane of the routing graph stays off land on the Natural Earth 1:110m
 * outline (the one the map draws). Lanes are sampled every 5 nm along the great circle, which
 * is how the map draws them. Port approaches are only checked beyond 60 nm from the port
 * (harbours sit in estuaries and bays that the coarse outline fills in), and the Suez Canal
 * lanes are exempt (the canal is narrower than the outline's resolution).
 */
import { geoContains } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import { describe, expect, it } from 'vitest';
import land110 from 'world-atlas/land-110m.json';
import { PORTS } from '@/lib/tracking/ports';
import { CANAL_LANES, PORT_LINKS, SEA_LANES, WAYPOINTS, haversineNm, interpolateGreatCircle, waypoint, type LonLat } from '@/lib/tracking/searoute';

const topo = land110 as unknown as Topology;
const LAND = feature(topo, topo.objects.land);

function onLand(p: LonLat): boolean {
  return geoContains(LAND, p);
}

function landHits(a: LonLat, b: LonLat, skipNearA = 0, skipNearB = 0): LonLat[] {
  const total = haversineNm(a, b);
  const steps = Math.max(2, Math.ceil(total / 5));
  const hits: LonLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const d = f * total;
    if (d < skipNearA || total - d < skipNearB) continue;
    const p = interpolateGreatCircle(a, b, f);
    if (onLand(p)) hits.push(p);
  }
  return hits;
}

const isCanal = (a: string, b: string) => CANAL_LANES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

describe('sea lanes stay at sea (1:110m outline)', () => {
  it('no waypoint is on land', () => {
    const bad = WAYPOINTS.filter((w) => onLand([w.lon, w.lat]) && w.id !== 'SUEZ_MID').map((w) => w.id);
    expect(bad).toEqual([]);
  });

  it('no lane between waypoints crosses land', () => {
    const bad: string[] = [];
    for (const [a, b] of SEA_LANES) {
      if (isCanal(a, b)) continue;
      const wa = waypoint(a)!;
      const wb = waypoint(b)!;
      const hits = landHits([wa.lon, wa.lat], [wb.lon, wb.lat]);
      if (hits.length) bad.push(`${a}–${b} (${hits.length} samples, first ${hits[0].map((x) => x.toFixed(2)).join(',')})`);
    }
    expect(bad).toEqual([]);
  });

  it('port approaches stay at sea beyond 60 nm from the port', () => {
    const bad: string[] = [];
    for (const port of PORTS) {
      for (const id of PORT_LINKS[port.code] ?? []) {
        const w = waypoint(id)!;
        const hits = landHits([port.lon, port.lat], [w.lon, w.lat], 60, 0);
        if (hits.length) bad.push(`${port.code}–${id} (${hits.length} samples, first ${hits[0].map((x) => x.toFixed(2)).join(',')})`);
      }
    }
    expect(bad).toEqual([]);
  });
});
