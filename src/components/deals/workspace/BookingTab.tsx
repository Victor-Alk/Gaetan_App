'use client';
/**
 * Bookings with the forwarder: current and past (amended, cancelled, replaced), with vessel,
 * dates, cut-offs and containers. Follow-ups are one click away.
 */
import { AlertTriangle, CalendarCheck, MessageSquare, PenLine, Plus, Repeat } from 'lucide-react';
import { useState } from 'react';
import { markBookingFollowedUp, replaceBooking } from '@/lib/actions/deals';
import { diffDays } from '@/lib/dates';
import { BookingStatus, label, type BookingStatus as BStatus } from '@/lib/domain/enums';
import type { Booking } from '@/lib/domain/schemas';
import { fmtDate, fmtMoney, fmtNumber, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';
import { Badge, Button, Card, EmptyState, Section, cx, type Tone } from '../../ui/ui';
import { ActionMenu, CompanyLink, Fact, useQuickAction } from '../common';
import { BookingForm } from '../forms';
import type { TabProps } from './types';

export function bookingTone(s: BStatus): Tone {
  if (s === 'confirmed' || s === 'received') return 'ok';
  if (s === 'amended') return 'info';
  if (s === 'cancelled' || s === 'replaced' || s === 'not_required') return 'na';
  return 'wait';
}

export function BookingTab({ view, openComposer }: TabProps) {
  const { store, today, settings } = useWorkspace();
  const { t, lang } = useT();
  const quick = useQuickAction();
  const deal = view.deal;
  const [editing, setEditing] = useState<{ record: Booking | null; replacing?: Booking } | null>(null);
  const bookings = [...view.bookings].sort((a, b) => {
    const inactive = (x: Booking) => (['cancelled', 'replaced'].includes(x.booking_status) ? 1 : 0);
    return inactive(a) - inactive(b) || (b.request_date ?? b.created_at).localeCompare(a.request_date ?? a.created_at);
  });

  const cutoff = (date: string | null, b: Booking) => {
    if (!date) return null;
    const days = diffDays(today, date);
    const shipment = view.shipments.find((s) => s.shipment_id === b.shipment_id);
    const loaded = !!shipment && (!!shipment.actual_loading_date || ['container_loaded', 'awaiting_departure', 'departed', 'in_transit', 'arrived', 'delivered'].includes(shipment.shipment_status));
    const soon = !loaded && days >= 0 && days <= settings.reminders.cutoff_alert_days;
    return (
      <span className={cx(soon && 'font-medium text-alert')}>
        {soon ? <AlertTriangle size={13} className="mr-1 inline -translate-y-px" /> : null}
        {fmtDate(date, lang)}
        <span className={cx(soon ? 'text-alert' : 'text-muted')}>, {fmtRelative(date, today, lang)}</span>
      </span>
    );
  };

  return (
    <Section
      id="deal-booking"
      title={t('Booking', 'Réservation')}
      description={
        !deal.booking_required
          ? t('No booking needed: the freight is arranged by the counterparty. Change it in Edit if that is no longer true.', "Pas de réservation nécessaire : le fret est organisé par la contrepartie. Modifiez-le dans Modifier si ce n'est plus le cas.")
          : bookings.length > 1
            ? t(`${bookings.length} bookings, current first`, `${bookings.length} réservations, la plus récente en premier`)
            : undefined
      }
      action={
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" icon={<MessageSquare size={14} />} onClick={() => openComposer({ kind: 'request_booking' })}>
            <span className="hidden sm:inline">{t('Request a booking', 'Demander une réservation')}</span>
          </Button>
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEditing({ record: null })}>
            {t('Add', 'Ajouter')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {bookings.length === 0 ? (
          <Card>
            <EmptyState
              title={t('No booking yet', 'Aucune réservation')}
              action={
                deal.booking_required ? (
                  <Button size="sm" icon={<MessageSquare size={14} />} onClick={() => openComposer({ kind: 'request_booking' })}>
                    {t('Prepare the booking request', 'Préparer la demande de réservation')}
                  </Button>
                ) : undefined
              }
            >
              {deal.booking_required ? t('Ask the forwarder for a booking, then record it here when it is confirmed.', 'Demandez une réservation au transitaire, puis enregistrez-la ici une fois confirmée.') : null}
            </EmptyState>
          </Card>
        ) : null}
        {bookings.map((b) => {
          const inactive = ['cancelled', 'replaced'].includes(b.booking_status);
          const replaces = b.replaces_booking_id ? view.bookings.find((x) => x.booking_id === b.replaces_booking_id) : null;
          const replacedBy = view.bookings.find((x) => x.replaces_booking_id === b.booking_id);
          const shipment = view.shipments.find((s) => s.shipment_id === b.shipment_id);
          const waiting = ['requested', 'awaiting_forwarder', 'request_pending', 'required'].includes(b.booking_status);
          const meta = [
            b.shipping_line,
            shipment ? t(`lot ${shipment.shipment_reference ?? ''}`, `lot ${shipment.shipment_reference ?? ''}`) : null,
            replaces ? t(`replaces ${replaces.booking_reference ?? 'an earlier booking'}`, `remplace ${replaces.booking_reference ?? 'une réservation antérieure'}`) : null,
            replacedBy ? t(`replaced by ${replacedBy.booking_reference ?? 'a new booking'}`, `remplacée par ${replacedBy.booking_reference ?? 'une nouvelle réservation'}`) : null,
          ].filter(Boolean);
          return (
            <Card key={b.booking_id} className={cx(inactive && 'opacity-75')} padded={false}>
              <div className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="text-[15.5px] font-semibold text-ink">{b.booking_reference ?? t('No booking number yet', 'Pas encore de numéro')}</h3>
                      <Badge tone={bookingTone(b.booking_status)}>{label(BookingStatus, b.booking_status, lang)}</Badge>
                    </div>
                    <div className="mt-0.5 text-[14px] text-muted">
                      {t('Forwarder', 'Transitaire')} <CompanyLink id={b.freight_forwarder_id} quiet />
                      {meta.length ? `, ${meta.join(', ')}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {waiting ? (
                      <Button size="sm" variant="ghost" icon={<CalendarCheck size={14} />} onClick={() => quick(() => markBookingFollowedUp(store, b, today, { source: 'deal-booking' }), t('Follow-up recorded for today', "Relance enregistrée aujourd'hui"))}>
                        {t('Followed up today', "Relancé aujourd'hui")}
                      </Button>
                    ) : null}
                    {waiting ? (
                      <Button size="sm" icon={<MessageSquare size={14} />} onClick={() => openComposer({ kind: 'request_booking_confirmation', companyId: b.freight_forwarder_id })}>
                        {t('Chase the forwarder', 'Relancer le transitaire')}
                      </Button>
                    ) : null}
                    <ActionMenu
                      variant="ghost"
                      items={[
                        { label: t('Edit', 'Modifier'), icon: <PenLine size={14} />, onClick: () => setEditing({ record: b }) },
                        !inactive && { label: t('Record a replacement booking', 'Enregistrer une réservation de remplacement'), icon: <Repeat size={14} />, onClick: () => setEditing({ record: null, replacing: b }) },
                      ]}
                    />
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-3 lg:grid-cols-6">
                  <Fact label={t('Vessel and voyage', 'Navire et voyage')}>{b.vessel_name ? `${b.vessel_name}${b.voyage_number ? `, ${b.voyage_number}` : ''}` : null}</Fact>
                  <Fact label={t('Route', 'Trajet')}>{b.port_of_loading || b.port_of_discharge ? `${portLabel(b.port_of_loading) || '?'} → ${portLabel(b.port_of_discharge) || '?'}` : null}</Fact>
                  <Fact label={t('Departure (ETD)', 'Départ (ETD)')}>{b.estimated_departure ? fmtDate(b.estimated_departure, lang) : null}</Fact>
                  <Fact label={t('Arrival (ETA)', 'Arrivée (ETA)')}>{b.estimated_arrival ? fmtDate(b.estimated_arrival, lang) : null}</Fact>
                  <Fact label={t('Cargo cut-off', 'Clôture marchandise')}>{cutoff(b.cargo_cutoff_date, b)}</Fact>
                  <Fact label={t('Documentation cut-off', 'Clôture documentaire')}>{cutoff(b.documentation_cutoff_date, b)}</Fact>
                  <Fact label={t('Containers', 'Conteneurs')}>{b.number_of_containers !== null ? `${fmtNumber(b.number_of_containers, lang)} × ${b.container_type ?? '?'}` : b.container_type}</Fact>
                  <Fact label={t('Freight', 'Fret')}>{b.freight_cost !== null ? fmtMoney(b.freight_cost, b.currency, lang) : null}</Fact>
                  <Fact label={t('Requested', 'Demandée')}>{b.request_date ? fmtDate(b.request_date, lang) : null}</Fact>
                  <Fact label={t('Confirmed', 'Confirmée')}>{b.confirmation_date ? fmtDate(b.confirmation_date, lang) : null}</Fact>
                  <Fact label={t('Last follow-up', 'Dernière relance')}>{b.last_follow_up_date ? `${fmtDate(b.last_follow_up_date, lang)}, ${fmtRelative(b.last_follow_up_date, today, lang)}` : null}</Fact>
                  <Fact label={t('Next follow-up', 'Prochaine relance')}>{b.next_follow_up_date ? fmtDate(b.next_follow_up_date, lang) : null}</Fact>
                </div>
                {b.notes ? <p className="mt-3 max-w-[75ch] whitespace-pre-line text-[14.5px] text-ink-2">{b.notes}</p> : null}
              </div>
            </Card>
          );
        })}
      </div>
      {editing ? (
        <BookingForm
          deal={deal}
          record={editing.record}
          initial={editing.replacing ? { replaces_booking_id: editing.replacing.booking_id, shipment_id: editing.replacing.shipment_id, freight_forwarder_id: editing.replacing.freight_forwarder_id, container_type: editing.replacing.container_type, number_of_containers: editing.replacing.number_of_containers, port_of_loading: editing.replacing.port_of_loading, port_of_discharge: editing.replacing.port_of_discharge } : undefined}
          onSave={editing.replacing ? (values) => replaceBooking(store, editing.replacing!, values, { source: 'deal-booking' }) : undefined}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Section>
  );
}
