/**
 * The one-sentence briefing at the top of "Aujourd'hui", written from counted facts only.
 * Pure and deterministic: the same facts always give the same sentence, in French and English,
 * with singular and plural agreement. Nothing is said that the facts do not support.
 */
import { addDays, diffDays } from '@/lib/dates';
import type { Label } from '@/lib/domain/enums';
import type { Task } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { isOverdue } from '@/lib/engine/reminders';
import type { Lang } from '@/lib/format';
import type { AppSettings } from '@/lib/settings';
import { voyageInfo } from '@/lib/tracking/voyages';
import { paymentMatches, shipmentMatches } from '../lists/data';

export type DayFacts = {
  activeDeals: number;
  /** Actionable follow-ups whose due date has passed. */
  overdueTasks: number;
  /** Actionable follow-ups that are not overdue (due today or reminder window open). */
  todayTasks: number;
  /** Overdue incoming payments, and how many days the oldest one has been waited for. */
  lateIncoming: number;
  lateIncomingDays: number;
  lateOutgoing: number;
  /** Vessels at sea whose ETA falls between today and seven days from now. */
  arrivals: number;
  /** Expense reminders due (reimbursement to check, expenses to claim): personal admin, not follow-ups. */
  expenseReminders: number;
};

const isExpenseTask = (t: Task) => t.rule_id === 'expense_reimbursement' || t.rule_id === 'expenses_to_claim';

/** Counts the facts behind the sentence from the records (same filters as the list screens). */
export function dayFacts(index: DbIndex, settings: AppSettings, today: string, tasks: Task[], activeDeals: number): DayFacts {
  const expenseReminders = tasks.filter(isExpenseTask).length;
  tasks = tasks.filter((t) => !isExpenseTask(t));
  const overdue = tasks.filter((t) => isOverdue(t, today)).length;
  const latePays = index.db.payments.filter((p) => paymentMatches(p, 'overdue', index, today));
  const incoming = latePays.filter((p) => p.payment_direction === 'incoming');
  const oldest = incoming.map((p) => p.due_date!).sort()[0];
  const weekEnd = addDays(today, 7);
  const arrivals = index.db.shipments
    .filter((s) => !s.archived && shipmentMatches(s, 'at_sea', index, today, settings))
    .map((s) => voyageInfo(s, index, today, settings).effective.estimated_arrival)
    .filter((eta): eta is string => !!eta && eta >= today && eta <= weekEnd).length;
  return {
    activeDeals,
    overdueTasks: overdue,
    todayTasks: tasks.length - overdue,
    lateIncoming: incoming.length,
    lateIncomingDays: oldest ? diffDays(oldest, today) : 0,
    lateOutgoing: latePays.length - incoming.length,
    arrivals,
    expenseReminders,
  };
}

function clauses(f: DayFacts, lang: Lang): string[] {
  const fr = lang === 'fr';
  const out: string[] = [];
  if (f.overdueTasks) out.push(fr ? (f.overdueTasks === 1 ? 'une relance en retard' : `${f.overdueTasks} relances en retard`) : f.overdueTasks === 1 ? 'one follow-up overdue' : `${f.overdueTasks} follow-ups overdue`);
  else if (f.todayTasks) out.push(fr ? (f.todayTasks === 1 ? "une relance pour aujourd'hui" : `${f.todayTasks} relances pour aujourd'hui`) : f.todayTasks === 1 ? 'one follow-up for today' : `${f.todayTasks} follow-ups for today`);
  if (f.lateIncoming === 1) {
    const d = f.lateIncomingDays;
    out.push(fr ? `un paiement client attendu depuis ${d} jour${d > 1 ? 's' : ''}` : `a customer payment ${d} day${d === 1 ? '' : 's'} late`);
  } else if (f.lateIncoming > 1) out.push(fr ? `${f.lateIncoming} paiements clients en retard` : `${f.lateIncoming} customer payments overdue`);
  if (f.lateOutgoing) out.push(fr ? (f.lateOutgoing === 1 ? 'un paiement fournisseur en retard' : `${f.lateOutgoing} paiements fournisseurs en retard`) : f.lateOutgoing === 1 ? 'a supplier payment overdue' : `${f.lateOutgoing} supplier payments overdue`);
  if (f.arrivals) out.push(fr ? (f.arrivals === 1 ? 'un navire arrive dans la semaine' : `${f.arrivals} navires arrivent dans la semaine`) : f.arrivals === 1 ? 'one vessel arriving within a week' : `${f.arrivals} vessels arriving within a week`);
  return out;
}

/** Second, shorter sentence for personal admin (kept out of the follow-up count). */
export function expenseSentence(f: DayFacts): Label | null {
  if (!f.expenseReminders) return null;
  const n = f.expenseReminders;
  return { fr: n === 1 ? 'Un rappel sur vos frais.' : `${n} rappels sur vos frais.`, en: n === 1 ? 'One reminder about your expenses.' : `${n} reminders about your expenses.` };
}

function sentence(parts: string[], lang: Lang): string {
  const body = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} ${lang === 'fr' ? 'et' : 'and'} ${parts[parts.length - 1]}`;
  return `${body.charAt(0).toUpperCase()}${body.slice(1)}.`;
}

/** "3 relances en retard, un paiement client attendu depuis 6 jours et 2 navires arrivent dans la semaine." */
export function daySentence(f: DayFacts): Label {
  const make = (lang: Lang) => {
    const parts = clauses(f, lang);
    if (parts.length) return sentence(parts, lang);
    if (!f.activeDeals) return lang === 'fr' ? 'Aucune affaire en cours pour le moment.' : 'No deal in progress at the moment.';
    return lang === 'fr' ? "Rien en retard et rien de prévu aujourd'hui." : 'Nothing overdue and nothing due today.';
  };
  return { en: make('en'), fr: make('fr') };
}
