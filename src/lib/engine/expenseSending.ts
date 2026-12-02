/**
 * When TradeDesk sends a reimbursement request by itself (Frais → Réglages → Envoi automatique),
 * computed by ordinary code from the data alone, so every device and every test gets the same answer.
 *
 *  - Pending: expenses to claim that are not in a request yet. Those with no amount, or in a
 *    currency with no recorded rate to the request currency, are held back (never guessed) and
 *    named on the screen; the others go together in one request.
 *  - Receipts out of reach: an expense whose receipt is still on another device, or cannot be had
 *    from Drive, waits for it. Only the sending browser knows: it passes `receipts`.
 *  - 'on_save': the request leaves `auto_delay_minutes` after the last pending expense was saved
 *    or changed, so a batch of receipts entered together makes one e-mail, and a correction made
 *    straight after saving still goes in.
 *  - 'weekly' / 'monthly': on the chosen day (or the first time the app is opened after it), with
 *    every pending expense created on or before that day, once per period.
 *  - Automatic requests whose sending failed are tried again after `RETRY_MINUTES`.
 */
import { addDays, parseISODate } from '../dates';
import type { Db, Expense, ExpenseClaim } from '../domain/schemas';
import type { ExpenseSettings } from '../settings';
import { isClaimable } from './expenses';
import { convert } from './finance';

export const RETRY_MINUTES = 10;

/** Why the receipt of an expense cannot be attached from this browser. */
export type ReceiptHold =
  /** Added on another device, which has not copied it to his Drive yet. */
  | 'receipt_elsewhere'
  /** Its copy in Drive was deleted or changed, or Drive does not answer. */
  | 'receipt_unavailable';

export type HeldReason = 'no_amount' | 'no_rate' | ReceiptHold;

export type AutoSendPlan = {
  schedule: ExpenseSettings['auto_schedule'];
  /** Go in the next automatic request. */
  ready: Expense[];
  /** Pending but held back until fixed. */
  held: { expense: Expense; reason: HeldReason }[];
  /** True when the next automatic request should leave now. */
  due: boolean;
  /** ISO time ('on_save') or YYYY-MM-DD ('weekly', 'monthly'); null with nothing ready. */
  dueAt: string | null;
  /** Automatic requests not sent yet (a failed attempt), to try now. */
  retry: ExpenseClaim[];
  /** Automatic requests not sent yet, waiting for their next try. */
  waitingRetry: ExpenseClaim[];
};

const liveClaimIds = (db: Db) => new Set(db.expenseClaims.filter((c) => !c.archived).map((c) => c.claim_id));

/** Expenses to claim that are not in a request yet, oldest first. */
export function pendingExpenses(db: Db): Expense[] {
  const live = liveClaimIds(db);
  return db.expenses
    .filter((x) => isClaimable(x) && !(x.claim_id && live.has(x.claim_id)))
    .sort((a, b) => (a.expense_date ?? '').localeCompare(b.expense_date ?? '') || a.created_at.localeCompare(b.created_at));
}

/** The last occurrence of `weekday` (0 = Sunday) on or before `today`. */
export function lastWeekday(today: string, weekday: number): string {
  const d = parseISODate(today).getUTCDay();
  return addDays(today, -((d - weekday + 7) % 7));
}

/** The first `weekday` strictly after `today`. */
export function nextWeekday(today: string, weekday: number): string {
  const d = parseISODate(today).getUTCDay();
  return addDays(today, ((weekday - d + 7) % 7) || 7);
}

