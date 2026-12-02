'use client';
/**
 * Vessel tracking. The map is the hero: every voyage of open deals (departed, or with a confirmed
 * booking) with its estimated route and estimated position. Above it four figures that also
 * filter; below it the voyages as rows (a thin route line with the vessel's position) and the
 * detail of the selected voyage (ETA history, route facts, containers, live AIS, tracking updates).
 * Optional ?shipment=<id> preselects a voyage.
 */
import { ChevronRight, Radar, Ship } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Drawer, Modal } from '@/components/ui/overlay';
import { Button, Card, EmptyState, Notice, PageHeader, Section, Skeleton, cx, type Tone } from '@/components/ui/ui';
import { TrackAnyVessel } from '@/components/tracking/LiveAisPanel';
import { FigureButton, RouteProgress, SlipBadge, daysText, voyagePorts } from '@/components/tracking/parts';
import { STATUS_COLOR } from '@/components/tracking/mapGeometry';
import { TrackingUpdateForm } from '@/components/tracking/TrackingUpdateForm';
import { VoyageDetail } from '@/components/tracking/VoyageDetail';
import { VoyageMap } from '@/components/tracking/VoyageMap';
import { fmtDate as fmtDay } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { trackedVoyages, voyageInfo, VOYAGE_STATUS_LABEL, type VoyageInfo } from '@/lib/tracking/voyages';

type Filter = 'all' | 'at_sea' | 'arriving' | 'delayed' | 'awaiting' | 'free_time';

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    setMatch(m.matches);
    const h = (e: MediaQueryListEvent) => setMatch(e.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [query]);
  return match;
}

const atSea = (v: VoyageInfo) => v.departed && !v.arrived;
const arrivingSoon = (v: VoyageInfo) => atSea(v) && v.estimate?.daysToEta !== null && v.estimate?.daysToEta !== undefined && v.estimate.daysToEta >= 0 && v.estimate.daysToEta <= 7;
const freeTimeAlert = (v: VoyageInfo) => v.freeTime.state === 'ending_soon' || v.freeTime.state === 'over';

const FILTERS: Record<Exclude<Filter, 'all'>, (v: VoyageInfo) => boolean> = {
  at_sea: atSea,
  arriving: arrivingSoon,
  delayed: (v) => v.status === 'delayed',
  awaiting: (v) => v.status === 'preparing',
  free_time: freeTimeAlert,
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <TrackingScreen />
    </Suspense>
  );
}

