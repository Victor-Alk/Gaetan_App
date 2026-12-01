'use client';
/**
 * Voyage map: one or several shipments on a world map with their estimated sea route and their
 * estimated position from the schedule (never a live AIS position).
 *  - 'full' variant: the tracking screen, fitted to every route (or to the selected one);
 *  - 'compact' variant: a deal page tab, ~300 px, fitted to the shipments given.
 */
import { useMemo, useState } from 'react';
import { Segmented } from '@/components/ui/ui';
import type { Shipment } from '@/lib/domain/schemas';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { VOYAGE_STATUS_LABEL, voyageInfo, type VoyageInfo } from '@/lib/tracking/voyages';
import { MAP_COLORS, SHIP_GLYPH, STATUS_COLOR, buildLayers, fitPointsFor, type FitMode, type MapFrame, type MapLayers } from './mapGeometry';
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

  const autoHeight = variant === 'compact' ? 300 : Math.round(Math.min(520, Math.max(280, (width || 800) * 0.58)));
  const mapHeight = height ?? autoHeight;
  const byId = new Map(voyages.map((v) => [v.shipment.shipment_id, v]));
  const missing = voyages.filter((v) => !v.routing.route);

  return (
    <div className="flex flex-col gap-2">
      <div ref={wrapRef} className="relative overflow-hidden rounded-lg border border-line bg-[#f7f9fa]">
        <WorldMap height={mapHeight} fitPoints={fitPoints} minSpan={variant === 'compact' ? [30, 18] : [40, 24]} padding={variant === 'compact' ? 22 : 30} ariaLabel={t('Map of vessel voyages (estimated routes and positions)', 'Carte des voyages des navires (routes et positions estimées)')}>
          {(frame) => <Layers frame={frame} voyages={drawable} selectedId={hasSelected ? selectedId : null} onSelect={onSelect} onHover={setHover} hoverId={hover?.id ?? null} />}
        </WorldMap>

        {variant === 'full' && hasSelected && drawable.length > 1 ? (
          <div className="absolute right-2 top-2">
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
            <div className="max-w-sm rounded-lg bg-surface/95 px-4 py-3 text-center text-[13px] text-ink-2 shadow-sm ring-1 ring-line">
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

function Layers({ frame, voyages, selectedId, onSelect, onHover, hoverId }: { frame: MapFrame; voyages: VoyageInfo[]; selectedId: string | null; onSelect?: (id: string) => void; onHover: (h: Hover | null) => void; hoverId: string | null }) {
  const { t, l } = useT();
  const layers: MapLayers = useMemo(() => buildLayers(frame, voyages, selectedId), [frame, voyages, selectedId]);
  const shipOf = new Map(layers.ships.map((s) => [s.id, s]));
  const hoverOn = (id: string) => {
    const s = shipOf.get(id);
    onHover(s ? { id, x: s.x, y: s.y } : null);
  };
  const label = (id: string) => {
    const v = voyages.find((x) => x.shipment.shipment_id === id);
    if (!v) return '';
    return `${v.effective.vessel_name ?? t('Vessel not named', 'Navire non nommé')} — ${l(VOYAGE_STATUS_LABEL[v.status])}`;
  };
  const groups = [layers.routes.filter((r) => !r.selected), layers.routes.filter((r) => r.selected)];
  return (
    <g>
      {groups.map((g, gi) => (
        <g key={gi}>
          {g.map((r) => (
            <path key={`${r.id}-rem`} d={r.remaining} fill="none" stroke={MAP_COLORS.accent} strokeOpacity={r.dim ? 0.22 : 0.6} strokeWidth={r.selected ? 2.4 : 1.5} strokeDasharray="4 4" strokeLinecap="round" />
          ))}
          {g.map((r) => (
            <path key={`${r.id}-trav`} d={r.travelled} fill="none" stroke={MAP_COLORS.accent} strokeOpacity={r.dim ? 0.35 : 1} strokeWidth={r.selected ? 2.6 : 1.6} strokeLinecap="round" />
          ))}
          {onSelect
            ? g.map((r) => (
                <path
                  key={`${r.id}-hit`}
                  d={`${r.travelled} ${r.remaining}`}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12}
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
        <g key={p.code} opacity={p.emphasis ? 1 : 0.6}>
          {p.kind === 'transhipment' ? (
            <rect x={p.x - 3} y={p.y - 3} width={6} height={6} transform={`rotate(45 ${p.x} ${p.y})`} fill={MAP_COLORS.surface} stroke={MAP_COLORS.ink2} strokeWidth={1.2} />
          ) : (
            <circle cx={p.x} cy={p.y} r={3.2} fill={MAP_COLORS.surface} stroke={MAP_COLORS.ink2} strokeWidth={1.2} />
          )}
          {p.text ? (
            <text x={p.text.x} y={p.text.y} textAnchor={p.text.anchor} fontSize={11} fontWeight={p.emphasis ? 500 : 400} fill={MAP_COLORS.ink2} stroke={MAP_COLORS.surface} strokeWidth={3} paintOrder="stroke" style={{ pointerEvents: 'none' }}>
              {p.label}
            </text>
          ) : null}
        </g>
      ))}

      {[...layers.ships.filter((s) => !s.selected), ...layers.ships.filter((s) => s.selected)].map((s) => (
        <g
          key={s.id}
          transform={`translate(${s.x.toFixed(1)},${s.y.toFixed(1)})`}
          opacity={s.dim && hoverId !== s.id ? 0.55 : 1}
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
          {s.selected ? <circle r={13} fill={s.color} fillOpacity={0.14} stroke={s.color} strokeOpacity={0.5} strokeWidth={1} /> : null}
          <circle r={12} fill="transparent" />
          <path d={SHIP_GLYPH} transform={`rotate(${s.angle.toFixed(1)}) scale(${s.selected ? 1.3 : 1})`} fill={s.color} stroke={MAP_COLORS.surface} strokeWidth={1.4} strokeLinejoin="round" />
        </g>
      ))}
    </g>
  );
}

function Tooltip({ info, x, y, frameWidth, height }: { info: VoyageInfo; x: number; y: number; frameWidth: number; height: number }) {
  const { t, l, lang } = useT();
  if (!info.estimate) return null;
  const w = 232;
  const left = x + 14 + w <= frameWidth - 8 ? x + 14 : Math.max(8, x - 14 - w);
  const top = Math.min(Math.max(8, y - 20), Math.max(8, height - 150));
  const e = info.estimate;
  const s = info.effective;
  return (
    <div className="pointer-events-none absolute z-10 rounded-lg bg-surface px-3 py-2 text-[12.5px] shadow-lg ring-1 ring-line" style={{ left, top, width: w }}>
      <div className="flex items-center gap-1.5 font-semibold text-ink">
        <span className="inline-block size-2 rounded-full" style={{ background: STATUS_COLOR[info.status] }} />
        <span className="truncate">{s.vessel_name ?? t('Vessel not named', 'Navire non nommé')}</span>
      </div>
      <div className="mt-0.5 text-muted">
        {t('Voyage', 'Voyage')} {s.voyage_number ?? '—'} · {info.deal?.deal_reference ?? '—'}
      </div>
      <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <span className="text-muted">{t('Status', 'Statut')}</span>
        <span className="text-ink">{l(VOYAGE_STATUS_LABEL[info.status])}</span>
        <span className="text-muted">{info.arrived ? t('Arrived', 'Arrivé le') : 'ETA'}</span>
        <span className="text-ink">{fmtDate(info.arrived ? (info.shipment.actual_arrival ?? s.estimated_arrival) : s.estimated_arrival, lang)}</span>
        <span className="text-muted">{t('Progress', 'Avancement')}</span>
        <span className="text-ink">{fmtNumber(Math.round(e.progress * 100), lang, 0)} %</span>
      </div>
      <div className="mt-1.5 text-[11.5px] leading-snug text-muted">{t('Estimated from the schedule — not a live AIS position.', "Estimé d'après le calendrier — pas une position AIS en direct.")}</div>
    </div>
  );
}

function Legend({ compact, missing }: { compact: boolean; missing: number }) {
  const { t } = useT();
  const item = (color: string, text: string) => (
    <span className="inline-flex items-center gap-1.5">
      <svg width="16" height="10" viewBox="-8 -5 16 10" aria-hidden>
        <path d={SHIP_GLYPH} transform="scale(0.85)" fill={color} stroke="#fff" strokeWidth={1.2} />
      </svg>
      {text}
    </span>
  );
  return (
    <div className="flex flex-col gap-1 text-[12px] text-muted">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {item(STATUS_COLOR.in_transit, t('In transit', 'En mer'))}
        {item(STATUS_COLOR.delayed, t('Delayed', 'Retardé'))}
        {item(STATUS_COLOR.arrived, t('Arrived', 'Arrivé'))}
        {item(STATUS_COLOR.preparing, t('Awaiting departure', 'En attente de départ'))}
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="6" aria-hidden>
            <line x1="0" y1="3" x2="22" y2="3" stroke={MAP_COLORS.accent} strokeWidth="2" />
          </svg>
          {t('Sailed', 'Parcouru')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="6" aria-hidden>
            <line x1="0" y1="3" x2="22" y2="3" stroke={MAP_COLORS.accent} strokeOpacity="0.6" strokeWidth="2" strokeDasharray="4 3" />
          </svg>
          {t('Still to sail', 'Reste à parcourir')}
        </span>
      </div>
      <div className={compact ? 'text-[11.5px]' : ''}>
        {t('Estimated route; position estimated from the schedule — not a live AIS position.', "Route estimée ; position estimée d'après le calendrier — pas une position AIS en direct.")}
        {missing ? ` ${t(`${missing} shipment(s) not drawn: route unknown (port not in the catalogue).`, `${missing} expédition(s) non dessinée(s) : route inconnue (port absent du catalogue).`)}` : ''}
      </div>
    </div>
  );
}
