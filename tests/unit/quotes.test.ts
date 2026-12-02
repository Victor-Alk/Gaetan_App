import { describe, expect, it } from 'vitest';
import { acceptQuoteAsDeal, freightCostFromRate, quoteToDealInput } from '@/lib/actions/quotes';
import { TradeStore } from '@/lib/store/store';
import { blankRow } from '@/lib/domain/fields';
import type { FxRate, Quote } from '@/lib/domain/schemas';
import { QuoteSchema } from '@/lib/domain/schemas';
import { buildDemoDb } from '@/lib/demo/seed';
import { bestLive, changeFromPrevious, comparable, expiringQuotes, indicativeSpread, latestByCompany, perTonneTo, pricePerTonne, priceSeries, priceUnitOf, quoteLine, quoteState } from '@/lib/engine/quotes';
import { normaliseEuroShorthand, parseQuote } from '@/lib/engine/quoteParse';

const TODAY = '2026-12-02';
let n = 0;
function q(values: Partial<Quote>): Quote {
  n++;
  return blankRow('quotes', { quote_id: `QT-${n}`, side: 'buy', direction: 'received', status: 'open', created_at: `2026-11-${String(n).padStart(2, '0')}T09:00:00Z`, updated_at: '', record_version: 1, archived: false, ...values }) as Quote;
}
const fx: FxRate[] = [blankRow('fxRates', { fx_id: 'FX-1', rate_date: '2026-12-01', from_currency: 'EUR', to_currency: 'USD', rate: 1.1, source: 'test', created_at: '', updated_at: '', record_version: 1, archived: false }) as FxRate];

describe('units and prices per tonne', () => {
  it('reads tonne, kilo and pound spellings', () => {
    expect(priceUnitOf('MT')).toBe('MT');
    expect(priceUnitOf('t')).toBe('MT');
    expect(priceUnitOf('PMT')).toBe('MT');
    expect(priceUnitOf('kilo')).toBe('kg');
    expect(priceUnitOf('lbs')).toBe('lb');
    expect(priceUnitOf('40ft')).toBeNull();
    expect(priceUnitOf(null)).toBeNull();
  });
  it('converts 15 EUR/kg to 15,000 EUR/t and 3.5 USD/lb to about 7,716 USD/t', () => {
    expect(pricePerTonne({ price: 15, price_unit: 'kg' })).toBe(15000);
    expect(pricePerTonne({ price: 3.5, price_unit: 'lb' })).toBeCloseTo(7716.18, 2);
    expect(pricePerTonne({ price: 1420, price_unit: 'MT' })).toBe(1420);
    expect(pricePerTonne({ price: null, price_unit: 'MT' })).toBeNull();
    expect(pricePerTonne({ price: 1850, price_unit: '40ft' })).toBeNull();
    expect(perTonneTo(15000, 'kg')).toBe(15);
  });
  it('compares in one currency only with a recorded rate', () => {
    const eur = comparable(q({ price: 15, currency: 'EUR', price_unit: 'kg' }), 'USD', fx);
    expect(eur.inBase).toBeCloseTo(16500, 6);
    expect(eur.conversion?.rate).toBe(1.1);
    const xof = comparable(q({ price: 800, currency: 'XOF', price_unit: 'kg' }), 'USD', fx);
    expect(xof.inBase).toBeNull();
    expect(xof.problem).toBe('no_rate');
    expect(comparable(q({ price: 10, currency: 'USD', price_unit: 'bag' }), 'USD', fx).problem).toBe('unknown_unit');
    expect(comparable(q({ price: null }), 'USD', fx).problem).toBe('no_price');
  });
});

describe('quote state', () => {
  it('derives expiring and expired from the validity date', () => {
    expect(quoteState({ status: 'open', valid_until: null }, TODAY)).toBe('open');
    expect(quoteState({ status: 'open', valid_until: '2026-12-10' }, TODAY)).toBe('open');
    expect(quoteState({ status: 'open', valid_until: '2026-12-04' }, TODAY)).toBe('expiring');
    expect(quoteState({ status: 'open', valid_until: TODAY }, TODAY)).toBe('expiring');
    expect(quoteState({ status: 'open', valid_until: '2026-12-01' }, TODAY)).toBe('expired');
    expect(quoteState({ status: 'accepted', valid_until: '2026-11-01' }, TODAY)).toBe('accepted');
  });
});

