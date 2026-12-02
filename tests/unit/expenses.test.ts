import { describe, expect, it } from 'vitest';
import { cancelClaim, createClaim, markClaimSent, notYetReimbursed, recordReimbursement } from '@/lib/actions/expenses';
import { buildDemoDb } from '@/lib/demo/seed';
import { ExpenseClaimSchema, ExpenseSchema } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { taskText } from '@/lib/engine/developments';
import { claimableExpenses, claimEmail, claimReminderEmail, claimTotals, expensesSheet, mailtoFor, nextClaimReference, readReceipt, totalsByCategory } from '@/lib/engine/expenses';
import { expenseTasks, reconcileTasks } from '@/lib/engine/reminders';
import { settingsOf } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-02';

function setup() {
  const db = buildDemoDb(TODAY);
  const store = new TradeStore(db);
  const settings = settingsOf(db, TODAY);
  return { store, settings };
}

describe('demo expenses', () => {
  it('are valid rows', () => {
    const { store } = setup();
    const db = store.getDb();
    for (const x of db.expenses) expect(ExpenseSchema.safeParse(x).success).toBe(true);
    for (const c of db.expenseClaims) expect(ExpenseClaimSchema.safeParse(c).success).toBe(true);
  });
  it('total the sent request at the fixed XOF/EUR parity', () => {
    const { store } = setup();
    const db = store.getDb();
    const nf1 = db.expenseClaims.find((c) => c.claim_reference.endsWith('-001'))!;
    // 140,000 + 65,000 + 18,500 + 415,000 + 45,000 = 683,500 XOF ÷ 655.957 = 1,041.99 EUR
    expect(nf1.total_amount).toBeCloseTo(1041.99, 2);
  });
});

describe('totals and references', () => {
  it('converts with a recorded rate only and lists the rest', () => {
    const { store } = setup();
    const db = store.getDb();
    const items = claimableExpenses(db);
    expect(items.map((x) => x.currency)).toContain('EUR');
    const inUsd = claimTotals(items, 'USD', db.fxRates);
    // XOF → USD has no direct or inverse rate in the demo: not converted, never guessed.
    expect(inUsd.unconverted.length).toBeGreaterThan(0);
    const inEur = claimTotals(items, 'EUR', db.fxRates);
    expect(inEur.unconverted).toHaveLength(0);
    expect(inEur.total).toBeCloseTo(95 + (55000 + 20000 + 12000) / 655.957, 2);
    expect(inEur.conversions[0].from).toBe('XOF');
  });
  it('numbers requests per year', () => {
    const { store } = setup();
    expect(nextClaimReference(store.getDb(), 'NF', '2026')).toBe('NF-2026-002');
    expect(nextClaimReference(store.getDb(), 'NF', '2027')).toBe('NF-2027-001');
  });
  it('sums by category', () => {
    const { store } = setup();
    const db = store.getDb();
    const cats = totalsByCategory(db.expenses, 'EUR', db.fxRates);
    expect(cats[0].category).toBe('travel');
  });
});

describe('the request e-mail', () => {
  it('lists every expense, the total and the rate, signed by the trader, in French', () => {
    const { store, settings } = setup();
    const db = store.getDb();
    const totals = claimTotals(claimableExpenses(db), 'EUR', db.fxRates);
    const mail = claimEmail({ claim: { claim_reference: 'NF-2026-002', currency: 'EUR' }, totals, settings });
    expect(mail.to).toBe('manager@example.com');
    expect(mail.subject).toMatch(/^Note de frais NF-2026-002/);
    expect(mail.body).toMatch(/^Bonjour Manager,/);
    expect(mail.body).toContain('Hôtel du Nord Korhogo (Demo)');
    expect(mail.body).toContain('Taux de change utilisés : 1 XOF =');
    expect(mail.body.trim().endsWith('Gaetan')).toBe(true);
    expect(mailtoFor(mail)).toMatch(/^mailto:manager%40example\.com\?subject=/);
  });
  it('writes the English version and the reminder', () => {
    const { store, settings } = setup();
    const db = store.getDb();
    const totals = claimTotals(claimableExpenses(db), 'EUR', db.fxRates);
    expect(claimEmail({ claim: { claim_reference: 'NF-2026-002', currency: 'EUR' }, totals, settings, lang: 'en' }).body).toContain('Please find my business expense claim NF-2026-002');
    const sent = db.expenseClaims.find((c) => c.status === 'sent')!;
    expect(claimReminderEmail(sent, settings).body).toContain('Je me permets de revenir vers vous');
  });
  it('builds the Excel sheet with a total row', () => {
    const { store } = setup();
    const db = store.getDb();
    const totals = claimTotals(claimableExpenses(db), 'EUR', db.fxRates);
    const sheet = expensesSheet(totals.lines, 'EUR', 'fr');
    expect(sheet.headers).toContain('Montant (EUR)');
    expect(sheet.rows).toHaveLength(totals.lines.length + 1);
    expect(sheet.rows.at(-1)![8]).toBeCloseTo(totals.total, 2);
  });
});

