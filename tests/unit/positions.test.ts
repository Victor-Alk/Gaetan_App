import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { addDemoFinance } from '@/lib/demo/seedFinance';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Contract, type Db, type Deal, type FxRate, type MarketPrice } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { positionBook } from '@/lib/engine/finance';
import { basisDiffers, marketReference, markToMarket, parseBasis, positionsByMonth, shipmentMonthOf, UNSCHEDULED } from '@/lib/engine/positions';

const TODAY = '2026-12-02';
const META = { created_at: '2026-01-01T09:00:00.000Z', updated_at: '2026-01-01T09:00:00.000Z', record_version: 1, archived: false };
const LB_PER_TONNE = 1000 / 0.45359237;

let seq = 0;
const nid = (p: string) => `${p}-T${String(++seq).padStart(4, '0')}`;

const deal = (v: Partial<Deal> = {}): Deal =>
  blankRow('deals', { deal_id: nid('DL'), deal_reference: `T-${String(seq).padStart(4, '0')}`, deal_type: 'back_to_back', commodity_id: 'CY-RCN', commercial_status: 'agreement_reached', priority: 'normal', currency: 'USD', quantity_unit: 'MT', ...META, ...v });
const contract = (d: Deal, v: Partial<Contract> = {}): Contract =>
  blankRow('contracts', {
    contract_id: nid('CT'),
    deal_id: d.deal_id,
    contract_type: 'contract',
    contract_direction: 'purchase',
    contract_status: 'signed',
    internal_signature_status: 'signed',
    counterparty_signature_status: 'signed',
    version_number: 1,
    quantity: 100,
    quantity_unit: 'MT',
    unit_price: 1000,
    currency: 'USD',
    incoterm: 'FOB',
    incoterm_named_place: 'Abidjan',
    ...META,
    ...v,
  });
const price = (v: Partial<MarketPrice> = {}): MarketPrice =>
  blankRow('marketPrices', { market_price_id: nid('MP'), commodity_id: 'CY-RCN', price_date: '2026-11-28', price: 1240, currency: 'USD', price_unit: 'MT', basis: 'FOB Abidjan', source: 'Test source', ...META, ...v });
const rate = (from: string, to: string, r: number): FxRate => blankRow('fxRates', { fx_id: nid('FX'), rate_date: '2026-11-01', from_currency: from, to_currency: to, rate: r, source: 'test rate', ...META });

function dbWith(deals: Deal[], contracts: Contract[], prices: MarketPrice[] = [], fx: FxRate[] = []): Db {
  const db = emptyDb();
  db.deals.push(...deals);
  db.contracts.push(...contracts);
  db.marketPrices.push(...prices);
  db.fxRates.push(...fx);
  return db;
}

