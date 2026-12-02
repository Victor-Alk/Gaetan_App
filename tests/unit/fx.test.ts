import { describe, expect, it, vi } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { findRate } from '@/lib/engine/finance';
import { currenciesInUse, ensureXofParity, fetchReferenceRates, FRANKFURTER_SOURCE, lastAutomaticUpdate, latestRates, parseRates, recordRates } from '@/lib/market/fx';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-02';

describe('reference exchange rates', () => {
  it('parses the service answer and skips malformed rows', () => {
    expect(
      parseRates([
        { date: '2026-12-02', base: 'USD', quote: 'XOF', rate: 601.4 },
        { date: '2026-12-02', base: 'USD', quote: 'eur', rate: 0.91 },
        { date: 'yesterday', base: 'USD', quote: 'EUR', rate: 0.91 },
        { date: '2026-12-02', base: 'USD', quote: 'INR', rate: -1 },
      ]),
    ).toEqual([{ date: '2026-12-02', base: 'USD', quote: 'XOF', rate: 601.4 }]);
    expect(parseRates({ error: 'x' })).toEqual([]);
  });
  it('asks only for currency codes', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => [{ date: '2026-12-02', base: 'USD', quote: 'XOF', rate: 601.4 }] }));
    const rows = await fetchReferenceRates('usd', ['XOF', 'EUR', 'USD', 'bad!'], fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.frankfurter.dev/v2/rates?base=USD&quotes=XOF,EUR', expect.anything());
    expect(rows).toHaveLength(1);
    await expect(fetchReferenceRates('USD', ['EUR'], async () => ({ ok: false, status: 503, json: async () => null }))).rejects.toThrow(/503/);
  });
  it('records each pair and date once, with its source, so XOF amounts convert to USD', () => {
    const store = new TradeStore(buildDemoDb(TODAY));
    expect(findRate(store.getDb().fxRates, 'XOF', 'USD')).toBeNull();
    const rows = [{ date: TODAY, base: 'USD', quote: 'XOF', rate: 601.4 }];
    expect(recordRates(store, rows)).toBe(1);
    expect(recordRates(store, rows)).toBe(0);
    const r = findRate(store.getDb().fxRates, 'XOF', 'USD')!;
    expect(r.rate).toBeCloseTo(1 / 601.4, 10);
    expect(r.source).toContain('Frankfurter');
    expect(lastAutomaticUpdate(store.getDb().fxRates)).toBe(TODAY);
    expect(latestRates(store.getDb().fxRates).some((x) => x.source === FRANKFURTER_SOURCE)).toBe(true);
  });
  it('keeps the BCEAO parity once', () => {
    const store = new TradeStore(buildDemoDb(TODAY));
    expect(ensureXofParity(store, TODAY)).toBe(false); // the demo already has it
    store.getDb().fxRates.forEach((r) => store.update('fxRates', r.fx_id, { archived: true }, { actor: 'user', source: 'test' }));
    expect(ensureXofParity(store, TODAY)).toBe(true);
  });
  it('lists the currencies seen in the data', () => {
    const db = buildDemoDb(TODAY);
    expect(currenciesInUse(db, 'USD')).toEqual(expect.arrayContaining(['EUR', 'XOF']));
    expect(currenciesInUse(db, 'USD')).not.toContain('USD');
  });
});
