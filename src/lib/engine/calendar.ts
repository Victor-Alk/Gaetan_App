/**
 * Calendar of operational dates, derived from the records (never typed in twice):
 * contract and approval follow-ups, booking cut-offs, loading dates, departures (ETD/ATD),
 * arrivals (ETA/ATA), draft-document deadlines after departure, payment due dates, other task
 * due dates and public holidays (non-working days from Settings).
 *
 * Dates recorded as having happened are marked `actual`; estimated dates are not. An event is
 * `overdue` when its date has passed and the thing it waits for has not been recorded.
 */
import { addBusinessDays, addDays, formatDate, ivorianHolidays } from '../dates';
import type { Label } from '../domain/enums';
import type { Deal } from '../domain/schemas';
import { fmtMoney, type Lang } from '../format';
import { routes } from '../routes';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import { activeItems, hasDeparted, isLoaded, shipmentChecklists } from './checklist';
import { companyName, type DbIndex } from './dbIndex';
import { taskText } from './developments';
import { effectiveDue, isOpen, isOverdue, outstanding, type RuleId } from './reminders';

export type CalendarEventType =
  | 'contract_follow_up'
  | 'cargo_cutoff'
  | 'doc_cutoff'
  | 'loading'
  | 'departure'
  | 'arrival'
  | 'docs_deadline'
  | 'approval_follow_up'
  | 'payment_due'
  | 'task_due'
  | 'holiday';

export const EVENT_TYPES: { type: CalendarEventType; label: Label }[] = [
  { type: 'contract_follow_up', label: { en: 'Contract follow-ups', fr: 'Suivi des contrats' } },
  { type: 'cargo_cutoff', label: { en: 'Cargo cut-offs', fr: 'Clôtures marchandise' } },
  { type: 'doc_cutoff', label: { en: 'Documentation cut-offs', fr: 'Clôtures documentaires' } },
  { type: 'loading', label: { en: 'Loading dates', fr: 'Dates de chargement' } },
  { type: 'departure', label: { en: 'Departures (ETD/ATD)', fr: 'Départs (ETD/ATD)' } },
  { type: 'arrival', label: { en: 'Arrivals (ETA)', fr: 'Arrivées (ETA)' } },
  { type: 'docs_deadline', label: { en: 'Draft documents due', fr: 'Documents provisoires attendus' } },
  { type: 'approval_follow_up', label: { en: 'Customer approval follow-ups', fr: 'Relances approbation client' } },
  { type: 'payment_due', label: { en: 'Payment due dates', fr: 'Échéances de paiement' } },
  { type: 'task_due', label: { en: 'Other tasks', fr: 'Autres tâches' } },
  { type: 'holiday', label: { en: 'Public holidays', fr: 'Jours fériés' } },
];

export type CalendarStatus = 'done' | 'overdue' | 'today' | 'upcoming' | 'info';

export type CalendarEvent = {
  id: string;
  date: string;
  type: CalendarEventType;
  title: Label;
  detail: Label | null;
  status: CalendarStatus;
  /** The date was recorded as having happened (ATD, ATA, actual loading, payment date). */
  actual: boolean;
  nonWorking: boolean;
  dealId: string | null;
  dealRef: string | null;
  shipmentId: string | null;
  taskId: string | null;
  /** Company the event is about (forwarder, supplier, customer…). */
  companyId: string | null;
  customerId: string | null;
  supplierId: string | null;
  commodityId: string | null;
  href: string | null;
};

const L = (en: string, fr: string): Label => ({ en, fr });
const both = (f: (lang: Lang) => string): Label => ({ en: f('en'), fr: f('fr') });

const TYPE_ORDER: Record<CalendarEventType, number> = {
  holiday: 0,
  cargo_cutoff: 1,
  doc_cutoff: 2,
  loading: 3,
  departure: 4,
  arrival: 5,
  docs_deadline: 6,
  payment_due: 7,
  contract_follow_up: 8,
  approval_follow_up: 9,
  task_due: 10,
};

/** Task rules whose date is already shown by a record-based event. */
const COVERED_RULES = new Set<RuleId>(['cutoff_alert', 'payment_due', 'drafts_missing']);
const CONTRACT_RULES = new Set<RuleId>(['send_contract', 'review_received_contract', 'internal_signature', 'counterparty_signature']);
const APPROVAL_RULES = new Set<RuleId>(['customer_approval', 'corrections']);

