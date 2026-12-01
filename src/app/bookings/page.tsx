'use client';
/**
 * Bookings: requests to forwarders, confirmations, vessels and cut-off dates.
 * ?filter=pending|confirmed|cutoff7|cancelled (used by the overview tiles).
 */
import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { BOOKING_FILTERS, bookingMatches, CONFIRMED_BOOKING, PENDING_BOOKING, shipmentsWithoutBooking, type BookingFilter } from '@/components/lists/data';
import { CompanyLink, CountLine, DateCell, DealRef, FilterChips, ListSearch, matchesText, useQueryParam } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Notice, PageHeader, type Tone } from '@/components/ui/ui';
import { BookingStatus, label } from '@/lib/domain/enums';
import type { Booking } from '@/lib/domain/schemas';
import { isLoaded } from '@/lib/engine/checklist';
import { companyName } from '@/lib/engine/dbIndex';
import { isOpen, isOverdue } from '@/lib/engine/reminders';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const KEYS = BOOKING_FILTERS.map((f) => f.key);

function BookingsContent() {
  const { db, index, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [filter, setFilter] = useQueryParam<BookingFilter>('filter', KEYS, 'all');
  const [q, setQ] = useState('');
  const rows = useMemo(() => db.bookings.filter((b) => !b.archived), [db.bookings]);
  const counts = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, rows.filter((b) => bookingMatches(b, k, index, today)).length])) as Record<BookingFilter, number>, [rows, index, today]);
  const missing = useMemo(() => shipmentsWithoutBooking(index), [index]);
  const overdueFollowUp = useMemo(() => new Set(db.tasks.filter((x) => isOpen(x) && isOverdue(x, today) && x.rule_id === 'booking_follow_up' && x.related_entity_id).map((x) => x.related_entity_id!)), [db.tasks, today]);
  const shown = rows.filter((b) => bookingMatches(b, filter, index, today) && matchesText(q, b.booking_reference, index.deals.get(b.deal_id ?? '')?.deal_reference, companyName(index, b.freight_forwarder_id), b.shipping_line, b.vessel_name, b.voyage_number));

  const statusTone = (b: Booking): Tone => {
    if (overdueFollowUp.has(b.booking_id)) return 'alert';
    if (CONFIRMED_BOOKING.has(b.booking_status)) return 'ok';
    if (PENDING_BOOKING.has(b.booking_status)) return 'wait';
    return 'na';
  };
  const loaded = (b: Booking) => {
    const s = b.shipment_id ? index.shipments.get(b.shipment_id) : undefined;
    return !!s && isLoaded(s);
  };

  const columns: Column<Booking>[] = [
    { key: 'ref', header: t('Booking', 'Réservation'), fixed: true, sort: (b) => b.booking_reference ?? '', cell: (b) => (b.booking_reference ? <span className="font-mono text-[12.5px]">{b.booking_reference}</span> : <span className="text-muted">{t('no number yet', 'pas encore de numéro')}</span>) },
    { key: 'deal', header: t('Deal', 'Affaire'), sort: (b) => index.deals.get(b.deal_id ?? '')?.deal_reference ?? '', cell: (b) => <DealRef id={b.deal_id} tab="booking" /> },
    { key: 'shipment', header: t('Shipment', 'Expédition'), defaultHidden: true, cell: (b) => (b.shipment_id ? (index.shipments.get(b.shipment_id)?.shipment_reference ?? '—') : '—') },
    { key: 'fwd', header: t('Forwarder', 'Transitaire'), sort: (b) => companyName(index, b.freight_forwarder_id), cell: (b) => <CompanyLink id={b.freight_forwarder_id} /> },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (b) => b.booking_status,
      cell: (b) => (
        <span className="inline-flex flex-col gap-0.5">
          <Badge tone={statusTone(b)}>{label(BookingStatus, b.booking_status, lang)}</Badge>
          {overdueFollowUp.has(b.booking_id) ? <span className="text-[11.5px] text-alert">{t('follow-up overdue', 'relance en retard')}</span> : null}
        </span>
      ),
    },
    { key: 'vessel', header: t('Vessel / voyage', 'Navire / voyage'), sort: (b) => b.vessel_name ?? '', cell: (b) => (b.vessel_name ? `${b.vessel_name}${b.voyage_number ? ` / ${b.voyage_number}` : ''}` : <span className="text-faint">—</span>) },
    { key: 'line', header: t('Shipping line', 'Compagnie'), defaultHidden: true, cell: (b) => b.shipping_line ?? '—' },
    { key: 'route', header: t('Route', 'Trajet'), cell: (b) => <span className="whitespace-nowrap font-mono text-[12px]">{b.port_of_loading ?? '?'} → {b.port_of_discharge ?? '?'}</span> },
    { key: 'ctr', header: t('Containers', 'Conteneurs'), align: 'right', sort: (b) => b.number_of_containers, cell: (b) => (b.number_of_containers ? `${b.number_of_containers} × ${b.container_type ?? ''}` : '—') },
    { key: 'req', header: t('Requested', 'Demandée'), sort: (b) => b.request_date, cell: (b) => <DateCell iso={b.request_date} muted /> },
    { key: 'conf', header: t('Confirmed', 'Confirmée'), sort: (b) => b.confirmation_date, cell: (b) => <DateCell iso={b.confirmation_date} muted /> },
    { key: 'cargo', header: t('Cargo cut-off', 'Clôture marchandise'), sort: (b) => b.cargo_cutoff_date, cell: (b) => <DateCell iso={b.cargo_cutoff_date} late={!loaded(b)} soonDays={loaded(b) ? 0 : 7} muted={loaded(b)} /> },
    { key: 'doccut', header: t('Doc cut-off', 'Clôture doc.'), sort: (b) => b.documentation_cutoff_date, cell: (b) => <DateCell iso={b.documentation_cutoff_date} late={!loaded(b)} soonDays={loaded(b) ? 0 : 7} muted={loaded(b)} /> },
    { key: 'etd', header: 'ETD', sort: (b) => b.estimated_departure, cell: (b) => <DateCell iso={b.estimated_departure} /> },
    { key: 'eta', header: 'ETA', sort: (b) => b.estimated_arrival, cell: (b) => <DateCell iso={b.estimated_arrival} /> },
    { key: 'follow', header: t('Last follow-up', 'Dernière relance'), defaultHidden: true, sort: (b) => b.last_follow_up_date, cell: (b) => <DateCell iso={b.last_follow_up_date} muted /> },
    { key: 'freight', header: t('Freight', 'Fret'), align: 'right', defaultHidden: true, sort: (b) => b.freight_cost, cell: (b) => fmtMoney(b.freight_cost, b.currency, lang) },
  ];

  return (
    <div>
      <PageHeader title={t('Bookings', 'Réservations')} subtitle={t('Booking requests to forwarders, confirmations, vessels and cut-off dates.', 'Demandes de réservation aux transitaires, confirmations, navires et dates de clôture.')} />
      {missing.length ? (
        <div className="mb-3">
          <Notice tone="wait" title={t(`${missing.length} shipment(s) still need a booking request`, `${missing.length} expédition(s) sans demande de réservation`)}>
            <span className="flex flex-wrap gap-x-3 gap-y-1">
              {missing.map((s) => (
                <Link key={s.shipment_id} href={routes.deal(s.deal_id ?? '', 'booking')} className="font-mono text-[12.5px] hover:text-accent hover:underline">
                  {s.shipment_reference ?? s.shipment_id}
                  {s.estimated_departure || s.expected_loading_date ? <span className="ml-1 font-sans text-muted">({t('ship', 'départ')} {fmtDate(s.estimated_departure ?? s.expected_loading_date, lang, { withYear: false })})</span> : null}
                </Link>
              ))}
            </span>
          </Notice>
        </div>
      ) : null}
      <div className="mb-3">
        <FilterChips value={filter} onChange={setFilter} options={BOOKING_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'pending' ? 'wait' : f.key === 'cutoff7' ? 'alert' : undefined }))} />
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(b) => b.booking_id}
        rowHref={(b) => (b.deal_id ? routes.deal(b.deal_id, 'booking') : null)}
        initialSort={{ key: 'deal', dir: 'desc' }}
        storageKey="bookings"
        toolbar={
          <>
            <ListSearch value={q} onChange={setQ} placeholder={t('Booking, deal, vessel, forwarder…', 'Réservation, affaire, navire, transitaire…')} />
            <CountLine shown={shown.length} total={rows.length} noun={t('bookings', 'réservations')} />
          </>
        }
        empty={rows.length ? t('No booking matches this filter.', 'Aucune réservation ne correspond à ce filtre.') : t('No booking recorded yet.', 'Aucune réservation enregistrée.')}
      />
    </div>
  );
}

export default function BookingsPage() {
  return (
    <Suspense>
      <BookingsContent />
    </Suspense>
  );
}
