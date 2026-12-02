/**
 * Demonstration stock lots. Every warehouse, lot and figure here is fictional and marked "Demo";
 * dates are relative to `today`, like the rest of the demo workspace (see seed.ts).
 *
 *   addDemoStock(db: Db, today: string, newId: (prefix: string) => string): Lot[]
 *
 *  - `db`: a database that already holds the demo deals, normally buildDemoDb(today). Lots are
 *    linked to the demo RCN purchase deals, their purchase contracts, suppliers and shipments,
 *    found by reference; a link that cannot be found is left null (the lots are still added).
 *  - `today`: the same YYYY-MM-DD date given to buildDemoDb.
 *  - `newId`: the id factory, called with the lots prefix ('LT').
 *  - Pushes the rows into db.lots (it mutates `db`; no activity log entries, like an import) and
 *    returns them. Every row is checked against LotSchema before it is added.
 *
 * What it creates (8 lots of raw cashew nuts, 80 kg jute bags):
 *  - Entrepôt Vridi (Demo), Abidjan:
 *      3 lots for DEMO-YYYY-0030 (bought for stock): one within the keeper's weight tolerance,
 *        one whose keeper weight is 570 kg (1.14%) below ours, one just received and not yet tested;
 *      1 lot for DEMO-YYYY-0037 lot B, allocated to shipment DEMO-YYYY-0037-B;
 *      1 lot for DEMO-YYYY-0031, already shipped (shipment DEMO-YYYY-0031-1);
 *      1 lot for DEMO-YYYY-0034, delivered early by the supplier.
 *  - Magasin San Pedro (Demo): 2 lots for DEMO-YYYY-0037 lot C, waiting to be trucked to Abidjan.
 * Quality stays within usual Ivorian RCN ranges: KOR 46–49 lbs/80 kg, nut count 180–205/kg,
 * moisture 7–9%, defectives 5–8%.
 */
import { addDays } from '../dates';
import { blankRow } from '../domain/fields';
import { LotSchema, TABLES, type Db, type Deal, type Lot } from '../domain/schemas';
import { nextLotReference } from '../engine/stock';

// Same value as DEMO_PREFIX in seed.ts; not imported so buildDemoDb can call addDemoStock without an import cycle.
const DEMO_DEAL_PREFIX = 'DEMO';
const RCN = 'CY-RCN';
const VRIDI = { warehouse: 'Entrepôt Vridi (Demo)', place: 'Vridi, Abidjan' };
const SAN_PEDRO = { warehouse: 'Magasin San Pedro (Demo)', place: 'San Pédro' };
/** Tare of one empty jute bag, so gross = net + bags × 1 kg. */
const BAG_TARE_KG = 1;

type DemoLot = {
  deal: number;
  contract: string;
  at: { warehouse: string; place: string };
  received: number;
  bags: number;
  netKg: number;
  keeper: { kg: number; on: number } | null;
  quality: { kor: number; count: number; moisture: number; defective: number; on: number } | null;
  status: 'in_warehouse' | 'allocated' | 'shipped';
  /** Suffix of the shipment reference after the deal reference ("-B" → DEMO-YYYY-0037-B). */
  shipment?: string;
  notes: string;
};

