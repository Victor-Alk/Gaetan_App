import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { addDemoStock } from '@/lib/demo/seedStock';
import { blankRow } from '@/lib/domain/fields';
import { LotSchema, emptyDb, type Db, type Lot } from '@/lib/domain/schemas';
import {
  allocateLots,
  applyKeeperReport,
  availableLots,
  hasQualityTest,
  lotNetKg,
  mergeLots,
  nextLotReference,
  parentLotIds,
  reconcileKeeperReport,
  splitLot,
  stockSummary,
  weightGap,
  weightedQuality,
} from '@/lib/engine/stock';
import { ConflictError, NotFoundError, TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-02';
const ctx = { actor: 'user' as const, source: 'ui' };

let seq = 0;
function lot(values: Partial<Lot> = {}): Lot {
  seq++;
  return blankRow('lots', {
    lot_id: `LT-T${String(seq).padStart(3, '0')}`,
    lot_reference: `LOT-2026-${String(seq).padStart(3, '0')}`,
    commodity_id: 'CY-RCN',
    warehouse: 'Entrepôt A',
    status: 'in_warehouse',
    created_at: '2026-11-01T09:00:00.000Z',
    updated_at: '2026-11-01T09:00:00.000Z',
    record_version: 1,
    archived: false,
    ...values,
  });
}

function dbWith(lots: Lot[], extra: Partial<Db> = {}): Db {
  return { ...emptyDb(), lots, ...extra };
}

function storeWith(lots: Lot[], extra: Partial<Db> = {}): TradeStore {
  let n = 0;
  return new TradeStore(dbWith(lots, extra), {
    now: () => new Date(`${TODAY}T10:00:00.000Z`),
    newId: (prefix) => `${prefix}-N${String(++n).padStart(3, '0')}`,
  });
}

const shipment = (id: string, archived = false) =>
  blankRow('shipments', { shipment_id: id, shipment_reference: `REF-${id}`, shipment_status: 'loading_scheduled', created_at: 'x', updated_at: 'x', record_version: 1, archived });

describe('lotNetKg and weightGap', () => {
  it('reads the net weight, null when unknown', () => {
    expect(lotNetKg(lot({ net_weight_kg: 25_000 }))).toBe(25_000);
    expect(lotNetKg(lot({ net_weight_kg: null }))).toBeNull();
  });

  it('is null when either weight is missing', () => {
    expect(weightGap(lot({ net_weight_kg: 1000, keeper_weight_kg: null }))).toBeNull();
    expect(weightGap(lot({ net_weight_kg: null, keeper_weight_kg: 1000 }))).toBeNull();
  });

  it('computes keeper − ours in kg and percent', () => {
    const g = weightGap(lot({ net_weight_kg: 49_920, keeper_weight_kg: 49_350 }))!;
    expect(g.ourKg).toBe(49_920);
    expect(g.keeperKg).toBe(49_350);
    expect(g.gapKg).toBe(-570);
    expect(g.gapPct).toBeCloseTo((-570 / 49_920) * 100, 10);
    expect(g.flagged).toBe(true);
  });

  it('accepts a gap exactly at the tolerance and flags anything beyond, either way', () => {
    expect(weightGap(lot({ net_weight_kg: 10_000, keeper_weight_kg: 10_050 }))!.flagged).toBe(false); // +0.5%
    expect(weightGap(lot({ net_weight_kg: 10_000, keeper_weight_kg: 9_950 }))!.flagged).toBe(false); // −0.5%
    expect(weightGap(lot({ net_weight_kg: 10_000, keeper_weight_kg: 10_050.1 }))!.flagged).toBe(true);
    expect(weightGap(lot({ net_weight_kg: 10_000, keeper_weight_kg: 9_949.9 }))!.flagged).toBe(true);
    // Decimal weights at the boundary: 0.5% of 49,920.4 kg is 249.602 kg.
    expect(weightGap(lot({ net_weight_kg: 49_920.4, keeper_weight_kg: 49_920.4 + 249.602 }))!.flagged).toBe(false);
  });

  it('uses the tolerance given', () => {
    const l = lot({ net_weight_kg: 10_000, keeper_weight_kg: 10_080 }); // +0.8%
    expect(weightGap(l)!.flagged).toBe(true);
    expect(weightGap(l, 1)!.flagged).toBe(false);
  });

  it('has no percentage when our weight is 0', () => {
    const g = weightGap(lot({ net_weight_kg: 0, keeper_weight_kg: 10 }))!;
    expect(g.gapPct).toBeNull();
    expect(g.flagged).toBe(true);
  });
});

describe('quality helpers', () => {
  it('weights averages by net weight and ignores lots it cannot weigh', () => {
    const lots = [
      lot({ net_weight_kg: 100, kor_lbs: 46 }),
      lot({ net_weight_kg: 300, kor_lbs: 48 }),
      lot({ net_weight_kg: null, kor_lbs: 40 }), // no weight: left out
      lot({ net_weight_kg: 500, kor_lbs: null }), // no value: left out
    ];
    const avg = weightedQuality(lots, 'kor_lbs');
    expect(avg.value).toBeCloseTo((100 * 46 + 300 * 48) / 400, 10); // 47.5
    expect(avg.lots).toBe(2);
    expect(weightedQuality(lots, 'nut_count')).toEqual({ value: null, lots: 0 });
  });

  it('counts a lot as tested with a test date or any measured value', () => {
    expect(hasQualityTest(lot())).toBe(false);
    expect(hasQualityTest(lot({ quality_test_date: '2026-11-20' }))).toBe(true);
    expect(hasQualityTest(lot({ moisture_pct: 8 }))).toBe(true);
  });

  it('reads parent lot ids', () => {
    expect(parentLotIds(lot({ parent_lot_id: 'LT-1, LT-2,LT-3' }))).toEqual(['LT-1', 'LT-2', 'LT-3']);
    expect(parentLotIds(lot())).toEqual([]);
  });
});

describe('stockSummary', () => {
  const lots = [
    lot({ warehouse: 'Entrepôt A', net_weight_kg: 100_000, bags: 1250, kor_lbs: 46, nut_count: 200, moisture_pct: 8, defective_pct: 7, quality_test_date: '2026-11-10', received_date: '2026-11-05', keeper_weight_kg: 99_000 }),
    lot({ warehouse: ' entrepôt  a ', net_weight_kg: 300_000, bags: 3750, kor_lbs: 48, nut_count: 190, moisture_pct: 7, defective_pct: 6, quality_test_date: '2026-11-12', received_date: '2026-11-20', keeper_weight_kg: 300_100, status: 'allocated', shipment_id: 'SH-1' }),
    lot({ warehouse: 'Entrepôt A', net_weight_kg: null, bags: null, received_date: '2026-11-25' }), // weight unknown, untested
    lot({ warehouse: 'Entrepôt A', net_weight_kg: 50_000, status: 'shipped', received_date: '2026-10-01', kor_lbs: 40 }),
    lot({ warehouse: 'Entrepôt A', net_weight_kg: 70_000, archived: true, kor_lbs: 40 }),
    lot({ warehouse: 'Entrepôt A', net_weight_kg: 20_000, status: 'written_off' }),
    lot({ warehouse: 'Magasin B', net_weight_kg: 25_000, bags: 312, received_date: '2026-11-28' }),
    lot({ warehouse: 'Entrepôt A', commodity_id: 'CY-CNSL', net_weight_kg: 18_000 }),
    lot({ warehouse: null, net_weight_kg: 1_000 }),
  ];
  const db = dbWith(lots);

  it('groups in-stock lots by warehouse (spelling-tolerant) and commodity', () => {
    const rows = stockSummary(db, { today: TODAY });
    expect(rows.map((r) => [r.warehouse, r.commodity_id, r.lotCount])).toEqual([
      ['Entrepôt A', 'CY-CNSL', 1],
      ['Entrepôt A', 'CY-RCN', 3],
      ['Magasin B', 'CY-RCN', 1],
      [null, 'CY-RCN', 1],
    ]);
  });

  it('sums known figures, counts the unknown ones and never shows them as 0', () => {
    const a = stockSummary(db, { today: TODAY }).find((r) => r.warehouse === 'Entrepôt A' && r.commodity_id === 'CY-RCN')!;
    expect(a.netKg).toBe(400_000);
    expect(a.netMt).toBe(400);
    expect(a.lotsWithoutNetWeight).toBe(1);
    expect(a.bags).toBe(5000);
    expect(a.lotsWithoutBags).toBe(1);
    expect(a.lotsWithoutQualityTest).toBe(1);
    const none = stockSummary(dbWith([lot({ net_weight_kg: null, bags: null })]))[0];
    expect(none.netKg).toBeNull();
    expect(none.netMt).toBeNull();
    expect(none.bags).toBeNull();
  });

  it('gives net-weight-weighted quality with the number of lots behind each average', () => {
    const a = stockSummary(db).find((r) => r.warehouse === 'Entrepôt A' && r.commodity_id === 'CY-RCN')!;
    expect(a.quality.kor_lbs.value).toBeCloseTo(47.5, 10);
    expect(a.quality.nut_count.value).toBeCloseTo((100 * 200 + 300 * 190) / 400, 10);
    expect(a.quality.moisture_pct.value).toBeCloseTo(7.25, 10);
    expect(a.quality.defective_pct.value).toBeCloseTo(6.25, 10);
    expect(a.quality.kor_lbs.lots).toBe(2);
    const b = stockSummary(db).find((r) => r.warehouse === 'Magasin B')!;
    expect(b.quality.kor_lbs).toEqual({ value: null, lots: 0 });
  });

  it('reports the oldest lot, days in warehouse (only with today) and flagged weight gaps', () => {
    const a = stockSummary(db, { today: TODAY }).find((r) => r.warehouse === 'Entrepôt A' && r.commodity_id === 'CY-RCN')!;
    expect(a.oldestReceivedDate).toBe('2026-11-05');
    expect(a.daysInWarehouse).toBe(27);
    expect(a.flaggedWeightGaps).toBe(1); // −1% flagged; +0.033% accepted
    const withoutToday = stockSummary(db).find((r) => r.warehouse === 'Entrepôt A' && r.commodity_id === 'CY-RCN')!;
    expect(withoutToday.oldestReceivedDate).toBe('2026-11-05');
    expect(withoutToday.daysInWarehouse).toBeNull();
  });

  it('can include shipped goods and filter by commodity; archived and written-off lots never count', () => {
    const a = stockSummary(db, { includeShipped: true }).find((r) => r.warehouse === 'Entrepôt A' && r.commodity_id === 'CY-RCN')!;
    expect(a.lotCount).toBe(4);
    expect(a.netKg).toBe(450_000);
    const cnsl = stockSummary(db, { commodity_id: 'CY-CNSL' });
    expect(cnsl).toHaveLength(1);
    expect(cnsl[0].netKg).toBe(18_000);
  });
});

describe('availableLots and nextLotReference', () => {
  it('lists free lots in the warehouse, oldest first', () => {
    const lots = [
      lot({ lot_reference: 'LOT-2026-010', received_date: '2026-11-20' }),
      lot({ lot_reference: 'LOT-2026-011', received_date: '2026-11-02' }),
      lot({ lot_reference: 'LOT-2026-012', received_date: null }),
      lot({ status: 'allocated', shipment_id: 'SH-1' }),
      lot({ shipment_id: 'SH-1' }), // promised although the status was not updated
      lot({ archived: true }),
      lot({ status: 'shipped' }),
      lot({ commodity_id: 'CY-CNSL', received_date: '2026-10-01' }),
    ];
    expect(availableLots(dbWith(lots), 'CY-RCN').map((l) => l.lot_reference)).toEqual(['LOT-2026-011', 'LOT-2026-010', 'LOT-2026-012']);
    expect(availableLots(dbWith(lots))).toHaveLength(4);
  });

  it('numbers lots per year from the highest reference, archived lots included', () => {
    const db = dbWith([
      lot({ lot_reference: 'LOT-2026-007' }),
      lot({ lot_reference: 'LOT-2026-012', archived: true }),
      lot({ lot_reference: 'LOT-2025-099' }),
      lot({ lot_reference: 'Stack 4' }),
    ]);
    expect(nextLotReference(db, 2026)).toBe('LOT-2026-013');
    expect(nextLotReference(db, 2027)).toBe('LOT-2027-001');
    expect(nextLotReference(emptyDb(), 2026)).toBe('LOT-2026-001');
  });
});

describe('splitLot', () => {
  const original = () =>
    lot({
      lot_id: 'LT-ORIG',
      lot_reference: 'LOT-2026-004',
      deal_id: 'DL-1',
      contract_id: 'CT-1',
      supplier_id: 'CP-1',
      place: 'Vridi',
      received_date: '2026-11-10',
      bags: 1000,
      net_weight_kg: 80_000,
      gross_weight_kg: 81_000,
      keeper_weight_kg: 79_600,
      keeper_report_date: '2026-11-30',
      kor_lbs: 47.5,
      nut_count: 190,
      moisture_pct: 8,
      defective_pct: 6,
      quality_test_date: '2026-11-12',
      status: 'allocated',
      shipment_id: 'SH-1',
    });

  it('reduces the original and creates the part with the same quality and links', () => {
    const store = storeWith([original()]);
    const id = splitLot(store, 'LT-ORIG', { net_weight_kg: 20_000 }, ctx, TODAY);
    const rest = store.get('lots', 'LT-ORIG')!;
    const part = store.get('lots', id)!;
    expect(rest.net_weight_kg).toBe(60_000);
    expect(rest.bags).toBe(750);
    expect(rest.gross_weight_kg).toBe(60_750);
    // The keeper's figure is scaled on the original only, report date unchanged.
    expect(rest.keeper_weight_kg).toBe(59_700);
    expect(rest.keeper_report_date).toBe('2026-11-30');
    expect(rest.status).toBe('allocated');
    expect(rest.record_version).toBe(2);
    expect(part).toMatchObject({
      lot_reference: 'LOT-2026-005',
      parent_lot_id: 'LT-ORIG',
      net_weight_kg: 20_000,
      bags: 250,
      gross_weight_kg: 20_250,
      keeper_weight_kg: null,
      keeper_report_date: null,
      kor_lbs: 47.5,
      nut_count: 190,
      moisture_pct: 8,
      defective_pct: 6,
      quality_test_date: '2026-11-12',
      warehouse: 'Entrepôt A',
      place: 'Vridi',
      deal_id: 'DL-1',
      contract_id: 'CT-1',
      supplier_id: 'CP-1',
      received_date: '2026-11-10',
      status: 'in_warehouse',
      shipment_id: null,
    });
    expect(LotSchema.safeParse(part).success).toBe(true);
    // Weights are conserved.
    expect(rest.net_weight_kg! + part.net_weight_kg!).toBe(80_000);
    expect(store.list('activityLog').some((l) => l.action === 'created' && l.entity_id === id)).toBe(true);
  });

  it('uses the bags and gross weight given, and leaves unknown figures unknown', () => {
    const store = storeWith([original()]);
    const id = splitLot(store, 'LT-ORIG', { net_weight_kg: 20_000, bags: 251, gross_weight_kg: 20_300 }, ctx, TODAY);
    expect(store.get('lots', id)).toMatchObject({ bags: 251, gross_weight_kg: 20_300 });
    expect(store.get('lots', 'LT-ORIG')).toMatchObject({ bags: 749, gross_weight_kg: 60_700 });

    const bare = storeWith([lot({ lot_id: 'LT-B', net_weight_kg: 1_000 })]);
    const id2 = splitLot(bare, 'LT-B', { net_weight_kg: 400 }, ctx, TODAY);
    expect(bare.get('lots', id2)).toMatchObject({ bags: null, gross_weight_kg: null, keeper_weight_kg: null });
    expect(bare.get('lots', 'LT-B')).toMatchObject({ net_weight_kg: 600, bags: null, gross_weight_kg: null, keeper_weight_kg: null });
  });

  it('rejects a part that is not strictly between 0 and the lot weight, and changes nothing', () => {
    const store = storeWith([original()]);
    const before = store.getDb();
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 80_000 }, ctx, TODAY)).toThrow(/must weigh less/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 90_000 }, ctx, TODAY)).toThrow(/must weigh less/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 0 }, ctx, TODAY)).toThrow(/more than 0/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: -5 }, ctx, TODAY)).toThrow(/more than 0/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: Number.NaN }, ctx, TODAY)).toThrow(/more than 0/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 1000, bags: 1000 }, ctx, TODAY)).toThrow(/bags/);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 1000, gross_weight_kg: 0 }, ctx, TODAY)).toThrow(/gross weight/);
    expect(store.getDb()).toBe(before);
    expect(store.list('lots')).toHaveLength(1);
  });

  it('rejects lots without a net weight, lots out of stock and unknown ids', () => {
    const store = storeWith([lot({ lot_id: 'LT-N', net_weight_kg: null }), lot({ lot_id: 'LT-S', net_weight_kg: 100, status: 'shipped' }), lot({ lot_id: 'LT-A', net_weight_kg: 100, archived: true })]);
    expect(() => splitLot(store, 'LT-N', { net_weight_kg: 10 }, ctx, TODAY)).toThrow(/no net weight/);
    expect(() => splitLot(store, 'LT-S', { net_weight_kg: 10 }, ctx, TODAY)).toThrow(/Shipped/);
    expect(() => splitLot(store, 'LT-A', { net_weight_kg: 10 }, ctx, TODAY)).toThrow(/archived/);
    expect(() => splitLot(store, 'LT-X', { net_weight_kg: 10 }, ctx, TODAY)).toThrow(NotFoundError);
  });

  it('aborts with a ConflictError when the lot changed since it was displayed', () => {
    const store = storeWith([original()]);
    expect(() => splitLot(store, 'LT-ORIG', { net_weight_kg: 1000 }, { ...ctx, expectedVersions: { 'LT-ORIG': 0 } }, TODAY)).toThrow(ConflictError);
    expect(store.list('lots')).toHaveLength(1);
  });
});

