'use client';
/**
 * Shipments: every lot from preparation to arrival, with loading dates, ETD/ETA and delays.
 * ?filter=preparing|loading_week|at_sea|delayed|arrived (used by the overview tiles).
 */
import { Ship } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { delayReason, hasArrived, SHIPMENT_FILTERS, shipmentMatches, type ShipmentFilter } from '@/components/lists/data';
import { CountLine, DateCell, DealRef, FilterChips, ListSearch, matchesText, useQueryParam } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Dot, PageHeader, type Tone } from '@/components/ui/ui';
import { ShipmentStatus, label } from '@/lib/domain/enums';
import type { Shipment } from '@/lib/domain/schemas';
import { hasDeparted, isLoaded } from '@/lib/engine/checklist';
import { companyName } from '@/lib/engine/dbIndex';
import { etaSlipDays } from '@/lib/engine/workflow';
import { fmtDate, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';

const KEYS = SHIPMENT_FILTERS.map((f) => f.key);

function ShipmentsContent() {
  const { db, index, today, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const [filter, setFilter] = useQueryParam<ShipmentFilter>('filter', KEYS, 'all');
  const [q, setQ] = useState('');
  const rows = useMemo(() => db.shipments.filter((s) => !s.archived), [db.shipments]);
  const counts = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, rows.filter((s) => shipmentMatches(s, k, index, today, settings)).length])) as Record<ShipmentFilter, number>, [rows, index, today, settings]);
  const shown = rows.filter(
    (s) => shipmentMatches(s, filter, index, today, settings) && matchesText(q, s.shipment_reference, index.deals.get(s.deal_id ?? '')?.deal_reference, s.vessel_name, s.voyage_number, s.bill_of_lading_reference, companyName(index, s.supplier_id), companyName(index, s.customer_id), s.commodity),
  );

  const tone = (s: Shipment): Tone => {
    if (delayReason(s, today, settings)) return 'alert';
    if (hasArrived(s)) return 'ok';
    if (hasDeparted(s)) return 'info';
    if (isLoaded(s)) return 'info';
    return 'wait';
  };

  const columns: Column<Shipment>[] = [
    {
      key: 'ref',
      header: t('Shipment', 'Expédition'),
      fixed: true,
      sort: (s) => s.shipment_reference ?? '',
      cell: (s) => (
        <span className="flex flex-col">
          <span className="whitespace-nowrap font-medium">{s.shipment_reference ?? '—'}</span>
          <span className="max-w-[230px] truncate text-[12.5px] font-normal text-muted">{[companyName(index, s.supplier_id), companyName(index, s.customer_id)].filter(Boolean).join(' → ') || ''}</span>
        </span>
      ),
    },
    { key: 'deal', header: t('Deal', 'Affaire'), defaultHidden: true, sort: (s) => index.deals.get(s.deal_id ?? '')?.deal_reference ?? '', cell: (s) => <DealRef id={s.deal_id} tab="shipments" /> },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (s) => s.shipment_status,
      cell: (s) => {
        const why = delayReason(s, today, settings);
        return (
          <span className="inline-flex flex-col items-start gap-0.5">
            {tone(s) === 'alert' ? (
              <Badge tone={tone(s)}>{label(ShipmentStatus, s.shipment_status, lang)}</Badge>
            ) : (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
                <Dot tone={tone(s)} />
                {label(ShipmentStatus, s.shipment_status, lang)}
              </span>
            )}
            {why ? <span className="whitespace-nowrap text-[12.5px] font-medium text-alert">{l(why)}</span> : null}
          </span>
        );
      },
    },
    { key: 'parties', header: t('Supplier and customer', 'Fournisseur et client'), defaultHidden: true, sort: (s) => companyName(index, s.supplier_id), cell: (s) => <span className="line-clamp-2 max-w-[260px]">{[companyName(index, s.supplier_id), companyName(index, s.customer_id)].filter(Boolean).join(' → ') || '—'}</span> },
    { key: 'commodity', header: t('Commodity', 'Marchandise'), defaultHidden: true, cell: (s) => s.commodity ?? '—' },
    {
      key: 'qty',
      header: t('Quantity', 'Quantité'),
      align: 'right',
      sort: (s) => s.shipped_quantity ?? s.expected_quantity,
      cell: (s) => (s.shipped_quantity !== null ? <span className="whitespace-nowrap">{fmtQty(s.shipped_quantity, s.quantity_unit, lang)}</span> : <span className="whitespace-nowrap text-muted" title={t('Expected quantity', 'Quantité prévue')}>{fmtQty(s.expected_quantity, s.quantity_unit, lang)} {t('expected', 'prévus')}</span>),
    },
    { key: 'loading', header: t('Loading', 'Chargement'), sort: (s) => s.actual_loading_date ?? s.expected_loading_date, cell: (s) => (s.actual_loading_date ? <DateCell iso={s.actual_loading_date} actual muted /> : <DateCell iso={s.expected_loading_date} late={!isLoaded(s)} soonDays={isLoaded(s) ? 0 : 7} />) },
    { key: 'dep', header: t('Departure', 'Départ'), sort: (s) => s.actual_departure ?? s.estimated_departure, cell: (s) => (s.actual_departure ? <DateCell iso={s.actual_departure} actual muted /> : <DateCell iso={s.estimated_departure} late={!hasDeparted(s)} />) },
    {
      key: 'arr',
      header: t('Arrival', 'Arrivée'),
      sort: (s) => s.actual_arrival ?? s.estimated_arrival,
      cell: (s) => {
        if (s.actual_arrival) return <DateCell iso={s.actual_arrival} actual muted />;
        const slip = etaSlipDays(s);
        return (
          <span className="inline-flex items-start gap-1.5">
            <DateCell iso={s.estimated_arrival} late={hasDeparted(s)} />
            {slip ? <Badge tone={slip >= settings.tracking.eta_slip_alert_days ? 'alert' : 'wait'} title={t(`First ETA ${fmtDate(s.original_eta, 'en')}`, `ETA initiale ${fmtDate(s.original_eta, 'fr')}`)}>{slip > 0 ? `+${slip}` : slip} {t('d', 'j')}</Badge> : null}
          </span>
        );
      },
    },
    {
      key: 'vessel',
      header: t('Vessel', 'Navire'),
      sort: (s) => s.vessel_name ?? '',
      cell: (s) =>
        s.vessel_name ? (
          <span className="flex flex-col">
            <Link href={routes.tracking(s.shipment_id)} onClick={(e) => e.stopPropagation()} title={t('Vessel tracking', 'Suivi du navire')} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink hover:text-accent hover:underline">
              <Ship size={14} className="shrink-0 text-muted" />
              {s.vessel_name}
            </Link>
            {s.bill_of_lading_reference ? <span className="whitespace-nowrap text-[12.5px] text-muted">B/L {s.bill_of_lading_reference}</span> : null}
          </span>
        ) : (
          <span className="text-faint">—</span>
        ),
    },
    { key: 'route', header: t('Route', 'Trajet'), defaultHidden: true, cell: (s) => <span className="whitespace-nowrap">{portLabel(s.port_of_loading) || '?'} → {portLabel(s.port_of_discharge) || '?'}</span> },
    { key: 'bl', header: t('Bill of lading', 'Connaissement'), defaultHidden: true, sort: (s) => s.bill_of_lading_reference ?? '', cell: (s) => (s.bill_of_lading_reference ? <span>{s.bill_of_lading_reference}</span> : <span className="text-faint">—</span>) },
    { key: 'ctr', header: t('Containers', 'Conteneurs'), align: 'right', defaultHidden: true, sort: (s) => s.container_count, cell: (s) => s.container_count ?? '—' },
  ];

  return (
    <div>
      <PageHeader title={t('Shipments', 'Expéditions')} subtitle={t('Every lot from preparation to arrival. An estimated date turns red when it passes without the actual date.', 'Chaque lot, de la préparation à l’arrivée. Une date estimée passe au rouge si elle est dépassée sans date réelle.')} />
      <div className="mb-4">
        <FilterChips value={filter} onChange={setFilter} options={SHIPMENT_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'delayed' ? 'alert' : f.key === 'loading_week' ? 'wait' : undefined }))} />
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(s) => s.shipment_id}
        rowHref={(s) => (s.deal_id ? routes.deal(s.deal_id, 'shipments') : null)}
        initialSort={{ key: 'ref', dir: 'desc' }}
        storageKey="shipments.v2"
        toolbar={
          <>
            <ListSearch value={q} onChange={setQ} placeholder={t('Shipment, deal, vessel, B/L…', 'Expédition, affaire, navire, B/L…')} />
            <CountLine shown={shown.length} total={rows.length} noun={t('shipments', 'expéditions')} />
          </>
        }
        empty={rows.length ? t('No shipment matches this filter.', 'Aucune expédition ne correspond à ce filtre.') : t('No shipment recorded yet.', 'Aucune expédition enregistrée.')}
      />
    </div>
  );
}

export default function ShipmentsPage() {
  return (
    <Suspense>
      <ShipmentsContent />
    </Suspense>
  );
}
