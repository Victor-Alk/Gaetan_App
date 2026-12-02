/**
 * Stock lots in warehouses (bags of RCN, cartons of kernels, drums of CNSL), computed by ordinary
 * code (never by the AI).
 *
 * Rules:
 *  - Unknown is null, never 0. A lot without a weight is not counted as 0 kg: summaries say how
 *    many lots lack a figure, so a total is never silently understated.
 *  - "In stock" means status in_warehouse or allocated: an allocated lot is promised to a shipment
 *    but is still physically in the warehouse. Archived lots (for example lots merged into another)
 *    are never counted, so the same goods are never counted twice.
 *  - Quality averages (KOR, nut count, moisture, defectives) are weighted by net weight: a 350 MT
 *    lot at KOR 48 matters more than a 50 MT lot at KOR 46. A lot without a net weight cannot be
 *    weighted and is left out; every average says how many lots it rests on.
 *  - Weight gap = keeper's net weight − ours. It is flagged when it is larger than the tolerance
 *    (0.5% of our weight by default); a gap exactly at the tolerance is accepted.
 *  - Lot references run LOT-YYYY-NNN within each year and are never reused (archived lots count).
 *  - Split, merge, allocation and keeper-report writes each run in one store transaction: either
 *    every lot is written or none is. Callers may pass the record_version they displayed for each
 *    lot (`expectedVersions`); a lot changed elsewhere meanwhile aborts the whole write with a
 *    ConflictError.
 */
import { diffDays, isISODate, maxDate, minDate, toISODate } from '../dates';
import { LotStatus as LotStatusVocab, type LotStatus } from '../domain/enums';
import { blankRow } from '../domain/fields';
import { TABLES, type Db, type Lot } from '../domain/schemas';
import { NotFoundError, type TradeStore, type WriteContext } from '../store/store';

export const LOT_REFERENCE_PREFIX = 'LOT';
export const DEFAULT_WEIGHT_TOLERANCE_PCT = 0.5;

/** Statuses of goods still physically in a warehouse. */
export const IN_STOCK_STATUSES: readonly LotStatus[] = ['in_warehouse', 'allocated'];
/** Statuses added by `includeShipped`: goods that left the warehouse on a shipment. */
export const SHIPPED_STATUSES: readonly LotStatus[] = ['stuffed', 'shipped'];

export const QUALITY_FIELDS = ['kor_lbs', 'nut_count', 'moisture_pct', 'defective_pct'] as const;
export type QualityField = (typeof QUALITY_FIELDS)[number];

/** Write context for stock operations: `expectedVersions` maps lot id → record_version the user saw. */
export type StockWriteContext = WriteContext & { expectedVersions?: Record<string, number> };

// ---------------------------------------------------------------- small helpers

/** Rounds to the gram: removes floating-point noise (50010.5 − 50000.2) without losing precision. */
function roundKg(kg: number): number {
  return Math.round(kg * 1000) / 1000;
}

function known(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Sum of the values, or null as soon as one is unknown (unknown + 50 is still unknown). */
function sumAll(values: (number | null)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (!known(v)) return null;
    total += v;
  }
  return total;
}

/** The value every item shares, or null when they differ or one is missing. */
function common<T>(values: (T | null)[]): T | null {
  const first = values[0] ?? null;
  return values.every((v) => v === first) ? first : null;
}

