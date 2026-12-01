/**
 * Daily briefing: a bilingual, document-style summary generated from the records only.
 * Every line comes from a task, a record or an activity-log row; a section with nothing in it
 * says "Nothing to report" instead of inventing content.
 */
import { addDays, diffDays, formatDate, parseISODate } from '../dates';
import { DocumentType as DocumentTypeVocab, label, type DocumentType, type Label } from '../domain/enums';
import type { Task } from '../domain/schemas';
import { fmtCurrencyMap, fmtMoney, sumByCurrency, type Lang } from '../format';
import { routes } from '../routes';
import type { AppSettings } from '../settings';
import { activeItems } from './checklist';
import { buildCalendar, upcomingDeadlines } from './calendar';
import { companyName, primaryContact, type DbIndex } from './dbIndex';
import { contactSummary, countByKind, DEVELOPMENT_COUNTS, explainTask, previousWorkingDay, recentDevelopments, taskContact, taskText, type DevelopmentKind } from './developments';
import { isActionableToday, isOverdue, outstanding } from './reminders';
import { allDealViews, sortTasks, type DealView } from './workflow';

export { describeTask, explainTask, taskContact, taskText, contactSummary } from './developments';

export type BriefingTone = 'alert' | 'wait' | 'ok' | 'info' | 'neutral';

export type BriefingLine = {
  text: Label;
  /** Indented lines under the main one (why, who, which items). */
  details: Label[];
  dealId: string | null;
  taskId: string | null;
  href: string | null;
  tone: BriefingTone;
};

export type BriefingSectionKey = 'urgent' | 'developments' | 'deadlines' | 'missing_documents' | 'awaiting_approval' | 'supplier_overdue' | 'payments' | 'follow_ups';

export type BriefingSection = { key: BriefingSectionKey; title: Label; note: Label | null; numbered: boolean; lines: BriefingLine[] };

export type Briefing = {
  title: Label;
  date: string;
  /** Developments are counted from this day (the previous working day) onwards. */
  since: string;
  activeDeals: number;
  attentionDeals: number;
  sections: BriefingSection[];
};

export const NOTHING_TO_REPORT: Label = { en: 'Nothing to report', fr: 'Rien à signaler' };

const L = (en: string, fr: string): Label => ({ en, fr });
const both = (f: (lang: Lang) => string): Label => ({ en: f('en'), fr: f('fr') });
const fd = (iso: string | null | undefined, lang: Lang) => (iso ? formatDate(iso.slice(0, 10), lang) : '');
const line = (text: Label, o: Partial<Omit<BriefingLine, 'text'>> = {}): BriefingLine => ({ text, details: [], dealId: null, taskId: null, href: null, tone: 'neutral', ...o });

export function longDate(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(parseISODate(iso));
}

const SUPPLY_ROLES = new Set(['supplier', 'freight_forwarder', 'shipping_line', 'inspection_company', 'service_provider']);

export function isActiveView(v: DealView): boolean {
  return !v.deal.archived && v.stage !== 'completed' && v.stage !== 'cancelled';
}

export function needsAttention(v: DealView): boolean {
  return v.overdueTasks > 0 || Object.values(v.tracks).some((c) => c.state === 'attention');
}

/** Tasks to look at today on open deals (or not tied to a deal), overdue first. */
export function actionableTasks(index: DbIndex, today: string): Task[] {
  const live = index.db.tasks.filter((t) => {
    if (!isActionableToday(t, today)) return false;
    if (!t.deal_id) return true;
    const d = index.deals.get(t.deal_id);
    return !!d && !d.archived && d.commercial_status !== 'cancelled';
  });
  return sortTasks(live, today);
}

export function isUrgentTask(t: Task, today: string): boolean {
  return isOverdue(t, today) || t.priority === 'urgent';
}

