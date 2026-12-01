'use client';
/**
 * Light SVG world map (Natural Earth 1:110m land, d3-geo). No tile server, no network access.
 * The projection is fitted to the given points and re-fitted when the container is resized.
 * Children draw on top of the land through a render prop that receives the projection.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { LonLat } from '@/lib/tracking/searoute';
import { GRATICULE, LAND, MAP_COLORS, SPHERE, makeFrame, type MapFrame } from './mapGeometry';

export type { MapFrame } from './mapGeometry';

/** Width of an element, kept up to date with a ResizeObserver. */
export function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      setWidth((prev) => (Math.abs(prev - w) >= 1 ? w : prev));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export function WorldMap({
  height,
  fitPoints,
  minSpan = [40, 24],
  padding = 28,
  ariaLabel,
  children,
  className,
}: {
  height: number;
  /** Points the view must include. Empty: whole world. */
  fitPoints: LonLat[];
  /** Minimum [longitude, latitude] span of the view, in degrees. */
  minSpan?: [number, number];
  padding?: number;
  ariaLabel: string;
  children?: (frame: MapFrame) => ReactNode;
  className?: string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const key = fitPoints.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(';');
  const [minLon, minLat] = minSpan;

  const frame = useMemo<MapFrame | null>(
    () => (width < 40 ? null : makeFrame(width, height, fitPoints, [minLon, minLat], padding)),
    // fitPoints is compared through its key so a new array with the same points does not refit.
    [width, height, key, minLon, minLat, padding],
  );

  const base = useMemo(() => {
    if (!frame) return null;
    return { sphere: frame.path(SPHERE) ?? '', graticule: frame.path(GRATICULE) ?? '', land: frame.path(LAND) ?? '' };
  }, [frame]);

  return (
    <div ref={ref} className={className} style={{ height, position: 'relative' }}>
      {frame && base ? (
        <svg width={frame.width} height={frame.height} viewBox={`0 0 ${frame.width} ${frame.height}`} role="img" aria-label={ariaLabel} className="block select-none">
          <rect width={frame.width} height={frame.height} fill={MAP_COLORS.ocean} />
          <path d={base.sphere} fill={MAP_COLORS.ocean} />
          <path d={base.graticule} fill="none" stroke={MAP_COLORS.graticule} strokeWidth={0.6} />
          <path d={base.land} fill={MAP_COLORS.land} stroke={MAP_COLORS.coast} strokeWidth={0.6} strokeLinejoin="round" />
          {children?.(frame)}
        </svg>
      ) : (
        <div className="h-full w-full animate-pulse rounded-lg bg-sunken" />
      )}
    </div>
  );
}
