'use client';
/**
 * Calendrier: cut-offs, loading dates, departures, arrivals, draft-document deadlines, payments,
 * follow-ups and public holidays, derived from the records. Month grid or agenda list (agenda by
 * default on phones; ?view=agenda|month). Overdue items are red; weekends and holidays are tinted.
 * Filters sit behind one "Filtrer" control.
 */
import { CalendarDays, ChevronLeft, ChevronRight, List, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { eventTone, EventRow } from '@/components/dashboard/Feed';
import { useQueryParam } from '@/components/lists/ListBits';
import { SelectField } from '@/components/ui/fields';
import { Button, Card, cx, Dot, EmptyState, PageHeader, Segmented, TONE_DOT, type Tone } from '@/components/ui/ui';
import { addDays, isWorkingDay, parseISODate } from '@/lib/dates';
import { buildCalendar, EVENT_TYPES, filterEvents, type CalendarEvent, type CalendarEventType } from '@/lib/engine/calendar';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { workCalendar } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

type View = 'month' | 'agenda';

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}
function shiftMonth(first: string, n: number): string {
  const d = parseISODate(first);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10);
}
function monthEnd(first: string): string {
  return addDays(shiftMonth(first, 1), -1);
}
const NAV_BTN = 'inline-flex size-10 items-center justify-center rounded-[var(--radius-control)] text-ink-2 transition-colors hover:bg-sunken sm:size-9';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Soft background for an event bar, by state. */
const BAR_BG: Record<Tone, string> = {
  ok: 'bg-ok-soft/70',
  wait: 'bg-wait-soft/80',
  alert: 'bg-alert-soft',
  na: 'bg-sunken',
  info: 'bg-info-soft/80',
  neutral: 'bg-sunken',
  accent: 'bg-accent-soft',
};

function EventBar({ e }: { e: CalendarEvent }) {
  const { l } = useT();
  const tone = eventTone(e);
  return (
    <span className={cx('flex min-w-0 items-center gap-1.5 rounded-[5px] py-[2px] pl-1 pr-1.5 text-[11.5px] leading-tight', BAR_BG[tone], tone === 'alert' ? 'text-alert' : 'text-ink-2')} title={l(e.title)}>
      <span aria-hidden className={cx('h-3 w-[3px] shrink-0 rounded-full', TONE_DOT[tone])} />
      <span className="truncate">{l(e.title)}</span>
    </span>
  );
}