describe('history and comparisons', () => {
  const S1 = 'CP-S1';
  const S2 = 'CP-S2';
  const quotes = [
    q({ company_id: S1, commodity_id: 'CY-RCN', price: 1150, currency: 'USD', price_unit: 'MT', quote_date: '2026-10-20', valid_until: '2026-10-25' }),
    q({ company_id: S1, commodity_id: 'CY-RCN', price: 1240, currency: 'USD', price_unit: 'MT', quote_date: '2026-12-01', valid_until: '2026-12-03' }),
    q({ company_id: S2, commodity_id: 'CY-RCN', price: 1225, currency: 'USD', price_unit: 'MT', quote_date: '2026-11-28', valid_until: '2026-12-05' }),
    q({ company_id: S2, commodity_id: 'CY-RCN', price: 1.2, currency: 'USD', price_unit: 'kg', quote_date: '2026-11-15', valid_until: '2026-11-20' }),
    q({ side: 'sell', company_id: 'CP-C1', commodity_id: 'CY-RCN', price: 1395, currency: 'USD', price_unit: 'MT', incoterm: 'CFR', quote_date: '2026-11-29', valid_until: '2026-12-06' }),
    q({ side: 'sell', company_id: 'CP-C2', commodity_id: 'CY-RCN', price: 1380, currency: 'USD', price_unit: 'MT', incoterm: 'CFR', quote_date: '2026-11-30', valid_until: '2026-12-07' }),
    q({ company_id: S1, commodity_id: 'CY-RCN', price: 1300, currency: 'XOF', price_unit: 'MT', quote_date: '2026-11-30' }),
  ];
  it('builds one series per company and side, oldest first, excluding what cannot be compared', () => {
    const { series, excluded } = priceSeries(quotes, { base: 'USD', fx, filter: { commodity_id: 'CY-RCN', side: 'buy' } });
    const s1 = series.find((s) => s.company_id === S1)!;
    expect(s1.points.map((p) => p.value)).toEqual([1150, 1240]);
    const s2 = series.find((s) => s.company_id === S2)!;
    expect(s2.points.map((p) => p.date)).toEqual(['2026-11-15', '2026-11-28']);
    expect(s2.points[0].value).toBe(1200);
    expect(excluded).toHaveLength(1);
    expect(excluded[0].problem).toBe('no_rate');
  });
  it('gives the latest quote of each company and the change from the previous one in the same unit', () => {
    const latest = latestByCompany(quotes, { side: 'buy', commodity_id: 'CY-RCN' });
    expect(latest.find((x) => x.company_id === S1)!.price).toBe(1240);
    const change = changeFromPrevious(quotes[1], quotes)!;
    expect(change.delta).toBe(90);
    expect(change.pct).toBeCloseTo(7.826, 2);
    // S2's previous quote is per kg: not compared with a per-tonne price.
    expect(changeFromPrevious(quotes[2], quotes)).toBeNull();
  });
  it('picks the lowest live purchase price and the highest live selling price', () => {
    expect(bestLive(quotes, 'buy', { base: 'USD', fx, today: TODAY, commodity_id: 'CY-RCN' })!.quote.price).toBe(1225);
    expect(bestLive(quotes, 'sell', { base: 'USD', fx, today: TODAY, commodity_id: 'CY-RCN' })!.quote.price).toBe(1395);
    const spread = indicativeSpread(quotes, { base: 'USD', fx, today: TODAY, commodity_id: 'CY-RCN' })!;
    expect(spread.perTonne).toBe(170);
    expect(spread.sameIncoterm).toBe(false);
  });
  it('lists quotes about to expire', () => {
    expect(expiringQuotes(quotes, TODAY).map((x) => x.price)).toEqual([1240]);
  });
  it('writes a short line', () => {
    expect(quoteLine({ price: 1420, currency: 'USD', price_unit: 'MT', incoterm: 'FOB', place: 'Abidjan' }, 'en-GB')).toBe('1,420 USD/MT FOB Abidjan');
    expect(quoteLine({ price: 15, currency: 'EUR', price_unit: 'kilo', incoterm: null, place: null }, 'fr-FR')).toBe('15 EUR/kg');
  });
});