export function buildBriefing(index: DbIndex, settings: AppSettings, today: string, viewsIn?: DealView[]): Briefing {
  const views = (viewsIn ?? allDealViews(index, today, settings)).filter((v) => !v.deal.archived);
  const active = views.filter(isActiveView);
  const openDeal = new Set(active.map((v) => v.deal.deal_id));
  const name = (id: string | null | undefined) => companyName(index, id);
  const dealRef = (id: string | null | undefined) => (id ? (index.deals.get(id)?.deal_reference ?? null) : null);

  // ---------------------------------------------------------------- tasks
  const tasks = actionableTasks(index, today);
  const urgent = tasks.filter((t) => isUrgentTask(t, today));
  const followUps = tasks.filter((t) => !isUrgentTask(t, today));

  const when = (t: Task, desc: Label) =>
    both((lg) => {
      const due = t.due_date;
      if (!due) return '';
      const named = desc[lg].includes(fd(due, lg)); // the wording already gives the date
      if (due < today) {
        const n = diffDays(due, today);
        if (named) return lg === 'fr' ? `${n} j de retard` : `${n} d late`;
        return lg === 'fr' ? `en retard depuis le ${fd(due, lg)} (${n} j)` : `overdue since ${fd(due, lg)} (${n} d)`;
      }
      if (named) return '';
      if (due === today) return lg === 'fr' ? "à faire aujourd'hui" : 'due today';
      return lg === 'fr' ? `échéance le ${fd(due, lg)}` : `due ${fd(due, lg)}`;
    });

  const taskLine = (t: Task, tone: BriefingTone): BriefingLine => {
    const desc = taskText(t, index, settings);
    const c = taskContact(t, index);
    const who = c.company?.company_name ?? null;
    const reach = contactSummary(c);
    const spoken = c.contact?.preferred_language ?? c.company?.preferred_language ?? null;
    const w = when(t, desc);
    const text = both((lg) => {
      const lead = who ? `${lg === 'fr' ? 'Contacter' : 'Contact'} ${who}` : t.task_type === 'internal' || t.task_type === 'review' ? (lg === 'fr' ? 'Interne' : 'Internal') : lg === 'fr' ? 'À faire' : 'To do';
      return `${lead} — ${desc[lg]}${w[lg] ? ` (${w[lg]})` : ''}`;
    });
    const details: Label[] = [];
    if (reach) details.push(both((lg) => `${lg === 'fr' ? 'Contact :' : 'Contact:'} ${reach}${spoken ? ` · ${lg === 'fr' ? (spoken === 'fr' ? 'écrire en français' : 'écrire en anglais') : spoken === 'fr' ? 'write in French' : 'write in English'}` : ''}`));
    const why = explainTask(t, index, settings, today);
    if (why) details.push(both((lg) => `${lg === 'fr' ? 'Pourquoi :' : 'Why:'} ${why[lg]}`));
    return line(text, { details, dealId: t.deal_id, taskId: t.task_id, href: `${routes.tasks()}?task=${encodeURIComponent(t.task_id)}`, tone });
  };

  // ---------------------------------------------------------------- developments
  const since = previousWorkingDay(today, settings);
  const devs = recentDevelopments(index, settings, today, { since });
  const counts = countByKind(devs);
  const counted = new Set<DevelopmentKind>(DEVELOPMENT_COUNTS.map((c) => c.kind));
  const prefix = (dealId: string | null, text: Label): Label => {
    const r = dealRef(dealId);
    return r ? L(`${r} — ${text.en}`, `${r} — ${text.fr}`) : text;
  };
  const devLines: BriefingLine[] = [];
  for (const c of DEVELOPMENT_COUNTS) {
    const n = counts.get(c.kind) ?? 0;
    if (!n) continue;
    const items = devs.filter((d) => d.kind === c.kind);
    devLines.push(line(c.label(n), { details: items.map((d) => prefix(d.dealId, d.text)), tone: c.kind === 'review_pending' ? 'wait' : 'ok', href: c.kind === 'review_pending' ? routes.inbox() : null }));
  }
  const others = devs.filter((d) => !counted.has(d.kind));
  const MAX_OTHERS = 12;
  for (const d of others.slice(0, MAX_OTHERS)) devLines.push(line(prefix(d.dealId, d.text), { dealId: d.dealId, href: d.href, tone: d.tone }));
  if (others.length > MAX_OTHERS) devLines.push(line(L(`…and ${others.length - MAX_OTHERS} more update(s) in the activity log`, `…et ${others.length - MAX_OTHERS} autre(s) mise(s) à jour dans l'historique`)));

  // ---------------------------------------------------------------- deadlines (next 7 days)
  const events = buildCalendar(index, settings, today);
  const deadlineLines = upcomingDeadlines(events, today, 7).map((e) =>
    line(
      both((lg) => `${fd(e.date, lg)} — ${e.title[lg]}${e.dealRef && !e.title.en.includes(e.dealRef) ? ` (${e.dealRef})` : ''}`),
      { details: e.detail && e.detail.en ? [e.detail] : [], dealId: e.dealId, href: e.href, tone: e.status === 'today' || e.type === 'cargo_cutoff' || e.type === 'doc_cutoff' ? 'alert' : 'wait' },
    ),
  );

  // ---------------------------------------------------------------- shipping documents
  const missingLines: BriefingLine[] = [];
  const approvalLines: BriefingLine[] = [];
  const docNames = (types: DocumentType[], lg: Lang) => types.map((t) => label(DocumentTypeVocab, t, lg).toLowerCase()).join(', ');
  for (const v of active) {
    const hasCustomer = !!v.deal.customer_id && v.deal.deal_type !== 'purchase' && v.deal.deal_type !== 'intermediary';
    for (const cl of v.checklists) {
      if (!cl.due || !cl.shipment) continue;
      const s = cl.shipment;
      const sref = s.shipment_reference ?? v.deal.deal_reference;
      const supplier = name(s.supplier_id ?? v.deal.supplier_id);
      const items = activeItems(cl);
      const href = routes.deal(v.deal.deal_id, 'documents');
      const missing = items.filter((i) => !i.latestDraft && !i.latestFinal).map((i) => i.type);
      if (missing.length) {
        missingLines.push(
          line(
            both((lg) => (lg === 'fr' ? `${sref}${supplier ? ` (${supplier})` : ''} : ${missing.length} document(s) provisoire(s) non reçu(s) — ${docNames(missing, lg)}` : `${sref}${supplier ? ` (${supplier})` : ''}: ${missing.length} draft document(s) not received — ${docNames(missing, lg)}`)),
            { dealId: v.deal.deal_id, href, tone: 'alert' },
          ),
        );
      }
      for (const i of items.filter((x) => x.status === 'corrections_requested')) {
        const d = i.latestDraft;
        missingLines.push(
          line(
            both((lg) => (lg === 'fr' ? `${sref} : version corrigée attendue de ${supplier || 'le fournisseur'} — ${label(DocumentTypeVocab, i.type, lg).toLowerCase()} (corrections demandées le ${fd(d?.corrections_requested_date, lg)})` : `${sref}: corrected ${label(DocumentTypeVocab, i.type, lg).toLowerCase()} awaited from ${supplier || 'the supplier'} (corrections requested ${fd(d?.corrections_requested_date, lg)})`)),
            { details: d?.correction_details ? [L(d.correction_details, d.correction_details)] : [], dealId: v.deal.deal_id, href, tone: 'alert' },
          ),
        );
      }
      const allApproved = items.length > 0 && items.every((i) => i.status === 'approved' || !!i.latestFinal);
      const finalsMissing = items.filter((i) => !i.latestFinal).map((i) => i.type);
      if (allApproved && finalsMissing.length && items.some((i) => i.status === 'approved')) {
        missingLines.push(
          line(
            both((lg) => (lg === 'fr' ? `${sref} : ${finalsMissing.length} document(s) définitif(s) attendu(s) de ${supplier || 'le fournisseur'} — ${docNames(finalsMissing, lg)}` : `${sref}: ${finalsMissing.length} final document(s) awaited from ${supplier || 'the supplier'} — ${docNames(finalsMissing, lg)}`)),
            { dealId: v.deal.deal_id, href, tone: 'wait' },
          ),
        );
      }
      if (!hasCustomer) continue;
      const awaiting = items.filter((i) => i.status === 'sent_to_customer');
      if (awaiting.length) {
        const sent = awaiting.map((i) => i.latestDraft?.sent_to_customer_date).filter((x): x is string => !!x).sort().pop() ?? null;
        const customer = name(v.deal.customer_id);
        const contact = primaryContact(index, v.deal.customer_id);
        approvalLines.push(
          line(
            both((lg) => (lg === 'fr' ? `${sref} — ${customer || 'client'} : ${awaiting.length} document(s) provisoire(s) envoyé(s)${sent ? ` le ${fd(sent, lg)}` : ''}, approbation en attente` : `${sref} — ${customer || 'customer'}: ${awaiting.length} draft document(s) sent${sent ? ` on ${fd(sent, lg)}` : ''}, approval pending`)),
            { details: contact ? [L(`Contact: ${contactSummary({ company: null, contact })}`, `Contact : ${contactSummary({ company: null, contact })}`)] : [], dealId: v.deal.deal_id, href, tone: 'wait' },
          ),
        );
      }
    }
  }

  // ---------------------------------------------------------------- overdue supplier / forwarder actions
  const supplierLines = sortTasks(
    index.db.tasks.filter((t) => {
      if (!isOverdue(t, today)) return false;
      if (t.deal_id && !openDeal.has(t.deal_id)) return false;
      if (t.task_type === 'follow_up_supplier' || t.task_type === 'follow_up_forwarder') return true;
      const co = t.related_company_id ? index.companies.get(t.related_company_id) : undefined;
      return !!co && co.roles.some((r) => SUPPLY_ROLES.has(r));
    }),
    today,
  ).map((t) => {
    const desc = taskText(t, index, settings);
    const who = name(t.related_company_id);
    const n = t.due_date ? diffDays(t.due_date, today) : 0;
    return line(
      both((lg) => `${who ? `${who} — ` : ''}${desc[lg]} (${lg === 'fr' ? `${n} j de retard, échéance le ${fd(t.due_date, lg)}` : `${n} d late, due ${fd(t.due_date, lg)}`})`),
      { dealId: t.deal_id, taskId: t.task_id, href: `${routes.tasks()}?task=${encodeURIComponent(t.task_id)}`, tone: 'alert' },
    );
  });

  // ---------------------------------------------------------------- outstanding payments (per currency, never summed across currencies)
  const payLines: BriefingLine[] = [];
  const open = index.db.payments.filter((p) => {
    if (p.archived || p.payment_status === 'paid' || p.payment_status === 'cancelled') return false;
    if (!p.deal_id) return true;
    return openDeal.has(p.deal_id);
  });
  const withAmount = open.filter((p) => p.amount_due !== null && outstanding(p) > 0);
  const toReceive = sumByCurrency(withAmount.filter((p) => p.payment_direction === 'incoming').map((p) => ({ amount: outstanding(p), currency: p.currency })));
  const toPay = sumByCurrency(withAmount.filter((p) => p.payment_direction === 'outgoing').map((p) => ({ amount: outstanding(p), currency: p.currency })));
  if (toReceive.size) payLines.push(line(both((lg) => `${lg === 'fr' ? 'À recevoir :' : 'To receive:'} ${fmtCurrencyMap(toReceive, lg)}`), { href: routes.payments('outstanding'), tone: 'info' }));
  if (toPay.size) payLines.push(line(both((lg) => `${lg === 'fr' ? 'À payer :' : 'To pay:'} ${fmtCurrencyMap(toPay, lg)}`), { href: routes.payments('outstanding'), tone: 'info' }));
  const dated = withAmount.filter((p) => p.due_date).sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''));
  for (const p of dated) {
    const due = p.due_date!;
    const late = due < today;
    const soon = !late && due <= addDays(today, 7);
    if (!late && !soon) continue;
    const who = name(p.counterparty_id);
    const incoming = p.payment_direction === 'incoming';
    const ref = dealRef(p.deal_id);
    payLines.push(
      line(
        both((lg) => {
          const money = fmtMoney(outstanding(p), p.currency, lg);
          const dir = incoming ? (lg === 'fr' ? 'de' : 'from') : lg === 'fr' ? 'à' : 'to';
          const tail = ref ? ` — ${ref}` : '';
          if (late) return lg === 'fr' ? `En retard : ${money} ${dir} ${who || 'la contrepartie'}${tail}, échéance le ${fd(due, lg)} (${diffDays(due, today)} j)` : `Overdue: ${money} ${dir} ${who || 'the counterparty'}${tail}, due ${fd(due, lg)} (${diffDays(due, today)} d late)`;
          return lg === 'fr' ? `Échéance le ${fd(due, lg)} : ${money} ${dir} ${who || 'la contrepartie'}${tail}` : `Due ${fd(due, lg)}: ${money} ${dir} ${who || 'the counterparty'}${tail}`;
        }),
        { dealId: p.deal_id, href: p.deal_id ? routes.deal(p.deal_id, 'payments') : routes.payments(), tone: late ? 'alert' : 'wait' },
      ),
    );
  }
  const unknownAmount = open.filter((p) => p.amount_due === null).length;
  if (unknownAmount) payLines.push(line(L(`${unknownAmount} expected payment(s) without a confirmed amount`, `${unknownAmount} paiement(s) prévu(s) sans montant confirmé`), { href: routes.payments('outstanding') }));

  const sections: BriefingSection[] = [
    { key: 'urgent', title: L('URGENT ACTIONS', 'ACTIONS URGENTES'), note: null, numbered: true, lines: urgent.map((t) => taskLine(t, 'alert')) },
    { key: 'developments', title: L('RECENT DEVELOPMENTS', 'ÉVOLUTIONS RÉCENTES'), note: both((lg) => (lg === 'fr' ? `Depuis le ${longDate(since, lg)}, d'après l'historique des modifications` : `Since ${longDate(since, lg)}, from the activity log`)), numbered: false, lines: devLines },
    { key: 'deadlines', title: L('UPCOMING DEADLINES', 'ÉCHÉANCES À VENIR'), note: L('Loading, departures, ETAs, cut-offs, draft documents and payments in the next 7 days', 'Chargements, départs, ETA, clôtures, documents provisoires et paiements des 7 prochains jours'), numbered: false, lines: deadlineLines },
    { key: 'missing_documents', title: L('MISSING DOCUMENTS', 'DOCUMENTS MANQUANTS'), note: null, numbered: false, lines: missingLines },
    { key: 'awaiting_approval', title: L('AWAITING CUSTOMER APPROVAL', "EN ATTENTE D'APPROBATION CLIENT"), note: null, numbered: false, lines: approvalLines },
    { key: 'supplier_overdue', title: L('OVERDUE SUPPLIER ACTIONS', 'ACTIONS FOURNISSEURS EN RETARD'), note: L('Suppliers, forwarders and other providers', 'Fournisseurs, transitaires et autres prestataires'), numbered: false, lines: supplierLines },
    { key: 'payments', title: L('OUTSTANDING PAYMENTS', 'PAIEMENTS EN ATTENTE'), note: L('Totals per currency; currencies are never added together', 'Totaux par devise ; les devises ne sont jamais additionnées'), numbered: false, lines: payLines },
    { key: 'follow_ups', title: L("TODAY'S FOLLOW-UPS", 'RELANCES DU JOUR'), note: null, numbered: true, lines: followUps.map((t) => taskLine(t, 'wait')) },
  ];

  return {
    title: L('TRADEDESK — DAILY BRIEFING', 'TRADEDESK — BRIEFING DU JOUR'),
    date: today,
    since,
    activeDeals: active.length,
    attentionDeals: active.filter(needsAttention).length,
    sections,
  };
}

/** Plain-text version (for copying into an e-mail or WhatsApp). */
export function briefingText(b: Briefing, lang: Lang): string {
  const out: string[] = [];
  const date = longDate(b.date, lang);
  out.push(b.title[lang]);
  out.push(date.charAt(0).toUpperCase() + date.slice(1));
  out.push(lang === 'fr' ? `Affaires actives : ${b.activeDeals}${b.attentionDeals ? ` (dont ${b.attentionDeals} demandant votre attention)` : ''}` : `Active deals: ${b.activeDeals}${b.attentionDeals ? ` (${b.attentionDeals} need your attention)` : ''}`);
  b.sections.forEach((s, i) => {
    out.push('');
    out.push(`${i + 1}. ${s.title[lang]}`);
    if (s.note) out.push(`   ${s.note[lang]}`);
    if (!s.lines.length) {
      out.push(`   ${NOTHING_TO_REPORT[lang]}`);
      return;
    }
    s.lines.forEach((l, j) => {
      out.push(`   ${s.numbered ? `${j + 1})` : '-'} ${l.text[lang]}`);
      for (const d of l.details) out.push(`      ${d[lang]}`);
    });
  });
  return out.join('\n');
}