const DEMO_LOTS: DemoLot[] = [
  { deal: 30, contract: 'PC-DEMO-0030', at: VRIDI, received: -6, bags: 625, netKg: 50_040, keeper: { kg: 50_010, on: -1 }, quality: { kor: 47.6, count: 192, moisture: 8.2, defective: 6.4, on: -5 }, status: 'in_warehouse', notes: 'Fictional demo lot. First delivery for stock.' },
  { deal: 30, contract: 'PC-DEMO-0030', at: VRIDI, received: -4, bags: 624, netKg: 49_920, keeper: { kg: 49_350, on: -1 }, quality: { kor: 46.9, count: 198, moisture: 8.7, defective: 7.1, on: -3 }, status: 'in_warehouse', notes: 'Fictional demo lot. The keeper reports 570 kg less than our weighbridge ticket: to be checked.' },
  { deal: 30, contract: 'PC-DEMO-0030', at: VRIDI, received: -1, bags: 625, netKg: 50_000, keeper: null, quality: null, status: 'in_warehouse', notes: 'Fictional demo lot. Received yesterday; samples not yet taken.' },
  { deal: 37, contract: 'PC-DEMO-0037', at: VRIDI, received: -12, bags: 4_376, netKg: 350_080, keeper: { kg: 349_900, on: -1 }, quality: { kor: 48.1, count: 186, moisture: 7.6, defective: 5.8, on: -10 }, status: 'allocated', shipment: '-B', notes: 'Fictional demo lot. Lot B, trucks booked for loading.' },
  { deal: 31, contract: 'PC-DEMO-0031', at: VRIDI, received: -30, bags: 6_248, netKg: 499_840, keeper: { kg: 499_800, on: -16 }, quality: { kor: 47.3, count: 194, moisture: 8.0, defective: 6.9, on: -28 }, status: 'shipped', shipment: '-1', notes: 'Fictional demo lot. Stuffed in 20 containers and shipped.' },
  { deal: 34, contract: 'PC-DEMO-0034', at: VRIDI, received: -2, bags: 1_562, netKg: 124_960, keeper: null, quality: { kor: 46.4, count: 203, moisture: 8.9, defective: 7.8, on: -1 }, status: 'in_warehouse', notes: 'Fictional demo lot. First half of the contract, delivered early.' },
  { deal: 37, contract: 'PC-DEMO-0037', at: SAN_PEDRO, received: -20, bags: 1_563, netKg: 125_040, keeper: { kg: 125_100, on: -2 }, quality: { kor: 48.4, count: 184, moisture: 7.3, defective: 5.5, on: -18 }, status: 'in_warehouse', notes: 'Fictional demo lot. Lot C, to be trucked to Abidjan for stuffing.' },
  { deal: 37, contract: 'PC-DEMO-0037', at: SAN_PEDRO, received: -17, bags: 1_561, netKg: 124_880, keeper: { kg: 124_850, on: -2 }, quality: { kor: 47.8, count: 189, moisture: 7.8, defective: 6.1, on: -15 }, status: 'in_warehouse', notes: 'Fictional demo lot. Lot C, to be trucked to Abidjan for stuffing.' },
];

/** Adds the demonstration lots to `db.lots` and returns them (see the file header). */
export function addDemoStock(db: Db, today: string, newId: (prefix: string) => string): Lot[] {
  const year = Number(today.slice(0, 4));
  const T = (n: number) => addDays(today, n);
  const dealRef = (n: number) => `${DEMO_DEAL_PREFIX}-${year}-${String(n).padStart(4, '0')}`;
  const findDeal = (n: number): Deal | null => db.deals.find((d) => d.deal_reference === dealRef(n)) ?? null;

  const created: Lot[] = [];
  for (const spec of DEMO_LOTS) {
    const deal = findDeal(spec.deal);
    const contract = db.contracts.find((c) => c.contract_reference === spec.contract) ?? null;
    const shipment = spec.shipment ? (db.shipments.find((s) => s.shipment_reference === `${dealRef(spec.deal)}${spec.shipment}`) ?? null) : null;
    // An allocation without its shipment would be meaningless: without the shipment the lot is simply in the warehouse.
    const status = spec.status === 'allocated' && !shipment ? 'in_warehouse' : spec.status;
    const stamp = `${T(spec.keeper?.on ?? spec.received)}T09:00:00.000Z`;
    const row = LotSchema.parse(
      blankRow('lots', {
        lot_id: newId(TABLES.lots.prefix),
        // Computed against the lots already present, so a second call never reuses a reference.
        lot_reference: nextLotReference(db, year),
        commodity_id: RCN,
        deal_id: deal?.deal_id ?? null,
        contract_id: contract?.contract_id ?? null,
        supplier_id: contract?.supplier_id ?? deal?.supplier_id ?? null,
        warehouse: spec.at.warehouse,
        place: spec.at.place,
        received_date: T(spec.received),
        bags: spec.bags,
        net_weight_kg: spec.netKg,
        gross_weight_kg: spec.netKg + spec.bags * BAG_TARE_KG,
        keeper_weight_kg: spec.keeper?.kg ?? null,
        keeper_report_date: spec.keeper ? T(spec.keeper.on) : null,
        kor_lbs: spec.quality?.kor ?? null,
        nut_count: spec.quality?.count ?? null,
        moisture_pct: spec.quality?.moisture ?? null,
        defective_pct: spec.quality?.defective ?? null,
        quality_test_date: spec.quality ? T(spec.quality.on) : null,
        status,
        shipment_id: shipment?.shipment_id ?? null,
        notes: spec.notes,
        created_at: `${T(spec.received)}T09:00:00.000Z`,
        updated_at: stamp,
        record_version: 1,
        archived: false,
      }),
    );
    db.lots.push(row);
    created.push(row);
  }
  return created;
}
