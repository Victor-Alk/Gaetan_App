/**
 * Writing expenses and reimbursement requests. Every change goes through the store (validated,
 * versioned, logged). A request moves draft → sent → reimbursed / partly reimbursed / refused;
 * its expenses follow (to_claim → claimed → reimbursed…). "Not yet" postpones the next
 * "have you been reimbursed?" question by a few working days.
 */
import { addBusinessDays } from '../dates';
import { blankRow } from '../domain/fields';
import type { Expense, ExpenseClaim, FxRate } from '../domain/schemas';
import { claimTotals, expensesOfClaim, nextClaimReference } from '../engine/expenses';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import type { NewRow, TradeStore, WriteContext } from '../store/store';

const USER: WriteContext = { actor: 'user', source: 'expenses' };

/**
 * Groups expenses into a new request (draft). Expenses already in a request are refused.
 * `sendMethod: 'auto'` marks a request made by the automatic sending, so a failed send is tried again.
 */
export function createClaim(store: TradeStore, expenseIds: string[], settings: AppSettings, today: string, fx: FxRate[], ctx: WriteContext = USER, opts: { sendMethod?: 'auto' } = {}): ExpenseClaim {
  const db = store.getDb();
  const expenses = expenseIds.map((id) => db.expenses.find((x) => x.expense_id === id)).filter((x): x is Expense => !!x);
  if (!expenses.length) throw new Error('Choose at least one expense.');
  const taken = expenses.filter((x) => x.claim_id || x.status !== 'to_claim');
  if (taken.length) throw new Error(`${taken.length} expense(s) are already in a request.`);
  const currency = settings.expenses.claim_currency || 'EUR';
  const totals = claimTotals(expenses, currency, fx);
  let claim!: ExpenseClaim;
  store.transaction((s) => {
    claim = s.insert(
      'expenseClaims',
      blankRow('expenseClaims', {
        claim_reference: nextClaimReference(db, settings.expenses.reference_prefix || 'NF', today.slice(0, 4)),
        recipient_name: settings.manager_name || null,
        recipient_email: settings.expenses.manager_email || null,
        currency,
        total_amount: totals.total,
        prepared_date: today,
        status: 'draft',
        send_method: opts.sendMethod ?? null,
      }) as unknown as NewRow<'expenseClaims'>,
      ctx,
    );
    for (const x of expenses) s.update('expenses', x.expense_id, { claim_id: claim.claim_id }, ctx);
  });
  return store.getDb().expenseClaims.find((c) => c.claim_id === claim.claim_id)!;
}

/** Recomputes a draft's total after its expenses changed (rates added, amounts corrected). */
export function refreshClaimTotal(store: TradeStore, claimId: string, fx: FxRate[], ctx: WriteContext = USER): void {
  const db = store.getDb();
  const claim = db.expenseClaims.find((c) => c.claim_id === claimId);
  if (!claim || claim.status !== 'draft') return;
  const total = claimTotals(expensesOfClaim(db, claimId), claim.currency ?? 'EUR', fx).total;
  if (total !== claim.total_amount) store.update('expenseClaims', claimId, { total_amount: total }, ctx);
}

export type SentBy = { method: 'auto' | 'gmail' | 'manual'; gmailMessageId?: string | null; gmailThreadId?: string | null; recipient?: { name: string | null; email: string } };

/** The request left: from his mail program ("J'ai envoyé la demande"), or sent with Gmail by TradeDesk. */
export function markClaimSent(store: TradeStore, claimId: string, sentDate: string, ctx: WriteContext = USER, by: SentBy = { method: 'manual' }): void {
  const db = store.getDb();
  store.transaction((s) => {
    s.update(
      'expenseClaims',
      claimId,
      {
        status: 'sent',
        sent_date: sentDate,
        next_check_date: null,
        send_method: by.method,
        gmail_message_id: by.gmailMessageId ?? null,
        gmail_thread_id: by.gmailThreadId ?? null,
        send_error: null,
        ...(by.recipient ? { recipient_name: by.recipient.name, recipient_email: by.recipient.email } : {}),
      },
      ctx,
    );
    for (const x of expensesOfClaim(db, claimId)) s.update('expenses', x.expense_id, { status: 'claimed' }, ctx);
  });
}

