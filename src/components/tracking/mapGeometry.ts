/**
 * Pure geometry for the voyage map: projection fitting and the layers drawn on top of the land
 * (routes split into sailed / remaining parts, port markers with non-overlapping labels, and
 * estimated vessel positions). No React here, so it can be tested and rendered offline.
 */
import { geoGraticule10, geoNaturalEarth1, geoPath, type GeoPath, type GeoProjection } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import land110 from 'world-atlas/land-110m.json';
import { pointAtDistance, splitRoute, type LonLat } from '@/lib/tracking/searoute';
import { shortPortName, type VoyageInfo, type VoyageStatus } from '@/lib/tracking/voyages';

/**
 * Map palette, read from the theme tokens (globals.css) so the map follows the dark and light
 * themes: night-blue sea and slate land in "Nuit", pale chart blue in "Jour"; routes in the lagoon
 * accent; state colours as everywhere else.
 */
export const MAP_COLORS = {
  ocean: 'var(--color-map-sea)',
  graticule: 'var(--color-map-grid)',
  land: 'var(--color-map-land)',
  coast: 'var(--color-map-coast)',
  ink: 'var(--color-ink)',
  ink2: 'var(--color-ink-2)',
  muted: 'var(--color-muted)',
  surface: 'var(--color-surface)',
  halo: 'var(--color-map-sea)',
  accent: 'var(--color-accent)',
  ok: 'var(--color-ok)',
  wait: 'var(--color-wait)',
  alert: 'var(--color-alert)',
  na: 'var(--color-na)',
  info: 'var(--color-info)',
} as const;

/** Blue in transit, amber delayed, green arrived, grey awaiting departure. */
export const STATUS_COLOR: Record<VoyageStatus, string> = {
  preparing: MAP_COLORS.na,
  in_transit: MAP_COLORS.info,
  delayed: MAP_COLORS.wait,
  arrived: MAP_COLORS.ok,
};

const TOPO = land110 as unknown as Topology;
export const LAND = feature(TOPO, TOPO.objects.land);
export const GRATICULE = geoGraticule10();
export const SPHERE = { type: 'Sphere' } as const;

export type MapFrame = {
  width: number;
  height: number;
  projection: GeoProjection;
  path: GeoPath;
  /** Projects [lon, lat] to SVG pixels. */
  project: (p: LonLat) => [number, number] | null;
};

/** Bounding box of points, expanded to a minimum span so short voyages keep some context. */
export function fitBox(points: LonLat[], minLonSpan: number, minLatSpan: number): { lon0: number; lon1: number; lat0: number; lat1: number } {
  if (!points.length) return { lon0: -170, lon1: 170, lat0: -55, lat1: 70 };
  let lon0 = Math.min(...points.map((p) => p[0]));
  let lon1 = Math.max(...points.map((p) => p[0]));
  let lat0 = Math.min(...points.map((p) => p[1]));
  let lat1 = Math.max(...points.map((p) => p[1]));
  if (lon1 - lon0 < minLonSpan) {
    const c = (lon0 + lon1) / 2;
    lon0 = c - minLonSpan / 2;
    lon1 = c + minLonSpan / 2;
  }
  if (lat1 - lat0 < minLatSpan) {
    const c = (lat0 + lat1) / 2;
    lat0 = c - minLatSpan / 2;
    lat1 = c + minLatSpan / 2;
  }
  return { lon0: Math.max(-180, lon0), lon1: Math.min(180, lon1), lat0: Math.max(-80, lat0), lat1: Math.min(84, lat1) };
}

/** Natural Earth projection centred on the points and fitted to the drawing area. */
export function makeFrame(width: number, height: number, fitPoints: LonLat[], minSpan: [number, number] = [40, 24], padding = 28): MapFrame {
  const box = fitBox(fitPoints, minSpan[0], minSpan[1]);
  const centerLon = fitPoints.length ? (box.lon0 + box.lon1) / 2 : 10;
  const midLat = (box.lat0 + box.lat1) / 2;
  const outline: GeoJSON.MultiPoint = {
    type: 'MultiPoint',
    coordinates: [
      [box.lon0, box.lat0],
      [box.lon1, box.lat0],
      [box.lon0, box.lat1],
      [box.lon1, box.lat1],
      [centerLon, box.lat0],
      [centerLon, box.lat1],
      [box.lon0, midLat],
      [box.lon1, midLat],
    ],
  };
  const pad = Math.min(padding, width / 8, height / 8);
  const projection = geoNaturalEarth1()
    .rotate([-centerLon, 0])
    .fitExtent(
      [
        [pad, pad],
        [width - pad, height - pad],
      ],
      fitPoints.length ? outline : SPHERE,
    );
  const path = geoPath(projection);
  const project = (p: LonLat) => {
    const xy = projection(p);
    return xy ? ([xy[0], xy[1]] as [number, number]) : null;
  };
  return { width, height, projection, path, project };
}