function TrackingScreen() {
  const { t } = useT();
  const { ready, index, today, settings } = useWorkspace();
  const params = useSearchParams();
  const router = useRouter();
  const wide = useMediaQuery('(min-width: 1280px)');
  const detailRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);

  const voyages = useMemo(() => trackedVoyages(index, today, settings), [index, today, settings]);
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get('shipment'));
  const [drawerOpen, setDrawerOpen] = useState(() => !!params.get('shipment'));
  const [updateFor, setUpdateFor] = useState<string | null>(null);
  const [anyVessel, setAnyVessel] = useState(false);

  // Keep the selection in step with the address (back/forward, links from other screens).
  const paramId = params.get('shipment');
  useEffect(() => {
    if (paramId && paramId !== selectedId) setSelectedId(paramId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramId]);

  // Preselect the most pressing voyage on wide screens so the detail panel is never empty.
  const effectiveSelected = selectedId ?? (wide ? (voyages[0]?.shipment.shipment_id ?? null) : null);

  const selected = useMemo<VoyageInfo | null>(() => {
    if (!effectiveSelected) return null;
    const tracked = voyages.find((v) => v.shipment.shipment_id === effectiveSelected);
    if (tracked) return tracked;
    const s = index.shipments.get(effectiveSelected);
    return s ? voyageInfo(s, index, today, settings) : null;
  }, [effectiveSelected, voyages, index, today, settings]);
  const selectedIsTracked = !!selected && voyages.some((v) => v.shipment.shipment_id === selected.shipment.shipment_id);

  const shown = useMemo(() => (filter === 'all' ? voyages : voyages.filter(FILTERS[filter])), [filter, voyages]);
  const shownShipments = useMemo(() => shown.map((v) => v.shipment), [shown]);
  const select = (id: string, from: 'map' | 'list') => {
    setSelectedId(id);
    router.replace(routes.tracking(id), { scroll: false });
    if (!wide) setDrawerOpen(true);
    else if (from === 'map') detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    else mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const counts = {
    at_sea: voyages.filter(atSea).length,
    arriving: voyages.filter(arrivingSoon).length,
    delayed: voyages.filter(FILTERS.delayed).length,
    awaiting: voyages.filter(FILTERS.awaiting).length,
    free_time: voyages.filter(freeTimeAlert).length,
  };
  const freeOver = voyages.filter((v) => v.freeTime.state === 'over').length;
  const updateInfo = updateFor ? (updateFor === selected?.shipment.shipment_id ? selected : (voyages.find((v) => v.shipment.shipment_id === updateFor) ?? null)) : null;

  const header = (
    <PageHeader
      title={t('Vessel tracking', 'Suivi des navires')}
      subtitle={t('Where your goods are at sea, estimated from the schedule. Live AIS positions on request.', "Où se trouvent vos marchandises en mer, d'après le calendrier. Positions AIS en direct sur demande.")}
      actions={
        <Button icon={<Radar size={15} />} onClick={() => setAnyVessel(true)}>
          {t('Track any vessel', "Suivre n'importe quel navire")}
        </Button>
      }
    />
  );

  if (!ready) {
    return (
      <div>
        {header}
        <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[64px]" />
          ))}
        </div>
        <Skeleton className="mt-6 h-[480px]" />
      </div>
    );
  }

  const figures: { key: Exclude<Filter, 'all' | 'free_time'>; label: string; value: number; tone: Tone; hint?: string }[] = [
    { key: 'at_sea', label: t('At sea', 'En mer'), value: counts.at_sea, tone: 'neutral' },
    { key: 'arriving', label: t('Arriving within 7 days', 'Arrivée sous 7 jours'), value: counts.arriving, tone: counts.arriving ? 'ok' : 'neutral' },
    { key: 'delayed', label: t('Delayed', 'Retardés'), value: counts.delayed, tone: counts.delayed ? 'wait' : 'neutral', hint: t(`ETA +${settings.tracking.eta_slip_alert_days} d or more`, `ETA repoussée de ${settings.tracking.eta_slip_alert_days} j ou plus`) },
    { key: 'awaiting', label: t('Awaiting departure', 'En attente de départ'), value: counts.awaiting, tone: 'neutral' },
  ];
  const filterLabel =
    filter === 'all' ? null : filter === 'free_time' ? t('Free time ending or over', 'Temps libre bientôt fini ou dépassé') : (figures.find((x) => x.key === filter)?.label ?? null);
  const toggle = (k: Exclude<Filter, 'all'>) => setFilter((f) => (f === k ? 'all' : k));

  return (
    <div>
      {header}

      {voyages.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Ship size={28} strokeWidth={1.6} />}
            title={t('No vessel to follow yet', 'Aucun navire à suivre pour le moment')}
            action={
              <Button variant="primary" icon={<Radar size={15} />} onClick={() => setAnyVessel(true)}>
                {t('Track any vessel', "Suivre n'importe quel navire")}
              </Button>
            }
          >
            {t('Shipments appear here once their booking is confirmed or the vessel has sailed.', 'Les expéditions apparaissent ici dès que leur réservation est confirmée ou que le navire est parti.')}
          </EmptyState>
        </Card>
      ) : (
        <div className="flex flex-col gap-7">
          {/* Four figures that also filter the map and the list */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" role="group" aria-label={t('Filter the voyages', 'Filtrer les voyages')}>
            {figures.map((k) => (
              <FigureButton key={k.key} value={k.value} label={k.label} hint={k.hint} tone={k.tone} pressed={filter === k.key} onClick={() => toggle(k.key)} />
            ))}
          </div>

          {counts.free_time ? (
            <Notice
              tone={freeOver ? 'alert' : 'wait'}
              title={
                freeOver
                  ? t(`${freeOver} shipment(s) beyond free time at destination`, `${freeOver} expédition(s) au-delà du temps libre à destination`)
                  : t(`Free time ends soon for ${counts.free_time} shipment(s)`, `Le temps libre se termine bientôt pour ${counts.free_time} expédition(s)`)
              }
              action={
                <Button size="sm" variant={filter === 'free_time' ? 'secondary' : 'ghost'} onClick={() => toggle('free_time')}>
                  {filter === 'free_time' ? t('Show all voyages', 'Afficher tous les voyages') : t('Show them', 'Les afficher')}
                </Button>
              }
            >
              {t('Check demurrage with the line and make sure the containers are collected and returned in time.', 'Vérifiez les surestaries avec la compagnie et assurez-vous que les conteneurs sont retirés et restitués à temps.')}
            </Notice>
          ) : null}

          {/* The hero: the map */}
          <div ref={mapRef} className="scroll-mt-24">
            <VoyageMap shipments={shownShipments} selectedId={effectiveSelected} onSelect={(id) => select(id, 'map')} variant="full" />
          </div>

          <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_432px] xl:gap-8">
            <Section
              title={t('Voyages', 'Voyages')}
              description={filterLabel ? undefined : t('Select a voyage to see it on the map and in detail.', 'Sélectionnez un voyage pour le voir sur la carte et en détail.')}
              action={
                filterLabel ? (
                  <span className="flex items-center gap-2 text-[13px] text-ink-2">
                    <span>
                      {filterLabel} ({shown.length})
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => setFilter('all')}>
                      {t('Show all', 'Tout afficher')}
                    </Button>
                  </span>
                ) : (
                  <span className="text-[13px] text-muted font-tabular">{t(`${voyages.length} voyages`, `${voyages.length} voyages`)}</span>
                )
              }
            >
              <VoyageList voyages={shown} selectedId={effectiveSelected} onSelect={(id) => select(id, 'list')} />
            </Section>

            {wide ? (
              <div ref={detailRef} className="scroll-mt-24">
                <Card className="scroll-thin max-h-[calc(100vh-96px)] overflow-y-auto xl:sticky xl:top-[80px]">
                  {selected ? (
                    <>
                      {!selectedIsTracked ? <NotTrackedNotice /> : null}
                      <VoyageDetail key={selected.shipment.shipment_id} info={selected} onAddUpdate={() => setUpdateFor(selected.shipment.shipment_id)} />
                    </>
                  ) : (
                    <EmptyState title={t('Select a voyage', 'Sélectionnez un voyage')}>{t('Click a vessel on the map or a line in the list.', 'Cliquez sur un navire sur la carte ou une ligne de la liste.')}</EmptyState>
                  )}
                </Card>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {!wide && selected ? (
        <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title={t('Voyage', 'Voyage')}>
          {!selectedIsTracked ? <NotTrackedNotice /> : null}
          <div className="mb-4">
            <VoyageMap shipments={[selected.shipment]} selectedId={selected.shipment.shipment_id} variant="compact" height={220} />
          </div>
          <VoyageDetail key={selected.shipment.shipment_id} info={selected} onAddUpdate={() => setUpdateFor(selected.shipment.shipment_id)} />
        </Drawer>
      ) : null}

      {updateInfo ? <TrackingUpdateForm key={`${updateInfo.shipment.shipment_id}-${updateInfo.shipment.record_version}`} info={updateInfo} open onClose={() => setUpdateFor(null)} /> : null}

      <Modal open={anyVessel} onClose={() => setAnyVessel(false)} title={t('Track any vessel', "Suivre n'importe quel navire")} width="lg">
        <p className="mb-3 text-[13.5px] text-ink-2">
          {t('Enter the IMO number (7 digits) or the MMSI (9 digits) of any ship to see its latest AIS position. Nothing is saved.', "Saisissez le numéro IMO (7 chiffres) ou le MMSI (9 chiffres) d'un navire pour voir sa dernière position AIS. Rien n'est enregistré.")}
        </p>
        <TrackAnyVessel />
      </Modal>
    </div>
  );
}

