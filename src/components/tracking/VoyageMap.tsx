'use client';
/**
 * Voyage map: one or several shipments on a world map with their estimated sea route and their
 * estimated position from the schedule (never a live AIS position).
 *  - 'full' variant: the tracking screen's hero, fitted to every route (or to the selected one);
 *  - 'compact' variant: a deal page tab or a summary, ~300 px, fitted to the shipments given.
 * Vessels at sea breathe softly (`ship-pulse`); the others are still.
 */
import { useMemo, useState } from 'react';
import { Segmented, cx } from '@/components/ui/ui';
import type { Shipment } from '@/lib/domain/schemas';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { VOYAGE_STATUS_LABEL, voyageInfo, type VoyageInfo } from '@/lib/tracking/voyages';
import { HEADING_CHEVRON, MAP_COLORS, STATUS_COLOR, buildLayers, fitPointsFor, isAtSea, type FitMode, type MapFrame, type MapLayers } from './mapGeometry';
import { useElementWidth, WorldMap } from './WorldMap';

export type VoyageMapProps = {
  shipments: Shipment[];
  /** Highlights one shipment (e.g. the one selected in a list). */
  selectedId?: string | null;
  onSelect?: (shipmentId: string) => void;
  height?: number;
  /** Compact map for a deal page tab; full map for the tracking screen. */
  variant?: 'compact' | 'full';
};

export function VoyageMap({ shipments, selectedId = null, onSelect, height, variant = 'full' }: VoyageMapProps) {
  const { index, today, settings } = useWorkspace();
  const { t } = useT();
  const [wrapRef, width] = useElementWidth<HTMLDivElement>();
  const [fitMode, setFitMode] = useState<FitMode>('all');
  const [hover, setHover] = useState<Hover | null>(null);

  const voyages = useMemo(() => shipments.map((s) => voyageInfo(s, index, today, settings)), [shipments, index, today, settings]);
  const drawable = useMemo(() => voyages.filter((v) => v.routing.route && v.estimate), [voyages]);
  const hasSelected = !!selectedId && drawable.some((v) => v.shipment.shipment_id === selectedId);
  const effectiveFit: FitMode = hasSelected && fitMode === 'selected' ? 'selected' : 'all';
  const fitPoints = useMemo(() => fitPointsFor(drawable, effectiveFit, selectedId), [drawable, effectiveFit, selectedId]);

  const w = width || 800;
  const autoHeight = variant === 'compact' ? 300 : w < 640 ? Math.round(Math.min(380, Math.max(280, w * 0.92))) : Math.round(Math.min(620, Math.max(360, w * 0.5)));
  const mapHeight = height ?? autoHeight;
  const byId = new Map(voyages.map((v) => [v.shipment.shipment_id, v]));
  const missing = voyages.filter((v) => !v.routing.route);

  return (
    <div className="flex flex-col gap-2.5">
      <div ref={wrapRef} className={cx('relative overflow-hidden', variant === 'full' ? 'rounded-[16px] shadow-[0_1px_2px_rgba(19,38,42,0.06),0_0_0_1px_rgba(19,38,42,0.07)]' : 'rounded-[var(--radius-card)] shadow-[0_0_0_1px_rgba(19,38,42,0.07)]')} style={{ background: MAP_COLORS.ocean }}>
        <WorldMap height={mapHeight} fitPoints={fitPoints} minSpan={variant === 'compact' ? [30, 18] : [40, 24]} padding={variant === 'compact' ? 24 : w < 640 ? 24 : 48} ariaLabel={t('Map of vessel voyages (estimated routes and positions)', 'Carte des voyages des navires (routes et positions estimées)')}>
          {(frame) => <Layers frame={frame} voyages={drawable} selectedId={hasSelected ? selectedId : null} onSelect={onSelect} onHover={setHover} hoverId={hover?.id ?? null} showName={variant === 'full'} />}
        </WorldMap>

        {variant === 'full' && hasSelected && drawable.length > 1 ? (
          <div className="absolute right-3 top-3 rounded-[10px] bg-surface/80 p-0.5 shadow-sm backdrop-blur">
            <Segmented
              size="sm"
              value={fitMode}
              onChange={setFitMode}
              options={[
                { key: 'all', label: t('All voyages', 'Tous les voyages') },
                { key: 'selected', label: t('Selected', 'Sélection') },
              ]}
            />
          </div>
        ) : null}

        {hover && byId.get(hover.id) ? <Tooltip info={byId.get(hover.id)!} x={hover.x} y={hover.y} frameWidth={width} height={mapHeight} /> : null}

        {!drawable.length ? (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="max-w-sm rounded-[10px] bg-surface/95 px-4 py-3 text-center text-[13px] text-ink-2 shadow-sm">
              {voyages.length === 0
                ? t('No voyage to show yet.', 'Aucun voyage à afficher pour le moment.')
                : t('Route unknown: port not in the catalogue, or ports not entered yet.', 'Route inconnue : port absent du catalogue, ou ports pas encore saisis.')}
            </div>
          </div>
        ) : null}
      </div>
      <Legend compact={variant === 'compact'} missing={drawable.length ? missing.length : 0} />
    </div>
  );
}