function statusOf(date: string, today: string, done: boolean): CalendarStatus {
  if (done) return 'done';
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return 'upcoming';
}

function liveDeal(index: DbIndex, dealId: string | null | undefined): Deal | null | undefined {
  if (!dealId) return null; // event not tied to a deal
  const d = index.deals.get(dealId);
  if (!d || d.archived || d.commercial_status === 'cancelled') return undefined; // hidden
  return d;
}

export function buildCalendar(index: DbIndex, settings: AppSettings, today: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const cal = workCalendar(settings);
  const name = (id: string | null | undefined) => companyName(index, id);
  const dealFields = (d: Deal | null) => ({ dealId: d?.deal_id ?? null, dealRef: d?.deal_reference ?? null, customerId: d?.customer_id ?? null, supplierId: d?.supplier_id ?? null, commodityId: d?.commodity_id ?? null });
  const push = (e: Omit<CalendarEvent, 'nonWorking'> & { nonWorking?: boolean }) => out.push({ nonWorking: false, ...e });

  // ---------------------------------------------------------------- bookings: cut-offs (and ETD when no shipment is linked)
  for (const b of index.db.bookings) {
    if (b.archived || ['cancelled', 'replaced', 'not_required'].includes(b.booking_status)) continue;
    const deal = liveDeal(index, b.deal_id);
    if (deal === undefined) continue;
    const s = b.shipment_id ? index.shipments.get(b.shipment_id) : undefined;
    const loaded = !!s && isLoaded(s);
    const bref = b.booking_reference ?? '';
    const vessel = b.vessel_name ? `${b.vessel_name}${b.voyage_number ? ` / ${b.voyage_number}` : ''}` : null;
    const common = { ...dealFields(deal), shipmentId: b.shipment_id, taskId: null, companyId: b.freight_forwarder_id, href: b.deal_id ? routes.deal(b.deal_id, 'booking') : null, actual: false };
    if (b.cargo_cutoff_date)
      push({ ...common, id: `cargo:${b.booking_id}`, date: b.cargo_cutoff_date, type: 'cargo_cutoff', status: statusOf(b.cargo_cutoff_date, today, loaded), title: both((lg) => (lg === 'fr' ? `Clôture marchandise — réservation ${bref}` : `Cargo cut-off — booking ${bref}`)), detail: vessel ? L(vessel, vessel) : null });
    if (b.documentation_cutoff_date)
      push({ ...common, id: `doccut:${b.booking_id}`, date: b.documentation_cutoff_date, type: 'doc_cutoff', status: statusOf(b.documentation_cutoff_date, today, loaded), title: both((lg) => (lg === 'fr' ? `Clôture documentaire (instructions, VGM) — réservation ${bref}` : `Documentation cut-off (instructions, VGM) — booking ${bref}`)), detail: vessel ? L(vessel, vessel) : null });
    if (!s && b.estimated_departure)
      push({ ...common, id: `betd:${b.booking_id}`, date: b.estimated_departure, type: 'departure', status: statusOf(b.estimated_departure, today, false), title: both((lg) => (lg === 'fr' ? `Départ prévu (ETD) — réservation ${bref}` : `Expected departure (ETD) — booking ${bref}`)), detail: vessel ? L(vessel, vessel) : null });
  }

  // ---------------------------------------------------------------- shipments: loading, departure, arrival, draft documents
  for (const s of index.db.shipments) {
    if (s.archived) continue;
    const deal = liveDeal(index, s.deal_id);
    if (deal === undefined) continue;
    const sref = s.shipment_reference ?? deal?.deal_reference ?? '';
    const vessel = s.vessel_name ? `${s.vessel_name}${s.voyage_number ? ` / ${s.voyage_number}` : ''}` : null;
    const common = { ...dealFields(deal), customerId: s.customer_id ?? deal?.customer_id ?? null, supplierId: s.supplier_id ?? deal?.supplier_id ?? null, shipmentId: s.shipment_id, taskId: null, href: s.deal_id ? routes.deal(s.deal_id, 'shipments') : null };
    const loaded = isLoaded(s);
    const departed = hasDeparted(s);
    const arrived = !!s.actual_arrival || ['arrived', 'delivered'].includes(s.shipment_status);

    const loadDate = s.actual_loading_date ?? s.expected_loading_date;
    if (loadDate) {
      const actual = !!s.actual_loading_date;
      push({ ...common, id: `load:${s.shipment_id}`, date: loadDate, type: 'loading', companyId: s.supplier_id ?? deal?.supplier_id ?? null, status: statusOf(loadDate, today, loaded), actual, title: actual ? L(`Loaded — ${sref}`, `Chargé — ${sref}`) : L(`Expected loading — ${sref}`, `Chargement prévu — ${sref}`), detail: s.supplier_id ? L(name(s.supplier_id), name(s.supplier_id)) : null });
    }
    const depDate = s.actual_departure ?? s.estimated_departure;
    if (depDate) {
      const actual = !!s.actual_departure;
      push({ ...common, id: `dep:${s.shipment_id}`, date: depDate, type: 'departure', companyId: null, status: statusOf(depDate, today, departed), actual, title: actual ? L(`Departed (ATD) — ${sref}`, `Parti (ATD) — ${sref}`) : L(`Expected departure (ETD) — ${sref}`, `Départ prévu (ETD) — ${sref}`), detail: vessel ? L(`${vessel}${s.port_of_loading ? ` · ${s.port_of_loading}` : ''}`, `${vessel}${s.port_of_loading ? ` · ${s.port_of_loading}` : ''}`) : null, href: routes.tracking(s.shipment_id) });
    }
    const arrDate = s.actual_arrival ?? s.estimated_arrival;
    if (arrDate) {
      const actual = !!s.actual_arrival;
      const slipped = !actual && s.original_eta && s.estimated_arrival && s.original_eta !== s.estimated_arrival ? s.original_eta : null;
      push({
        ...common,
        id: `arr:${s.shipment_id}`,
        date: arrDate,
        type: 'arrival',
        companyId: null,
        status: statusOf(arrDate, today, arrived),
        actual,
        title: actual ? L(`Arrived (ATA) — ${sref}`, `Arrivé (ATA) — ${sref}`) : L(`ETA — ${sref}`, `ETA — ${sref}`),
        detail: both((lg) => [vessel, s.port_of_discharge, slipped ? (lg === 'fr' ? `ETA initiale ${formatDate(slipped, lg)}` : `first ETA ${formatDate(slipped, lg)}`) : null].filter(Boolean).join(' · ')),
        href: routes.tracking(s.shipment_id),
      });
    }
    // Draft documents are due a set number of working days after departure (Settings → Reminders).
    if (s.deal_id && depDate) {
      const cl = shipmentChecklists(index, s.deal_id).find((c) => c.shipment?.shipment_id === s.shipment_id);
      const items = cl ? activeItems(cl) : [];
      if (items.length) {
        const due = addBusinessDays(depDate, settings.reminders.drafts_missing_bd_after_departure, cal);
        const missing = items.filter((i) => !i.latestDraft && !i.latestFinal).length;
        push({
          ...common,
          id: `drafts:${s.shipment_id}`,
          date: due,
          type: 'docs_deadline',
          companyId: s.supplier_id ?? deal?.supplier_id ?? null,
          status: statusOf(due, today, missing === 0),
          actual: false,
          title: L(`Draft documents due — ${sref}`, `Documents provisoires attendus — ${sref}`),
          detail: missing ? L(`${missing} of ${items.length} not received`, `${missing} sur ${items.length} non reçu(s)`) : L(`All ${items.length} received`, `Les ${items.length} sont reçus`),
          href: s.deal_id ? routes.deal(s.deal_id, 'documents') : null,
        });
      }
    }
  }

  // ---------------------------------------------------------------- payments
  for (const p of index.db.payments) {
    if (p.archived || p.payment_status === 'cancelled' || !p.due_date) continue;
    const deal = liveDeal(index, p.deal_id);
    if (deal === undefined) continue;
    const paid = p.payment_status === 'paid';
    const incoming = p.payment_direction === 'incoming';
    const amount = (lg: Lang) => (p.amount_due === null ? '' : `${lg === 'fr' ? ' : ' : ': '}${fmtMoney(paid ? p.amount_due : outstanding(p), p.currency, lg)}`);
    const who = name(p.counterparty_id);
    push({
      ...dealFields(deal),
      id: `pay:${p.payment_id}`,
      date: p.due_date,
      type: 'payment_due',
      shipmentId: null,
      taskId: null,
      companyId: p.counterparty_id,
      status: statusOf(p.due_date, today, paid),
      actual: false,
      title: both((lg) => (incoming ? (lg === 'fr' ? `Paiement attendu de ${who || 'la contrepartie'}${amount(lg)}` : `Payment due from ${who || 'the counterparty'}${amount(lg)}`) : lg === 'fr' ? `Paiement dû à ${who || 'la contrepartie'}${amount(lg)}` : `Payment due to ${who || 'the counterparty'}${amount(lg)}`)),
      detail: paid ? both((lg) => (lg === 'fr' ? `Payé${p.payment_date ? ` le ${formatDate(p.payment_date, lg)}` : ''}` : `Paid${p.payment_date ? ` on ${formatDate(p.payment_date, lg)}` : ''}`)) : null,
      href: p.deal_id ? routes.deal(p.deal_id, 'payments') : routes.payments(),
    });
  }

  // ---------------------------------------------------------------- open tasks
  for (const t of index.db.tasks) {
    if (!isOpen(t)) continue;
    const rule = t.rule_id as RuleId | null;
    if (rule && t.source === 'rule' && COVERED_RULES.has(rule)) continue;
    const date = effectiveDue(t);
    if (!date) continue;
    const deal = liveDeal(index, t.deal_id);
    if (deal === undefined) continue;
    const type: CalendarEventType = rule && CONTRACT_RULES.has(rule) ? 'contract_follow_up' : rule && APPROVAL_RULES.has(rule) ? 'approval_follow_up' : 'task_due';
    push({
      ...dealFields(deal),
      id: `task:${t.task_id}`,
      date,
      type,
      shipmentId: t.shipment_id,
      taskId: t.task_id,
      companyId: t.related_company_id,
      status: isOverdue(t, today) ? 'overdue' : date === today ? 'today' : date < today ? 'overdue' : 'upcoming',
      actual: false,
      title: taskText(t, index, settings),
      detail: t.status === 'snoozed' ? L('Snoozed until this date', "Reportée jusqu'à cette date") : null,
      href: `${routes.tasks()}?task=${encodeURIComponent(t.task_id)}`,
    });
  }

  // ---------------------------------------------------------------- public holidays (non-working days)
  const names = new Map<string, Label>();
  const years = new Set(settings.holidays.map((h) => Number(h.slice(0, 4))));
  for (const y of years) for (const h of ivorianHolidays(y)) names.set(h.date, L(h.name_en, h.name_fr));
  for (const h of settings.holidays) {
    push({ id: `holiday:${h}`, date: h, type: 'holiday', title: names.get(h) ?? L('Public holiday', 'Jour férié'), detail: L('Non-working day: reminders skip it', 'Jour non ouvré : les rappels le sautent'), status: 'info', actual: false, nonWorking: true, dealId: null, dealRef: null, shipmentId: null, taskId: null, companyId: null, customerId: null, supplierId: null, commodityId: null, href: null });
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.en.localeCompare(b.title.en));
}

