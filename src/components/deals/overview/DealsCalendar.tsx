'use client';
/**
 * Month calendar of each deal's key dates: expected shipment, loading, ETD / ETA, cut-offs and
 * payment due dates. A list on phones, a month grid on larger screens.
 */
import { ChevronLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { addDays, parseISODate } from '@/lib/dates';
import type { Label } from '@/lib/domain/enums';
import type { DbIndex } from '@/lib/engine/dbIndex';
import type { DealView } from '@/lib/engine/workflow';
import { fmtDate } from '@/lib/format';
import { routes } from '@/lib/routes';
import { Button, Dot, cx, type Tone } from '../../ui/ui';
import type { CellCtx } from './columns';

export type CalEvent = { date: string; dealId: string; ref: string; label: Label; tone: Tone; tab?: string };

const L = (en: string, fr: string): Label => ({ en, fr });

export function dealEvents(rows: DealView[], index: DbIndex, today: string): CalEvent[] {
  const out = new Map<string, CalEvent>();
  const add = (e: CalEvent) => {
    const k = `${e.dealId}|${e.label.en}|${e.date}`;
    if (!out.has(k)) out.set(k, e);
  };
  for (const v of rows) {
    const d = v.deal;
    const base = { dealId: d.deal_id, ref: d.deal_reference };
    if (d.expected_shipment_date && !d.actual_shipment_date) add({ ...base, date: d.expected_shipment_date, label: L('Expected shipment', 'Expédition prévue'), tone: 'info', tab: 'shipments' });
    for (const b of v.bookings) {
      if (['cancelled', 'replaced', 'not_required'].includes(b.booking_status)) continue;
      const ship = v.shipments.find((s) => s.shipment_id === b.shipment_id);
      const loaded = !!ship && (!!ship.actual_loading_date || ['container_loaded', 'awaiting_departure', 'departed', 'in_transit', 'arrived', 'delivered'].includes(ship.shipment_status));
      if (b.cargo_cutoff_date) add({ ...base, date: b.cargo_cutoff_date, label: L('Cargo cut-off', 'Clôture marchandise'), tone: loaded ? 'na' : 'alert', tab: 'booking' });
      if (b.documentation_cutoff_date) add({ ...base, date: b.documentation_cutoff_date, label: L('Doc. cut-off', 'Clôture doc.'), tone: loaded ? 'na' : 'alert', tab: 'booking' });
      if (b.estimated_departure && !ship?.actual_departure) add({ ...base, date: b.estimated_departure, label: L(`ETD${b.vessel_name ? ` ${b.vessel_name}` : ''}`, `ETD${b.vessel_name ? ` ${b.vessel_name}` : ''}`), tone: 'info', tab: 'booking' });
      if (b.estimated_arrival && !ship) add({ ...base, date: b.estimated_arrival, label: L('ETA', 'ETA'), tone: 'info', tab: 'booking' });
    }
    for (const s of v.shipments) {
      const lot = v.shipments.length > 1 ? ` ${s.shipment_reference?.split('-').pop() ?? ''}` : '';
      if (s.actual_loading_date) add({ ...base, date: s.actual_loading_date, label: L(`Loaded${lot}`, `Chargé${lot}`), tone: 'ok', tab: 'shipments' });
      else if (s.expected_loading_date) add({ ...base, date: s.expected_loading_date, label: L(`Loading${lot}`, `Chargement${lot}`), tone: s.expected_loading_date < today ? 'alert' : 'info', tab: 'shipments' });
      if (s.actual_departure) add({ ...base, date: s.actual_departure, label: L(`Departed${lot}`, `Parti${lot}`), tone: 'ok', tab: 'shipments' });
      else if (s.estimated_departure) add({ ...base, date: s.estimated_departure, label: L(`ETD${lot}`, `ETD${lot}`), tone: 'info', tab: 'shipments' });
      if (s.actual_arrival) add({ ...base, date: s.actual_arrival, label: L(`Arrived${lot}`, `Arrivé${lot}`), tone: 'ok', tab: 'shipments' });
      else if (s.estimated_arrival) add({ ...base, date: s.estimated_arrival, label: L(`ETA${lot}`, `ETA${lot}`), tone: 'info', tab: 'shipments' });
    }
    for (const p of index.paymentsByDeal.get(d.deal_id) ?? []) {
      if (p.archived || p.payment_status === 'cancelled' || !p.due_date) continue;
      const paid = p.payment_status === 'paid';
      const inc = p.payment_direction === 'incoming';
      add({
        ...base,
        date: p.due_date,
        label: inc ? L(paid ? 'Received' : 'Payment due in', paid ? 'Reçu' : 'Encaissement dû') : L(paid ? 'Paid' : 'Payment due out', paid ? 'Payé' : 'Paiement dû'),
        tone: paid ? 'ok' : p.due_date < today ? 'alert' : 'wait',
        tab: 'payments',
      });
    }
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
}

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function shiftMonth(iso: string, n: number): string {
  const d = parseISODate(monthStart(iso));
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  return t.toISOString().slice(0, 10);
}

function EventChip({ e, ctx }: { e: CalEvent; ctx: CellCtx }) {
  return (
    <Link href={routes.deal(e.dealId, e.tab)} title={`${e.ref} — ${ctx.l(e.label)}`} className="flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] leading-tight hover:bg-sunken">
      <Dot tone={e.tone} />
      <span className="shrink-0 font-mono text-[10.5px] text-muted">{e.ref.slice(-4)}</span>
      <span className="truncate text-ink">{ctx.l(e.label)}</span>
    </Link>
  );
}

export function DealsCalendar({ rows, ctx }: { rows: DealView[]; ctx: CellCtx }) {
  const [month, setMonth] = useState(() => monthStart(ctx.today));
  const [selected, setSelected] = useState<string | null>(null);
  const events = useMemo(() => dealEvents(rows, ctx.index, ctx.today), [rows, ctx.index, ctx.today]);
  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const e of events) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [events]);

  const first = parseISODate(month);
  const offset = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const gridStart = addDays(month, -offset);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const monthKey = month.slice(0, 7);
  const monthEvents = events.filter((e) => e.date.startsWith(monthKey));
  const title = new Intl.DateTimeFormat(ctx.lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(ctx.lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(parseISODate(addDays('2024-01-01', i))));

  const agenda = (list: CalEvent[]) => {
    const groups = new Map<string, CalEvent[]>();
    for (const e of list) groups.set(e.date, [...(groups.get(e.date) ?? []), e]);
    if (!groups.size) return <div className="px-3 py-6 text-center text-[13px] text-muted">{ctx.t('No dates this month for these deals.', 'Aucune date ce mois-ci pour ces affaires.')}</div>;
    return (
      <ul className="divide-y divide-line">
        {[...groups.entries()].map(([date, evs]) => (
          <li key={date} className="flex gap-3 px-3 py-2">
            <div className={cx('w-16 shrink-0 text-[12px] font-medium', date === ctx.today ? 'text-accent' : date < ctx.today ? 'text-muted' : 'text-ink')}>{fmtDate(date, ctx.lang, { withYear: false })}</div>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {evs.map((e, i) => (
                <Link key={i} href={routes.deal(e.dealId, e.tab)} className="flex min-w-0 items-center gap-1.5 text-[12.5px] hover:text-accent">
                  <Dot tone={e.tone} />
                  <span className="shrink-0 font-mono text-[12px]">{e.ref}</span>
                  <span className="truncate text-ink-2">{ctx.l(e.label)}</span>
                </Link>
              ))}
            </div>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="ghost" aria-label={ctx.t('Previous month', 'Mois précédent')} onClick={() => setMonth((m) => shiftMonth(m, -1))} icon={<ChevronLeft size={15} />} />
          <h2 className="min-w-[140px] text-center text-[14px] font-semibold capitalize text-ink">{title}</h2>
          <Button size="sm" variant="ghost" aria-label={ctx.t('Next month', 'Mois suivant')} onClick={() => setMonth((m) => shiftMonth(m, 1))} icon={<ChevronRight size={15} />} />
          <Button size="sm" onClick={() => setMonth(monthStart(ctx.today))}>
            {ctx.t('Today', "Aujourd'hui")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Dot tone="alert" /> {ctx.t('Cut-off / overdue', 'Clôture / en retard')}
          </span>
          <span className="inline-flex items-center gap-1">
            <Dot tone="wait" /> {ctx.t('Payment due', 'Paiement dû')}
          </span>
          <span className="inline-flex items-center gap-1">
            <Dot tone="info" /> {ctx.t('Planned', 'Prévu')}
          </span>
          <span className="inline-flex items-center gap-1">
            <Dot tone="ok" /> {ctx.t('Done', 'Fait')}
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface md:hidden">{agenda(monthEvents)}</div>

      <div className="hidden overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface md:block">
        <div className="grid grid-cols-7 border-b border-line bg-[#f8f9f7]">
          {weekdays.map((w) => (
            <div key={w} className="px-2 py-1.5 text-[11.5px] font-medium capitalize text-muted">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((day) => {
            const evs = byDay.get(day) ?? [];
            const inMonth = day.startsWith(monthKey);
            return (
              <div key={day} className={cx('min-h-[104px] border-b border-r border-line p-1 [&:nth-child(7n)]:border-r-0', !inMonth && 'bg-canvas/60', selected === day && 'ring-2 ring-inset ring-accent/40')}>
                <div className={cx('mb-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[11.5px] font-tabular', day === ctx.today ? 'bg-accent font-semibold text-white' : inMonth ? 'text-ink-2' : 'text-faint')}>{Number(day.slice(8))}</div>
                <div className="flex flex-col">
                  {evs.slice(0, 3).map((e, i) => (
                    <EventChip key={i} e={e} ctx={ctx} />
                  ))}
                  {evs.length > 3 ? (
                    <button type="button" onClick={() => setSelected(day)} className="px-1 text-left text-[11px] font-medium text-accent hover:underline">
                      +{evs.length - 3} {ctx.t('more', 'de plus')}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {selected ? (
        <div className="hidden overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface md:block">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[13px] font-semibold">{fmtDate(selected, ctx.lang)}</span>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
              {ctx.t('Close', 'Fermer')}
            </Button>
          </div>
          {agenda(byDay.get(selected) ?? [])}
        </div>
      ) : null}
    </div>
  );
}
