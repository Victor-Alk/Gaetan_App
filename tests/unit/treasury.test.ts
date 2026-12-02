import { describe, expect, it } from 'vitest';
import { addDemoFinance, DEMO_ATLANTIQUE, DEMO_MARKET_SOURCE, DEMO_SIB } from '@/lib/demo/seedFinance';
import { buildDemoDb } from '@/lib/demo/seed';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, TABLES, type Db, type Deal, type ExpenseClaim, type Facility, type FacilityDrawing, type FxRate, type Payment } from '@/lib/domain/schemas';
import { cashForecast, facilitiesOverview, facilityUsage, mondayOf } from '@/lib/engine/treasury';

// 2026-12-02 is a Wednesday; its week starts on Monday 2026-11-30.
const TODAY = '2026-12-02';
const META = { created_at: '2026-01-01T09:00:00.000Z', updated_at: '2026-01-01T09:00:00.000Z', record_version: 1, archived: false };

let seq = 0;
const nid = (p: string) => `${p}-T${String(++seq).padStart(4, '0')}`;

const facility = (v: Partial<Facility> = {}): Facility => blankRow('facilities', { facility_id: 'FA-1', bank_name: 'Test Bank', facility_type: 'pre_export', limit_amount: 1000, currency: 'USD', alert_threshold_pct: 80, ...META, ...v });
const drawing = (v: Partial<FacilityDrawing> = {}): FacilityDrawing => blankRow('facilityDrawings', { drawing_id: nid('DW'), facility_id: 'FA-1', status: 'drawn', amount: 100, currency: 'USD', ...META, ...v });
const rate = (from: string, to: string, r: number): FxRate => blankRow('fxRates', { fx_id: nid('FX'), rate_date: '2026-11-01', from_currency: from, to_currency: to, rate: r, source: 'test rate', ...META });
const payment = (v: Partial<Payment> = {}): Payment => blankRow('payments', { payment_id: nid('PY'), payment_direction: 'incoming', payment_status: 'expected', amount_due: 100, currency: 'USD', due_date: TODAY, ...META, ...v });
const claim = (v: Partial<ExpenseClaim> = {}): ExpenseClaim => blankRow('expenseClaims', { claim_id: nid('NF'), claim_reference: 'NF-1', status: 'sent', currency: 'USD', total_amount: 50, sent_date: '2026-11-20', ...META, ...v });
const deal = (v: Partial<Deal> = {}): Deal => blankRow('deals', { deal_id: nid('DL'), deal_reference: 'T-0001', deal_type: 'back_to_back', commercial_status: 'agreement_reached', priority: 'normal', currency: 'USD', ...META, ...v });