type Hover = { id: string; x: number; y: number };

function Layers({ frame, voyages, selectedId, onSelect, onHover, hoverId, showName }: { frame: MapFrame; voyages: VoyageInfo[]; selectedId: string | null; onSelect?: (id: string) => void; onHover: (h: Hover | null) => void; hoverId: string | null; showName: boolean }) {
  const { t, l } = useT();
  const layers: MapLayers = useMemo(() => buildLayers(frame, voyages, selectedId), [frame, voyages, selectedId]);
  const shipOf = new Map(layers.ships.map((s) => [s.id, s]));
  const hoverOn = (id: string) => {
    const s = shipOf.get(id);
    onHover(s ? { id, x: s.x, y: s.y } : null);
  };
  const vesselOf = (id: string) => voyages.find((x) => x.shipment.shipment_id === id) ?? null;
  const label = (id: string) => {
    const v = vesselOf(id);
    if (!v) return '';
    return `${v.effective.vessel_name ?? t('Vessel not named', 'Navire non nommé')} — ${l(VOYAGE_STATUS_LABEL[v.status])}`;
  };
  const groups = [layers.routes.filter((r) => !r.selected), layers.routes.filter((r) => r.selected)];
  const selectedShip = layers.ships.find((s) => s.selected) ?? null;
  const selectedName = selectedShip ? vesselOf(selectedShip.id)?.effective.vessel_name : null;
  // Name of the selected vessel: above its marker, or below when another vessel sits there.
  const nameY = (() => {
    if (!selectedShip || !selectedName) return 0;
    const half = (selectedName.length * 7.2) / 2 + 6;
    const clash = (y0: number, y1: number) => layers.ships.some((o) => o.id !== selectedShip.id && Math.abs(o.x - selectedShip.x) < half && o.y > y0 - 8 && o.y < y1 + 8);
    const above = selectedShip.y - 15;
    const below = selectedShip.y + 26;
    if (above < 16 || clash(above - 12, above)) return below < frame.height - 6 ? below : above;
    return above;
  })();
  return (
    <g>
      {groups.map((g, gi) => (
        <g key={gi}>
          {g.map((r) => (
            <path key={`${r.id}-rem`} d={r.remaining} fill="none" stroke={MAP_COLORS.accent} strokeOpacity={r.dim ? 0.35 : 0.6} strokeWidth={r.selected ? 2 : 1.5} strokeDasharray="1 4.5" strokeLinecap="round" />
          ))}
          {g.map((r) => (
            <path key={`${r.id}-trav`} d={r.travelled} fill="none" stroke={MAP_COLORS.accent} strokeOpacity={r.dim ? 0.5 : 0.95} strokeWidth={r.selected ? 2.8 : 1.9} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {onSelect
            ? g.map((r) => (
                <path
                  key={`${r.id}-hit`}
                  d={`${r.travelled} ${r.remaining}`}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14}
                  style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                  onClick={() => onSelect(r.id)}
                  onMouseEnter={() => hoverOn(r.id)}
                  onMouseLeave={() => onHover(null)}
                />
              ))
            : null}
        </g>
      ))}

      {layers.ports.map((p) => (
        <g key={p.code} opacity={p.emphasis ? 1 : 0.7}>
          {p.kind === 'transhipment' ? (
            <rect x={p.x - 3.2} y={p.y - 3.2} width={6.4} height={6.4} transform={`rotate(45 ${p.x} ${p.y})`} fill={MAP_COLORS.surface} stroke={MAP_COLORS.ink2} strokeWidth={1.4} />
          ) : (
            <circle cx={p.x} cy={p.y} r={3.6} fill={MAP_COLORS.surface} stroke={MAP_COLORS.ink2} strokeWidth={1.5} />
          )}
          {p.text ? (
            <text
              x={p.text.x}
              y={p.text.y}
              textAnchor={p.text.anchor}
              fontSize={12}
              fontWeight={p.emphasis ? 600 : 500}
              fill={MAP_COLORS.ink2}
              stroke={MAP_COLORS.halo}
              strokeWidth={3.5}
              strokeLinejoin="round"
              paintOrder="stroke"
              textRendering="geometricPrecision"
              style={{ pointerEvents: 'none', letterSpacing: '0.01em' }}
            >
              {p.label}
            </text>
          ) : null}
        </g>
      ))}

      {[...layers.ships.filter((s) => !s.selected), ...layers.ships.filter((s) => s.selected)].map((s) => {
        const sea = isAtSea(s.status);
        const r = s.selected ? 9 : 7.5;
        return (
          <g
            key={s.id}
            transform={`translate(${s.x.toFixed(1)},${s.y.toFixed(1)})`}
            opacity={s.dim && hoverId !== s.id ? 0.8 : 1}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={label(s.id)}
            style={{ cursor: onSelect ? 'pointer' : 'default', outline: 'none' }}
            onClick={() => onSelect?.(s.id)}
            onKeyDown={(e) => {
              if (onSelect && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                onSelect(s.id);
              }
            }}
            onMouseEnter={() => hoverOn(s.id)}
            onMouseLeave={() => onHover(null)}
            onFocus={() => hoverOn(s.id)}
            onBlur={() => onHover(null)}
          >
            {sea ? <circle r={r} fill={s.color} className="ship-pulse" /> : null}
            {s.selected ? <circle r={r + 5.5} fill={s.color} fillOpacity={0.12} stroke={s.color} strokeOpacity={0.45} strokeWidth={1} /> : null}
            <circle r={14} fill="transparent" />
            <circle r={r} cy={0.8} fill={MAP_COLORS.ink} fillOpacity={0.16} />
            <circle r={r} fill={s.color} stroke={MAP_COLORS.surface} strokeWidth={2} />
            {sea || s.status === 'arrived' ? (
              <path d={HEADING_CHEVRON} transform={`rotate(${s.angle.toFixed(1)}) scale(${s.selected ? 1.15 : 1})`} fill="none" stroke={MAP_COLORS.surface} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <circle r={1.8} fill={MAP_COLORS.surface} />
            )}
          </g>
        );
      })}

      {showName && selectedShip && selectedName ? (
        <text
          x={selectedShip.x}
          y={nameY}
          textAnchor={selectedShip.x < 70 ? 'start' : selectedShip.x > frame.width - 70 ? 'end' : 'middle'}
          fontSize={12.5}
          fontWeight={600}
          fill={MAP_COLORS.ink}
          stroke={MAP_COLORS.halo}
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke"
          textRendering="geometricPrecision"
          style={{ pointerEvents: 'none' }}
        >
          {selectedName}
        </text>
      ) : null}
    </g>
  );
}

function Tooltip({ info, x, y, frameWidth, height }: { info: VoyageInfo; x: number; y: number; frameWidth: number; height: number }) {
  const { t, l, lang } = useT();
  if (!info.estimate) return null;
  const w = 236;
  const left = x + 16 + w <= frameWidth - 8 ? x + 16 : Math.max(8, x - 16 - w);
  const top = Math.min(Math.max(8, y - 20), Math.max(8, height - 160));
  const e = info.estimate;
  const s = info.effective;
  return (
    <div className="pointer-events-none absolute z-10 rounded-[10px] bg-surface px-3.5 py-2.5 text-[12.5px] shadow-[0_10px_30px_rgba(19,38,42,0.16),0_0_0_1px_rgba(19,38,42,0.06)]" style={{ left, top, width: w }}>
      <div className="flex items-center gap-1.5 font-semibold text-ink">
        <span className="inline-block size-2 rounded-full" style={{ background: STATUS_COLOR[info.status] }} />
        <span className="truncate">{s.vessel_name ?? t('Vessel not named', 'Navire non nommé')}</span>
      </div>
      <div className="mt-0.5 text-muted">
        {info.deal?.deal_reference ?? '—'}, {t('voyage', 'voyage')} {s.voyage_number ?? '—'}
      </div>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <span className="text-muted">{t('Status', 'Statut')}</span>
        <span className="text-ink">{l(VOYAGE_STATUS_LABEL[info.status])}</span>
        <span className="text-muted">{info.arrived ? t('Arrived', 'Arrivé le') : 'ETA'}</span>
        <span className="text-ink">{fmtDate(info.arrived ? (info.shipment.actual_arrival ?? s.estimated_arrival) : s.estimated_arrival, lang)}</span>
        <span className="text-muted">{t('Progress', 'Avancement')}</span>
        <span className="text-ink">{fmtNumber(Math.round(e.progress * 100), lang, 0)} %</span>
      </div>
      <div className="mt-2 text-[11.5px] leading-snug text-muted">{t('Estimated from the schedule, not a live AIS position.', "Estimé d'après le calendrier, pas une position AIS en direct.")}</div>
    </div>
  );
}

function Legend({ compact, missing }: { compact: boolean; missing: number }) {
  const { t } = useT();
  const item = (color: string, text: string, pulse = false) => (
    <span className="inline-flex items-center gap-1.5">
      <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden>
        {pulse ? <circle r={6.5} fill={color} fillOpacity={0.18} /> : null}
        <circle r={4.2} fill={color} stroke="#fff" strokeWidth={1.4} />
      </svg>
      {text}
    </span>
  );
  return (
    <div className={cx('flex flex-col gap-1 text-[12.5px] text-muted', !compact && 'xl:flex-row xl:items-start xl:justify-between xl:gap-6')}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        {item(STATUS_COLOR.in_transit, t('At sea', 'En mer'), true)}
        {item(STATUS_COLOR.delayed, t('Delayed', 'Retardé'), true)}
        {item(STATUS_COLOR.arrived, t('Arrived', 'Arrivé'))}
        {item(STATUS_COLOR.preparing, t('Awaiting departure', 'En attente de départ'))}
        <span className="inline-flex items-center gap-1.5">
          <svg width="30" height="6" aria-hidden>
            <line x1="1" y1="3" x2="14" y2="3" stroke={MAP_COLORS.accent} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="17" y1="3" x2="29" y2="3" stroke={MAP_COLORS.accent} strokeOpacity="0.6" strokeWidth="1.6" strokeDasharray="1 4" strokeLinecap="round" />
          </svg>
          {t('Sailed, still to sail', 'Parcouru, reste à parcourir')}
        </span>
      </div>
      <div className={cx(compact ? 'text-[12px]' : 'xl:shrink-0 xl:text-right')}>
        {t('Estimated route and position, from the schedule: not a live AIS position.', "Route et position estimées d'après le calendrier : pas une position AIS en direct.")}
        {missing ? ` ${t(`${missing} shipment(s) not drawn: route unknown (port not in the catalogue).`, `${missing} expédition(s) non dessinée(s) : route inconnue (port absent du catalogue).`)}` : ''}
      </div>
    </div>
  );
}