describe('quote from a message', () => {
  const db = buildDemoDb(TODAY);
  const savane = db.companies.find((c) => c.company_name.startsWith('Savane'))!;
  const mekong = db.companies.find((c) => c.company_name.startsWith('Mekong'))!;

  it('reads "15e le kilo" as 15 EUR per kg', () => {
    expect(normaliseEuroShorthand('15e le kilo')).toBe('15 EUR le kilo');
    expect(normaliseEuroShorthand('prix 15e/kg')).toBe('prix 15 EUR/kg');
    expect(normaliseEuroShorthand('le 2e lot')).toBe('le 2e lot');
    const p = parseQuote('Fournisseur 1 me propose 15e le kilo pour les amandes', db, { today: TODAY, sideHint: 'buy' });
    expect(p.draft.price).toBe(15);
    expect(p.draft.currency).toBe('EUR');
    expect(p.draft.price_unit).toBe('kg');
  });

  it('reads a supplier offer with quality, incoterm and validity', () => {
    const p = parseQuote("Bonjour Gaetan, on peut faire 300 MT RCN KOR 48, à 1 240 USD/MT FOB Abidjan, embarquement janvier. Offre valable 2 jours.", db, { today: TODAY, from: savane });
    expect(p.draft.side).toBe('buy');
    expect(p.draft.company_id).toBe(savane.company_id);
    expect(p.draft.price).toBe(1240);
    expect(p.draft.currency).toBe('USD');
    expect(p.draft.price_unit).toBe('MT');
    expect(p.draft.incoterm).toBe('FOB');
    expect(p.draft.quantity).toBe(300);
    expect(p.draft.commodity_id).toBe('CY-RCN');
    expect(p.draft.quality).toContain('KOR 48');
    expect(p.draft.valid_until).toBe('2026-12-04');
    const validity = p.fields.find((f) => f.field === 'valid_until')!;
    expect(validity.certainty).toBe('inferred');
    // Every value carries the words it comes from.
    expect(p.fields.find((f) => f.field === 'price')!.evidence).toContain('1 240');
  });

  it('takes the side from the company role when the text does not say it', () => {
    const p = parseQuote('We can pay 1,395 USD/MT CFR Ho Chi Minh City for 500 MT, valid until 6 December 2026', db, { today: TODAY, from: mekong });
    expect(p.draft.side).toBe('sell');
    expect(p.draft.valid_until).toBe('2026-12-06');
    expect(p.fields.find((f) => f.field === 'side')!.certainty).toBe('inferred');
  });

  it('reads a freight rate per container and the lane', () => {
    const p = parseQuote("Fret Abidjan - Ho Chi Minh City : USD 1,850 / 40' HC, valable 30 jours", db, { today: TODAY });
    expect(p.draft.side).toBe('freight');
    expect(p.draft.price).toBe(1850);
    expect(p.draft.currency).toBe('USD');
    expect(p.draft.price_unit).toBe('40ft');
    expect(p.draft.place).toBe('Abidjan');
    expect(p.draft.destination).toContain('Ho Chi Minh City');
  });

  it('asks instead of guessing when the side and unit are missing', () => {
    const p = parseQuote('Prix 1200 dollars', db, { today: TODAY });
    expect(p.draft.side).toBeUndefined();
    expect(p.ambiguities.join(' ')).toMatch(/purchase price, a selling price or a freight rate/);
  });
});

describe('demo quotes', () => {
  it('are valid rows with every side represented', () => {
    const db = buildDemoDb(TODAY);
    expect(db.quotes.length).toBeGreaterThan(15);
    for (const row of db.quotes) expect(QuoteSchema.safeParse(row).success).toBe(true);
    expect(new Set(db.quotes.map((x) => x.side))).toEqual(new Set(['buy', 'sell', 'freight']));
    expect(expiringQuotes(db.quotes, TODAY).length).toBeGreaterThan(0);
  });
});


describe('quote → deal', () => {
  it('turns a per-kg purchase offer into a purchase deal priced per tonne', () => {
    const { input, notes } = quoteToDealInput(q({ side: 'buy', company_id: 'CP-S', commodity_id: 'CY-KERNEL', price: 7.05, currency: 'EUR', price_unit: 'kg', quantity: 16, quantity_unit: 'MT', incoterm: 'FCA', place: 'Abidjan' }));
    expect(input.deal_type).toBe('purchase');
    expect(input.supplier_id).toBe('CP-S');
    expect(input.purchase_price_per_unit).toBeCloseTo(7050, 6);
    expect(input.currency).toBe('EUR');
    expect(notes.join(' ')).toMatch(/per kg to per tonne/);
  });
  it('accepts a demo bid: a sale deal is created and linked, in one transaction', () => {
    const store = new TradeStore(buildDemoDb(TODAY));
    const bid = store.getDb().quotes.find((x) => x.side === 'sell' && x.status === 'open' && x.commodity_id === 'CY-RCN')!;
    const before = store.getDb().deals.length;
    const { deal } = acceptQuoteAsDeal(store, bid, { today: TODAY, prefix: 'DEMO' });
    expect(store.getDb().deals.length).toBe(before + 1);
    expect(deal.deal_type).toBe('sale');
    expect(deal.selling_price_per_unit).toBe(bid.price);
    const after = store.getDb().quotes.find((x) => x.quote_id === bid.quote_id)!;
    expect(after.status).toBe('accepted');
    expect(after.deal_id).toBe(deal.deal_id);
    // The sale contract is drafted for the trader to check and send, like a trading desk does.
    const contracts = store.getDb().contracts.filter((c) => c.deal_id === deal.deal_id);
    expect(contracts).toHaveLength(1);
    expect(contracts[0].contract_direction).toBe('sale');
    expect(contracts[0].contract_status).toBe('being_prepared');
    expect(contracts[0].unit_price).toBe(bid.price);
    expect(contracts[0].customer_id).toBe(bid.company_id);
  });
  it('uses a freight rate as an estimated cost on a deal', () => {
    const store = new TradeStore(buildDemoDb(TODAY));
    const rate = store.getDb().quotes.find((x) => x.side === 'freight' && x.price === 1850)!;
    const deal = store.getDb().deals[0];
    const cost = freightCostFromRate(store, rate, deal.deal_id, 10);
    expect(cost.amount).toBe(18500);
    expect(cost.figure_status).toBe('estimated');
    expect(() => quoteToDealInput(rate)).toThrow(/freight rate does not make a deal/);
  });
});