/** Hard deadlines (not follow-up tasks) between today and `days` days ahead, not yet done. */
export const DEADLINE_TYPES: CalendarEventType[] = ['cargo_cutoff', 'doc_cutoff', 'loading', 'departure', 'arrival', 'docs_deadline', 'payment_due'];

export function upcomingDeadlines(events: CalendarEvent[], today: string, days: number, opts: { includeHolidays?: boolean; types?: CalendarEventType[] } = {}): CalendarEvent[] {
  const end = addDays(today, days);
  const types = new Set(opts.types ?? DEADLINE_TYPES);
  return events.filter((e) => e.date >= today && e.date <= end && ((types.has(e.type) && e.status !== 'done') || (opts.includeHolidays && e.type === 'holiday')));
}

export type CalendarFilter = { customerId?: string | null; supplierId?: string | null; commodityId?: string | null; dealId?: string | null; types?: CalendarEventType[] | null };

export function filterEvents(events: CalendarEvent[], f: CalendarFilter): CalendarEvent[] {
  const types = f.types && f.types.length ? new Set(f.types) : null;
  const scoped = !!(f.customerId || f.supplierId || f.commodityId || f.dealId);
  return events.filter((e) => {
    if (types && !types.has(e.type)) return false;
    if (e.type === 'holiday') return true; // non-working days always stay visible
    if (!scoped) return true;
    if (f.dealId && e.dealId !== f.dealId) return false;
    if (f.customerId && e.customerId !== f.customerId && e.companyId !== f.customerId) return false;
    if (f.supplierId && e.supplierId !== f.supplierId && e.companyId !== f.supplierId) return false;
    if (f.commodityId && e.commodityId !== f.commodityId) return false;
    return true;
  });
}
