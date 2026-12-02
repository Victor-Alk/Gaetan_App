import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { buildIndex } from '@/lib/engine/dbIndex';
import { dealFinance, positionBook, totalInBase } from '@/lib/engine/finance';
import { termsSignature } from '@/lib/engine/consistency';

const TODAY = '2026-12-01';
const index = buildIndex(buildDemoDb(TODAY));
const deal = (n: number) => index.db.deals.find((d) => d.deal_reference === `DEMO-2026-${String(n).padStart(4, '0')}`)!;

describe('finance', () => {
  it('computes expected gross profit from contracts and costs', () => {
    const f = dealFinance(index, deal(31));
    // 682,500 sales − 590,000 purchase − 49,000 freight − 1,500 inspection − 900 bank charges
    expect(f.expectedGrossProfit).toBeCloseTo(41_100, 2);
    expect(f.currency).toBe('USD');
  });

  it('does not report an actual profit while only an advance is invoiced', () => {
    const f = dealFinance(index, deal(34));
    expect(f.actualGrossProfit).toBeNull();
    expect(f.actualReason?.en).toMatch(/do not yet cover/);
  });

  it('reports an actual profit once invoices cover the contracts', () => {
    const f = dealFinance(index, deal(31)); // sale invoiced on 499.84 MT, supplier fully invoiced
    // 682,281.60 invoiced − 590,000 purchase − 49,000 confirmed freight; estimated costs are not deducted
    expect(f.actualGrossProfit).toBeCloseTo(43_281.6, 2);
    expect(f.actualReason?.en).toMatch(/still estimates/);
  });

  it('never shows a missing cost as zero and flags missing exchange rates', () => {
    const f = dealFinance(index, deal(35)); // CIF sale: insurance expected; XOF handling without an XOF→USD rate
    expect(f.missingCategories).toContain('insurance');
    expect(f.unconvertedCosts).toHaveLength(1);
    expect(f.complete).toBe(false);
  });

  it('converts with a recorded rate and keeps its source', () => {
    const f = dealFinance(index, deal(36)); // EUR deal with XOF inland transport; fixed parity recorded
    expect(f.unconvertedCosts).toHaveLength(0);
    expect(f.conversions[0]?.source).toMatch(/BCEAO/);
  });

  it('keeps unconvertible currencies apart in base-currency totals', () => {
    const r = totalInBase([{ amount: 100, currency: 'USD' }, { amount: 1000, currency: 'XOF' }], 'USD', index.db.fxRates);
    expect(r.total).toBe(100);
    expect(r.unconverted.get('XOF')).toBe(1000);
  });

  it('shows the 150 MT RCN bought for stock as a long position', () => {
    const rcn = positionBook(index).find((p) => p.commodity_id === 'CY-RCN' && p.unit === 'MT')!;
    expect(rcn.openSigned).toBe(150);
  });
});


describe('payment terms comparison', () => {
  it('reads the same terms written in French and English as equal', () => {
    expect(termsSignature('30% advance, balance CAD').key).toBe(termsSignature('30 % avance, solde contre documents').key);
    expect(termsSignature('CAD').key).toBe('100:CAD');
  });
  it('tells 100 % CAD from 98 % CAD', () => {
    expect(termsSignature('100% CAD').key).not.toBe(termsSignature('98% CAD, 2% after landing').key);
  });
});