describe('positionsByMonth', () => {
  const a = deal({ expected_shipment_date: '2027-01-15' });
  const b = deal({ deal_type: 'purchase', expected_shipment_date: null });
  const f = deal({ expected_shipment_date: '2026-12-20' });
  const k = deal({ commodity_id: 'CY-KERNEL', quantity_unit: 'kg', expected_shipment_date: '2026-12-05' });
  const inter = deal({ deal_type: 'intermediary' });
  const cancelled = deal({ commercial_status: 'cancelled' });
  const archived = deal({ archived: true });
  const db = dbWith(
    [a, b, f, k, inter, cancelled, archived],
    [
      contract(a, { quantity: 500, shipment_period_start: '2026-12-10', shipment_period_end: '2027-01-10' }), // contract date wins
      contract(a, { contract_direction: 'sale', contract_status: 'being_prepared', quantity: 500 }), // deal date → 2027-01
      contract(b, { quantity: 150 }), // no date anywhere
      contract(f, { quantity: 100, version_number: 1 }),
      contract(f, { quantity: 120, version_number: 2 }), // current version only
      contract(f, { contract_direction: 'sale', quantity: 80, contract_status: 'superseded' }),
      contract(f, { contract_direction: 'sale', quantity: null }), // no quantity: left out, as in positionBook
      contract(k, { quantity: 10_000, quantity_unit: 'kg' }),
      contract(inter, { contract_direction: 'sale', quantity: 500 }),
      contract(cancelled, { quantity: 999 }),
      contract(archived, { quantity: 999 }),
      contract(a, { quantity: 999, archived: true, version_number: 9 }),
    ],
  );
  const rows = positionsByMonth(buildIndex(db));

  it('groups by commodity, unit and shipment month, unscheduled last', () => {
    expect(rows.map((r) => `${r.commodity_id}|${r.unit}|${r.month}`)).toEqual(['CY-KERNEL|kg|2026-12', 'CY-RCN|MT|2026-12', 'CY-RCN|MT|2027-01', `CY-RCN|MT|${UNSCHEDULED}`]);
  });

  it('splits long and short into signed and pending', () => {
    const dec = rows.find((r) => r.commodity_id === 'CY-RCN' && r.month === '2026-12')!;
    expect(dec).toMatchObject({ boughtSigned: 620, boughtPending: 0, soldSigned: 0, soldPending: 0, long: 620, short: 0, netSigned: 620, net: 620 });
    expect(dec.lines.map((l) => l.monthSource).sort()).toEqual(['contract_shipment_period', 'deal_expected_shipment']);
    const jan = rows.find((r) => r.month === '2027-01')!;
    expect(jan).toMatchObject({ boughtSigned: 0, soldSigned: 0, soldPending: 500, long: 0, short: 500, netSigned: 0, net: -500 });
    const uns = rows.find((r) => r.month === UNSCHEDULED)!;
    expect(uns).toMatchObject({ boughtSigned: 150, net: 150 });
    expect(uns.lines[0]).toMatchObject({ monthSource: null, date: null });
  });

  it('never mixes units', () => {
    const kg = rows.find((r) => r.commodity_id === 'CY-KERNEL')!;
    expect(kg).toMatchObject({ unit: 'kg', long: 10_000 });
  });

  it('filters by commodity', () => {
    expect(positionsByMonth(buildIndex(db), { commodity_id: 'CY-KERNEL' }).map((r) => r.commodity_id)).toEqual(['CY-KERNEL']);
  });

  it('reads the month from the contract shipment period, then the deal', () => {
    expect(shipmentMonthOf({ shipment_period_start: '2027-02-01' }, { expected_shipment_date: '2027-03-01' })).toEqual({ month: '2027-02', source: 'contract_shipment_period', date: '2027-02-01' });
    expect(shipmentMonthOf({ shipment_period_start: null }, { expected_shipment_date: '2027-03-01' })).toEqual({ month: '2027-03', source: 'deal_expected_shipment', date: '2027-03-01' });
    expect(shipmentMonthOf({ shipment_period_start: null }, { expected_shipment_date: null })).toEqual({ month: UNSCHEDULED, source: null, date: null });
  });

  it('adds up to the position book on the demo data', () => {
    const index = buildIndex(buildDemoDb(TODAY));
    const byMonth = positionsByMonth(index).filter((r) => r.commodity_id === 'CY-RCN' && r.unit === 'MT');
    const book = positionBook(index).find((p) => p.commodity_id === 'CY-RCN' && p.unit === 'MT')!;
    expect(byMonth.reduce((s, r) => s + r.netSigned, 0)).toBe(book.openSigned);
    expect(byMonth.reduce((s, r) => s + r.net, 0)).toBe(book.openIncludingPending);
    // The 150 MT bought for stock (deal 0030) has no shipment date.
    const uns = byMonth.find((r) => r.month === UNSCHEDULED)!;
    expect(uns.boughtSigned).toBe(150);
    expect(uns.lines.map((l) => l.deal.deal_reference)).toEqual(['DEMO-2026-0030']);
  });
});

