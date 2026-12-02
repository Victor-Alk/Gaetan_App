/**
 * Demonstration finance data: two bank facilities, drawings on them and market price references.
 * Every bank, figure and price here is fictional and marked "Démo" / "(Demo)"; the market prices
 * carry the source "Exemple de démonstration" and are not market data. Dates are relative to `today`.
 *
 * Call it on the database built by buildDemoDb(today) (or any database holding the demo deals):
 *
 *   const db = buildDemoDb(today);
 *   addDemoFinance(db, today, newId);
 *
 * Drawings are linked to the demo deals by the number at the end of their reference (…-0031,
 * …-0037…). A deal that cannot be found leaves the drawing unlinked (deal_id null) rather than failing.
 * Rows are pushed straight into `db` (no activity log entries) and each is validated against its
 * schema first, so a bad row throws here rather than later.
 *
 * What the demo shows (with the demo EUR→USD rate of 1.08 recorded by buildDemoDb):
 *  - Banque Atlantique Démo (Demo): pre-export line, USD 2,000,000, alert at 80 %.
 *    Drawn and not repaid: …-0031 USD 531,000, …-0044 USD 315,000, …-0038 USD 320,000,
 *    …-0036 EUR 168,000 and …-0043 EUR 85,000 (converted at 1.08) = USD 1,439,240, about 72 %
 *    today. One drawing is planned in two days (lot B of …-0037, USD 365,000, the supplier payment
 *    due then), which takes usage to about 90 %: the line shows as over the alert before the money
 *    is drawn. Lot A of …-0037 is already repaid (history). A second planned drawing (stock bought
 *    under …-0030, in 12 days) is outside the 7-day horizon and has no repayment date yet.
 *  - Société Ivoirienne de Banque Démo (Demo): overdraft, XOF 100,000,000, no threshold recorded
 *    (the default 80 % applies), expiring in 25 days. XOF 30,000,000 drawn for …-0035 and
 *    XOF 18,000,000 for local costs with no repayment date: 48 %. No XOF→USD rate is recorded, so
 *    in a USD cash forecast these amounts show as "not converted".
 *  - Market prices: six RCN references over the last eight weeks (USD/MT, FOB Abidjan, between
 *    1,185 and 1,250) and one kernel W320 reference in USD/lb (FOB Abidjan).
 */
import { addDays } from '../dates';
import { blankRow } from '../domain/fields';
import { FacilityDrawingSchema, FacilitySchema, MarketPriceSchema, TABLES, type Db, type Facility, type FacilityDrawing, type MarketPrice } from '../domain/schemas';

export const DEMO_MARKET_SOURCE = 'Exemple de démonstration';
export const DEMO_ATLANTIQUE = 'Banque Atlantique Démo (Demo)';
export const DEMO_SIB = 'Société Ivoirienne de Banque Démo (Demo)';

export type DemoFinanceRows = { facilities: Facility[]; drawings: FacilityDrawing[]; marketPrices: MarketPrice[] };

