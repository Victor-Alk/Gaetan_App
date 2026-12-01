'use client';
/**
 * Vessel tracking: every voyage of open deals (departed, or with a confirmed booking) on a world
 * map with its estimated route and estimated position, a voyage table, and the detail of the
 * selected voyage (ETA history, route facts, containers, live AIS position, tracking updates).
 * Optional ?shipment=<id> preselects a voyage.
 */
import { AlarmClock, Anchor, CalendarClock, Hourglass, Radar, Ship, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Drawer, Modal } from '@/components/ui/overlay';
import { Button, Card, Dot, EmptyState, KpiTile, Mono, Notice, PageHeader, Skeleton, cx, type Tone } from '@/components/ui/ui';
import { TrackAnyVessel } from '@/components/tracking/LiveAisPanel';
import { ProgressBar, SlipBadge, StatusBadge, daysText } from '@/components/tracking/parts';
import { TrackingUpdateForm } from '@/components/tracking/TrackingUpdateForm';
import { VoyageDetail } from '@/components/tracking/VoyageDetail';
import { VoyageMap } from '@/components/tracking/VoyageMap';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { trackedVoyages, voyageInfo, shortPortName, VOYAGE_STATUS_TONE, type VoyageInfo } from '@/lib/tracking/voyages';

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
  const topRef = useRef<HTMLDivElement>(null);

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
    else if (from === 'list') topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-[78px]" />
          ))}
        </div>
        <Skeleton className="mt-4 h-[420px]" />
      </div>
    );
  }

  const tiles: { key: Exclude<Filter, 'all'>; label: string; value: number; tone: Tone; icon: ReactNode; hint?: string }[] = [
    { key: 'at_sea', label: t('At sea', 'En mer'), value: counts.at_sea, tone: counts.at_sea ? 'info' : 'neutral', icon: <Ship size={16} /> },
    { key: 'arriving', label: t('Arriving within 7 days', 'Arrivée sous 7 jours'), value: counts.arriving, tone: counts.arriving ? 'ok' : 'neutral', icon: <CalendarClock size={16} /> },
    { key: 'delayed', label: t('Delayed', 'Retardés'), value: counts.delayed, tone: counts.delayed ? 'wait' : 'neutral', icon: <AlarmClock size={16} />, hint: counts.delayed ? t(`ETA +${settings.tracking.eta_slip_alert_days} d or more`, `ETA +${settings.tracking.eta_slip_alert_days} j ou plus`) : undefined },
    { key: 'awaiting', label: t('Awaiting departure', 'En attente de départ'), value: counts.awaiting, tone: 'neutral', icon: <Anchor size={16} /> },
    { key: 'free_time', label: t('Free time ending / over', 'Temps libre bientôt fini / dépassé'), value: counts.free_time, tone: freeOver ? 'alert' : counts.free_time ? 'wait' : 'neutral', icon: freeOver ? <TriangleAlert size={16} /> : <Hourglass size={16} />, hint: freeOver ? t(`${freeOver} over`, `${freeOver} dépassé(s)`) : undefined },
  ];

  const filterLabel = filter === 'all' ? null : tiles.find((x) => x.key === filter)?.label;

  return (
    <div>
      {header}

      {voyages.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Ship size={28} />}
            title={t('No vessel to follow yet', 'Aucun navire à suivre pour le moment')}
            action={
              <Button variant="primary" icon={<Radar size={15} />} onClick={() => setAnyVessel(true)}>
                {t('Track any vessel', "Suivre n'importe quel navire")}
              </Button>
            }
          >
            {t('Shipments appear here once their booking is confirmed or the vessel has sailed.', "Les expéditions apparaissent ici dès que leur réservation est confirmée ou que le navire est parti.")}
          </EmptyState>
        </Card>
      ) : (
        <>
          {/* KPI tiles double as filters */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {tiles.map((k) => (
              <button
                key={k.key}
                type="button"
                aria-pressed={filter === k.key}
                onClick={() => setFilter((f) => (f === k.key ? 'all' : k.key))}
                className={cx('rounded-[var(--radius-card)] text-left transition-shadow', filter === k.key ? 'ring-2 ring-accent ring-offset-1 ring-offset-canvas' : 'hover:shadow-sm')}
                title={t('Click to show only these voyages', 'Cliquez pour n’afficher que ces voyages')}
              >
                <KpiTile label={k.label} value={k.value} tone={k.tone} icon={k.icon} hint={k.hint} />
              </button>
            ))}
          </div>

          {filterLabel ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
              <span>
                {t('Showing', 'Affichage')} : <strong>{filterLabel}</strong> ({shown.length})
              </span>
              <Button size="sm" variant="ghost" onClick={() => setFilter('all')}>
                {t('Show all voyages', 'Afficher tous les voyages')}
              </Button>
            </div>
          ) : null}

          <div className="mt-4 flex flex-col gap-4">
            {/* Map and (on wide screens) the selected voyage */}
            <div ref={topRef} className="order-2 grid scroll-mt-20 gap-4 lg:order-1 xl:grid-cols-[minmax(0,1fr)_400px]">
              <Card padded={false} className="min-w-0 overflow-hidden">
                <div className="p-2.5 sm:p-3">
                  <VoyageMap shipments={shownShipments} selectedId={effectiveSelected} onSelect={(id) => select(id, 'map')} variant="full" />
                </div>
              </Card>
              {wide ? (
                <Card className="max-h-[calc(100vh-96px)] overflow-y-auto xl:sticky xl:top-[72px]">
                  {selected ? (
                    <>
                      {!selectedIsTracked ? <NotTrackedNotice /> : null}
                      <VoyageDetail key={selected.shipment.shipment_id} info={selected} onAddUpdate={() => setUpdateFor(selected.shipment.shipment_id)} />
                    </>
                  ) : (
                    <EmptyState title={t('Select a voyage', 'Sélectionnez un voyage')}>{t('Click a vessel on the map or a line in the table.', 'Cliquez sur un navire sur la carte ou une ligne du tableau.')}</EmptyState>
                  )}
                </Card>
              ) : null}
            </div>

            {/* Voyage list: cards on phones, table from tablets up */}
            <div className="order-1 lg:order-2">
              <div className="lg:hidden">
                <VoyageCards voyages={shown} selectedId={effectiveSelected} onSelect={(id) => select(id, 'list')} />
              </div>
              <div className="hidden lg:block">
                <VoyageTable voyages={shown} selectedId={effectiveSelected} onSelect={(id) => select(id, 'list')} />
              </div>
            </div>
          </div>
        </>
      )}

      {!wide && selected ? (
        <Drawer
          open={drawerOpen}
          onClose={() => {
            setDrawerOpen(false);
          }}
          title={t('Voyage', 'Voyage')}
        >
          {!selectedIsTracked ? <NotTrackedNotice /> : null}
          <div className="mb-3">
            <VoyageMap shipments={[selected.shipment]} selectedId={selected.shipment.shipment_id} variant="compact" height={240} />
          </div>
          <VoyageDetail key={selected.shipment.shipment_id} info={selected} onAddUpdate={() => setUpdateFor(selected.shipment.shipment_id)} />
        </Drawer>
      ) : null}

      {updateInfo ? <TrackingUpdateForm key={`${updateInfo.shipment.shipment_id}-${updateInfo.shipment.record_version}`} info={updateInfo} open onClose={() => setUpdateFor(null)} /> : null}

      <Modal open={anyVessel} onClose={() => setAnyVessel(false)} title={t('Track any vessel', "Suivre n'importe quel navire")} width="lg">
        <p className="mb-3 text-[13px] text-ink-2">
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
    <div className="mb-3">
      <Notice tone="neutral">{t('This shipment is not on the map yet: it has not sailed and its booking is not confirmed.', "Cette expédition n'est pas encore sur la carte : elle n'est pas partie et sa réservation n'est pas confirmée.")}</Notice>
    </div>
  );
}