describe('facilityUsage', () => {
  it('counts drawn-not-repaid as used and planned drawings in the horizon as projected', () => {
    const u = facilityUsage(
      facility(),
      [
        drawing({ amount: 700 }),
        drawing({ status: 'planned', amount: 100, draw_date: '2026-12-04' }),
        drawing({ status: 'planned', amount: 110, draw_date: '2026-12-09' }), // today + 7: inside
        drawing({ status: 'planned', amount: 500, draw_date: '2026-12-10' }), // after the horizon
        drawing({ status: 'planned', amount: 500, draw_date: null }), // no date
        drawing({ status: 'repaid', amount: 300 }),
        drawing({ status: 'cancelled', amount: 300 }),
      ],
      [],
      TODAY,
    );
    expect(u.used).toBe(700);
    expect(u.planned).toBe(210);
    expect(u.usedPct).toBeCloseTo(70, 10);
    expect(u.projectedPct).toBeCloseTo(91, 10);
    expect(u.peakPct).toBeCloseTo(91, 10);
    expect(u.plannedLater).toHaveLength(2);
    expect(u.level).toBe('over');
    expect(u.levelFrom).toBe('projected');
    expect(u.reason.en).toBe('Two planned drawings in the next 7 days take usage to 91% (70% today, alert at 80%).');
    expect(u.reason.fr).toBe("Deux tirages prévus dans les 7 prochains jours portent l'utilisation à 91 % (70 % aujourd'hui, alerte à 80 %).");
    expect(u.available).toBe(300);
    expect(u.availableAfterPlanned).toBe(90);
    expect(u.complete).toBe(true);
  });

  it('sets the level from today’s usage when it is already over or near', () => {
    const over = facilityUsage(facility(), [drawing({ amount: 850 })], [], TODAY);
    expect(over.level).toBe('over');
    expect(over.levelFrom).toBe('used');
    expect(over.reason.en).toBe('Usage is at 85% of the limit (alert at 80%).');

    const near = facilityUsage(facility(), [drawing({ amount: 700 })], [], TODAY); // exactly threshold − 10
    expect(near.level).toBe('near');
    expect(near.reason.en).toMatch(/close to the 80% alert/);

    const ok = facilityUsage(facility(), [drawing({ amount: 699 })], [], TODAY);
    expect(ok.level).toBe('ok');

    const atThreshold = facilityUsage(facility(), [drawing({ amount: 800 })], [], TODAY);
    expect(atThreshold.level).toBe('over');
  });

  it('is near when only the planned drawings bring it within 10 points', () => {
    const u = facilityUsage(facility(), [drawing({ amount: 600 }), drawing({ status: 'planned', amount: 150, draw_date: '2026-12-03' })], [], TODAY);
    expect(u.level).toBe('near');
    expect(u.levelFrom).toBe('projected');
    expect(u.reason.en).toBe('One planned drawing in the next 7 days takes usage to 75%, close to the 80% alert (60% today).');
  });

  it('never rounds a figure just under the threshold onto it', () => {
    const u = facilityUsage(facility(), [drawing({ amount: 796 })], [], TODAY);
    expect(u.level).toBe('near');
    expect(u.reason.en).toBe('Usage is at 79.6% of the limit, close to the 80% alert.');
  });

  it('uses the recorded threshold, or 80 % when none is recorded', () => {
    const custom = facilityUsage(facility({ alert_threshold_pct: 90 }), [drawing({ amount: 850 })], [], TODAY);
    expect(custom.threshold).toBe(90);
    expect(custom.level).toBe('near');
    const dflt = facilityUsage(facility({ alert_threshold_pct: null }), [drawing({ amount: 850 })], [], TODAY);
    expect(dflt.threshold).toBe(80);
    expect(dflt.thresholdIsDefault).toBe(true);
    expect(dflt.level).toBe('over');
    expect(dflt.notes.map((n) => n.en).join(' ')).toMatch(/No alert threshold recorded/);
  });

  it('gives no percentage when no limit is recorded', () => {
    const u = facilityUsage(facility({ limit_amount: null }), [drawing({ amount: 500 })], [], TODAY);
    expect(u.used).toBe(500);
    expect(u.usedPct).toBeNull();
    expect(u.projectedPct).toBeNull();
    expect(u.available).toBeNull();
    expect(u.level).toBe('unknown');
    expect(u.levelFrom).toBeNull();
    expect(u.reason.en).toMatch(/No limit recorded/);
  });

  it('cannot add anything up when the facility has no currency', () => {
    const u = facilityUsage(facility({ currency: null }), [drawing({ amount: 500 })], [], TODAY);
    expect(u.used).toBeNull();
    expect(u.level).toBe('unknown');
    expect(u.unconverted).toHaveLength(1);
    expect(u.reason.en).toMatch(/currency not recorded/);
  });

  it('converts drawings in another currency with a recorded rate and lists the others as not converted', () => {
    const fx = [rate('EUR', 'USD', 1.1)];
    const u = facilityUsage(facility(), [drawing({ amount: 100, currency: 'EUR' }), drawing({ amount: 1000, currency: 'XOF' }), drawing({ amount: 200 })], fx, TODAY);
    expect(u.used).toBeCloseTo(310, 10);
    expect(u.conversions).toHaveLength(1);
    expect(u.conversions[0]).toMatchObject({ from: 'EUR', to: 'USD', rate: 1.1, source: 'test rate' });
    expect(u.unconverted.map((d) => d.currency)).toEqual(['XOF']);
    expect(u.complete).toBe(false);
    expect(u.notes.map((n) => n.en).join(' ')).toMatch(/no XOF→USD rate recorded/);
  });

  it('uses an inverse rate when only the opposite direction is recorded', () => {
    const u = facilityUsage(facility({ currency: 'EUR' }), [drawing({ amount: 110, currency: 'USD' })], [rate('EUR', 'USD', 1.1)], TODAY);
    expect(u.used).toBeCloseTo(100, 10);
    expect(u.conversions[0].source).toMatch(/inverse/);
  });

  it('never counts a drawing without an amount as zero', () => {
    const u = facilityUsage(facility(), [drawing({ amount: null }), drawing({ amount: 100 })], [], TODAY);
    expect(u.used).toBe(100);
    expect(u.unknownAmount).toHaveLength(1);
    expect(u.complete).toBe(false);
  });

  it('takes a drawing without a currency in the facility currency and says so', () => {
    const u = facilityUsage(facility(), [drawing({ amount: 100, currency: null, reference: 'TIR-X' })], [], TODAY);
    expect(u.used).toBe(100);
    expect(u.usedLines[0].currencyAssumed).toBe(true);
    expect(u.notes.map((n) => n.en).join(' ')).toMatch(/TIR-X has no currency/);
  });

  it('still counts a planned drawing whose date has passed, marked late', () => {
    const u = facilityUsage(facility(), [drawing({ status: 'planned', amount: 100, draw_date: '2026-11-25' })], [], TODAY);
    expect(u.planned).toBe(100);
    expect(u.plannedLines[0].late).toBe(true);
  });

  it('ignores drawings of other facilities and archived drawings', () => {
    const u = facilityUsage(facility(), [drawing({ amount: 100 }), drawing({ facility_id: 'FA-2', amount: 900 }), drawing({ amount: 900, archived: true })], [], TODAY);
    expect(u.used).toBe(100);
  });

  it('honours a different horizon', () => {
    const ds = [drawing({ status: 'planned', amount: 100, draw_date: '2026-12-20' })];
    expect(facilityUsage(facility(), ds, [], TODAY).planned).toBe(0);
    expect(facilityUsage(facility(), ds, [], TODAY, 30).planned).toBe(100);
  });

  it('warns when the facility expires within 30 days or has expired', () => {
    expect(facilityUsage(facility({ expiry_date: '2027-03-01' }), [], [], TODAY).expiry).toBeNull();
    const soon = facilityUsage(facility({ expiry_date: '2027-01-01' }), [], [], TODAY).expiry!; // 30 days
    expect(soon).toMatchObject({ daysLeft: 30, expired: false });
    expect(soon.message.en).toBe('Expires on 2027-01-01, in 30 days.');
    const today = facilityUsage(facility({ expiry_date: TODAY }), [], [], TODAY).expiry!;
    expect(today.message.en).toMatch(/Expires today/);
    const past = facilityUsage(facility({ expiry_date: '2026-11-30' }), [], [], TODAY).expiry!;
    expect(past).toMatchObject({ daysLeft: -2, expired: true });
    expect(past.message.en).toMatch(/Expired on 2026-11-30 \(2 days ago\)/);
  });
});