/** Written just before a Gmail send: if no answer comes back, the next try first looks in Sent mail. */
export function recordSendAttempt(store: TradeStore, claimId: string, atIso: string, ctx: WriteContext = USER): void {
  store.update('expenseClaims', claimId, { send_attempted_at: atIso }, ctx);
}

/**
 * The send failed. The attempt time stays: it spaces the automatic tries, and the next try looks in
 * Sent mail first, in case the message reached Gmail although no answer came back.
 */
export function recordSendFailure(store: TradeStore, claimId: string, message: string, ctx: WriteContext = USER): void {
  const claim = store.getDb().expenseClaims.find((c) => c.claim_id === claimId);
  if (!claim || claim.status !== 'draft') return;
  store.update('expenseClaims', claimId, { send_error: message.slice(0, 500) }, ctx);
}

/**
 * TradeDesk stops sending this request by itself and leaves it to him, with the reason: it is no
 * longer tried again, and his own click on "Envoyer avec Gmail" sends it.
 */
export function handOverToHim(store: TradeStore, claimId: string, message: string, ctx: WriteContext = USER): void {
  store.update('expenseClaims', claimId, { send_method: null, send_attempted_at: null, send_error: message.slice(0, 500) }, ctx);
}

/** Records the reimbursement: the full amount (or more) closes the request, less marks it partly reimbursed. */
export function recordReimbursement(store: TradeStore, claimId: string, r: { amount: number; date: string }, ctx: WriteContext = USER): 'reimbursed' | 'partly_reimbursed' {
  const db = store.getDb();
  const claim = db.expenseClaims.find((c) => c.claim_id === claimId);
  if (!claim) throw new Error('Request not found.');
  if (!(r.amount > 0)) throw new Error('Enter the amount received.');
  const full = claim.total_amount === null || r.amount >= claim.total_amount - 0.005;
  const status = full ? 'reimbursed' : 'partly_reimbursed';
  store.transaction((s) => {
    s.update('expenseClaims', claimId, { status, reimbursed_amount: r.amount, reimbursed_date: r.date, next_check_date: null }, ctx);
    for (const x of expensesOfClaim(db, claimId)) s.update('expenses', x.expense_id, { status, reimbursed_date: r.date }, ctx);
  });
  return status;
}

/** "Pas encore": ask again in `days` working days. */
export function notYetReimbursed(store: TradeStore, claimId: string, today: string, settings: AppSettings, days = 5, ctx: WriteContext = USER): string {
  const next = addBusinessDays(today, days, workCalendar(settings));
  store.update('expenseClaims', claimId, { next_check_date: next }, ctx);
  return next;
}

export function markClaimRejected(store: TradeStore, claimId: string, date: string, note: string | null, ctx: WriteContext = USER): void {
  const db = store.getDb();
  store.transaction((s) => {
    s.update('expenseClaims', claimId, { status: 'rejected', reimbursed_date: date, notes: note }, ctx);
    for (const x of expensesOfClaim(db, claimId)) s.update('expenses', x.expense_id, { status: 'rejected' }, ctx);
  });
}

/** Cancels a draft: its expenses go back to "to claim". */
export function cancelClaim(store: TradeStore, claimId: string, ctx: WriteContext = USER): void {
  const db = store.getDb();
  const claim = db.expenseClaims.find((c) => c.claim_id === claimId);
  if (!claim || claim.status !== 'draft') throw new Error('Only a request being prepared can be cancelled.');
  store.transaction((s) => {
    for (const x of expensesOfClaim(db, claimId)) s.update('expenses', x.expense_id, { claim_id: null }, ctx);
    s.update('expenseClaims', claimId, { archived: true }, ctx);
  });
}