describe('request life cycle', () => {
  it('draft → sent → partly reimbursed, with expenses following', () => {
    const { store, settings } = setup();
    const ids = claimableExpenses(store.getDb()).map((x) => x.expense_id);
    const claim = createClaim(store, ids, settings, TODAY, store.getDb().fxRates);
    expect(claim.status).toBe('draft');
    expect(claim.claim_reference).toBe('NF-2026-002');
    expect(() => createClaim(store, ids, settings, TODAY, store.getDb().fxRates)).toThrow(/already in a request/);
    markClaimSent(store, claim.claim_id, TODAY);
    const db = store.getDb();
    expect(db.expenses.filter((x) => x.claim_id === claim.claim_id).every((x) => x.status === 'claimed')).toBe(true);
    expect(recordReimbursement(store, claim.claim_id, { amount: 50, date: TODAY })).toBe('partly_reimbursed');
    expect(store.getDb().expenseClaims.find((c) => c.claim_id === claim.claim_id)!.status).toBe('partly_reimbursed');
  });
  it('a draft can be cancelled and its expenses go back to "to claim"', () => {
    const { store, settings } = setup();
    const ids = claimableExpenses(store.getDb()).map((x) => x.expense_id);
    const claim = createClaim(store, ids, settings, TODAY, store.getDb().fxRates);
    cancelClaim(store, claim.claim_id);
    expect(claimableExpenses(store.getDb()).filter((x) => !x.claim_id)).toHaveLength(ids.length);
  });
});

describe('reminders', () => {
  it('asks whether a sent request was reimbursed and reminds to claim old expenses', () => {
    const { store, settings } = setup();
    const tasks = expenseTasks(store.getDb(), TODAY, settings);
    const ask = tasks.find((t) => t.rule_id === 'expense_reimbursement')!;
    expect(ask.due_date <= TODAY).toBe(true);
    const claimTask = tasks.find((t) => t.rule_id === 'expenses_to_claim')!;
    expect(claimTask.description).toMatch(/4 expenses/);
  });
  it('"not yet" moves the question, "reimbursed" closes it', () => {
    const { store, settings } = setup();
    reconcileTasks(store, TODAY, settings);
    const sent = store.getDb().expenseClaims.find((c) => c.status === 'sent')!;
    const openAsk = () => store.getDb().tasks.filter((t) => t.rule_id === 'expense_reimbursement' && (t.status === 'open' || t.status === 'snoozed'));
    expect(openAsk()).toHaveLength(1);
    const text = taskText(openAsk()[0], buildIndex(store.getDb()), settings);
    expect(text.fr).toMatch(/^As-tu été remboursé de .*1\s?041,99/);
    const next = notYetReimbursed(store, sent.claim_id, TODAY, settings);
    reconcileTasks(store, TODAY, settings);
    expect(openAsk()).toHaveLength(1);
    expect(openAsk()[0].due_date).toBe(next);
    recordReimbursement(store, sent.claim_id, { amount: sent.total_amount!, date: TODAY });
    reconcileTasks(store, TODAY, settings);
    expect(openAsk()).toHaveLength(0);
    const closed = store.getDb().tasks.filter((t) => t.rule_id === 'expense_reimbursement' && t.closed_reason === 'resolved_by_event');
    expect(closed.length).toBeGreaterThanOrEqual(1);
  });
});

describe('reading a receipt without AI', () => {
  it('reads a French hotel receipt', () => {
    const r = readReceipt(
      ['HOTEL LES PALMIERS', 'San Pedro, Côte d’Ivoire', 'Facture n° 2026-1184', 'Date : 14/11/2026', 'Chambre double 2 nuits   118 644', 'TVA 18 %   21 356', 'TOTAL TTC   140 000 FCFA', 'Merci de votre visite'].join('\n'),
      { dayFirst: true },
    );
    expect(r.amount?.value).toBe(140000);
    expect(r.currency?.value).toBe('XOF');
    expect(r.vat_amount?.value).toBe(21356);
    expect(r.expense_date?.value).toBe('2026-11-14');
    expect(r.vendor?.value).toBe('HOTEL LES PALMIERS');
    expect(r.category?.value).toBe('lodging');
    expect(r.complete).toBe(true);
  });
  it('reads an English taxi receipt in euros and flags an ambiguous date', () => {
    const r = readReceipt(['City Taxi Paris', 'Trip 03/04/2026', 'Fare 38.50', 'Total due: €42.00'].join('\n'));
    expect(r.amount?.value).toBe(42);
    expect(r.currency?.value).toBe('EUR');
    expect(r.expense_date).toBeNull();
    expect(r.warnings.join(' ')).toMatch(/could be read two ways/);
    expect(r.category?.value).toBe('local_transport');
    expect(r.complete).toBe(false);
  });
  it('says when no total is found', () => {
    const r = readReceipt('Some scanned noise');
    expect(r.amount).toBeNull();
    expect(r.warnings).toContain('No total found on the receipt.');
  });
});