function NotTrackedNotice() {
  const { t } = useT();
  return (
    <div className="mb-4">
      <Notice tone="neutral">{t('This shipment is not on the map yet: it has not sailed and its booking is not confirmed.', "Cette expédition n'est pas encore sur la carte : elle n'est pas partie et sa réservation n'est pas confirmée.")}</Notice>
    </div>
  );
}

/** Arrival (or departure) line of a voyage: the one date that matters now, and how far it is. */
function useWhen(v: VoyageInfo): { main: string; sub: string | null; subTone: 'muted' | 'alert' | 'wait' } {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const fmtDate = (iso: string | null | undefined, l: typeof lang) => fmtDay(iso, l, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  if (v.arrived) {
    const free = v.freeTime.state === 'over' ? t('beyond free time', 'temps libre dépassé') : v.freeTime.state === 'ending_soon' ? t('free time ends soon', 'temps libre bientôt fini') : null;
    return { main: t(`Arrived ${fmtDate(v.shipment.actual_arrival ?? v.effective.estimated_arrival, lang)}`, `Arrivé le ${fmtDate(v.shipment.actual_arrival ?? v.effective.estimated_arrival, lang)}`), sub: free, subTone: v.freeTime.state === 'over' ? 'alert' : 'wait' };
  }
  if (!v.departed) {
    return { main: t(`Departs ${fmtDate(v.effective.estimated_departure, lang)}`, `Départ le ${fmtDate(v.effective.estimated_departure, lang)}`), sub: v.effective.estimated_arrival ? `ETA ${fmtDate(v.effective.estimated_arrival, lang)}` : null, subTone: 'muted' };
  }
  const d = v.estimate?.daysToEta ?? null;
  return { main: `ETA ${fmtDate(v.effective.estimated_arrival, lang)}`, sub: d === null ? null : daysText(d, lang), subTone: d !== null && d < 0 ? 'alert' : 'muted' };
}

function VoyageList({ voyages, selectedId, onSelect }: { voyages: VoyageInfo[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const { t } = useT();
  if (!voyages.length) return <p className="rounded-[var(--radius-card)] bg-surface px-4 py-8 text-center text-[13.5px] text-muted shadow-[0_0_0_1px_rgba(19,38,42,0.06)]">{t('No voyage matches this filter.', 'Aucun voyage ne correspond à ce filtre.')}</p>;
  return (
    <Card padded={false} className="overflow-hidden">
      <ul className="divide-y divide-line">
        {voyages.map((v) => (
          <VoyageRow key={v.shipment.shipment_id} v={v} selected={v.shipment.shipment_id === selectedId} onSelect={() => onSelect(v.shipment.shipment_id)} />
        ))}
      </ul>
    </Card>
  );
}

function VoyageRow({ v, selected, onSelect }: { v: VoyageInfo; selected: boolean; onSelect: () => void }) {
  const { t, l } = useT();
  const { settings } = useWorkspace();
  const ports = voyagePorts(v);
  const when = useWhen(v);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={cx(
          'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 px-4 py-4 text-left transition-colors sm:px-5 md:grid-cols-[minmax(0,190px)_minmax(0,1fr)_minmax(0,150px)_16px]',
          selected ? 'bg-accent-soft/45 shadow-[inset_3px_0_0_var(--color-accent)]' : 'hover:bg-canvas/70',
        )}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[v.status] }} />
            <span className="min-w-0 break-words text-[14px] font-semibold text-ink md:truncate">{v.effective.vessel_name ?? t('Vessel not named', 'Navire non nommé')}</span>
          </div>
          <div className="mt-0.5 truncate pl-4 text-[12.5px] text-muted">
            {l(VOYAGE_STATUS_LABEL[v.status])}
            {v.deal ? `, ${v.deal.deal_reference}` : ''}
          </div>
        </div>
        <div className="col-span-2 row-start-2 min-w-0 md:col-span-1 md:col-start-2 md:row-start-1">
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="truncate text-ink-2" title={`${ports.from} → ${ports.to}${ports.via ? ` (via ${ports.via})` : ''}`}>
              <span className="font-medium text-ink">{ports.from}</span>
              <span className="px-1.5 text-faint">→</span>
              <span className="font-medium text-ink">{ports.to}</span>
            </span>
            {ports.via ? <span className="shrink-0 text-[12.5px] text-muted xl:hidden 2xl:inline">{t(`via ${ports.via}`, `via ${ports.via}`)}</span> : !v.routing.route ? <span className="shrink-0 text-[12.5px] text-wait">{t('Route unknown', 'Route inconnue')}</span> : null}
          </div>
          <RouteProgress info={v} className="mt-2.5" />
        </div>
        <div className="text-right md:col-start-3">
          <div className="flex items-center justify-end gap-1.5 whitespace-nowrap text-[13.5px] font-medium text-ink">
            {when.main}
            {!v.arrived && v.departed ? <SlipBadge days={v.eta.slipDays} alertDays={settings.tracking.eta_slip_alert_days} /> : null}
          </div>
          {when.sub ? <div className={cx('mt-0.5 whitespace-nowrap text-[12.5px]', when.subTone === 'alert' ? 'font-medium text-alert' : when.subTone === 'wait' ? 'text-wait' : 'text-muted')}>{when.sub}</div> : null}
        </div>
        <ChevronRight size={16} aria-hidden className={cx('hidden md:block', selected ? 'text-accent' : 'text-faint')} />
      </button>
    </li>
  );
}