/** Adds the demo facilities, drawings and market prices to `db` and returns the rows added. */
export function addDemoFinance(db: Db, today: string, newId: (prefix: string) => string): DemoFinanceRows {
  const T = (n: number) => addDays(today, n);
  const meta = (n: number) => {
    const at = `${T(n)}T09:00:00.000Z`;
    return { created_at: at, updated_at: at, record_version: 1, archived: false };
  };
  const dealId = (num: string): string | null => db.deals.find((d) => d.deal_reference.endsWith(`-${num}`))?.deal_id ?? null;
  const added: DemoFinanceRows = { facilities: [], drawings: [], marketPrices: [] };

  const facility = (created: number, values: Partial<Facility> & Pick<Facility, 'bank_name' | 'facility_type'>): Facility => {
    const row = FacilitySchema.parse(blankRow('facilities', { facility_id: newId(TABLES.facilities.prefix), ...values, ...meta(created) }));
    db.facilities.push(row);
    added.facilities.push(row);
    return row;
  };
  const drawing = (created: number, values: Partial<FacilityDrawing> & Pick<FacilityDrawing, 'facility_id' | 'status'>): FacilityDrawing => {
    const row = FacilityDrawingSchema.parse(blankRow('facilityDrawings', { drawing_id: newId(TABLES.facilityDrawings.prefix), ...values, ...meta(created) }));
    db.facilityDrawings.push(row);
    added.drawings.push(row);
    return row;
  };
  const marketPrice = (n: number, values: Partial<MarketPrice>): MarketPrice => {
    const row = MarketPriceSchema.parse(
      blankRow('marketPrices', {
        market_price_id: newId(TABLES.marketPrices.prefix),
        price_date: T(n),
        source: DEMO_MARKET_SOURCE,
        source_url: null,
        notes: 'Valeur fictive pour la démonstration, pas une donnée de marché.',
        ...values,
        ...meta(n),
      }),
    );
    db.marketPrices.push(row);
    added.marketPrices.push(row);
    return row;
  };

  // ---------------------------------------------------------------- facilities
  const atl = facility(-150, {
    bank_name: DEMO_ATLANTIQUE,
    facility_name: 'Préfinancement export campagne cajou (Demo)',
    facility_type: 'pre_export',
    limit_amount: 2_000_000,
    currency: 'USD',
    alert_threshold_pct: 80,
    start_date: T(-150),
    expiry_date: T(215),
    interest_terms: 'Illustrative: reference rate + margin, interest paid at repayment (demo)',
    notes: 'Fictional facility for the demo. Finances up to about 90 % of each purchase, repaid from the customer payment.',
  });
  const sib = facility(-340, {
    bank_name: DEMO_SIB,
    facility_name: 'Découvert en compte (Demo)',
    facility_type: 'overdraft',
    limit_amount: 100_000_000,
    currency: 'XOF',
    alert_threshold_pct: null,
    start_date: T(-340),
    expiry_date: T(25),
    interest_terms: 'Illustrative: overdraft rate on the daily balance (demo)',
    notes: 'Fictional overdraft for the demo, renewed each year.',
  });

  // ---------------------------------------------------------------- drawings
  const pre = (num: string, values: Partial<FacilityDrawing> & Pick<FacilityDrawing, 'status'>, created: number) =>
    drawing(created, { facility_id: atl.facility_id, deal_id: dealId(num), currency: 'USD', reference: `TIR-DEMO-${num}`, ...values });

  pre('0031', { status: 'drawn', amount: 531_000, draw_date: T(-16), expected_repayment_date: T(6), notes: 'Balance paid to the supplier; repaid from the customer CAD payment.' }, -16);
  pre('0044', { status: 'drawn', amount: 315_000, draw_date: T(-17), expected_repayment_date: T(18) }, -17);
  pre('0038', { status: 'drawn', amount: 320_000, draw_date: T(-12), expected_repayment_date: T(22) }, -12);
  pre('0036', { status: 'drawn', amount: 168_000, currency: 'EUR', draw_date: T(-12), expected_repayment_date: T(13), notes: 'Drawn in EUR on the USD line.' }, -12);
  pre('0043', { status: 'drawn', amount: 85_000, currency: 'EUR', draw_date: T(-8), expected_repayment_date: T(17), notes: 'Drawn in EUR on the USD line.' }, -8);
  pre('0037', { status: 'repaid', amount: 418_000, reference: 'TIR-DEMO-0037-A', draw_date: T(-28), expected_repayment_date: T(-5), repayment_date: T(-4), notes: 'Lot A, repaid from the customer payment.' }, -28);
  pre('0037', { status: 'planned', amount: 365_000, reference: 'TIR-DEMO-0037-B', draw_date: T(2), expected_repayment_date: T(30), notes: 'Lot B: to pay the supplier before loading.' }, -1);
  pre('0030', { status: 'planned', amount: 158_000, draw_date: T(12), expected_repayment_date: null, notes: 'Stock purchase; repayment date depends on finding a buyer.' }, -7);

  drawing(-9, { facility_id: sib.facility_id, deal_id: dealId('0035'), status: 'drawn', amount: 30_000_000, currency: 'XOF', reference: 'DEC-DEMO-0035', draw_date: T(-9), expected_repayment_date: T(30), notes: 'CNSL purchase paid locally in XOF.' });
  drawing(-3, { facility_id: sib.facility_id, deal_id: null, status: 'drawn', amount: 18_000_000, currency: 'XOF', reference: 'DEC-DEMO-FRAIS', draw_date: T(-3), expected_repayment_date: null, notes: 'Local costs (transport, handling); no repayment date.' });

  // ---------------------------------------------------------------- market prices
  for (const [n, price] of [
    [-55, 1185],
    [-46, 1200],
    [-36, 1215],
    [-25, 1230],
    [-15, 1250],
    [-4, 1240],
  ] as const) {
    marketPrice(n, { commodity_id: 'CY-RCN', price, currency: 'USD', price_unit: 'MT', basis: 'FOB Abidjan' });
  }
  marketPrice(-6, { commodity_id: 'CY-KERNEL', price: 3.05, currency: 'USD', price_unit: 'lb', basis: 'FOB Abidjan', notes: 'W320. Valeur fictive pour la démonstration, pas une donnée de marché.' });

  return added;
}