describe('marketReference', () => {
  it('takes the latest price, ignoring archived, undated, valueless and future prices', () => {
    const db = dbWith(
      [],
      [],
      [
        price({ price_date: '2026-11-01', price: 1200 }),
        price({ price_date: '2026-11-28', price: 1240, source: 'Latest' }),
        price({ price_date: '2026-11-30', price: 1300, archived: true }),
        price({ price_date: '2026-11-30', price: null }),
        price({ price_date: null, price: 1400 }),
        price({ price_date: '2026-12-05', price: 1500 }),
        price({ commodity_id: 'CY-KERNEL', price_date: '2026-11-30', price: 3 }),
      ],
    );
    const ref = marketReference(db, 'CY-RCN', { base: 'USD', fx: [], today: TODAY })!;
    expect(ref).toMatchObject({ perTonne: 1240, perTonneLocal: 1240, source: 'Latest', date: '2026-11-28', basis: 'FOB Abidjan', conversion: null, ageDays: 4, problem: null });
    // Without `today`, a future-dated price is the latest.
    expect(marketReference(db, 'CY-RCN', { base: 'USD', fx: [] })!.perTonne).toBe(1500);
  });

  it('converts a price per lb to a price per tonne', () => {
    const db = dbWith([], [], [price({ commodity_id: 'CY-KERNEL', price: 3.05, price_unit: 'lb' })]);
    const ref = marketReference(db, 'CY-KERNEL', { base: 'USD', fx: [] })!;
    expect(ref.perTonne).toBeCloseTo(3.05 * LB_PER_TONNE, 6);
    expect(ref.perTonne).toBeCloseTo(6724.099, 3);
  });

  it('converts a price per kg, then to the base currency with a recorded rate', () => {
    const db = dbWith([], [], [price({ price: 1.1, price_unit: 'kg', currency: 'EUR' })]);
    const ref = marketReference(db, 'CY-RCN', { base: 'USD', fx: [rate('EUR', 'USD', 1.1)] })!;
    expect(ref.perTonneLocal).toBeCloseTo(1100, 10);
    expect(ref.perTonne).toBeCloseTo(1210, 10);
    expect(ref.conversion).toMatchObject({ from: 'EUR', to: 'USD', rate: 1.1, source: 'test rate' });
  });

  it('returns the latest price with the problem rather than an older one when it cannot be converted', () => {
    const older = price({ price_date: '2026-11-01' });
    const noRate = dbWith([], [], [older, price({ currency: 'XOF', price: 750_000 })]);
    expect(marketReference(noRate, 'CY-RCN', { base: 'USD', fx: [] })).toMatchObject({ perTonne: null, perTonneLocal: 750_000, problem: 'no_rate', date: '2026-11-28' });
    const badUnit = dbWith([], [], [older, price({ price_unit: 'bag' })]);
    expect(marketReference(badUnit, 'CY-RCN', { base: 'USD', fx: [] })).toMatchObject({ perTonne: null, perTonneLocal: null, problem: 'unknown_unit' });
    const noCur = dbWith([], [], [older, price({ currency: null })]);
    expect(marketReference(noCur, 'CY-RCN', { base: 'USD', fx: [] })).toMatchObject({ perTonne: null, problem: 'no_currency' });
  });

  it('is null when the commodity has no market price', () => {
    expect(marketReference(dbWith([], [], [price()]), 'CY-CNSL', { base: 'USD', fx: [] })).toBeNull();
  });
});

describe('basis comparison', () => {
  it('parses a market basis', () => {
    expect(parseBasis('FOB Abidjan')).toEqual({ incoterm: 'FOB', place: 'Abidjan' });
    expect(parseBasis('Abidjan FOB')).toEqual({ incoterm: 'FOB', place: 'Abidjan' });
    expect(parseBasis('CFR Tuticorin')).toEqual({ incoterm: 'CFR', place: 'Tuticorin' });
    expect(parseBasis('bord champ')).toEqual({ incoterm: null, place: 'bord champ' });
    expect(parseBasis(null)).toEqual({ incoterm: null, place: null });
  });

  it('says whether a contract is on the same basis as the market reference', () => {
    expect(basisDiffers('FOB', 'Abidjan', 'FOB Abidjan')).toBe(false);
    expect(basisDiffers('fob', 'San Pédro', 'FOB San Pedro')).toBe(false);
    expect(basisDiffers('FOB', 'Port of Abidjan', 'FOB Abidjan')).toBe(false);
    expect(basisDiffers('CFR', 'Tuticorin', 'FOB Abidjan')).toBe(true);
    expect(basisDiffers('FOB', 'San Pedro', 'FOB Abidjan')).toBe(true);
    expect(basisDiffers('FOB', 'Abidjan', 'bord champ')).toBe(true);
    expect(basisDiffers(null, 'Abidjan', 'FOB Abidjan')).toBeNull();
    expect(basisDiffers('FOB', 'Abidjan', null)).toBeNull();
    expect(basisDiffers('FOB', null, 'FOB Abidjan')).toBeNull();
  });
});