export type FitMode = 'all' | 'selected';

/** Points the view must include: every drawable route, or only the selected one. */
export function fitPointsFor(voyages: VoyageInfo[], mode: FitMode, selectedId: string | null): LonLat[] {
  const pool = mode === 'selected' && selectedId ? voyages.filter((v) => v.shipment.shipment_id === selectedId) : voyages;
  return pool.flatMap((v) => v.routing.route?.points ?? []);
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

export type RouteLayer = { id: string; travelled: string; remaining: string; selected: boolean; dim: boolean; status: VoyageStatus };
export type PortLayer = {
  code: string;
  label: string;
  x: number;
  y: number;
  kind: 'end' | 'transhipment';
  emphasis: boolean;
  text: { x: number; y: number; anchor: 'start' | 'end' | 'middle' } | null;
};
export type ShipLayer = { id: string; x: number; y: number; angle: number; color: string; status: VoyageStatus; selected: boolean; dim: boolean };
export type MapLayers = { routes: RouteLayer[]; ports: PortLayer[]; ships: ShipLayer[] };

const LABEL_FONT = 12;
const CHAR_W = 6.7;

type Box = { x0: number; y0: number; x1: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** Screen heading (degrees, 0 = east, clockwise) of the route at the vessel's position. */
function headingAt(frame: MapFrame, v: VoyageInfo): number {
  const route = v.routing.route!;
  const d = (v.estimate?.progress ?? 0) * route.distanceNm;
  const step = Math.min(60, Math.max(5, route.distanceNm / 50));
  const ahead = d + step <= route.distanceNm;
  const a = pointAtDistance(route, ahead ? d : d - step).point;
  const b = pointAtDistance(route, ahead ? d + step : d).point;
  const pa = frame.project(a);
  const pb = frame.project(b);
  if (!pa || !pb || (pa[0] === pb[0] && pa[1] === pb[1])) return 0;
  return (Math.atan2(pb[1] - pa[1], pb[0] - pa[0]) * 180) / Math.PI;
}

export function buildLayers(frame: MapFrame, voyages: VoyageInfo[], selectedId: string | null): MapLayers {
  const drawable = voyages.filter((v) => v.routing.route && v.estimate);
  const hasSelection = !!selectedId && drawable.some((v) => v.shipment.shipment_id === selectedId);
  const order = [...drawable].sort((a, b) => Number(a.shipment.shipment_id === selectedId) - Number(b.shipment.shipment_id === selectedId));

  const routes: RouteLayer[] = order.map((v) => {
    const id = v.shipment.shipment_id;
    const split = splitRoute(v.routing.route!, v.estimate!.progress);
    const line = (coords: LonLat[]) => (coords.length > 1 ? (frame.path({ type: 'LineString', coordinates: coords }) ?? '') : '');
    return { id, travelled: line(split.travelled), remaining: line(split.remaining), selected: id === selectedId, dim: hasSelection && id !== selectedId, status: v.status };
  });

  // Ports: one marker per port; the selected voyage's ports get their labels placed first.
  const portMap = new Map<string, { code: string; label: string; lonlat: LonLat; kind: PortLayer['kind']; emphasis: boolean }>();
  for (const v of [...order].reverse()) {
    const r = v.routing.route!;
    const sel = v.shipment.shipment_id === selectedId;
    const add = (code: string, name: string, lonlat: LonLat, kind: PortLayer['kind']) => {
      const prev = portMap.get(code);
      if (!prev) portMap.set(code, { code, label: shortPortName(name), lonlat, kind, emphasis: sel || !hasSelection });
      else if (sel) prev.emphasis = true;
    };
    add(r.from.code, r.from.name, [r.from.lon, r.from.lat], 'end');
    add(r.to.code, r.to.name, [r.to.lon, r.to.lat], 'end');
    if (r.transhipment) add(r.transhipment.code, r.transhipment.name, [r.transhipment.lon, r.transhipment.lat], 'transhipment');
  }

  // Vessel markers, nudged apart when several sit on the same spot (e.g. all waiting at Abidjan).
  const ships: ShipLayer[] = [];
  const placed: [number, number][] = [];
  for (const v of order) {
    const e = v.estimate!;
    const xy = frame.project([e.lon, e.lat]);
    if (!xy) continue;
    let [x, y] = xy;
    for (let k = 0; k < 6 && placed.some(([px, py]) => Math.hypot(px - x, py - y) < 9); k++) {
      x += 7;
      y += 7;
    }
    placed.push([x, y]);
    const id = v.shipment.shipment_id;
    ships.push({ id, x, y, angle: headingAt(frame, v), color: STATUS_COLOR[v.status], status: v.status, selected: id === selectedId, dim: hasSelection && id !== selectedId });
  }

  // Labels: greedy placement, never over another label, a port, a vessel at sea or the map edge.
  const entries = [...portMap.values()]
    .sort((a, b) => Number(b.emphasis) - Number(a.emphasis))
    .map((p) => ({ p, xy: frame.project(p.lonlat) }))
    .filter((e): e is { p: (typeof e)['p']; xy: [number, number] } => !!e.xy);
  const taken: Box[] = [
    ...ships.map((s) => {
      const r = s.status === 'in_transit' || s.status === 'delayed' ? 10 : 7;
      return { x0: s.x - r, y0: s.y - r, x1: s.x + r, y1: s.y + r };
    }),
    ...entries.map(({ xy: [x, y] }) => ({ x0: x - 4, y0: y - 4, x1: x + 4, y1: y + 4 })),
  ];
  const ports: PortLayer[] = [];
  for (const { p, xy } of entries) {
    const [x, y] = xy;
    const w = p.label.length * CHAR_W;
    const h = LABEL_FONT + 2;
    const candidates: { x: number; y: number; anchor: 'start' | 'end' | 'middle'; box: Box }[] = [
      { x: x + 8, y: y + 4, anchor: 'start', box: { x0: x + 7, y0: y - h / 2, x1: x + 8 + w, y1: y + h / 2 } },
      { x: x - 8, y: y + 4, anchor: 'end', box: { x0: x - 8 - w, y0: y - h / 2, x1: x - 7, y1: y + h / 2 } },
      { x, y: y - 9, anchor: 'middle', box: { x0: x - w / 2, y0: y - 9 - h + 2, x1: x + w / 2, y1: y - 6 } },
      { x, y: y + 17, anchor: 'middle', box: { x0: x - w / 2, y0: y + 6, x1: x + w / 2, y1: y + 19 } },
    ];
    const inside = (b: Box) => b.x0 >= 2 && b.y0 >= 2 && b.x1 <= frame.width - 2 && b.y1 <= frame.height - 2;
    const spot = candidates.find((c) => inside(c.box) && !taken.some((t) => overlaps(t, c.box))) ?? null;
    if (spot) taken.push(spot.box);
    ports.push({ code: p.code, label: p.label, x, y, kind: p.kind, emphasis: p.emphasis, text: spot ? { x: spot.x, y: spot.y, anchor: spot.anchor } : null });
  }
  return { routes, ports, ships };
}

/** Vessel glyph pointing east (rotate by the heading): a hull with a pointed bow. */
export const SHIP_GLYPH = 'M -7 -3.6 L 2.5 -3.6 L 8 0 L 2.5 3.6 L -7 3.6 Q -8.4 0 -7 -3.6 Z';

/** Heading chevron drawn inside a round vessel marker, pointing east (rotate by the heading). */
export const HEADING_CHEVRON = 'M -1.9 -2.9 L 2.3 0 L -1.9 2.9';

/** Vessels whose marker breathes on the map: only those at sea. */
export const isAtSea = (status: VoyageStatus) => status === 'in_transit' || status === 'delayed';