describe('facilitiesOverview', () => {
  it('lists live facilities, most pressing first', () => {
    const db = emptyDb();
    db.facilities.push(
      facility({ facility_id: 'FA-OK', bank_name: 'A' }),
      facility({ facility_id: 'FA-NEAR', bank_name: 'B' }),
      facility({ facility_id: 'FA-OVER', bank_name: 'C' }),
      facility({ facility_id: 'FA-OVER2', bank_name: 'D' }),
      facility({ facility_id: 'FA-NOLIMIT', bank_name: 'E', limit_amount: null }),
      facility({ facility_id: 'FA-ARCH', bank_name: 'F', archived: true }),
    );
    db.facilityDrawings.push(
      drawing({ facility_id: 'FA-OK', amount: 100 }),
      drawing({ facility_id: 'FA-NEAR', amount: 750 }),
      drawing({ facility_id: 'FA-OVER', amount: 820 }),
      drawing({ facility_id: 'FA-OVER2', amount: 950 }),
      drawing({ facility_id: 'FA-NOLIMIT', amount: 950 }),
      drawing({ facility_id: 'FA-ARCH', amount: 999 }),
    );
    const ids = facilitiesOverview(db, TODAY).map((u) => u.facility.facility_id);
    expect(ids).toEqual(['FA-OVER2', 'FA-OVER', 'FA-NEAR', 'FA-OK', 'FA-NOLIMIT']);
  });
});

