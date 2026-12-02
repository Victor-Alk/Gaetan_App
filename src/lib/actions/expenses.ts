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

/** Groups expenses into a new request (draft). Expenses already in a request are refused. */
export function createClaim(store: TradeStore, expenseIds: string[], settings: AppSettings, today: string, fx: FxRate[], ctx: WriteContext = USER): ExpenseClaim {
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

/** The trader sent the e-mail (from his mail program or the Gmail draft). */
export function markClaimSent(store: TradeStore, claimId: string, sentDate: string, ctx: WriteContext = USER): void {
  const db = store.getDb();
  store.transaction((s) => {
    s.update('expenseClaims', claimId, { status: 'sent', sent_date: sentDate, next_check_date: null }, ctx);
    for (const x of expensesOfClaim(db, claimId)) s.update('expenses', x.expense_id, { status: 'claimed' }, ctx);
  });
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