describe('mergeLots', () => {
  const pair = () => [
    lot({ lot_id: 'LT-1', lot_reference: 'LOT-2026-001', deal_id: 'DL-1', contract_id: 'CT-1', supplier_id: 'CP-1', received_date: '2026-11-03', bags: 1250, net_weight_kg: 100_000, gross_weight_kg: 101_250, keeper_weight_kg: 99_900, keeper_report_date: '2026-11-28', kor_lbs: 46, nut_count: 200, moisture_pct: 8, defective_pct: 7, quality_test_date: '2026-11-05' }),
    lot({ lot_id: 'LT-2', lot_reference: 'LOT-2026-002', deal_id: 'DL-1', contract_id: 'CT-2', supplier_id: 'CP-1', received_date: '2026-11-09', bags: 3750, net_weight_kg: 300_000, gross_weight_kg: 303_750, keeper_weight_kg: 300_200, keeper_report_date: '2026-11-30', kor_lbs: 48, nut_count: 190, moisture_pct: 7, defective_pct: 6, quality_test_date: '2026-11-10' }),
  ];

  it('sums weights, weights the quality, archives the parents and links them', () => {
    const store = storeWith(pair());
    const id = mergeLots(store, ['LT-1', 'LT-2'], ctx, TODAY);
    const merged = store.get('lots', id)!;
    expect(merged).toMatchObject({
      lot_reference: 'LOT-2026-003',
      parent_lot_id: 'LT-1,LT-2',
      bags: 5000,
      net_weight_kg: 400_000,
      gross_weight_kg: 405_000,
      keeper_weight_kg: 400_100,
      keeper_report_date: '2026-11-28',
      quality_test_date: '2026-11-05',
      received_date: '2026-11-03',
      deal_id: 'DL-1',
      contract_id: null, // the lots came from different contracts
      supplier_id: 'CP-1',
      warehouse: 'Entrepôt A',
      status: 'in_warehouse',
      shipment_id: null,
    });
    expect(merged.kor_lbs).toBeCloseTo(47.5, 10);
    expect(merged.nut_count).toBeCloseTo(192.5, 10);
    expect(merged.moisture_pct).toBeCloseTo(7.25, 10);
    expect(merged.defective_pct).toBeCloseTo(6.25, 10);
    expect(parentLotIds(merged)).toEqual(['LT-1', 'LT-2']);
    expect(store.get('lots', 'LT-1')!.archived).toBe(true);
    expect(store.get('lots', 'LT-2')!.archived).toBe(true);
    expect(store.get('lots', 'LT-1')!.notes).toMatch(/Merged into LOT-2026-003/);
    expect(LotSchema.safeParse(merged).success).toBe(true);
    // The stock total is unchanged: the archived parents no longer count.
    expect(stockSummary(store.getDb())[0].netKg).toBe(400_000);
  });

  it('leaves a quality value empty unless every lot was measured, and sums unknown parts as unknown', () => {
    const [a, b] = pair();
    const store = storeWith([a, { ...b, kor_lbs: null, bags: null, keeper_weight_kg: null, quality_test_date: null }]);
    const merged = store.get('lots', mergeLots(store, ['LT-1', 'LT-2'], ctx, TODAY))!;
    expect(merged.kor_lbs).toBeNull();
    expect(merged.nut_count).toBeCloseTo(192.5, 10);
    expect(merged.bags).toBeNull();
    expect(merged.keeper_weight_kg).toBeNull();
    expect(merged.keeper_report_date).toBeNull();
    expect(merged.quality_test_date).toBeNull();
  });

  it('keeps a shared allocation', () => {
    const [a, b] = pair();
    const store = storeWith([{ ...a, status: 'allocated', shipment_id: 'SH-1' }, { ...b, status: 'allocated', shipment_id: 'SH-1' }]);
    const merged = store.get('lots', mergeLots(store, ['LT-1', 'LT-2'], ctx, TODAY))!;
    expect(merged).toMatchObject({ status: 'allocated', shipment_id: 'SH-1' });
  });

  it('rejects lots from different warehouses or commodities, and changes nothing', () => {
    const [a, b] = pair();
    const store = storeWith([a, { ...b, warehouse: 'Magasin B' }]);
    const before = store.getDb();
    expect(() => mergeLots(store, ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/same warehouse.*LOT-2026-001 \(Entrepôt A\).*LOT-2026-002 \(Magasin B\)/);
    expect(store.getDb()).toBe(before);
    expect(store.list('lots').every((l) => !l.archived)).toBe(true);

    const store2 = storeWith([a, { ...b, commodity_id: 'CY-CNSL' }]);
    expect(() => mergeLots(store2, ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/same commodity/);
  });

  it('accepts the same warehouse written differently', () => {
    const [a, b] = pair();
    const store = storeWith([a, { ...b, warehouse: '  entrepôt a ' }]);
    expect(() => mergeLots(store, ['LT-1', 'LT-2'], ctx, TODAY)).not.toThrow();
  });

  it('rejects fewer than two lots, missing weights, unknown warehouse, mixed allocations and lots out of stock', () => {
    const [a, b] = pair();
    expect(() => mergeLots(storeWith([a, b]), ['LT-1', 'LT-1'], ctx, TODAY)).toThrow(/at least two/);
    expect(() => mergeLots(storeWith([a, { ...b, net_weight_kg: null }]), ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/without a net weight/);
    expect(() => mergeLots(storeWith([a, { ...b, warehouse: null }]), ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/Set the warehouse/);
    expect(() => mergeLots(storeWith([a, { ...b, status: 'allocated', shipment_id: 'SH-1' }]), ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/not allocated alike/);
    expect(() => mergeLots(storeWith([a, { ...b, status: 'shipped' }]), ['LT-1', 'LT-2'], ctx, TODAY)).toThrow(/cannot be merged/);
    expect(() => mergeLots(storeWith([a, b]), ['LT-1', 'LT-9'], ctx, TODAY)).toThrow(NotFoundError);
  });
});

describe('allocateLots', () => {
  const lots = () => [lot({ lot_id: 'LT-1' }), lot({ lot_id: 'LT-2', status: 'allocated', shipment_id: 'SH-OLD' }), lot({ lot_id: 'LT-3', status: 'shipped' })];
  const extra = { shipments: [shipment('SH-1'), shipment('SH-OLD'), shipment('SH-ARCH', true)] };

  it('allocates lots to a shipment, including re-allocating', () => {
    const store = storeWith(lots(), extra);
    const out = allocateLots(store, ['LT-1', 'LT-2'], 'SH-1', ctx);
    expect(out.map((l) => [l.status, l.shipment_id])).toEqual([
      ['allocated', 'SH-1'],
      ['allocated', 'SH-1'],
    ]);
  });

  it('releases lots back to the warehouse with null', () => {
    const store = storeWith(lots(), extra);
    allocateLots(store, ['LT-2'], null, ctx);
    expect(store.get('lots', 'LT-2')).toMatchObject({ status: 'in_warehouse', shipment_id: null });
  });

  it('rejects lots out of stock, unknown or archived shipments, and rolls back the whole allocation', () => {
    const store = storeWith(lots(), extra);
    expect(() => allocateLots(store, ['LT-1', 'LT-3'], 'SH-1', ctx)).toThrow(/Shipped/);
    expect(store.get('lots', 'LT-1')).toMatchObject({ status: 'in_warehouse', shipment_id: null });
    expect(() => allocateLots(store, ['LT-1'], 'SH-NONE', ctx)).toThrow(NotFoundError);
    expect(() => allocateLots(store, ['LT-1'], 'SH-ARCH', ctx)).toThrow(/archived/);
    expect(() => allocateLots(store, [], 'SH-1', ctx)).toThrow(/at least one/);
  });

  it('aborts with a ConflictError when a lot changed since it was displayed', () => {
    const store = storeWith(lots(), extra);
    expect(() => allocateLots(store, ['LT-1', 'LT-2'], 'SH-1', { ...ctx, expectedVersions: { 'LT-2': 7 } })).toThrow(ConflictError);
    expect(store.get('lots', 'LT-1')!.status).toBe('in_warehouse');
  });
});

describe('keeper report reconciliation', () => {
  const lots = () => [
    lot({ lot_id: 'LT-1', lot_reference: 'LOT-2026-001', net_weight_kg: 50_000, warehouse: 'Entrepôt A' }),
    lot({ lot_id: 'LT-2', lot_reference: 'LOT-2026-002', net_weight_kg: 50_000, warehouse: 'Entrepôt A', status: 'allocated', shipment_id: 'SH-1' }),
    lot({ lot_id: 'LT-3', lot_reference: 'LOT-2026-003', net_weight_kg: 40_000, warehouse: 'Entrepôt A' }),
    lot({ lot_id: 'LT-4', lot_reference: 'LOT-2026-004', net_weight_kg: 20_000, warehouse: 'Magasin B' }),
    lot({ lot_id: 'LT-5', lot_reference: 'LOT-2026-005', net_weight_kg: 30_000, warehouse: 'Entrepôt A', status: 'shipped' }),
    lot({ lot_id: 'LT-6', lot_reference: 'LOT-2026-006', net_weight_kg: null, warehouse: 'Entrepôt A' }),
  ];
  const report = [
    { lot_reference: 'LOT-2026-001', net_weight_kg: 49_750, report_date: '2026-12-01' }, // −0.5%: accepted
    { lot_reference: 'lot 2026 002', net_weight_kg: 49_000, report_date: '2026-12-01' }, // −2%: flagged
    { lot_reference: 'LOT-2026-005', net_weight_kg: 30_000, report_date: '2026-12-01' }, // shipped, still listed
    { lot_reference: 'LOT-2026-099', net_weight_kg: 12_000, report_date: '2026-12-01' }, // not ours
    { lot_reference: 'LOT-2026-006', net_weight_kg: 10_000, report_date: '2026-12-01' }, // our weight unknown
    { lot_reference: '', net_weight_kg: 1_000, report_date: '2026-12-01' },
    { lot_reference: 'LOT-2026-003', net_weight_kg: Number.NaN, report_date: '2026-12-01' },
    { lot_reference: 'LOT-2026-004', net_weight_kg: 20_000, report_date: '01/12/2026' },
  ];

  it('sorts the report into matched, unknown, not in stock, missing and invalid', () => {
    const r = reconcileKeeperReport(dbWith(lots()), report);
    expect(r.matched.map((m) => [m.lot.lot_id, m.keeperKg, m.gap?.flagged ?? null])).toEqual([
      ['LT-1', 49_750, false],
      ['LT-2', 49_000, true],
      ['LT-6', 10_000, null],
    ]);
    expect(r.matched[1].gap!.gapKg).toBe(-1000);
    expect(r.matched[0].reportDate).toBe('2026-12-01');
    expect(r.unknownInReport.map((x) => x.lot_reference)).toEqual(['LOT-2026-099']);
    expect(r.notInStock.map((x) => x.lot.lot_id)).toEqual(['LT-5']);
    expect(r.missingFromReport.map((l) => l.lot_id)).toEqual(['LT-3', 'LT-4']);
    expect(r.invalidRows).toHaveLength(3);
  });

  it('applies the tolerance given and limits missing lots to the keeper’s warehouse', () => {
    const r = reconcileKeeperReport(dbWith(lots()), report, 2.5, 'entrepôt a');
    expect(r.matched.find((m) => m.lot.lot_id === 'LT-2')!.gap!.flagged).toBe(false);
    expect(r.missingFromReport.map((l) => l.lot_id)).toEqual(['LT-3']);
  });

  it('sums several lines for the same lot and keeps the latest date', () => {
    const r = reconcileKeeperReport(dbWith(lots()), [
      { lot_reference: 'LOT-2026-003', net_weight_kg: 25_000, report_date: '2026-11-30' },
      { lot_reference: 'LOT-2026-003', net_weight_kg: 15_000, report_date: '2026-12-01' },
    ]);
    expect(r.matched).toHaveLength(1);
    expect(r.matched[0]).toMatchObject({ keeperKg: 40_000, reportDate: '2026-12-01' });
    expect(r.matched[0].gap!.gapKg).toBe(0);
  });

  it('writes keeper weights on matched lots only, never over a later report', () => {
    const base = lots();
    base[2] = { ...base[2], keeper_weight_kg: 40_100, keeper_report_date: '2026-12-05' };
    const store = storeWith(base);
    const out = applyKeeperReport(store, [...report, { lot_reference: 'LOT-2026-003', net_weight_kg: 39_000, report_date: '2026-12-01' }], ctx);
    expect(out.updatedLotIds).toEqual(['LT-1', 'LT-2', 'LT-6']);
    expect(out.skippedOlderLotIds).toEqual(['LT-3']);
    expect(store.get('lots', 'LT-1')).toMatchObject({ keeper_weight_kg: 49_750, keeper_report_date: '2026-12-01' });
    expect(store.get('lots', 'LT-3')).toMatchObject({ keeper_weight_kg: 40_100, keeper_report_date: '2026-12-05' });
    expect(store.get('lots', 'LT-5')!.keeper_weight_kg).toBeNull();
    expect(store.get('lots', 'LT-4')!.keeper_weight_kg).toBeNull();
    // Once applied, the summary sees the flagged gap.
    expect(stockSummary(store.getDb()).find((r) => r.warehouse === 'Entrepôt A')!.flaggedWeightGaps).toBe(1);
  });
});

describe('demo stock', () => {
  const build = () => {
    // Lots emptied first: these tests describe addDemoStock's own output, whether or not
    // buildDemoDb itself adds the demo stock.
    const db: Db = { ...buildDemoDb(TODAY), lots: [] };
    let n = 0;
    const created = addDemoStock(db, TODAY, (prefix) => `${prefix}-D${String(++n).padStart(4, '0')}`);
    return { db, created };
  };

  it('creates valid lots with unique ids and references', () => {
    const { db, created } = build();
    expect(created).toHaveLength(8);
    expect(db.lots).toHaveLength(8);
    for (const l of created) expect(LotSchema.safeParse(l).success).toBe(true);
    expect(new Set(created.map((l) => l.lot_id)).size).toBe(8);
    expect(created.map((l) => l.lot_reference)).toEqual(Array.from({ length: 8 }, (_, i) => `LOT-2026-${String(i + 1).padStart(3, '0')}`));
  });

  it('keeps RCN quality within realistic ranges', () => {
    const { created } = build();
    for (const l of created.filter(hasQualityTest)) {
      expect(l.kor_lbs).toBeGreaterThanOrEqual(46);
      expect(l.kor_lbs).toBeLessThanOrEqual(49);
      expect(l.nut_count).toBeGreaterThanOrEqual(180);
      expect(l.nut_count).toBeLessThanOrEqual(205);
      expect(l.moisture_pct).toBeGreaterThanOrEqual(7);
      expect(l.moisture_pct).toBeLessThanOrEqual(9);
    }
  });

  it('links lots to the demo purchase deals, contracts, suppliers and shipments', () => {
    const { db, created } = build();
    const dealRef = (id: string | null) => db.deals.find((d) => d.deal_id === id)?.deal_reference;
    expect(created.every((l) => l.deal_id && l.contract_id && l.supplier_id)).toBe(true);
    expect(created.map((l) => dealRef(l.deal_id))).toEqual(['DEMO-2026-0030', 'DEMO-2026-0030', 'DEMO-2026-0030', 'DEMO-2026-0037', 'DEMO-2026-0031', 'DEMO-2026-0034', 'DEMO-2026-0037', 'DEMO-2026-0037']);
    for (const l of created) {
      const c = db.contracts.find((x) => x.contract_id === l.contract_id)!;
      expect(c.contract_direction).toBe('purchase');
      expect(c.deal_id).toBe(l.deal_id);
      expect(l.supplier_id).toBe(c.supplier_id);
    }
    const allocated = created.filter((l) => l.status === 'allocated');
    expect(allocated).toHaveLength(1);
    expect(db.shipments.find((s) => s.shipment_id === allocated[0].shipment_id)!.shipment_reference).toBe('DEMO-2026-0037-B');
  });

  it('has one flagged weight gap and one lot without a quality test', () => {
    const { created } = build();
    expect(created.filter((l) => weightGap(l)?.flagged)).toHaveLength(1);
    expect(created.filter((l) => !hasQualityTest(l))).toHaveLength(1);
  });

  it('summarises two warehouses with buildDemoDb', () => {
    const { db } = build();
    const rows = stockSummary(db, { today: TODAY });
    expect(rows.map((r) => [r.warehouse, r.lotCount])).toEqual([
      ['Entrepôt Vridi (Demo)', 5],
      ['Magasin San Pedro (Demo)', 2],
    ]);
    const vridi = rows[0];
    expect(vridi.netKg).toBe(50_040 + 49_920 + 50_000 + 350_080 + 124_960);
    expect(vridi.flaggedWeightGaps).toBe(1);
    expect(vridi.lotsWithoutQualityTest).toBe(1);
    expect(vridi.daysInWarehouse).toBe(12);
    expect(vridi.quality.kor_lbs.lots).toBe(4);
    expect(vridi.quality.kor_lbs.value).toBeGreaterThan(46);
    expect(vridi.quality.kor_lbs.value).toBeLessThan(49);
    expect(stockSummary(db, { includeShipped: true })[0].lotCount).toBe(6);
    expect(availableLots(db, 'CY-RCN')).toHaveLength(6);
  });

  it('works with the store: a demo lot can be split and the next reference follows on', () => {
    const { db } = build();
    const store = new TradeStore(db, { now: () => new Date(`${TODAY}T10:00:00.000Z`) });
    const vridi = db.lots.find((l) => l.lot_reference === 'LOT-2026-001')!;
    const id = splitLot(store, vridi.lot_id, { net_weight_kg: 10_000 }, ctx, TODAY);
    expect(store.get('lots', id)!.lot_reference).toBe('LOT-2026-009');
    expect(store.get('lots', vridi.lot_id)!.net_weight_kg).toBe(40_040);
  });

  it('still adds valid, unlinked lots to a database without the demo deals', () => {
    const db = emptyDb();
    let n = 0;
    const created = addDemoStock(db, TODAY, (p) => `${p}-${++n}`);
    expect(created).toHaveLength(8);
    expect(created.every((l) => l.deal_id === null && l.contract_id === null && l.shipment_id === null)).toBe(true);
    expect(created.filter((l) => l.status === 'allocated')).toHaveLength(0);
    for (const l of created) expect(LotSchema.safeParse(l).success).toBe(true);
  });
});