function CalendarContent() {
  const { index, settings, today, views } = useWorkspace();
  const { t, l, lang } = useT();
  const [view, setView] = useQueryParam<View>('view', ['month', 'agenda'], 'month');
  const [first, setFirst] = useState(() => monthStart(today));
  const [selected, setSelected] = useState<string>(today);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [commodityId, setCommodityId] = useState<string | null>(null);
  const [dealId, setDealId] = useState<string | null>(null);
  const [types, setTypes] = useState<CalendarEventType[]>([]);

  // Agenda by default on narrow screens (once, and only when the URL does not ask for a view).
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current) return;
    decided.current = true;
    const url = new URL(window.location.href);
    if (!url.searchParams.get('view') && window.matchMedia('(max-width: 767px)').matches) setView('agenda');
  }, [setView]);

  const all = useMemo(() => buildCalendar(index, settings, today), [index, settings, today]);
  const events = useMemo(() => filterEvents(all, { customerId, supplierId, commodityId, dealId, types }), [all, customerId, supplierId, commodityId, dealId, types]);
  const byDate = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of events) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [events]);

  const loc = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const cal = workCalendar(settings);
  const last = monthEnd(first);
  const monthLabel = cap(new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parseISODate(first)));
  const dayLabel = (iso: string) => cap(new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(parseISODate(iso)));
  const inMonth = events.filter((e) => e.date >= first && e.date <= last);
  const overdueBefore = first <= today && today <= last ? events.filter((e) => e.status === 'overdue' && e.date < first) : [];
  const overdueCount = inMonth.filter((e) => e.status === 'overdue').length + overdueBefore.length;

  const companies = index.db.companies.filter((c) => !c.archived);
  const customerOptions = companies.filter((c) => c.roles.includes('customer')).map((c) => ({ value: c.company_id, label: c.company_name })).sort((a, b) => a.label.localeCompare(b.label));
  const supplierOptions = companies.filter((c) => c.roles.includes('supplier')).map((c) => ({ value: c.company_id, label: c.company_name })).sort((a, b) => a.label.localeCompare(b.label));
  const commodityOptions = index.db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }));
  const dealOptions = views.map((v) => ({ value: v.deal.deal_id, label: v.deal.deal_reference }));
  const activeFilters = [customerId, supplierId, commodityId, dealId].filter(Boolean).length + types.length;
  const clearFilters = () => {
    setTypes([]);
    setCustomerId(null);
    setSupplierId(null);
    setCommodityId(null);
    setDealId(null);
  };

  // Month grid: weeks start on Monday.
  const offset = (parseISODate(first).getUTCDay() + 6) % 7;
  const gridStart = addDays(first, -offset);
  const weeks = Math.ceil((offset + Number(last.slice(8, 10))) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  const weekdayNames = Array.from({ length: 7 }, (_, i) => cap(new Intl.DateTimeFormat(loc, { weekday: 'short', timeZone: 'UTC' }).format(parseISODate(addDays('2024-01-01', i))))); // 2024-01-01 is a Monday

  const goto = (n: number) => {
    const next = shiftMonth(first, n);
    setFirst(next);
    setSelected(monthStart(today) === next ? today : next);
  };

  const holidays = useMemo(() => new Map(all.filter((e) => e.type === 'holiday').map((e) => [e.date, e])), [all]);
  const selectedEvents = byDate.get(selected) ?? [];

  return (
    <div>
      <PageHeader
        title={t('Calendar', 'Calendrier')}
        subtitle={t('Every date comes from a deal, booking, shipment, payment or follow-up. Estimated dates show until the actual date is recorded.', 'Chaque date vient d’une affaire, d’une réservation, d’une expédition, d’un paiement ou d’une relance. Les dates estimées restent affichées tant que la date réelle n’est pas enregistrée.')}
        actions={
          <>
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((o) => !o)}
              className={cx('inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] px-3 text-[13px] font-medium ring-1 ring-inset transition-colors', activeFilters ? 'bg-accent-soft text-accent ring-accent/30' : 'bg-surface text-ink-2 ring-line-strong hover:bg-sunken')}
            >
              <SlidersHorizontal size={14} />
              {t('Filter', 'Filtrer')}
              {activeFilters ? <span className="font-tabular">{activeFilters}</span> : null}
            </button>
            <Segmented<View>
              value={view}
              onChange={setView}
              options={[
                { key: 'month', label: t('Month', 'Mois'), icon: <CalendarDays size={14} /> },
                { key: 'agenda', label: t('Agenda', 'Agenda'), icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {filtersOpen ? (
        <div className="mb-5 flex flex-col gap-3 rounded-[var(--radius-card)] bg-surface p-4 shadow-[0_0_0_1px_rgba(19,38,42,0.06)]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SelectField label={t('Customer', 'Client')} value={customerId} onChange={setCustomerId} options={customerOptions} placeholder={t('All', 'Tous')} />
            <SelectField label={t('Supplier', 'Fournisseur')} value={supplierId} onChange={setSupplierId} options={supplierOptions} placeholder={t('All', 'Tous')} />
            <SelectField label={t('Commodity', 'Marchandise')} value={commodityId} onChange={setCommodityId} options={commodityOptions} placeholder={t('All', 'Toutes')} />
            <SelectField label={t('Deal', 'Affaire')} value={dealId} onChange={setDealId} options={dealOptions} placeholder={t('All', 'Toutes')} />
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Event types', "Types d'événement")}>
            {EVENT_TYPES.map((et) => {
              const on = types.includes(et.type);
              return (
                <button
                  key={et.type}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setTypes((cur) => (on ? cur.filter((x) => x !== et.type) : [...cur, et.type]))}
                  className={cx('inline-flex h-8 shrink-0 items-center rounded-full px-3 text-[12.5px] font-medium ring-1 ring-inset transition-colors', on ? 'bg-ink text-white ring-ink' : 'bg-surface text-ink-2 ring-line-strong hover:bg-sunken')}
                >
                  {l(et.label)}
                </button>
              );
            })}
            {activeFilters ? (
              <button type="button" onClick={clearFilters} className="inline-flex h-8 shrink-0 items-center rounded-full px-3 text-[12.5px] font-medium text-accent hover:underline">
                {t('Clear filters', 'Effacer les filtres')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 px-3 py-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={() => goto(-1)} aria-label={t('Previous month', 'Mois précédent')} className={NAV_BTN}>
              <ChevronLeft size={18} />
            </button>
            <button type="button" onClick={() => goto(1)} aria-label={t('Next month', 'Mois suivant')} className={NAV_BTN}>
              <ChevronRight size={18} />
            </button>
            <h2 className="ml-1.5 truncate text-heading font-semibold text-ink">{monthLabel}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {overdueCount ? <span className="hidden text-[13px] font-medium text-alert sm:inline">{t(`${overdueCount} overdue`, `${overdueCount} en retard`)}</span> : null}
            <Button
              size="sm"
              onClick={() => {
                setFirst(monthStart(today));
                setSelected(today);
              }}
            >
              {t('Today', "Aujourd'hui")}
            </Button>
          </div>
        </div>

        {view === 'month' ? (
          <div>
            <div className="grid grid-cols-7 px-1 text-[12px] text-muted sm:px-2">
              {weekdayNames.map((w) => (
                <div key={w} className="px-1.5 pb-2">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 px-1 sm:px-2">
              {cells.map((iso) => {
                const dayEvents = byDate.get(iso) ?? [];
                const out = iso < first || iso > last;
                const nonWorking = !isWorkingDay(iso, cal);
                const holiday = holidays.get(iso);
                const work = dayEvents.filter((e) => e.type !== 'holiday');
                const isToday = iso === today;
                const isSelected = selected === iso;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelected(iso)}
                    aria-pressed={isSelected}
                    aria-label={`${dayLabel(iso)}${work.length ? `, ${work.length} ${t(work.length > 1 ? 'events' : 'event', work.length > 1 ? 'événements' : 'événement')}` : ''}${holiday ? `, ${l(holiday.title)}` : ''}`}
                    className={cx(
                      'flex min-h-[58px] min-w-0 flex-col items-stretch gap-1 border-t border-line p-1 text-left transition-colors sm:min-h-[112px] sm:p-1.5',
                      nonWorking ? 'bg-canvas/70' : 'bg-surface',
                      isSelected ? 'bg-accent-soft/50' : 'hover:bg-canvas/50',
                    )}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className={cx('inline-flex size-7 items-center justify-center rounded-full font-tabular text-[13px]', isToday ? 'bg-accent font-semibold text-white' : out ? 'text-faint' : nonWorking ? 'text-muted' : 'text-ink')}>{Number(iso.slice(8, 10))}</span>
                      {work.some((e) => e.status === 'overdue') ? <Dot tone="alert" className="sm:hidden" /> : null}
                    </span>
                    {holiday ? <span className="hidden truncate px-1 text-[11px] text-muted sm:block">{l(holiday.title)}</span> : null}
                    <span className={cx('flex flex-wrap gap-0.5 px-1 sm:hidden', out && 'opacity-50')}>
                      {work.slice(0, 4).map((e) => (
                        <Dot key={e.id} tone={eventTone(e)} className="size-1.5" />
                      ))}
                    </span>
                    <span className={cx('hidden min-w-0 flex-col gap-[3px] sm:flex', out && 'opacity-50')}>
                      {work.slice(0, 3).map((e) => (
                        <EventBar key={e.id} e={e} />
                      ))}
                      {work.length > 3 ? <span className="px-1 text-[11.5px] font-medium text-muted">+{work.length - 3}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="border-t border-line px-4 py-4 sm:px-5">
              <h3 className="text-[14px] font-semibold text-ink">
                {dayLabel(selected)}
                {selected === today ? <span className="ml-2 font-normal text-accent">{t('today', "aujourd'hui")}</span> : null}
                {!isWorkingDay(selected, cal) ? <span className="ml-2 text-[13px] font-normal text-muted">{t('non-working day', 'jour non ouvré')}</span> : null}
              </h3>
              {selectedEvents.length ? (
                <div className="mt-1 divide-y divide-line">
                  {selectedEvents.map((e) => (
                    <EventRow key={e.id} e={e} showDate={false} />
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-[13.5px] text-muted">{t('Nothing on this day.', 'Rien ce jour-là.')}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="border-t border-line px-4 py-4 sm:px-5">
            {overdueBefore.length ? (
              <section className="mb-6">
                <h3 className="text-[14px] font-semibold text-alert">{t('Still overdue from earlier months', 'Toujours en retard, des mois précédents')}</h3>
                <div className="mt-1 divide-y divide-line">
                  {overdueBefore.map((e) => (
                    <EventRow key={e.id} e={e} />
                  ))}
                </div>
              </section>
            ) : null}
            {inMonth.length ? (
              <div className="flex flex-col gap-5">
                {[...new Set(inMonth.map((e) => e.date))].map((iso) => (
                  <section key={iso} className={cx(!isWorkingDay(iso, cal) && '-mx-2 rounded-[var(--radius-control)] bg-canvas/70 px-2 pt-1')}>
                    <h3 className={cx('flex flex-wrap items-baseline gap-x-2 text-[14px] font-semibold', iso === today ? 'text-accent' : 'text-ink')}>
                      {dayLabel(iso)}
                      {iso === today ? <span className="font-normal">{t('today', "aujourd'hui")}</span> : null}
                      {!isWorkingDay(iso, cal) ? <span className="text-[13px] font-normal text-muted">{t('non-working day', 'jour non ouvré')}</span> : null}
                    </h3>
                    <div className="divide-y divide-line">
                      {(byDate.get(iso) ?? []).map((e) => (
                        <EventRow key={e.id} e={e} showDate={false} />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <EmptyState title={activeFilters ? t('Nothing matches these filters this month', 'Rien ne correspond à ces filtres ce mois-ci') : t('Nothing scheduled this month', 'Rien de prévu ce mois-ci')} />
            )}
          </div>
        )}
      </Card>
      <p className="mt-3 text-[13px] text-muted">
        {t('Public holidays come from Settings and are skipped when counting working days.', 'Les jours fériés viennent des Paramètres et sont exclus du décompte des jours ouvrés.')}{' '}
        <Link href={routes.settings('reminders')} className="text-accent hover:underline">
          {t('Edit holidays', 'Modifier les jours fériés')}
        </Link>
      </p>
    </div>
  );
}

export default function CalendarPage() {
  return (
    <Suspense>
      <CalendarContent />
    </Suspense>
  );
}