/** Warehouse names typed by hand differ in case and spacing; "Entrepôt  vridi" is the same place. */
export function warehouseKey(name: string | null | undefined): string | null {
  const k = (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return k || null;
}

/** Keepers write "LOT 2026-001", "lot-2026-001"…: compare letters and digits only. */
function referenceKey(ref: string | null | undefined): string {
  return (ref ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function statusLabel(status: LotStatus): string {
  return LotStatusVocab.labels[status]?.en ?? status;
}

function todayISO(): string {
  return toISODate(new Date());
}

function appendNote(notes: string | null, line: string): string {
  return notes ? `${notes}\n${line}` : line;
}

function writeCtx(ctx: StockWriteContext, lotId: string): WriteContext & { expectedVersion?: number } {
  return { actor: ctx.actor, source: ctx.source, reason: ctx.reason, expectedVersion: ctx.expectedVersions?.[lotId] };
}

function insertCtx(ctx: StockWriteContext): WriteContext {
  return { actor: ctx.actor, source: ctx.source, reason: ctx.reason };
}

// ---------------------------------------------------------------- reading a lot

/** Our net weight in kg, or null when unknown. */
export function lotNetKg(lot: Pick<Lot, 'net_weight_kg'>): number | null {
  return known(lot.net_weight_kg) ? lot.net_weight_kg : null;
}

/** Goods still physically in the warehouse (in_warehouse or allocated) and not archived. */
export function isInStock(lot: Lot): boolean {
  return !lot.archived && IN_STOCK_STATUSES.includes(lot.status);
}

/** A lot counts as tested when it has a test date or any measured quality value. */
export function hasQualityTest(lot: Lot): boolean {
  return lot.quality_test_date !== null || QUALITY_FIELDS.some((f) => known(lot[f]));
}

/** Ids of the lot(s) this one came from: one id after a split, several after a merge. */
export function parentLotIds(lot: Pick<Lot, 'parent_lot_id'>): string[] {
  return (lot.parent_lot_id ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export type WeightGap = {
  ourKg: number;
  keeperKg: number;
  /** Keeper − ours: negative when the keeper reports less than we weighed. */
  gapKg: number;
  /** gapKg as a percentage of our weight; null when our weight is 0 (no base to compare with). */
  gapPct: number | null;
  flagged: boolean;
};

/** Our net weight against the keeper's, or null when either weight is missing. */
export function weightGap(
  lot: Pick<Lot, 'net_weight_kg' | 'keeper_weight_kg'>,
  tolerancePct: number = DEFAULT_WEIGHT_TOLERANCE_PCT,
): WeightGap | null {
  const ourKg = lotNetKg(lot);
  const keeperKg = known(lot.keeper_weight_kg) ? lot.keeper_weight_kg : null;
  if (ourKg === null || keeperKg === null) return null;
  const gapKg = roundKg(keeperKg - ourKg);
  if (ourKg === 0) return { ourKg, keeperKg, gapKg, gapPct: null, flagged: gapKg !== 0 };
  const gapPct = (gapKg / ourKg) * 100;
  // Compared in kg (|gap| × 100 against tolerance × ours) rather than on the rounded-off
  // percentage, so a gap exactly at the tolerance is not flagged by floating-point noise.
  const flagged = Math.abs(gapKg) * 100 - tolerancePct * Math.abs(ourKg) > 1e-6;
  return { ourKg, keeperKg, gapKg, gapPct, flagged };
}

export type QualityAverage = {
  /** Net-weight-weighted average, or null when no lot has both the value and a net weight. */
  value: number | null;
  /** Number of lots the average rests on. */
  lots: number;
};

/** Net-weight-weighted average of one quality value over the lots that have both figures. */
export function weightedQuality(lots: Lot[], field: QualityField): QualityAverage {
  let weighted = 0;
  let weight = 0;
  let count = 0;
  for (const lot of lots) {
    const v = lot[field];
    const kg = lotNetKg(lot);
    // A lot of 0 kg carries no weight; skipping it also avoids dividing by zero.
    if (!known(v) || kg === null || kg <= 0) continue;
    weighted += v * kg;
    weight += kg;
    count++;
  }
  return { value: count ? weighted / weight : null, lots: count };
}

// ---------------------------------------------------------------- stock summary

export type StockSummaryRow = {
  warehouse: string | null;
  commodity_id: string | null;
  lotCount: number;
  lotIds: string[];
  /** Sum of the known bag counts; null when no lot has one. */
  bags: number | null;
  lotsWithoutBags: number;
  /** Sum of the known net weights; null when no lot has one. */
  netKg: number | null;
  netMt: number | null;
  lotsWithoutNetWeight: number;
  lotsWithoutQualityTest: number;
  quality: Record<QualityField, QualityAverage>;
  oldestReceivedDate: string | null;
  /** Days since the oldest lot was received; null without `today` or without any received date. */
  daysInWarehouse: number | null;
  flaggedWeightGaps: number;
};

export type StockSummaryOptions = {
  commodity_id?: string;
  /** Also count lots stuffed in containers or shipped (default: only in_warehouse and allocated). */
  includeShipped?: boolean;
  /** YYYY-MM-DD, needed for daysInWarehouse. */
  today?: string;
  tolerancePct?: number;
};

function sumKnown(values: (number | null)[]): { total: number | null; unknown: number } {
  let total = 0;
  let n = 0;
  for (const v of values) {
    if (!known(v)) continue;
    total += v;
    n++;
  }
  return { total: n ? total : null, unknown: values.length - n };
}

/** One row per (warehouse, commodity), sorted by warehouse then commodity; lots without a warehouse last. */
export function stockSummary(db: Db, opts: StockSummaryOptions = {}): StockSummaryRow[] {
  const statuses = opts.includeShipped ? [...IN_STOCK_STATUSES, ...SHIPPED_STATUSES] : IN_STOCK_STATUSES;
  const tolerance = opts.tolerancePct ?? DEFAULT_WEIGHT_TOLERANCE_PCT;
  const groups = new Map<string, { warehouse: string | null; commodity_id: string | null; lots: Lot[] }>();
  for (const lot of db.lots) {
    if (lot.archived || !statuses.includes(lot.status)) continue;
    if (opts.commodity_id !== undefined && lot.commodity_id !== opts.commodity_id) continue;
    const key = JSON.stringify([warehouseKey(lot.warehouse), lot.commodity_id]);
    const g = groups.get(key);
    if (g) g.lots.push(lot);
    // The first spelling met is the one displayed.
    else groups.set(key, { warehouse: lot.warehouse?.trim() || null, commodity_id: lot.commodity_id, lots: [lot] });
  }
  const rows: StockSummaryRow[] = [];
  for (const { warehouse, commodity_id, lots } of groups.values()) {
    const bags = sumKnown(lots.map((l) => l.bags));
    const net = sumKnown(lots.map(lotNetKg));
    const oldest = minDate(...lots.map((l) => l.received_date));
    rows.push({
      warehouse,
      commodity_id,
      lotCount: lots.length,
      lotIds: lots.map((l) => l.lot_id),
      bags: bags.total,
      lotsWithoutBags: bags.unknown,
      netKg: net.total === null ? null : roundKg(net.total),
      netMt: net.total === null ? null : net.total / 1000,
      lotsWithoutNetWeight: net.unknown,
      lotsWithoutQualityTest: lots.filter((l) => !hasQualityTest(l)).length,
      quality: Object.fromEntries(QUALITY_FIELDS.map((f) => [f, weightedQuality(lots, f)])) as Record<QualityField, QualityAverage>,
      oldestReceivedDate: oldest,
      daysInWarehouse: oldest && opts.today ? diffDays(oldest, opts.today) : null,
      flaggedWeightGaps: lots.filter((l) => weightGap(l, tolerance)?.flagged).length,
    });
  }
  return rows.sort(
    (a, b) =>
      (a.warehouse === null ? 1 : 0) - (b.warehouse === null ? 1 : 0) ||
      (a.warehouse ?? '').localeCompare(b.warehouse ?? '') ||
      (a.commodity_id ?? '').localeCompare(b.commodity_id ?? ''),
  );
}

/**
 * Lots free to sell or allocate: in the warehouse, not archived, not promised to a shipment.
 * Oldest first, so the goods that have waited longest are offered first.
 */
export function availableLots(db: Db, commodity_id?: string): Lot[] {
  return db.lots
    .filter(
      (l) =>
        !l.archived &&
        l.status === 'in_warehouse' &&
        // A shipment id means the lot is promised even if its status was not updated.
        !l.shipment_id &&
        (commodity_id === undefined || l.commodity_id === commodity_id),
    )
    .sort(
      (a, b) =>
        (a.received_date ?? '9999-99-99').localeCompare(b.received_date ?? '9999-99-99') ||
        a.lot_reference.localeCompare(b.lot_reference),
    );
}

/** Next reference for the year, e.g. LOT-2026-001: highest existing number + 1, never reused. */
export function nextLotReference(db: Db, year: number): string {
  const re = new RegExp(`^${LOT_REFERENCE_PREFIX}-${year}-(\\d+)$`);
  let max = 0;
  for (const l of db.lots) {
    const m = re.exec(l.lot_reference.trim().toUpperCase());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${LOT_REFERENCE_PREFIX}-${year}-${String(max + 1).padStart(3, '0')}`;
}

// ---------------------------------------------------------------- writes

function requireLot(store: TradeStore, id: string): Lot {
  const lot = store.get('lots', id);
  if (!lot) throw new NotFoundError('lots', id);
  return lot;
}

function assertInStock(lot: Lot, action: string): void {
  if (lot.archived) throw new Error(`Lot ${lot.lot_reference} is archived and cannot be ${action}.`);
  if (!IN_STOCK_STATUSES.includes(lot.status)) {
    throw new Error(`Lot ${lot.lot_reference} is "${statusLabel(lot.status)}" and cannot be ${action}: only lots in the warehouse or allocated to a shipment can.`);
  }
}

export type SplitPart = {
  /** Net weight of the part taken off, in kg. */
  net_weight_kg: number;
  /** Bags in the part; when omitted, the original's bags are shared in proportion to net weight. */
  bags?: number | null;
  /** Gross weight of the part; when omitted, shared in proportion to net weight. */
  gross_weight_kg?: number | null;
};

/** How one quantity (bags, gross kg) is shared between the part and what stays in the original lot. */
function shareOf(
  what: string,
  lotRef: string,
  total: number | null,
  given: number | null | undefined,
  ratio: number,
  wholeUnits: boolean,
): { part: number | null; rest: number | null } {
  if (given !== undefined && given !== null) {
    if (!known(given) || given <= 0) throw new Error(`The ${what} of the part must be more than 0 (got ${given}).`);
    if (known(total) && given >= total) throw new Error(`The ${what} of the part (${given}) must be less than lot ${lotRef}'s ${what} (${total}).`);
    if (!known(total)) return { part: given, rest: null };
    return { part: given, rest: wholeUnits ? total - given : roundKg(total - given) };
  }
  if (!known(total)) return { part: null, rest: null };
  const part = wholeUnits ? Math.round(total * ratio) : roundKg(total * ratio);
  return { part, rest: wholeUnits ? total - part : roundKg(total - part) };
}

/**
 * Takes `part` off a lot as a new lot. The original keeps the rest; the new lot keeps the same
 * quality, warehouse, deal, contract and received date (its goods have been in the warehouse just
 * as long) and records the original as its parent. The new part is in the warehouse and not
 * allocated, even when the original is: allocate it explicitly if it travels on the same shipment.
 * `today` (YYYY-MM-DD) sets the year of the new reference. Returns the new lot id.
 */
export function splitLot(store: TradeStore, lotId: string, part: SplitPart, ctx: StockWriteContext, today: string = todayISO()): string {
  return store.transaction((s) => {
    const lot = requireLot(s, lotId);
    assertInStock(lot, 'split');
    const ourKg = lotNetKg(lot);
    if (ourKg === null) throw new Error(`Lot ${lot.lot_reference} has no net weight, so it cannot be split. Enter its net weight first.`);
    const partKg = part.net_weight_kg;
    if (!known(partKg) || partKg <= 0) throw new Error(`The part taken off must weigh more than 0 kg (got ${partKg}).`);
    if (partKg >= ourKg) throw new Error(`The part taken off (${partKg} kg) must weigh less than lot ${lot.lot_reference} (${ourKg} kg).`);

    const ratio = partKg / ourKg;
    const bags = shareOf('bags', lot.lot_reference, lot.bags, part.bags, ratio, true);
    const gross = shareOf('gross weight', lot.lot_reference, lot.gross_weight_kg, part.gross_weight_kg, ratio, false);
    const reference = nextLotReference(s.getDb(), Number(today.slice(0, 4)));

    s.update(
      'lots',
      lot.lot_id,
      {
        net_weight_kg: roundKg(ourKg - partKg),
        bags: bags.rest,
        gross_weight_kg: gross.rest,
        // The keeper reported the whole lot. Scaling his figure keeps the original's weight check
        // meaningful until his next report; the report date is unchanged because no new report
        // was received. The new lot gets no keeper figure: the keeper has not reported it yet.
        keeper_weight_kg: known(lot.keeper_weight_kg) ? roundKg(lot.keeper_weight_kg * (1 - ratio)) : null,
        notes: appendNote(lot.notes, `${roundKg(partKg)} kg split off as ${reference} on ${today}.`),
      },
      writeCtx(ctx, lot.lot_id),
    );

    const created = s.insert(
      'lots',
      blankRow('lots', {
        lot_id: s.newId(TABLES.lots.prefix),
        lot_reference: reference,
        commodity_id: lot.commodity_id,
        deal_id: lot.deal_id,
        contract_id: lot.contract_id,
        supplier_id: lot.supplier_id,
        warehouse: lot.warehouse,
        place: lot.place,
        received_date: lot.received_date,
        bags: bags.part,
        gross_weight_kg: gross.part,
        net_weight_kg: roundKg(partKg),
        keeper_weight_kg: null,
        keeper_report_date: null,
        kor_lbs: lot.kor_lbs,
        nut_count: lot.nut_count,
        moisture_pct: lot.moisture_pct,
        defective_pct: lot.defective_pct,
        quality_test_date: lot.quality_test_date,
        quality_document_id: lot.quality_document_id,
        status: 'in_warehouse',
        shipment_id: null,
        parent_lot_id: lot.lot_id,
        notes: `Split from ${lot.lot_reference} on ${today}.`,
      }),
      insertCtx(ctx),
    );
    return created.lot_id;
  });
}

/**
 * Merges lots of the same commodity in the same warehouse into a new lot and archives them.
 *  - Weights and bags are summed; a sum with an unknown part is unknown (null).
 *  - Each quality value is the net-weight-weighted average, but only when every lot has it:
 *    a partly tested lot is not presented as tested.
 *  - Every lot needs a net weight (the weighting depends on it).
 *  - Deal, contract, supplier and place are kept when all lots share them, else left empty; the
 *    parents stay reachable through parent_lot_id (comma-separated ids).
 *  - Lots must share their allocation (all free, or all allocated to the same shipment), so a
 *    merge never silently drops or extends a shipment allocation.
 * `today` (YYYY-MM-DD) sets the year of the new reference. Returns the new lot id.
 */
export function mergeLots(store: TradeStore, lotIds: string[], ctx: StockWriteContext, today: string = todayISO()): string {
  const ids = [...new Set(lotIds)];
  if (ids.length < 2) throw new Error('Choose at least two different lots to merge.');
  return store.transaction((s) => {
    const lots = ids.map((id) => requireLot(s, id));
    for (const lot of lots) assertInStock(lot, 'merged');
    const refs = (list: Lot[]) => list.map((l) => l.lot_reference).join(', ');

    const noCommodity = lots.filter((l) => !l.commodity_id);
    if (noCommodity.length) throw new Error(`Set the commodity of ${refs(noCommodity)} before merging.`);
    if (new Set(lots.map((l) => l.commodity_id)).size > 1) {
      throw new Error(`Only lots of the same commodity can be merged: ${lots.map((l) => `${l.lot_reference} (${l.commodity_id})`).join(', ')}.`);
    }
    const noWarehouse = lots.filter((l) => !warehouseKey(l.warehouse));
    if (noWarehouse.length) throw new Error(`Set the warehouse of ${refs(noWarehouse)} before merging.`);
    if (new Set(lots.map((l) => warehouseKey(l.warehouse))).size > 1) {
      throw new Error(`Only lots in the same warehouse can be merged: ${lots.map((l) => `${l.lot_reference} (${l.warehouse})`).join(', ')}.`);
    }
    const noNet = lots.filter((l) => lotNetKg(l) === null);
    if (noNet.length) throw new Error(`Lots without a net weight cannot be merged (the merged quality is weighted by net weight): ${refs(noNet)}.`);
    const allocation = new Set(lots.map((l) => (l.status === 'allocated' ? (l.shipment_id ?? '') : null)));
    if (allocation.size > 1) {
      throw new Error(`These lots are not allocated alike (${lots.map((l) => `${l.lot_reference}: ${l.shipment_id ?? statusLabel(l.status)}`).join(', ')}). Allocate or release them first.`);
    }

    const quality = Object.fromEntries(
      QUALITY_FIELDS.map((f) => [f, lots.every((l) => known(l[f])) ? weightedQuality(lots, f).value : null]),
    ) as Record<QualityField, number | null>;
    const keeperKg = sumAll(lots.map((l) => l.keeper_weight_kg));
    const testDates = lots.map((l) => l.quality_test_date);
    const keeperDates = lots.map((l) => l.keeper_report_date);
    const sumKg = (v: number | null) => (v === null ? null : roundKg(v));
    const reference = nextLotReference(s.getDb(), Number(today.slice(0, 4)));
    const first = lots[0];

    const created = s.insert(
      'lots',
      blankRow('lots', {
        lot_id: s.newId(TABLES.lots.prefix),
        lot_reference: reference,
        commodity_id: first.commodity_id,
        deal_id: common(lots.map((l) => l.deal_id)),
        contract_id: common(lots.map((l) => l.contract_id)),
        supplier_id: common(lots.map((l) => l.supplier_id)),
        warehouse: first.warehouse,
        place: common(lots.map((l) => l.place)),
        // The oldest goods set how long the merged lot has waited.
        received_date: minDate(...lots.map((l) => l.received_date)),
        bags: sumAll(lots.map((l) => l.bags)),
        gross_weight_kg: sumKg(sumAll(lots.map((l) => l.gross_weight_kg))),
        net_weight_kg: sumKg(sumAll(lots.map(lotNetKg))),
        // Summed only when the keeper reported every lot; dated by the oldest report, so the
        // figure never looks fresher than its oldest part.
        keeper_weight_kg: sumKg(keeperKg),
        keeper_report_date: keeperKg !== null && keeperDates.every(Boolean) ? minDate(...keeperDates) : null,
        ...quality,
        quality_test_date: testDates.every(Boolean) ? minDate(...testDates) : null,
        quality_document_id: common(lots.map((l) => l.quality_document_id)),
        status: first.status,
        shipment_id: first.status === 'allocated' ? first.shipment_id : null,
        parent_lot_id: lots.map((l) => l.lot_id).join(','),
        notes: `Merged from ${refs(lots)} on ${today}.`,
      }),
      insertCtx(ctx),
    );
    for (const lot of lots) {
      s.update('lots', lot.lot_id, { archived: true, notes: appendNote(lot.notes, `Merged into ${reference} on ${today}.`) }, writeCtx(ctx, lot.lot_id));
    }
    return created.lot_id;
  });
}

/**
 * Allocates lots to a shipment (status allocated + shipment_id), or releases them back to the
 * warehouse when `shipmentId` is null. Only lots in the warehouse or already allocated qualify;
 * one unsuitable lot cancels the whole allocation. Returns the updated lots.
 */
export function allocateLots(store: TradeStore, lotIds: string[], shipmentId: string | null, ctx: StockWriteContext): Lot[] {
  const ids = [...new Set(lotIds)];
  if (!ids.length) throw new Error('Choose at least one lot.');
  return store.transaction((s) => {
    if (shipmentId !== null) {
      const shipment = s.get('shipments', shipmentId);
      if (!shipment) throw new NotFoundError('shipments', shipmentId);
      if (shipment.archived) throw new Error(`Shipment ${shipment.shipment_reference ?? shipmentId} is archived; lots cannot be allocated to it.`);
    }
    return ids.map((id) => {
      const lot = requireLot(s, id);
      assertInStock(lot, shipmentId === null ? 'released' : 'allocated');
      const patch: Partial<Lot> = shipmentId === null ? { status: 'in_warehouse', shipment_id: null } : { status: 'allocated', shipment_id: shipmentId };
      return s.update('lots', id, patch, writeCtx(ctx, id));
    });
  });
}

// ---------------------------------------------------------------- keeper's stock report

export type KeeperReportRow = { lot_reference: string; net_weight_kg: number; report_date: string };

export type KeeperMatch = {
  lot: Lot;
  /** The report lines for this lot (usually one; several are summed, e.g. a lot kept in two stacks). */
  rows: KeeperReportRow[];
  keeperKg: number;
  /** Latest report date among those lines. */
  reportDate: string;
  /** Null when our own net weight is unknown. */
  gap: WeightGap | null;
};

export type KeeperReconciliation = {
  matched: KeeperMatch[];
  /** Lines whose reference matches no lot at all. */
  unknownInReport: KeeperReportRow[];
  /** Lines for lots that have left the stock (shipped, sold, written off, merged): the keeper still lists them. */
  notInStock: { lot: Lot; rows: KeeperReportRow[] }[];
  /** Lots in stock (in_warehouse or allocated) that the report does not mention. */
  missingFromReport: Lot[];
  /** Lines without a reference, with a weight that is not a number ≥ 0, or a date that is not YYYY-MM-DD. */
  invalidRows: KeeperReportRow[];
};

/**
 * Compares the warehouse keeper's stock report with our lots (pure: writes nothing).
 * References are matched on letters and digits only ("lot 2026 001" = "LOT-2026-001").
 * Pass `warehouse` to limit missingFromReport to the keeper's own warehouse; otherwise every lot in
 * stock anywhere that the report omits is listed.
 */
export function reconcileKeeperReport(
  db: Db,
  rows: KeeperReportRow[],
  tolerancePct: number = DEFAULT_WEIGHT_TOLERANCE_PCT,
  warehouse?: string | null,
): KeeperReconciliation {
  const result: KeeperReconciliation = { matched: [], unknownInReport: [], notInStock: [], missingFromReport: [], invalidRows: [] };

  const lotsByRef = new Map<string, Lot[]>();
  for (const lot of db.lots) {
    const k = referenceKey(lot.lot_reference);
    if (!k) continue;
    const list = lotsByRef.get(k);
    if (list) list.push(lot);
    else lotsByRef.set(k, [lot]);
  }

  const rowsByRef = new Map<string, KeeperReportRow[]>();
  for (const row of rows) {
    const k = referenceKey(row.lot_reference);
    if (!k || !known(row.net_weight_kg) || row.net_weight_kg < 0 || !isISODate(row.report_date)) {
      result.invalidRows.push(row);
      continue;
    }
    const list = rowsByRef.get(k);
    if (list) list.push(row);
    else rowsByRef.set(k, [row]);
  }

  const matchedIds = new Set<string>();
  for (const [k, lines] of rowsByRef) {
    const candidates = lotsByRef.get(k) ?? [];
    // If a reference was ever reused, the lot still in stock is the one the keeper is counting.
    const lot = candidates.find(isInStock) ?? candidates.find((l) => !l.archived) ?? candidates[0];
    if (!lot) {
      result.unknownInReport.push(...lines);
      continue;
    }
    if (!isInStock(lot)) {
      result.notInStock.push({ lot, rows: lines });
      continue;
    }
    const keeperKg = roundKg(lines.reduce((sum, r) => sum + r.net_weight_kg, 0));
    matchedIds.add(lot.lot_id);
    result.matched.push({
      lot,
      rows: lines,
      keeperKg,
      reportDate: maxDate(...lines.map((r) => r.report_date))!,
      gap: weightGap({ net_weight_kg: lot.net_weight_kg, keeper_weight_kg: keeperKg }, tolerancePct),
    });
  }

  const onlyWarehouse = warehouse === undefined || warehouse === null ? null : warehouseKey(warehouse);
  result.missingFromReport = db.lots
    .filter((l) => isInStock(l) && !matchedIds.has(l.lot_id) && (onlyWarehouse === null || warehouseKey(l.warehouse) === onlyWarehouse))
    .sort((a, b) => a.lot_reference.localeCompare(b.lot_reference));
  return result;
}

export type KeeperReportApplied = {
  reconciliation: KeeperReconciliation;
  /** Lots whose keeper_weight_kg / keeper_report_date were written. */
  updatedLotIds: string[];
  /** Matched lots left alone because they already hold a figure from a later report. */
  skippedOlderLotIds: string[];
};

/**
 * Records the keeper's weights on the matched lots (keeper_weight_kg and keeper_report_date), in one
 * transaction. Nothing else is written: unknown, missing and not-in-stock lines are for the trader
 * to look into. A report older than the figure already recorded never overwrites it.
 */
export function applyKeeperReport(
  store: TradeStore,
  rows: KeeperReportRow[],
  ctx: StockWriteContext,
  tolerancePct: number = DEFAULT_WEIGHT_TOLERANCE_PCT,
  warehouse?: string | null,
): KeeperReportApplied {
  return store.transaction((s) => {
    const reconciliation = reconcileKeeperReport(s.getDb(), rows, tolerancePct, warehouse);
    const updatedLotIds: string[] = [];
    const skippedOlderLotIds: string[] = [];
    for (const m of reconciliation.matched) {
      if (m.lot.keeper_report_date && m.lot.keeper_report_date > m.reportDate) {
        skippedOlderLotIds.push(m.lot.lot_id);
        continue;
      }
      s.update('lots', m.lot.lot_id, { keeper_weight_kg: m.keeperKg, keeper_report_date: m.reportDate }, writeCtx(ctx, m.lot.lot_id));
      updatedLotIds.push(m.lot.lot_id);
    }
    return { reconciliation, updatedLotIds, skippedOlderLotIds };
  });
}