const firstOfMonth = (today: string) => `${today.slice(0, 7)}-01`;
const firstOfNextMonth = (today: string) => {
  const [y, m] = today.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

const minutesBetween = (fromIso: string, toIso: string) => (Date.parse(toIso) - Date.parse(fromIso)) / 60_000;

/** `receipts`: expenses whose receipt cannot be attached from this browser now. */
export function autoSendPlan(db: Db, s: ExpenseSettings, nowIso: string, today: string, receipts: ReadonlyMap<string, ReceiptHold> = new Map()): AutoSendPlan {
  const currency = s.claim_currency || 'EUR';
  const ready: Expense[] = [];
  const held: AutoSendPlan['held'] = [];
  for (const x of pendingExpenses(db)) {
    if (x.amount === null) held.push({ expense: x, reason: 'no_amount' });
    else if (convert(x.amount, x.currency ?? currency, currency, db.fxRates).value === null) held.push({ expense: x, reason: 'no_rate' });
    else if (receipts.has(x.expense_id)) held.push({ expense: x, reason: receipts.get(x.expense_id)! });
    else ready.push(x);
  }

  const autoDrafts = db.expenseClaims.filter((c) => !c.archived && c.status === 'draft' && c.send_method === 'auto');
  const retry = autoDrafts.filter((c) => !c.send_attempted_at || minutesBetween(c.send_attempted_at, nowIso) >= RETRY_MINUTES);
  const waitingRetry = autoDrafts.filter((c) => !retry.includes(c));

  const schedule = s.auto_schedule;
  let due = false;
  let dueAt: string | null = null;
  if (ready.length) {
    if (schedule === 'on_save') {
      const last = ready.reduce((m, x) => (x.updated_at > m ? x.updated_at : m), ready[0].updated_at);
      const delay = Math.max(0, Math.min(24 * 60, Number.isFinite(s.auto_delay_minutes) ? s.auto_delay_minutes : 10));
      dueAt = new Date(Date.parse(last) + delay * 60_000).toISOString();
      due = nowIso >= dueAt;
    } else {
      const periodStart = schedule === 'weekly' ? lastWeekday(today, s.auto_weekday) : firstOfMonth(today);
      const lastAuto = db.expenseClaims
        .filter((c) => !c.archived && c.send_method === 'auto' && c.prepared_date)
        .reduce<string | null>((m, c) => (!m || c.prepared_date! > m ? c.prepared_date : m), null);
      due = ready.some((x) => x.created_at.slice(0, 10) <= periodStart) && (!lastAuto || lastAuto < periodStart);
      dueAt = due ? today : schedule === 'weekly' ? nextWeekday(today, s.auto_weekday) : firstOfNextMonth(today);
    }
  }
  return { schedule, ready, held, due, dueAt, retry, waitingRetry };
}

// ---------------------------------------------------------------------------- what stops sending

export type SendBlocker =
  /** Sending is set to "I send them myself". */
  | 'manual'
  | 'no_manager_email'
  | 'google_not_configured'
  /** Nobody chose the device that sends yet. */
  | 'no_sender_device'
  /** Another device sends: this one stays quiet. */
  | 'other_device'
  /** Google is not connected in this browser right now (the access lasts about an hour). */
  | 'google_disconnected'
  /** Connected, but Gmail sending was not allowed on the consent screen. */
  | 'send_not_allowed';

export type SenderInput = {
  settings: ExpenseSettings;
  /** This browser's id (kept in this browser only). */
  deviceId: string | null;
  google: { available: boolean; configured: boolean; connected: boolean; canSend: boolean };
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Why automatic sending cannot run in this browser now, most important first (empty: it runs). */
export function autoSendBlockers(i: SenderInput): SendBlocker[] {
  const out: SendBlocker[] = [];
  if (i.settings.sending !== 'auto') out.push('manual');
  if (!EMAIL.test(i.settings.manager_email.trim())) out.push('no_manager_email');
  if (!i.google.available || !i.google.configured) {
    out.push('google_not_configured');
    return out;
  }
  if (!i.settings.sender_device) out.push('no_sender_device');
  else if (i.settings.sender_device !== i.deviceId) out.push('other_device');
  if (!i.google.connected) out.push('google_disconnected');
  else if (!i.google.canSend) out.push('send_not_allowed');
  return out;
}

/** "dans 8 min", "lundi 7 décembre", "le 1er janvier": when the next automatic request leaves. */
export function nextSendText(plan: Pick<AutoSendPlan, 'schedule' | 'due' | 'dueAt'>, nowIso: string, lang: 'fr' | 'en'): string | null {
  if (!plan.dueAt) return null;
  const fr = lang === 'fr';
  if (plan.due) return fr ? 'dans un instant' : 'in a moment';
  if (plan.schedule === 'on_save') {
    const min = Math.max(1, Math.ceil(minutesBetween(nowIso, plan.dueAt)));
    return fr ? `dans ${min} min` : `in ${min} min`;
  }
  const d = parseISODate(plan.dueAt);
  if (plan.schedule === 'monthly') {
    const month = d.toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { month: 'long', timeZone: 'UTC' });
    return fr ? `le 1er ${month}` : `on 1 ${month}`;
  }
  const s = d.toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return fr ? s : `on ${s}`;
}

/** A request can be sent with Gmail on a click in this browser (any device, any mode). */
export function canSendOnClick(i: SenderInput): boolean {
  return i.google.available && i.google.connected && i.google.canSend && EMAIL.test(i.settings.manager_email.trim());
}
