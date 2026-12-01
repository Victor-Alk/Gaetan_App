'use client';
/**
 * Calendar: cut-offs, loading dates, departures, arrivals, draft-document deadlines, payments,
 * follow-ups and public holidays, derived from the records. Month grid or agenda list (agenda by
 * default on narrow screens). Overdue items are red; weekends and holidays are greyed.
 */
import { CalendarDays, ChevronLeft, ChevronRight, List } from 'lucide-react';
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { eventTone, EventRow } from '@/components/dashboard/Feed';
import { useQueryParam } from '@/components/lists/ListBits';
import { SelectField } from '@/components/ui/fields';
import { Button, Card, cx, Dot, EmptyState, PageHeader, Segmented, TONE_CLASSES } from '@/components/ui/ui';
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

function CalendarContent() {
  const { index, settings, today, views } = useWorkspace();
  const { t, l, lang } = useT();
  const [view, setView] = useQueryParam<View>('view', ['month', 'agenda'], 'month');
  const [first, setFirst] = useState(() => monthStart(today));
  const [selected, setSelected] = useState<string>(today);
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

  const cal = workCalendar(settings);
  const last = monthEnd(first);
  const monthLabel = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parseISODate(first));
  const inMonth = events.filter((e) => e.date >= first && e.date <= last);
  const overdueBefore = first <= today && today <= last ? events.filter((e) => e.status === 'overdue' && e.date < first) : [];
  const overdueCount = inMonth.filter((e) => e.status === 'overdue').length + overdueBefore.length;

  const companies = index.db.companies.filter((c) => !c.archived);
  const customerOptions = companies.filter((c) => c.roles.includes('customer')).map((c) => ({ value: c.company_id, label: c.company_name })).sort((a, b) => a.label.localeCompare(b.label));
  const supplierOptions = companies.filter((c) => c.roles.includes('supplier')).map((c) => ({ value: c.company_id, label: c.company_name })).sort((a, b) => a.label.localeCompare(b.label));
  const commodityOptions = index.db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }));
  const dealOptions = views.map((v) => ({ value: v.deal.deal_id, label: v.deal.deal_reference }));
  const filtersOn = !!(customerId || supplierId || commodityId || dealId || types.length);

  // Month grid: weeks start on Monday.
  const offset = (parseISODate(first).getUTCDay() + 6) % 7;
  const gridStart = addDays(first, -offset);
  const weeks = Math.ceil((offset + Number(last.slice(8, 10))) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i));
  const weekdayNames = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(parseISODate(addDays('2024-01-01', i)))); // 2024-01-01 is a Monday

  const goto = (n: number) => {
    const next = shiftMonth(first, n);
    setFirst(next);
    setSelected(monthStart(today) === next ? today : next);
  };

  const holidays = useMemo(() => new Map(all.filter((e) => e.type === 'holiday').map((e) => [e.date, e])), [all]);
  const holidayName = (iso: string) => holidays.get(iso);

  return (
    <div>
      <PageHeader
        title={t('Calendar', 'Calendrier')}
        subtitle={t('Every date comes from a deal, booking, shipment, payment or task. Estimated dates are shown until the actual date is recorded.', 'Chaque date provient d’une affaire, réservation, expédition, paiement ou tâche. Les dates estimées s’affichent tant que la date réelle n’est pas enregistrée.')}
        actions={
          <Segmented<View>
            value={view}
            onChange={setView}
            options={[
              { key: 'month', label: t('Month', 'Mois'), icon: <CalendarDays size={14} /> },
              { key: 'agenda', label: t('Agenda', 'Agenda'), icon: <List size={14} /> },
            ]}
          />
        }
      />

      <div className="mb-3 flex flex-col gap-2.5">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <SelectField label={t('Customer', 'Client')} value={customerId} onChange={setCustomerId} options={customerOptions} placeholder={t('All', 'Tous')} />
          <SelectField label={t('Supplier', 'Fournisseur')} value={supplierId} onChange={setSupplierId} options={supplierOptions} placeholder={t('All', 'Tous')} />
          <SelectField label={t('Commodity', 'Marchandise')} value={commodityId} onChange={setCommodityId} options={commodityOptions} placeholder={t('All', 'Toutes')} />
          <SelectField label={t('Deal', 'Affaire')} value={dealId} onChange={setDealId} options={dealOptions} placeholder={t('All', 'Toutes')} />
        </div>
        <div className="scroll-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label={t('Event types', "Types d'événement")}>
          {EVENT_TYPES.map((et) => {
            const on = types.includes(et.type);
            return (
              <button
                key={et.type}
                type="button"
                aria-pressed={on}
                onClick={() => setTypes((cur) => (on ? cur.filter((x) => x !== et.type) : [...cur, et.type]))}
                className={cx('inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium ring-1 ring-inset', on ? 'bg-ink text-white ring-ink' : 'bg-surface text-ink-2 ring-line-strong hover:bg-sunken')}
              >
                {l(et.label)}
              </button>
            );
          })}
          {filtersOn ? (
            <button
              type="button"
              onClick={() => {
                setTypes([]);
                setCustomerId(null);
                setSupplierId(null);
                setCommodityId(null);
                setDealId(null);
              }}
              className="inline-flex h-7 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium text-accent hover:underline"
            >
              {t('Clear filters', 'Effacer les filtres')}
            </button>
          ) : null}
        </div>
      </div>

      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" icon={<ChevronLeft size={16} />} onClick={() => goto(-1)} aria-label={t('Previous month', 'Mois précédent')} />
            <Button size="sm" variant="ghost" icon={<ChevronRight size={16} />} onClick={() => goto(1)} aria-label={t('Next month', 'Mois suivant')} />
            <h2 className="ml-1 text-[14.5px] font-semibold capitalize text-ink">{monthLabel}</h2>
          </div>
          <div className="flex items-center gap-2">
            {overdueCount ? <span className="text-[12px] font-medium text-alert">{t(`${overdueCount} overdue`, `${overdueCount} en retard`)}</span> : null}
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
            <div className="grid grid-cols-7 border-b border-line bg-canvas/70 text-center text-[11.5px] font-medium capitalize text-muted">
              {weekdayNames.map((w) => (
                <div key={w} className="py-1.5">
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((iso) => {
                const dayEvents = byDate.get(iso) ?? [];
                const out = iso < first || iso > last;
                const nonWorking = !isWorkingDay(iso, cal);
                const holiday = holidayName(iso);
                const work = dayEvents.filter((e) => e.type !== 'holiday');
                const isToday = iso === today;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelected(iso)}
                    aria-pressed={selected === iso}
                    aria-label={`${iso}${work.length ? ` — ${work.length}` : ''}`}
                    className={cx(
                      'flex min-h-[64px] flex-col items-stretch gap-0.5 border-b border-r border-line p-1 text-left align-top transition-colors sm:min-h-[104px] sm:p-1.5 [&:nth-child(7n)]:border-r-0',
                      nonWorking ? 'bg-sunken/70' : 'bg-surface',
                      out && 'opacity-45',
                      selected === iso && 'ring-2 ring-inset ring-accent/60',
                    )}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className={cx('inline-flex size-6 items-center justify-center rounded-full font-tabular text-[12px]', isToday ? 'bg-accent font-semibold text-white' : nonWorking ? 'text-muted' : 'text-ink')}>{Number(iso.slice(8, 10))}</span>
                      {work.some((e) => e.status === 'overdue') ? <Dot tone="alert" className="sm:hidden" /> : null}
                    </span>
                    {holiday ? <span className="hidden truncate text-[10.5px] italic text-muted sm:block">{l(holiday.title)}</span> : null}
                    <span className="flex flex-wrap gap-0.5 sm:hidden">
                      {work.slice(0, 4).map((e) => (
                        <Dot key={e.id} tone={eventTone(e)} className="size-1.5" />
                      ))}
                    </span>
                    <span className="hidden flex-col gap-0.5 sm:flex">
                      {work.slice(0, 3).map((e) => (
                        <span key={e.id} className={cx('truncate rounded px-1 py-px text-[11px] ring-1 ring-inset', TONE_CLASSES[eventTone(e)])} title={l(e.title)}>
                          {l(e.title)}
                        </span>
                      ))}
                      {work.length > 3 ? <span className="px-1 text-[11px] text-muted">+{work.length - 3}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="border-t border-line px-4 py-3">
              <div className="mb-1 text-[13px] font-semibold capitalize text-ink">
                {new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(parseISODate(selected))}
                {!isWorkingDay(selected, cal) ? <span className="ml-2 text-[12px] font-normal normal-case text-muted">{t('non-working day', 'jour non ouvré')}</span> : null}
              </div>
              {(byDate.get(selected) ?? []).length ? (
                <div className="divide-y divide-line">
                  {(byDate.get(selected) ?? []).map((e) => (
                    <EventRow key={e.id} e={e} showDate={false} />
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-muted">{t('Nothing on this day.', 'Rien ce jour-là.')}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="px-4 py-3">
            {overdueBefore.length ? (
              <div className="mb-4">
                <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-alert">{t('Overdue from earlier months', 'En retard (mois précédents)')}</div>
                <div className="divide-y divide-line">
                  {overdueBefore.map((e) => (
                    <EventRow key={e.id} e={e} />
                  ))}
                </div>
              </div>
            ) : null}
            {inMonth.length ? (
              <div className="flex flex-col gap-3">
                {[...new Set(inMonth.map((e) => e.date))].map((iso) => (
                  <div key={iso}>
                    <div className={cx('mb-0.5 flex items-center gap-2 text-[12px] font-semibold capitalize', iso === today ? 'text-accent' : 'text-ink-2')}>
                      {new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(parseISODate(iso))}
                      {iso === today ? <span className="normal-case text-accent">· {t('today', "aujourd'hui")}</span> : null}
                      {!isWorkingDay(iso, cal) ? <span className="font-normal normal-case text-muted">· {t('non-working day', 'jour non ouvré')}</span> : null}
                    </div>
                    <div className={cx('divide-y divide-line rounded-md', !isWorkingDay(iso, cal) && 'bg-sunken/50 px-2')}>
                      {(byDate.get(iso) ?? []).map((e) => (
                        <EventRow key={e.id} e={e} showDate={false} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title={filtersOn ? t('Nothing matches these filters this month', 'Rien ne correspond à ces filtres ce mois-ci') : t('Nothing scheduled this month', 'Rien de prévu ce mois-ci')} />
            )}
          </div>
        )}
      </Card>
      <p className="mt-2 text-[12px] text-muted">
        {t('Public holidays come from Settings → Reminders and are skipped when counting working days.', 'Les jours fériés viennent de Paramètres → Rappels et sont exclus du décompte des jours ouvrés.')}{' '}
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