describe('cashForecast', () => {
  it('starts the weekly buckets on the Monday of today’s week, after an overdue bucket', () => {
    expect(mondayOf('2026-12-02')).toBe('2026-11-30');
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday
    const f = cashForecast(emptyDb(), { base: 'USD', today: TODAY });
    expect(f.firstMonday).toBe('2026-11-30');
    expect(f.buckets).toHaveLength(13);
    expect(f.buckets[0]).toMatchObject({ key: 'overdue', kind: 'overdue', start: null, end: '2026-12-01' });
    expect(f.buckets[1]).toMatchObject({ key: '2026-11-30', kind: 'week', start: '2026-11-30', end: '2026-12-06' });
    expect(f.buckets[12]).toMatchObject({ start: '2027-02-15', end: '2027-02-21' });
  });

  it('puts items on the right side of the week boundaries', () => {
    const db = emptyDb();
    db.payments.push(
      payment({ payment_id: 'MON-PAST', due_date: '2026-11-30', amount_due: 1 }), // Monday of this week but before today: overdue
      payment({ payment_id: 'TODAY', due_date: TODAY, amount_due: 2 }),
      payment({ payment_id: 'SUN', due_date: '2026-12-06', amount_due: 4 }),
      payment({ payment_id: 'MON', due_date: '2026-12-07', amount_due: 8 }),
      payment({ payment_id: 'LAST', due_date: '2027-02-21', amount_due: 16 }), // last day of week 12
      payment({ payment_id: 'BEYOND', due_date: '2027-02-22', amount_due: 32 }),
    );
    const f = cashForecast(db, { base: 'USD', today: TODAY });
    const ids = (i: number) => f.buckets[i].items.map((x) => x.id);
    expect(ids(0)).toEqual(['MON-PAST']);
    expect(ids(1)).toEqual(['TODAY', 'SUN']);
    expect(ids(2)).toEqual(['MON']);
    expect(ids(12)).toEqual(['LAST']);
    expect(f.beyond.map((x) => x.id)).toEqual(['BEYOND']);
  });

  it('totals per currency, converts to base with a recorded rate and keeps the rest apart', () => {
    const db = emptyDb();
    db.fxRates.push(rate('EUR', 'USD', 1.1));
    db.payments.push(
      payment({ amount_due: 1000, currency: 'USD', due_date: '2026-12-03' }),
      payment({ amount_due: 100, currency: 'EUR', due_date: '2026-12-03' }),
      payment({ amount_due: 50_000, currency: 'XOF', due_date: '2026-12-04' }),
      payment({ payment_direction: 'outgoing', amount_due: 400, currency: 'USD', due_date: '2026-12-05' }),
    );
    const w = cashForecast(db, { base: 'USD', today: TODAY }).buckets[1];
    expect(w.byCurrency.USD).toEqual({ in: 1000, out: 400, net: 600 });
    expect(w.byCurrency.EUR).toEqual({ in: 100, out: 0, net: 100 });
    expect(w.byCurrency.XOF).toEqual({ in: 50_000, out: 0, net: 50_000 });
    expect(w.inBase).toBeCloseTo(1110, 10);
    expect(w.outBase).toBe(400);
    expect(w.netBase).toBeCloseTo(710, 10);
    expect(w.unconverted).toEqual({ XOF: { in: 50_000, out: 0, net: 50_000 } });
    expect(w.complete).toBe(false);
    expect(w.items.find((i) => i.currency === 'EUR')!.conversion).toMatchObject({ rate: 1.1, source: 'test rate' });
  });

  it('carries a cumulative net from the overdue bucket through the weeks', () => {
    const db = emptyDb();
    db.payments.push(
      payment({ amount_due: 100, due_date: '2026-11-20' }), // overdue, in
      payment({ payment_direction: 'outgoing', amount_due: 300, due_date: '2026-12-03' }),
      payment({ amount_due: 500, due_date: '2026-12-10' }),
    );
    const f = cashForecast(db, { base: 'USD', today: TODAY, weeks: 3 });
    expect(f.buckets.map((b) => b.netBase)).toEqual([100, -300, 500, 0]);
    expect(f.buckets.map((b) => b.cumulativeNetBase)).toEqual([100, -200, 300, 300]);
    expect(f.totals).toMatchObject({ inBase: 600, outBase: 300, netBase: 300 });
  });

  it('uses what is still outstanding and skips settled payments', () => {
    const db = emptyDb();
    const cancelledDeal = deal({ deal_id: 'DL-CANC', commercial_status: 'cancelled' });
    const archivedDeal = deal({ deal_id: 'DL-ARCH', archived: true });
    const live = deal({ deal_id: 'DL-LIVE', currency: 'USD', deal_reference: 'T-0042' });
    db.deals.push(cancelledDeal, archivedDeal, live);
    db.payments.push(
      payment({ payment_id: 'PART', amount_due: 1000, amount_paid: 400, payment_status: 'partially_paid', due_date: '2026-12-03' }),
      payment({ payment_id: 'PAID', payment_status: 'paid', amount_due: 1000, amount_paid: 1000 }),
      payment({ payment_id: 'CANC', payment_status: 'cancelled' }),
      payment({ payment_id: 'FULLY', amount_due: 500, amount_paid: 500 }), // status not updated, nothing left
      payment({ payment_id: 'ARCH', archived: true }),
      payment({ payment_id: 'ON-CANC-DEAL', deal_id: 'DL-CANC' }),
      payment({ payment_id: 'ON-ARCH-DEAL', deal_id: 'DL-ARCH' }),
      payment({ payment_id: 'NO-CUR', deal_id: 'DL-LIVE', currency: null, amount_due: 70, due_date: '2026-12-03' }),
    );
    const f = cashForecast(db, { base: 'USD', today: TODAY });
    const items = f.buckets.flatMap((b) => b.items);
    expect(items.map((i) => i.id).sort()).toEqual(['NO-CUR', 'PART']);
    expect(items.find((i) => i.id === 'PART')!.amount).toBe(600);
    const noCur = items.find((i) => i.id === 'NO-CUR')!;
    expect(noCur.currency).toBe('USD'); // the deal's currency
    expect(noCur.label.en).toContain('T-0042');
  });

  it('lists payments without a due date or without an amount apart', () => {
    const db = emptyDb();
    db.payments.push(payment({ payment_id: 'NODATE', due_date: null, amount_due: 100 }), payment({ payment_id: 'NOAMOUNT', amount_due: null }));
    const f = cashForecast(db, { base: 'USD', today: TODAY });
    expect(f.undated.map((i) => i.id)).toEqual(['NODATE']);
    expect(f.unknownAmount.map((i) => i.id)).toEqual(['NOAMOUNT']);
    expect(f.unknownAmount[0].amount).toBeNull();
    expect(f.buckets.every((b) => b.items.length === 0)).toBe(true);
    expect(f.totals.inBase).toBe(0);
  });

  it('keeps an amount without a currency as not converted, under "?"', () => {
    const db = emptyDb();
    db.payments.push(payment({ currency: null, amount_due: 100, due_date: '2026-12-03' }));
    const w = cashForecast(db, { base: 'USD', today: TODAY }).buckets[1];
    expect(w.inBase).toBe(0);
    expect(w.unconverted['?']).toEqual({ in: 100, out: 0, net: 100 });
  });

  it('adds planned drawings as money in and repayments of drawings still owed as money out', () => {
    const db = emptyDb();
    db.facilities.push(facility({ facility_id: 'FA-1', bank_name: 'Test Bank' }), facility({ facility_id: 'FA-OLD', archived: true }));
    db.facilityDrawings.push(
      drawing({ drawing_id: 'PLAN', status: 'planned', amount: 300, currency: null, draw_date: '2026-12-04', expected_repayment_date: '2026-12-20' }),
      drawing({ drawing_id: 'DRAWN', status: 'drawn', amount: 200, draw_date: '2026-11-01', expected_repayment_date: '2026-12-08' }),
      drawing({ drawing_id: 'DRAWN-NODATE', status: 'drawn', amount: 50, expected_repayment_date: null }),
      drawing({ drawing_id: 'REPAID', status: 'repaid', amount: 999, expected_repayment_date: '2026-12-08' }),
      drawing({ drawing_id: 'CANCELLED', status: 'cancelled', amount: 999, draw_date: '2026-12-04' }),
      drawing({ drawing_id: 'OLD', facility_id: 'FA-OLD', status: 'drawn', amount: 999, expected_repayment_date: '2026-12-08' }),
    );
    const f = cashForecast(db, { base: 'USD', today: TODAY, weeks: 4 });
    const all = f.buckets.flatMap((b) => b.items);
    expect(all.map((i) => `${i.source}:${i.id}:${i.date}`)).toEqual(['drawing:PLAN:2026-12-04', 'repayment:DRAWN:2026-12-08', 'repayment:PLAN:2026-12-20']);
    expect(all[0]).toMatchObject({ direction: 'in', currency: 'USD', inBase: 300 }); // currency from the facility
    expect(all[0].label.en).toContain('Drawing on Test Bank');
    expect(all[1]).toMatchObject({ direction: 'out', dateField: 'expected_repayment_date' });
    expect(f.undated.map((i) => `${i.source}:${i.id}`)).toEqual(['repayment:DRAWN-NODATE']);
  });

  it('places expense reimbursements on their next check date, never on a guessed one', () => {
    const db = emptyDb();
    db.expenseClaims.push(
      claim({ claim_id: 'CHECK', next_check_date: '2026-12-09', total_amount: 80 }),
      claim({ claim_id: 'NOCHECK', next_check_date: null }),
      claim({ claim_id: 'DRAFT', status: 'draft', next_check_date: '2026-12-09' }),
      claim({ claim_id: 'DONE', status: 'reimbursed', next_check_date: '2026-12-09' }),
      claim({ claim_id: 'PARTLY', status: 'partly_reimbursed', next_check_date: '2026-12-09' }),
    );
    const f = cashForecast(db, { base: 'USD', today: TODAY });
    expect(f.buckets[2].items.map((i) => i.id)).toEqual(['CHECK']);
    expect(f.buckets[2].items[0]).toMatchObject({ source: 'expense_claim', direction: 'in', dateField: 'next_check_date', amount: 80 });
    expect(f.undated.map((i) => i.id)).toEqual(['NOCHECK']);
    expect(f.notes.map((n) => n.en).join(' ')).toMatch(/next check date/);
  });
});