function routeText(v: VoyageInfo): { main: string; via: string | null } {
  const r = v.routing.route;
  const pol = r?.from.name ?? v.routing.pol?.name ?? v.effective.port_of_loading ?? '—';
  const pod = r?.to.name ?? v.routing.pod?.name ?? v.effective.port_of_discharge ?? '—';
  return { main: `${shortPortName(pol)} → ${shortPortName(pod)}`, via: r?.transhipment ? shortPortName(r.transhipment.name) : (v.effective.transhipment_port ?? null) };
}

function VoyageTable({ voyages, selectedId, onSelect }: { voyages: VoyageInfo[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const { t, lang } = useT();
  const { settings } = useWorkspace();
  const alert = settings.tracking.eta_slip_alert_days;
  const columns: Column<VoyageInfo>[] = [
    {
      key: 'vessel',
      header: t('Vessel', 'Navire'),
      fixed: true,
      width: 170,
      sort: (v) => v.effective.vessel_name ?? '',
      cell: (v) => (
        <div className="flex items-center gap-2">
          <span className={cx('h-7 w-0.5 rounded-full', v.shipment.shipment_id === selectedId ? 'bg-accent' : 'bg-transparent')} aria-hidden />
          <Dot tone={VOYAGE_STATUS_TONE[v.status]} />
          <div className="min-w-0">
            <div className="truncate font-medium text-ink">{v.effective.vessel_name ?? <span className="text-faint">{t('Not named', 'Non nommé')}</span>}</div>
            <Mono className="text-[11.5px] text-muted">{v.effective.voyage_number ?? '—'}</Mono>
          </div>
        </div>
      ),
    },
    { key: 'status', header: t('Status', 'Statut'), label: t('Status', 'Statut'), sort: (v) => v.status, cell: (v) => <StatusBadge info={v} /> },
    {
      key: 'deal',
      header: t('Deal', 'Affaire'),
      sort: (v) => v.deal?.deal_reference ?? '',
      cell: (v) =>
        v.deal ? (
          <div>
            <Link href={routes.deal(v.deal.deal_id, 'shipments')} onClick={(e) => e.stopPropagation()} className="font-medium text-accent hover:underline">
              {v.deal.deal_reference}
            </Link>
            <div className="text-[11.5px] text-muted">{v.shipment.shipment_reference ?? ''}</div>
          </div>
        ) : (
          <span className="text-faint">—</span>
        ),
    },
    {
      key: 'route',
      header: t('Route', 'Trajet'),
      width: 190,
      sort: (v) => routeText(v).main,
      cell: (v) => {
        const r = routeText(v);
        return (
          <div>
            <div className="whitespace-nowrap text-ink">{r.main}</div>
            {r.via ? <div className="text-[11.5px] text-muted">{t(`via ${r.via}`, `via ${r.via}`)}</div> : null}
            {!v.routing.route ? <div className="text-[11.5px] text-wait">{t('Route unknown', 'Route inconnue')}</div> : null}
          </div>
        );
      },
    },
    {
      key: 'etd',
      header: 'ETD / ATD',
      label: 'ETD / ATD',
      sort: (v) => v.shipment.actual_departure ?? v.effective.estimated_departure ?? '',
      cell: (v) => (
        <div className="whitespace-nowrap">
          <div className="text-ink">{fmtDate(v.shipment.actual_departure ?? v.effective.estimated_departure, lang)}</div>
          <div className="text-[11.5px] text-muted">{v.shipment.actual_departure ? t('departed', 'parti') : t('planned', 'prévu')}</div>
        </div>
      ),
    },
    {
      key: 'eta',
      header: t('ETA (current / first)', 'ETA (actuelle / initiale)'),
      label: 'ETA',
      sort: (v) => v.shipment.actual_arrival ?? v.effective.estimated_arrival ?? '',
      cell: (v) => (
        <div className="whitespace-nowrap">
          <div className="flex items-center gap-1.5 text-ink">
            {fmtDate(v.shipment.actual_arrival ?? v.effective.estimated_arrival, lang)}
            {v.shipment.actual_arrival ? <span className="text-[11.5px] text-ok">{t('arrived', 'arrivé')}</span> : <SlipBadge days={v.eta.slipDays} alertDays={alert} />}
          </div>
          {v.eta.originalEta && v.eta.originalEta !== (v.shipment.actual_arrival ?? v.effective.estimated_arrival) ? (
            <div className="text-[11.5px] text-muted">
              {t('first', 'initiale')} {fmtDate(v.eta.originalEta, lang)}
            </div>
          ) : null}
        </div>
      ),
    },
    { key: 'progress', header: t('Progress (est.)', 'Avancement (est.)'), label: t('Progress', 'Avancement'), width: 130, sort: (v) => v.estimate?.progress ?? -1, cell: (v) => <ProgressBar value={v.estimate?.progress ?? null} tone={VOYAGE_STATUS_TONE[v.status]} /> },
    {
      key: 'days',
      header: t('Arrival', 'Arrivée'),
      label: t('Days to arrival', "Jours avant l'arrivée"),
      sort: (v) => (v.arrived ? 9999 : (v.estimate?.daysToEta ?? 9998)),
      cell: (v) => (v.arrived ? <span className="text-muted">{t('arrived', 'arrivé')}</span> : <span className={cx('whitespace-nowrap', (v.estimate?.daysToEta ?? 1) < 0 && 'text-alert')}>{daysText(v.estimate?.daysToEta ?? null, lang)}</span>),
    },
    { key: 'containers', header: t('Cont.', 'Cont.'), label: t('Containers', 'Conteneurs'), align: 'right', sort: (v) => v.containers.length || v.shipment.container_count || 0, cell: (v) => v.containers.length || v.shipment.container_count || <span className="text-faint">—</span> },
    { key: 'bl', header: 'B/L', label: t('Bill of lading', 'Connaissement'), sort: (v) => v.shipment.bill_of_lading_reference ?? '', cell: (v) => (v.shipment.bill_of_lading_reference ? <Mono>{v.shipment.bill_of_lading_reference}</Mono> : <span className="text-faint">—</span>) },
  ];
  return (
    <DataTable
      rows={voyages}
      columns={columns}
      rowKey={(v) => v.shipment.shipment_id}
      onRowClick={(v) => onSelect(v.shipment.shipment_id)}
      rowClassName={(v) => (v.shipment.shipment_id === selectedId ? 'bg-accent-soft/40' : undefined)}
      storageKey="tracking-voyages"
      empty={t('No voyage matches this filter.', 'Aucun voyage ne correspond à ce filtre.')}
      toolbar={<span className="text-[12.5px] text-muted">{t(`${voyages.length} voyage(s) · click a line to see it on the map`, `${voyages.length} voyage(s) · cliquez sur une ligne pour le voir sur la carte`)}</span>}
    />
  );
}

function VoyageCards({ voyages, selectedId, onSelect }: { voyages: VoyageInfo[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const { t, lang } = useT();
  const { settings } = useWorkspace();
  if (!voyages.length) return <p className="rounded-lg bg-surface px-4 py-6 text-center text-[13px] text-muted ring-1 ring-line">{t('No voyage matches this filter.', 'Aucun voyage ne correspond à ce filtre.')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {voyages.map((v) => {
        const r = routeText(v);
        const sel = v.shipment.shipment_id === selectedId;
        return (
          <li key={v.shipment.shipment_id}>
            <button type="button" onClick={() => onSelect(v.shipment.shipment_id)} className={cx('w-full rounded-[var(--radius-card)] border bg-surface px-3.5 py-3 text-left transition-colors', sel ? 'border-accent ring-1 ring-accent/30' : 'border-line hover:border-line-strong')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-ink">{v.effective.vessel_name ?? t('Vessel not named', 'Navire non nommé')}</div>
                  <div className="truncate text-[12.5px] text-muted">
                    {r.main}
                    {r.via ? ` · via ${r.via}` : ''}
                  </div>
                </div>
                <StatusBadge info={v} />
              </div>
              <div className="mt-2.5">
                <ProgressBar value={v.estimate?.progress ?? null} tone={VOYAGE_STATUS_TONE[v.status]} />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12.5px]">
                <span className="flex items-center gap-1.5 text-ink-2">
                  {v.arrived ? t('Arrived', 'Arrivé le') : 'ETA'} {fmtDate(v.shipment.actual_arrival ?? v.effective.estimated_arrival, lang)}
                  {!v.arrived ? <SlipBadge days={v.eta.slipDays} alertDays={settings.tracking.eta_slip_alert_days} /> : null}
                </span>
                <span className="text-muted">
                  {v.deal?.deal_reference ?? ''}
                  {!v.arrived && v.estimate?.daysToEta !== null && v.estimate?.daysToEta !== undefined ? ` · ${daysText(v.estimate.daysToEta, lang)}` : ''}
                </span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