describe('markToMarket', () => {
  const a = deal({ deal_reference: 'T-A' });
  const h = deal({ deal_reference: 'T-H', deal_type: 'sale' });
  const kg = deal({ deal_reference: 'T-KG', deal_type: 'purchase', quantity_unit: 'kg' });
  const eur = deal({ deal_reference: 'T-EUR', deal_type: 'purchase', currency: 'EUR' });
  const bad = deal({ deal_reference: 'T-BAD' });
  const disputed = deal({ deal_reference: 'T-DISP', deal_type: 'purchase', commercial_status: 'disputed' });
  const cnsl = deal({ deal_reference: 'T-CNSL', commodity_id: 'CY-CNSL', deal_type: 'purchase' });
  const completed = deal({ deal_reference: 'T-DONE', execution_status: 'completed' });
  const overridden = deal({ deal_reference: 'T-OVR', stage_override: 'cancelled' });
  const inter = deal({ deal_reference: 'T-INT', deal_type: 'intermediary' });
  const db = dbWith(
    [a, h, kg, eur, bad, disputed, cnsl, completed, overridden, inter],
    [
      contract(a, { quantity: 500, unit_price: 1180 }), // purchase FOB Abidjan, signed
      contract(a, { contract_direction: 'sale', contract_status: 'awaiting_counterparty_signature', quantity: 500, unit_price: 1365, incoterm: 'CFR', incoterm_named_place: 'Ho Chi Minh City' }),
      contract(h, { contract_direction: 'sale', quantity: 100, unit_price: 1180 }), // sold below today's market
      contract(kg, { quantity: 20_000, quantity_unit: 'kg', unit_price: 1.2 }),
      contract(eur, { quantity: 10, unit_price: 1100, currency: 'EUR', incoterm: null, incoterm_named_place: null }),
      contract(bad, { quantity: 50, unit_price: null }),
      contract(bad, { contract_direction: 'sale', quantity: 1000, quantity_unit: 'bags', unit_price: 60 }),
      contract(disputed, { quantity: 10, unit_price: 1000, currency: 'XOF' }),
      contract(cnsl, { quantity: 20, unit_price: 500 }),
      contract(completed, { quantity: 999, unit_price: 1 }),
      contract(overridden, { quantity: 999, unit_price: 1 }),
      contract(inter, { contract_direction: 'sale', quantity: 999, unit_price: 1 }),
    ],
    [price({ price: 1240 })],
    [rate('EUR', 'USD', 1.1)],
  );
  const r = markToMarket(buildIndex(db), { base: 'USD', fx: db.fxRates, today: TODAY });
  const line = (ref: string, dir: 'purchase' | 'sale') => r.lines.find((l) => l.deal.deal_reference === ref && l.direction === dir)!;

  it('gains on a purchase when the market is above the contract price', () => {
    const l = line('T-A', 'purchase');
    expect(l).toMatchObject({ tonnes: 500, contractPerTonneBase: 1180, marketPerTonne: 1240, differencePerTonne: 60, mtm: 30_000, signed: true, excluded: null, basisDiffers: false, contractBasis: 'FOB Abidjan', marketBasis: 'FOB Abidjan' });
  });

  it('gains on a sale when the contract price is above the market, loses when below', () => {
    const above = line('T-A', 'sale');
    expect(above).toMatchObject({ differencePerTonne: 125, mtm: 62_500, signed: false, basisDiffers: true, contractBasis: 'CFR Ho Chi Minh City' });
    const below = line('T-H', 'sale');
    expect(below).toMatchObject({ differencePerTonne: -60, mtm: -6_000 });
  });

  it('brings kg prices and quantities to tonnes, and other currencies to base with a recorded rate', () => {
    expect(line('T-KG', 'purchase')).toMatchObject({ tonnes: 20, contractPerTonne: 1200, mtm: 800 });
    const e = line('T-EUR', 'purchase');
    expect(e.contractPerTonneBase).toBeCloseTo(1210, 10);
    expect(e.mtm).toBeCloseTo(300, 10);
    expect(e.conversion).toMatchObject({ from: 'EUR', to: 'USD', rate: 1.1 });
    expect(e.basisDiffers).toBeNull(); // no Incoterm on the contract or the deal
  });

  it('keeps contracts that cannot be valued, with the reason', () => {
    expect(line('T-BAD', 'purchase').excluded!.reason).toBe('no_price');
    const bags = line('T-BAD', 'sale');
    expect(bags.excluded!.reason).toBe('unknown_unit');
    expect(bags.excluded!.text.en).toBe('Quantity unit "bags" cannot be converted to tonnes');
    const xof = line('T-DISP', 'purchase'); // disputed deals stay open
    expect(xof.excluded).toMatchObject({ reason: 'no_rate', text: { en: 'No XOF→USD exchange rate recorded' } });
    expect(line('T-CNSL', 'purchase').excluded!.reason).toBe('no_market_reference');
    for (const l of r.lines.filter((x) => x.excluded)) expect(l.mtm).toBeNull();
  });

  it('flags contracts without a quantity', () => {
    const d = deal({ deal_reference: 'T-NOQ' });
    const one = markToMarket(buildIndex(dbWith([d], [contract(d, { quantity: null })], [price()])), { base: 'USD', fx: [], today: TODAY });
    expect(one.lines[0].excluded!.reason).toBe('no_quantity');
  });

  it('leaves out finished, cancelled and intermediary deals', () => {
    const refs = new Set(r.lines.map((l) => l.deal.deal_reference));
    expect(refs.has('T-DONE')).toBe(false);
    expect(refs.has('T-OVR')).toBe(false);
    expect(refs.has('T-INT')).toBe(false);
  });

  it('totals each commodity, signed apart from pending, with the reference used', () => {
    const rcn = r.totals.find((t) => t.commodity_id === 'CY-RCN')!;
    // signed: 30,000 − 6,000 + 800 + 300 ; pending adds the 62,500 sale
    expect(rcn.signed).toBeCloseTo(25_100, 6);
    expect(rcn.includingPending).toBeCloseTo(87_600, 6);
    expect(rcn.purchases).toBeCloseTo(31_100, 6);
    expect(rcn.sales).toBeCloseTo(56_500, 6);
    expect(rcn).toMatchObject({ valuedLines: 5, excludedLines: 3, complete: false, basisDiffers: true, basisUnknown: true });
    expect(rcn.reference).toMatchObject({ source: 'Test source', date: '2026-11-28', basis: 'FOB Abidjan', perTonne: 1240 });
    const cn = r.totals.find((t) => t.commodity_id === 'CY-CNSL')!;
    expect(cn).toMatchObject({ signed: null, includingPending: null, reference: null, valuedLines: 0, excludedLines: 1 });
    expect(r.notes[0].en).toMatch(/^Indicative only/);
  });

  it('filters by commodity', () => {
    const only = markToMarket(buildIndex(db), { base: 'USD', fx: db.fxRates, today: TODAY, commodity_id: 'CY-CNSL' });
    expect(only.totals.map((t) => t.commodity_id)).toEqual(['CY-CNSL']);
  });

  it('values the demo positions against the demo market prices', () => {
    const demo = buildDemoDb(TODAY);
    addDemoFinance(demo, TODAY, (p) => nid(p));
    const m = markToMarket(buildIndex(demo), { base: 'USD', fx: demo.fxRates, today: TODAY });
    const rcn = m.totals.find((t) => t.commodity_id === 'CY-RCN')!;
    expect(rcn.reference).toMatchObject({ perTonne: 1240, basis: 'FOB Abidjan', source: 'Exemple de démonstration' });
    const stock = m.lines.find((l) => l.deal.deal_reference === 'DEMO-2026-0030')!;
    expect(stock).toMatchObject({ direction: 'purchase', mtm: (1240 - 1170) * 150, basisDiffers: true }); // FCA Abidjan warehouse vs FOB Abidjan
    const kernel = m.lines.find((l) => l.deal.deal_reference === 'DEMO-2026-0036' && l.direction === 'purchase')!;
    expect(kernel.marketPerTonne).toBeCloseTo(3.05 * LB_PER_TONNE, 6);
    expect(kernel.mtm).toBeCloseTo((3.05 * LB_PER_TONNE - 5900 * 1.08) * 31.752, 6);
    expect(m.lines.filter((l) => l.commodity_id === 'CY-CNSL').every((l) => l.excluded?.reason === 'no_market_reference')).toBe(true);
    expect(m.lines.some((l) => l.deal.archived || l.deal.deal_type === 'intermediary')).toBe(false);
  });
});