describe('demo finance data', () => {
  const build = () => {
    const db: Db = buildDemoDb(TODAY);
    // buildDemoDb already adds the demo finance rows: start from none to test addDemoFinance alone.
    db.facilities = [];
    db.facilityDrawings = [];
    db.marketPrices = [];
    const before = { f: db.facilities.length, d: db.facilityDrawings.length, m: db.marketPrices.length };
    let n = 0;
    const added = addDemoFinance(db, TODAY, (p) => `${p}-F${String(++n).padStart(4, '0')}`);
    return { db, before, added };
  };

  it('adds two facilities, ten drawings and seven market prices, each valid against its schema', () => {
    const { db, before, added } = build();
    expect(db.facilities.length - before.f).toBe(2);
    expect(db.facilityDrawings.length - before.d).toBe(10);
    expect(db.marketPrices.length - before.m).toBe(7);
    expect(added.facilities.map((f) => f.bank_name)).toEqual([DEMO_ATLANTIQUE, DEMO_SIB]);
    for (const f of added.facilities) expect(() => TABLES.facilities.schema.parse(f)).not.toThrow();
    for (const d of added.drawings) expect(() => TABLES.facilityDrawings.schema.parse(d)).not.toThrow();
    for (const m of added.marketPrices) expect(() => TABLES.marketPrices.schema.parse(m)).not.toThrow();
    const ids = [...added.facilities.map((f) => f.facility_id), ...added.drawings.map((d) => d.drawing_id), ...added.marketPrices.map((m) => m.market_price_id)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('links the drawings to the demo deals', () => {
    const { db, added } = build();
    const refs = added.drawings.map((d) => db.deals.find((x) => x.deal_id === d.deal_id)?.deal_reference.slice(-4) ?? null);
    expect(refs).toEqual(['0031', '0044', '0038', '0036', '0043', '0037', '0037', '0030', '0035', null]);
  });

  it('has market prices that are plausible, recent and marked as demonstration values', () => {
    const { added } = build();
    const rcn = added.marketPrices.filter((m) => m.commodity_id === 'CY-RCN');
    expect(rcn).toHaveLength(6);
    for (const m of rcn) {
      expect(m.price).toBeGreaterThanOrEqual(1150);
      expect(m.price).toBeLessThanOrEqual(1450);
      expect(m).toMatchObject({ currency: 'USD', price_unit: 'MT', basis: 'FOB Abidjan', source: DEMO_MARKET_SOURCE });
      expect(m.price_date! >= '2026-10-07' && m.price_date! <= TODAY).toBe(true); // last 8 weeks
    }
    expect(added.marketPrices.find((m) => m.commodity_id === 'CY-KERNEL')).toMatchObject({ currency: 'USD', price_unit: 'lb', source: DEMO_MARKET_SOURCE });
  });

  it('shows the pre-export line below the alert today and over it once this week’s planned drawing is made', () => {
    const { db } = build();
    const [first, second] = facilitiesOverview(db, TODAY);
    expect(first.facility.bank_name).toBe(DEMO_ATLANTIQUE);
    expect(first.usedPct!).toBeLessThan(80);
    expect(first.projectedPct!).toBeGreaterThanOrEqual(80);
    // 531,000 + 315,000 + 320,000 + (168,000 + 85,000) EUR × 1.08 = 1,439,240; + 365,000 planned
    expect(first.used).toBeCloseTo(1_439_240, 6);
    expect(first.planned).toBe(365_000);
    expect(first.level).toBe('over');
    expect(first.levelFrom).toBe('projected');
    expect(first.reason.en).toBe('One planned drawing in the next 7 days takes usage to 90% (72% today, alert at 80%).');
    expect(first.conversions[0]).toMatchObject({ from: 'EUR', to: 'USD', rate: 1.08 });
    expect(first.plannedLater).toHaveLength(1);
    expect(first.complete).toBe(true);

    expect(second.facility.bank_name).toBe(DEMO_SIB);
    expect(second.usedPct).toBeCloseTo(48, 10);
    expect(second.level).toBe('ok');
    expect(second.thresholdIsDefault).toBe(true);
    expect(second.expiry).toMatchObject({ daysLeft: 25, expired: false });
  });

  it('gives a USD cash forecast where XOF amounts stay unconverted', () => {
    const { db } = build();
    const f = cashForecast(db, { base: 'USD', today: TODAY });
    expect(f.totals.unconverted.XOF?.out).toBe(30_000_000);
    expect(f.undated.some((i) => i.source === 'repayment' && i.currency === 'XOF')).toBe(true);
    expect(f.undated.some((i) => i.source === 'payment')).toBe(true); // CAD payments without a due date
    expect(f.buckets[0].items.length).toBeGreaterThan(0); // the overdue customer balance of deal 0039
    const planned = f.buckets.flatMap((b) => b.items).find((i) => i.source === 'drawing');
    expect(planned).toMatchObject({ amount: 365_000, date: '2026-12-04' });
  });
});
