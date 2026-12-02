/**
 * buildImportPlan: the preview of a spreadsheet import. Nothing is written here.
 *
 * For every data row it reads the mapped cells, decides whether the row is imported or skipped
 * (empty, totals, repeated header, nothing identifying a deal, already imported, unticked), and
 * proposes the deal, its contracts, lot (shipment), booking, containers and payments.
 * Companies are matched to existing ones only on a safe match (same name, known alternative
 * name, or same name apart from the legal form); weaker resemblances are listed as possible
 * duplicates for the user to decide, never merged automatically.
 *
 * Values are never guessed: an unreadable number, an ambiguous date (04/03/2026), a price whose
 * side (purchase or sale) is not stated in a purchase-and-sale deal… is left empty with a
 * warning, and what was written is kept in the deal notes.
 */
import type { DealInput } from '../actions/deals';
import { DEFAULT_COMMODITIES } from '../domain/catalog';
import type { CommercialStatus, CompanyRole, ContractStatus, DealType, PaymentMethod, PaymentStatus, ShipmentStatus } from '../domain/enums';
import { blankRow } from '../domain/fields';
import { BookingSchema, ContractSchema, DealSchema, PaymentSchema, ShipmentSchema, type Booking, type Contract, type Db, type Payment, type Shipment, type TableName } from '../domain/schemas';
import { settingsOf } from '../settings';
import { nextDealReference } from '../store/store';
import { findPort } from '../tracking/ports';
import { IDENTITY_FIELDS, IMPORT_FIELD_BY_KEY } from './fields';
import { detectHeaderRow } from './header';
import { normalizeHeader } from './mapping';
import { companyKey, countryOf, currencyOf, detectCommodity, matchCompany, nameParts, normalizeName, singlePaymentMethod, unitOf, weakSimilarity, type QuantityUnit } from './matching';
import { findMonthPeriods } from './periods';
import { pickSheet } from './table';
import type { Cell, ImportFieldKey, ImportSheet, ImportTable, MappingInput } from './types';
import { cellText, decimalEvidence, decimalSeparatorOf, readContainersCell, readDateCell, readIncotermCell, readNumberCell, type DayMonthOrder, type DecimalSeparator } from './values';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CompanyDecision = { action: 'create' } | { action: 'link'; companyId: string };

export type ImportOptions = {
  /** Today, YYYY-MM-DD (deal creation date and reference year). */
  today: string;
  /** Sheet index or name (default: the first sheet with data). */
  sheet?: number | string;
  /** 0-based header row (default: detectHeaderRow). */
  headerRowIndex?: number;
  /** Deal reference prefix (default: the reference prefix in Settings). */
  prefix?: string;
  /** Deal type when the sheet does not say (default: purchase and sale). */
  defaultDealType?: DealType;
  /** Currency for figures when neither the cell, the column heading nor a currency column states one. Default: none. */
  defaultCurrency?: string | null;
  /** How numeric dates such as 04/03/2026 are written in this file. Only applied when the user chooses it. */
  dayMonthOrder?: DayMonthOrder | null;
  /** Keep the content of ignored columns in the deal notes (default true). */
  keepIgnoredColumnsInNotes?: boolean;
  /** User decisions per planned company key (see PlannedCompany.key). */
  companyDecisions?: Record<string, CompanyDecision>;
  /** Spreadsheet row numbers the user unticked. */
  excludeRows?: number[];
  /** Status given to imported contracts (default "received": TradeDesk will ask you to check them). */
  contractStatus?: ContractStatus;
  /** Import rows again even when an earlier import of the same file and row exists (default false). */
  allowReimport?: boolean;
};

export type FieldValue = {
  column: number;
  header: string;
  raw: Cell;
  /** The value TradeDesk will store (null when it could not be read). */
  value: string | number | null;
  note: string | null;
  ok: boolean;
};

export type SkipReason = 'empty' | 'total' | 'repeated_header' | 'no_identity' | 'excluded' | 'already_imported';

export type Money = { amount: number; currency: string | null; perUnit: QuantityUnit | null };

export type PlannedContract = { direction: 'purchase' | 'sale'; values: Partial<Contract> };
export type PlannedPayment = { direction: 'incoming' | 'outgoing'; values: Partial<Payment> };

/** Deal values ready for createDeal, except the company ids (resolved when applying). */
export type PlannedDeal = Omit<DealInput, 'supplier_id' | 'customer_id' | 'notes'>;

export type PlannedRow = {
  /** Spreadsheet row number as shown in Excel (1-based). */
  rowNumber: number;
  status: 'import' | 'skip' | 'error';
  skipReason: SkipReason | null;
  message: string | null;
  fields: Partial<Record<ImportFieldKey, FieldValue>>;
  reference: { value: string; source: 'sheet' | 'generated'; note: string | null };
  supplierKey: string | null;
  customerKey: string | null;
  deal: PlannedDeal;
  contracts: PlannedContract[];
  shipment: Partial<Shipment> | null;
  booking: Partial<Booking> | null;
  containers: { number: string; valid: boolean }[];
  payments: PlannedPayment[];
  /** Notes written on the deal (they start with "Imported from <file> row N"). */
  notes: string;
  warnings: string[];
  errors: string[];
};

export type PlannedCompany = {
  /** Stable key for companyDecisions: the normalised name (and legal form). */
  key: string;
  /** Name used if the company is created (the most frequent spelling). */
  name: string;
  spellings: string[];
  roles: CompanyRole[];
  rows: number[];
  action: 'create' | 'link';
  companyId: string | null;
  matchedName: string | null;
  matchReason: string | null;
  rolesToAdd: CompanyRole[];
  alternativeNamesToAdd: string[];
  possibleDuplicates: { companyId: string | null; name: string; reason: string }[];
  decidedBy: 'automatic' | 'user';
  warnings: string[];
};

export type ImportPlan = {
  filename: string;
  sheetIndex: number;
  sheetName: string;
  headerRowIndex: number;
  headers: string[];
  columns: { column: number; header: string; target: ImportFieldKey | 'ignore' }[];
  options: Required<Pick<ImportOptions, 'today' | 'prefix' | 'defaultDealType' | 'keepIgnoredColumnsInNotes' | 'contractStatus' | 'allowReimport'>> & {
    defaultCurrency: string | null;
    dayMonthOrder: DayMonthOrder | null;
  };
  rows: PlannedRow[];
  companies: PlannedCompany[];
  /** How the file writes numeric dates: counts of cells that prove each order, and ambiguous cells. */
  dateOrder: { dmy: number; mdy: number; ambiguous: number; chosen: DayMonthOrder | null };
  /** Decimal separator used for each numeric column (null: the column does not show it). */
  decimalSeparators: Record<number, DecimalSeparator | null>;
  counts: {
    dataRows: number;
    toImport: number;
    skipped: Record<SkipReason, number>;
    errors: number;
    rowsWithWarnings: number;
    deals: number;
    companiesToCreate: number;
    companiesLinked: number;
    possibleDuplicates: number;
    contracts: number;
    shipments: number;
    bookings: number;
    containers: number;
    payments: number;
  };
  warnings: string[];
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PLACEHOLDER = /^(?:-+|–|—|\?+|\.+|n\/?a|na|nc|tbd|tbc|[àa]\s+d[ée]finir|[àa]\s+confirmer|inconnu|unknown|n[ée]ant|nil|none|x|\/)$/i;
const TOTAL_LABEL = /^(?:sous[\s-]?)?tota(?:l|ux)(?:\s+(?:g[ée]n[ée]ral|achats?|ventes?|mois|annuel|\d{4}))?\s*:?$|^(?:grand|sub)[\s-]?totals?\s*:?$|^cumul\s*:?$|^somme\s*:?$|^sum\s*:?$|^totals?\s*:?$/i;
const NUMERIC_FIELDS: ImportFieldKey[] = ['quantity', 'purchase_price', 'selling_price', 'price_unspecified', 'purchase_value', 'sales_value', 'amount_paid', 'amount_received', 'container_count'];
const DATE_FIELDS: ImportFieldKey[] = ['agreement_date', 'expected_shipment_date', 'bl_date', 'etd', 'eta'];

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export function dealTypeOf(text: string): DealType | null {
  const v = plain(text);
  if (!v) return null;
  if (/\b(back to back|b2b|achat vente|achat et vente|achat revente|negoce|purchase and sale|purchase sale|buy sell|trading)\b/.test(v)) return 'back_to_back';
  if (/\b(commission|courtage|intermediaire|intermediary|broker|brokerage|agent|agence)\b/.test(v)) return 'intermediary';
  if (/^(achat|achat seul|purchase|purchase only|buy|a|p)$/.test(v)) return 'purchase';
  if (/^(vente|vente seule|sale|sale only|sell|v|s)$/.test(v)) return 'sale';
  return null;
}

/** Commercial or lot status written in a "Statut" column, only when it is clear and not negated. */
export function statusOf(text: string): { commercial: CommercialStatus | null; shipment: ShipmentStatus | null } {
  const v = plain(text);
  const none = { commercial: null, shipment: null };
  if (!v) return none;
  if (/\b(annule|annulee|cancelled|canceled|cancel)\b/.test(v)) return { commercial: 'cancelled', shipment: null };
  if (/\b(litige|dispute|disputed)\b/.test(v)) return { commercial: 'disputed', shipment: null };
  if (/\b(non|pas|not|no|sans|without|pending|attente|a venir|prevu|planned|to be|a embarquer|a livrer|a charger)\b/.test(v)) return none;
  if (/\b(livre|livree|delivered|decharge|discharged)\b/.test(v)) return { commercial: null, shipment: 'delivered' };
  if (/\b(arrive|arrivee|arrived)\b/.test(v)) return { commercial: null, shipment: 'arrived' };
  if (/\b(en mer|en transit|in transit|at sea|transit)\b/.test(v)) return { commercial: null, shipment: 'in_transit' };
  if (/\b(embarque|embarquee|shipped|parti|departed|sailed|on board)\b/.test(v)) return { commercial: null, shipment: 'departed' };
  if (/\b(empote|empotage|loaded|charge|chargee)\b/.test(v)) return { commercial: null, shipment: 'container_loaded' };
  return none;
}

export function paymentStatusOf(text: string): PaymentStatus | null {
  const v = plain(text);
  if (!v) return null;
  if (/\b(annule|cancelled|canceled)\b/.test(v)) return 'cancelled';
  if (/\b(impaye|non paye|non regle|unpaid|not paid|attente|pending|a payer|due|non)\b/.test(v)) return 'expected';
  if (/\b(partiel|partielle|partial|partially|partly|avance|acompte|advance)\b/.test(v)) return 'partially_paid';
  if (/\b(solde|paye|payee|regle|reglee|paid|settled|oui|yes|ok)\b/.test(v)) return 'paid';
  return null;
}

function splitVessel(value: string): { vessel: string; voyage: string | null } {
  const v = value.replace(/\(IMO[^)]*\)/i, '').trim();
  const m = /^(.+?)\s*(?:\/|\bvoy(?:age)?\.?(?:\s*n[o°]\.?)?\b|\bV\.)\s*([A-Z0-9-]{2,12})\s*$/i.exec(v);
  if (m) return { vessel: m[1].trim().replace(/[,;/]+$/, ''), voyage: m[2].trim() };
  return { vessel: v, voyage: null };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function commodityName(id: string | null, db: Db): string | null {
  if (!id) return null;
  const c = db.commodities.find((x) => x.commodity_id === id) ?? DEFAULT_COMMODITIES.find((x) => x.commodity_id === id);
  return c?.name_en ?? null;
}

function defaultUnit(id: string | null, db: Db): string | null {
  if (!id) return null;
  const c = db.commodities.find((x) => x.commodity_id === id && !x.archived) ?? DEFAULT_COMMODITIES.find((x) => x.commodity_id === id);
  return c?.default_quantity_unit ?? null;
}

function validate(table: TableName, values: Record<string, unknown>): string[] {
  const schema = { deals: DealSchema, contracts: ContractSchema, shipments: ShipmentSchema, bookings: BookingSchema, payments: PaymentSchema }[table as 'deals'];
  if (!schema) return [];
  const now = new Date().toISOString();
  const row = { ...blankRow(table as 'deals', {}), ...values, created_at: now, updated_at: now, record_version: 1, archived: false };
  const r = schema.safeParse(row);
  return r.success ? [] : r.error.issues.map((i) => `${table}.${i.path.join('.')}: ${i.message}`);
}

/** Notes line marking an imported record. */
export function importedFromNote(filename: string, rowNumber: number | number[]): string {
  const rows = Array.isArray(rowNumber) ? rowNumber : [rowNumber];
  return `Imported from ${filename} ${rows.length > 1 ? 'rows' : 'row'} ${rows.join(', ')}`;
}

// ---------------------------------------------------------------------------
// Row reading
// ---------------------------------------------------------------------------

type Parsed = {
  reference: string | null;
  dealType: DealType | null;
  agreementDate: string | null;
  supplier: string | null;
  customer: string | null;
  commodityId: string | null;
  productDescription: string | null;
  quality: string[];
  quantity: number | null;
  quantityUnit: QuantityUnit | null;
  quantityCellUnit: QuantityUnit | null;
  tolerancePct: number | null;
  purchasePrice: Money | null;
  sellingPrice: Money | null;
  priceUnspecified: Money | null;
  purchaseValue: Money | null;
  salesValue: Money | null;
  currency: string | null;
  purchaseIncoterm: string | null;
  purchasePlace: string | null;
  salesIncoterm: string | null;
  salesPlace: string | null;
  incotermUnspecified: { incoterm: string; place: string | null } | null;
  origin: string | null;
  destination: string | null;
  pol: string | null;
  pod: string | null;
  period: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  expectedShipmentDate: string | null;
  blDate: string | null;
  purchaseContractRef: string | null;
  salesContractRef: string | null;
  contractRefUnspecified: string | null;
  bookingRef: string | null;
  shippingLine: string | null;
  vessel: string | null;
  voyage: string | null;
  blNumber: string | null;
  containers: { number: string; valid: boolean }[];
  containerCount: number | null;
  containerType: string | null;
  etd: string | null;
  eta: string | null;
  paymentTerms: string | null;
  paymentStatusText: string | null;
  amountPaid: Money | null;
  amountReceived: Money | null;
  status: string | null;
  notes: string[];
  ignored: string[];
};

function emptyParsed(): Parsed {
  return {
    reference: null, dealType: null, agreementDate: null, supplier: null, customer: null, commodityId: null, productDescription: null, quality: [], quantity: null, quantityUnit: null, quantityCellUnit: null, tolerancePct: null,
    purchasePrice: null, sellingPrice: null, priceUnspecified: null, purchaseValue: null, salesValue: null, currency: null, purchaseIncoterm: null, purchasePlace: null, salesIncoterm: null, salesPlace: null, incotermUnspecified: null,
    origin: null, destination: null, pol: null, pod: null, period: null, periodStart: null, periodEnd: null, expectedShipmentDate: null, blDate: null, purchaseContractRef: null, salesContractRef: null, contractRefUnspecified: null,
    bookingRef: null, shippingLine: null, vessel: null, voyage: null, blNumber: null, containers: [], containerCount: null, containerType: null, etd: null, eta: null, paymentTerms: null, paymentStatusText: null, amountPaid: null, amountReceived: null, status: null, notes: [], ignored: [],
  };
}

type Column = { column: number; header: string; target: ImportFieldKey | 'ignore'; currencyHint: string | null; unitHint: string | null };

type ReadCtx = {
  columns: Column[];
  decimals: Map<number, DecimalSeparator | null>;
  dayMonthOrder: DayMonthOrder | null;
  date1904: boolean;
  db: Db;
  dateOrder: { dmy: number; mdy: number; ambiguous: number };
};

function readRow(cells: Cell[], ctx: ReadCtx): { p: Parsed; fields: Partial<Record<ImportFieldKey, FieldValue>>; warnings: string[] } {
  const p = emptyParsed();
  const fields: Partial<Record<ImportFieldKey, FieldValue>> = {};
  const warnings: string[] = [];
  for (const col of ctx.columns) {
    const raw = cells[col.column] ?? null;
    if (raw === null) continue;
    if (col.target === 'ignore') {
      const t = cellText(raw);
      if (t && col.header) p.ignored.push(`${col.header}: ${t}`);
      else if (t) p.ignored.push(`Column ${col.column + 1}: ${t}`);
      continue;
    }
    const key = col.target;
    const def = IMPORT_FIELD_BY_KEY[key];
    const label = col.header || def.label.en;
    const text = cellText(raw);
    if (text && PLACEHOLDER.test(text)) {
      fields[key] ??= { column: col.column, header: col.header, raw, value: null, note: 'placeholder, read as empty', ok: true };
      continue;
    }
    if (fields[key] && !def.multiple && fields[key]!.value !== null) {
      warnings.push(`Two columns give ${def.label.en.toLowerCase()}: “${fields[key]!.header}” is used, “${col.header}” (${text}) is kept in the notes.`);
      p.notes.push(`${label}: ${text}`);
      continue;
    }
    const out: { value: string | number | null; note: string | null } = { value: null, note: null };
    const set = (v: string | number | null, n: string | null = null) => {
      out.value = v;
      out.note = n;
    };
    const money = (): Money | null => {
      const r = readNumberCell(raw, ctx.decimals.get(col.column) ?? null);
      if (r.value === null) {
        set(null, r.note ?? 'not a number');
        return null;
      }
      if (r.value < 0) {
        set(null, 'negative amount');
        return null;
      }
      set(r.value, r.note);
      return { amount: r.value, currency: r.currency ?? col.currencyHint, perUnit: r.perUnit ?? r.unit ?? (col.unitHint ? unitOf(col.unitHint) : null) };
    };
    const date = (): string | null => {
      const r = readDateCell(raw, { dayMonthOrder: ctx.dayMonthOrder, date1904: ctx.date1904 });
      if (r.orderEvidence === 'dmy') ctx.dateOrder.dmy++;
      if (r.orderEvidence === 'mdy') ctx.dateOrder.mdy++;
      if (r.kind === 'ambiguous') ctx.dateOrder.ambiguous++;
      set(r.iso, r.note);
      return r.iso;
    };
    switch (key) {
      case 'deal_reference':
        set((p.reference = text));
        break;
      case 'deal_type': {
        const t = dealTypeOf(text ?? '');
        p.dealType = t;
        set(t, t ? null : `“${text}” is not a deal type TradeDesk recognises`);
        break;
      }
      case 'agreement_date':
        p.agreementDate = date();
        break;
      case 'expected_shipment_date': {
        p.expectedShipmentDate = date();
        if (!p.expectedShipmentDate && text && !p.period) {
          const period = findMonthPeriods(text)[0];
          if (period) {
            p.period = text;
            p.periodStart = period.start;
            p.periodEnd = period.end;
            out.note = `${out.note ?? ''}${out.note ? '; ' : ''}kept as the shipment period`;
          }
        }
        break;
      }
      case 'bl_date':
        p.blDate = date();
        break;
      case 'etd':
        p.etd = date();
        break;
      case 'eta':
        p.eta = date();
        break;
      case 'supplier':
        set((p.supplier = text));
        break;
      case 'customer':
        set((p.customer = text));
        break;
      case 'commodity': {
        const hit = text ? detectCommodity(text, ctx.db) : null;
        p.commodityId = hit?.commodity_id ?? null;
        p.productDescription = text;
        set(hit?.commodity_id ?? null, hit ? `${commodityName(hit.commodity_id, ctx.db) ?? hit.commodity_id} (from “${hit.matched}”)` : 'commodity not recognised: kept as the product description');
        break;
      }
      case 'quality':
        p.quality.push(`${label}: ${text}`);
        set(`${label}: ${text}`);
        break;
      case 'quantity': {
        const r = readNumberCell(raw, ctx.decimals.get(col.column) ?? null);
        if (r.value !== null && r.value >= 0) {
          p.quantity = r.value;
          p.quantityCellUnit = r.unit ?? (col.unitHint ? unitOf(col.unitHint) : null);
          p.tolerancePct = r.tolerancePct;
          set(r.value, r.note);
        } else set(null, r.value !== null ? 'negative quantity' : (r.note ?? 'not a number'));
        break;
      }
      case 'quantity_unit': {
        const u = text ? unitOf(text) : null;
        p.quantityUnit = u;
        set(u, u ? null : `“${text}” is not a unit TradeDesk recognises (MT, kg, bags…)`);
        break;
      }
      case 'purchase_price':
        p.purchasePrice = money();
        break;
      case 'selling_price':
        p.sellingPrice = money();
        break;
      case 'price_unspecified':
        p.priceUnspecified = money();
        break;
      case 'purchase_value':
        p.purchaseValue = money();
        break;
      case 'sales_value':
        p.salesValue = money();
        break;
      case 'amount_paid':
        p.amountPaid = money();
        break;
      case 'amount_received':
        p.amountReceived = money();
        break;
      case 'currency': {
        const c = text ? currencyOf(text) : null;
        p.currency = c;
        set(c, c ? null : `“${text}” is not a currency code`);
        break;
      }
      case 'purchase_incoterm':
      case 'sales_incoterm':
      case 'incoterm_unspecified': {
        const r = readIncotermCell(text ?? '');
        set(r.incoterm ? `${r.incoterm}${r.place ? ` ${r.place}` : ''}` : null, r.note);
        if (!r.incoterm) break;
        if (key === 'purchase_incoterm') {
          p.purchaseIncoterm = r.incoterm;
          p.purchasePlace ??= r.place;
        } else if (key === 'sales_incoterm') {
          p.salesIncoterm = r.incoterm;
          p.salesPlace ??= r.place;
        } else p.incotermUnspecified = { incoterm: r.incoterm, place: r.place };
        break;
      }
      case 'purchase_named_place':
        set((p.purchasePlace = text));
        break;
      case 'sales_named_place':
        set((p.salesPlace = text));
        break;
      case 'origin':
      case 'destination': {
        const c = text ? countryOf(text) : null;
        const v = c ?? text;
        if (key === 'origin') p.origin = v;
        else p.destination = v;
        set(v, c ? null : 'kept as written (not in the country list)');
        break;
      }
      case 'port_of_loading':
      case 'port_of_discharge': {
        const port = findPort(text);
        const v = port?.code ?? text;
        if (key === 'port_of_loading') p.pol = v;
        else p.pod = v;
        set(v, port ? `${port.name}, ${port.country}` : 'not in the port list: kept as written');
        break;
      }
      case 'shipment_period': {
        const r = readDateCell(raw, { dayMonthOrder: ctx.dayMonthOrder, date1904: ctx.date1904 });
        if (r.kind === 'exact' && r.iso) {
          p.expectedShipmentDate ??= r.iso;
          set(r.iso, 'an exact date: used as the expected shipment date');
          break;
        }
        p.period = text;
        const period = text ? findMonthPeriods(text)[0] : undefined;
        if (period && period.description.length >= (text ?? '').replace(/\s+/g, ' ').trim().length - 4) {
          p.periodStart = period.start;
          p.periodEnd = period.end;
          set(text, period.start ? `${period.start} to ${period.end}` : period.note);
        } else set(text, r.kind === 'ambiguous' ? r.note : 'kept as text');
        break;
      }
      case 'purchase_contract_ref':
        set((p.purchaseContractRef = text));
        break;
      case 'sales_contract_ref':
        set((p.salesContractRef = text));
        break;
      case 'contract_ref_unspecified':
        set((p.contractRefUnspecified = text));
        break;
      case 'booking_reference':
        set((p.bookingRef = text));
        break;
      case 'shipping_line':
        set((p.shippingLine = text));
        break;
      case 'vessel': {
        const v = splitVessel(text ?? '');
        p.vessel = v.vessel;
        if (v.voyage && !p.voyage) p.voyage = v.voyage;
        set(v.vessel, v.voyage ? `voyage ${v.voyage} read from the same cell` : null);
        break;
      }
      case 'voyage':
        set((p.voyage = text));
        break;
      case 'bl_number':
        set((p.blNumber = text));
        break;
      case 'container_numbers': {
        const r = readContainersCell(raw);
        p.containers = r.numbers;
        if (r.count !== null && p.containerCount === null) {
          p.containerCount = r.count;
          p.containerType = r.type;
        }
        set(r.numbers.length ? r.numbers.map((n) => n.number).join(', ') : r.count, r.note);
        break;
      }
      case 'container_count': {
        const r = readContainersCell(raw);
        if (r.count !== null) {
          p.containerCount = r.count;
          p.containerType ??= r.type;
          set(r.count, null);
        } else set(null, `“${text}” is not a number of containers`);
        break;
      }
      case 'payment_terms':
        set((p.paymentTerms = text));
        break;
      case 'payment_status':
        set((p.paymentStatusText = text));
        break;
      case 'status':
        set((p.status = text));
        break;
      case 'notes':
        if (text) p.notes.push(col.header && !['observations', 'notes', 'remarques', 'commentaires', 'comments', 'remarks'].includes(normalizeHeader(col.header).base) ? `${col.header}: ${text}` : text);
        set(text);
        break;
    }
    const { value, note } = out;
    const ok = value !== null || note === null;
    if (def.multiple && fields[key]) fields[key] = { ...fields[key]!, value: [fields[key]!.value, value].filter((x) => x !== null).join('; '), note: fields[key]!.note ?? note };
    else fields[key] = { column: col.column, header: col.header, raw, value, note, ok };
    if (!ok) warnings.push(`${label}: ${note}`);
  }
  return { p, fields, warnings };
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

function resolveSheet(table: ImportTable, sheet: number | string | undefined): number {
  if (typeof sheet === 'number') {
    if (!table.sheets[sheet]) throw new Error(`The file has no sheet number ${sheet + 1}.`);
    return sheet;
  }
  if (typeof sheet === 'string') {
    const i = table.sheets.findIndex((s) => s.name === sheet);
    if (i < 0) throw new Error(`The file has no sheet named “${sheet}”.`);
    return i;
  }
  return pickSheet(table);
}

function isRepeatedHeader(cells: Cell[], headers: string[]): boolean {
  let same = 0;
  let filled = 0;
  cells.forEach((c, i) => {
    if (c === null) return;
    filled++;
    if (headers[i] && normalizeHeader(String(c)).base === normalizeHeader(headers[i]).base) same++;
  });
  return filled > 0 && same >= Math.max(2, Math.ceil(filled / 2));
}

export function buildImportPlan(table: ImportTable, mapping: MappingInput[], db: Db, options: ImportOptions): ImportPlan {
  const sheetIndex = resolveSheet(table, options.sheet);
  const sheet: ImportSheet = table.sheets[sheetIndex];
  const headerRowIndex = options.headerRowIndex ?? detectHeaderRow(sheet.rows).index;
  const headerCells = sheet.rows[headerRowIndex] ?? [];
  const width = Math.max(headerCells.length, ...sheet.rows.map((r) => r.length), 0);
  const headers = Array.from({ length: width }, (_, i) => cellText(headerCells[i] ?? null) ?? '');
  const settings = settingsOf(db, options.today);
  const opts: ImportPlan['options'] = {
    today: options.today,
    prefix: options.prefix ?? settings.reference_prefix,
    defaultDealType: options.defaultDealType ?? 'back_to_back',
    defaultCurrency: options.defaultCurrency ? (currencyOf(options.defaultCurrency) ?? options.defaultCurrency.toUpperCase()) : null,
    dayMonthOrder: options.dayMonthOrder ?? null,
    keepIgnoredColumnsInNotes: options.keepIgnoredColumnsInNotes ?? true,
    contractStatus: options.contractStatus ?? 'received',
    allowReimport: options.allowReimport ?? false,
  };
  const planWarnings: string[] = [...table.warnings];

  const columns: Column[] = mapping
    .filter((m) => m.column >= 0 && m.column < width)
    .map((m) => {
      const header = m.header ?? headers[m.column] ?? '';
      const nh = normalizeHeader(header);
      return { column: m.column, header, target: m.target, currencyHint: m.currencyHint ?? nh.currencyHint, unitHint: m.unitHint ?? nh.unitHint };
    })
    .sort((a, b) => a.column - b.column);
  const mapped = new Set(columns.filter((c) => c.target !== 'ignore').map((c) => c.target));
  for (const k of new Set(columns.map((c) => c.target))) {
    if (k === 'ignore' || IMPORT_FIELD_BY_KEY[k].multiple) continue;
    const list = columns.filter((c) => c.target === k);
    if (list.length > 1) planWarnings.push(`${list.length} columns are mapped to ${IMPORT_FIELD_BY_KEY[k].label.en.toLowerCase()} (${list.map((c) => `“${c.header}”`).join(', ')}): in each row the first filled one is used.`);
  }
  if (!mapped.has('supplier') && !mapped.has('customer')) planWarnings.push('No column is mapped to the supplier or the customer: the deals will have no counterparty.');

  const dataRows = sheet.rows.map((cells, i) => ({ cells, i })).filter(({ i }) => i > headerRowIndex);

  // Decimal separator per numeric column, falling back to the whole sheet.
  const decimals = new Map<number, DecimalSeparator | null>();
  const numericCols = columns.filter((c) => c.target !== 'ignore' && NUMERIC_FIELDS.includes(c.target));
  const sheetEvidence = { comma: 0, dot: 0 };
  const colEvidence = new Map<number, { comma: number; dot: number }>();
  for (const c of numericCols) {
    const e = decimalEvidence(dataRows.map(({ cells }) => cells[c.column] ?? null));
    colEvidence.set(c.column, e);
    sheetEvidence.comma += e.comma;
    sheetEvidence.dot += e.dot;
  }
  for (const c of numericCols) {
    const e = colEvidence.get(c.column)!;
    const own = decimalSeparatorOf(e);
    decimals.set(c.column, own ?? (e.comma && e.dot ? null : decimalSeparatorOf(sheetEvidence)));
    if (e.comma && e.dot) planWarnings.push(`Column “${c.header}” mixes “1,5” and “1.5” style numbers: numbers such as 1,500 are left empty there.`);
  }

  const ctx: ReadCtx = { columns, decimals, dayMonthOrder: opts.dayMonthOrder, date1904: table.date1904, db, dateOrder: { dmy: 0, mdy: 0, ambiguous: 0 } };
  const excluded = new Set(options.excludeRows ?? []);
  const importedNotes = new Set<string>();
  for (const d of db.deals) for (const line of (d.notes ?? '').split('\n')) if (line.startsWith('Imported from ')) importedNotes.add(line.trim());

  type Draft = { row: PlannedRow; p: Parsed };
  const drafts: Draft[] = [];
  let runningQuantity = 0;
  let runningCount = 0;

  for (const { cells, i } of dataRows) {
    const rowNumber = i + 1;
    const base: PlannedRow = {
      rowNumber,
      status: 'import',
      skipReason: null,
      message: null,
      fields: {},
      reference: { value: '', source: 'generated', note: null },
      supplierKey: null,
      customerKey: null,
      deal: { deal_type: opts.defaultDealType },
      contracts: [],
      shipment: null,
      booking: null,
      containers: [],
      payments: [],
      notes: '',
      warnings: [],
      errors: [],
    };
    const skip = (reason: SkipReason, message: string) => {
      base.status = 'skip';
      base.skipReason = reason;
      base.message = message;
    };
    if (cells.every((c) => c === null)) {
      skip('empty', 'Empty row.');
      drafts.push({ row: base, p: emptyParsed() });
      continue;
    }
    if (isRepeatedHeader(cells, headers)) {
      skip('repeated_header', 'This row repeats the headings.');
      drafts.push({ row: base, p: emptyParsed() });
      continue;
    }
    const { p, fields, warnings } = readRow(cells, ctx);
    base.fields = fields;
    base.warnings.push(...warnings);
    const totalCell = cells.find((c) => typeof c === 'string' && TOTAL_LABEL.test(c.trim()));
    const hasIdentity = IDENTITY_FIELDS.some((k) => fields[k] && (fields[k]!.value !== null || (k === 'commodity' && !!p.productDescription)));
    const filledCells = cells.filter((c) => c !== null);
    const lone = filledCells.length === 1 && typeof filledCells[0] === 'string' ? filledCells[0].trim() : null;
    if (totalCell) {
      skip('total', `Totals row (“${totalCell}”).`);
    } else if (lone && (lone.split(/\s+/).length >= 4 || lone.length > 40)) {
      skip('no_identity', 'A single cell of text (a note or a title): not a deal.');
    } else if (!hasIdentity) {
      if (p.quantity !== null && runningCount >= 2 && Math.abs(p.quantity - runningQuantity) <= Math.max(0.01, runningQuantity * 0.005)) skip('total', `Totals row: ${p.quantity} is the sum of the rows above.`);
      else skip('no_identity', 'Nothing identifies a deal in this row (no reference, company, product, contract, booking, B/L or vessel).');
    } else if (excluded.has(rowNumber)) {
      skip('excluded', 'Unticked: not imported.');
    } else if (!opts.allowReimport && importedNotes.has(importedFromNote(table.filename, rowNumber))) {
      skip('already_imported', `Already imported from ${table.filename} (row ${rowNumber}).`);
    }
    if (base.skipReason === 'total') {
      runningQuantity = 0;
      runningCount = 0;
    } else if (base.status === 'import' && p.quantity !== null) {
      runningQuantity += p.quantity;
      runningCount++;
    }
    drafts.push({ row: base, p });
  }

  // ------------------------------------------------------------- companies
  type Group = { key: string; core: string; forms: string[]; spellings: Map<string, number>; roles: Set<CompanyRole>; rows: Set<number> };
  const groups = new Map<string, Group>();
  const keyOfName = new Map<string, string>();
  for (const { row, p } of drafts) {
    if (row.status !== 'import') continue;
    for (const [name, role] of [
      [p.supplier, 'supplier'],
      [p.customer, 'customer'],
    ] as [string | null, CompanyRole][]) {
      if (!name) continue;
      const parts = nameParts(name);
      const key = companyKey(name);
      const g = groups.get(key) ?? { key, core: parts.core, forms: parts.forms, spellings: new Map(), roles: new Set(), rows: new Set() };
      g.spellings.set(name, (g.spellings.get(name) ?? 0) + 1);
      g.roles.add(role);
      g.rows.add(row.rowNumber);
      groups.set(key, g);
      keyOfName.set(name, key);
    }
  }
  // A name written without a legal form joins the only group with the same name and a legal form.
  for (const g of [...groups.values()]) {
    if (g.forms.length) continue;
    const formed = [...groups.values()].filter((x) => x !== g && x.core === g.core && x.forms.length);
    if (formed.length !== 1) continue;
    const target = formed[0];
    for (const [s, n] of g.spellings) {
      target.spellings.set(s, (target.spellings.get(s) ?? 0) + n);
      keyOfName.set(s, target.key);
    }
    g.roles.forEach((r) => target.roles.add(r));
    g.rows.forEach((r) => target.rows.add(r));
    groups.delete(g.key);
  }
  const companies: PlannedCompany[] = [];
  for (const g of groups.values()) {
    const spellings = [...g.spellings.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
    const planned: PlannedCompany = {
      key: g.key,
      name: spellings[0],
      spellings,
      roles: [...g.roles].sort(),
      rows: [...g.rows].sort((a, b) => a - b),
      action: 'create',
      companyId: null,
      matchedName: null,
      matchReason: null,
      rolesToAdd: [],
      alternativeNamesToAdd: [],
      possibleDuplicates: [],
      decidedBy: 'automatic',
      warnings: [],
    };
    const decision = options.companyDecisions?.[g.key];
    const linkTo = (companyId: string, reason: string) => {
      const c = db.companies.find((x) => x.company_id === companyId);
      if (!c) return false;
      planned.action = 'link';
      planned.companyId = c.company_id;
      planned.matchedName = c.company_name;
      planned.matchReason = reason;
      planned.rolesToAdd = planned.roles.filter((r) => !c.roles.includes(r));
      const known = new Set([c.company_name, ...c.alternative_names].map(normalizeName));
      planned.alternativeNamesToAdd = spellings.filter((s) => !known.has(normalizeName(s)));
      return true;
    };
    if (decision?.action === 'link') {
      planned.decidedBy = 'user';
      if (!linkTo(decision.companyId, 'chosen by you')) planned.warnings.push('The company chosen for this name no longer exists: it will be created.');
    } else if (decision?.action === 'create') {
      planned.decidedBy = 'user';
    } else {
      for (const s of spellings) {
        const m = matchCompany(s, db.companies);
        if (m.kind === 'none') continue;
        linkTo(m.company.company_id, m.reason);
        if (m.others.length) planned.warnings.push(`Other companies have the same name: ${m.others.map((o) => o.company_name).join(', ')}. Linked to “${m.company.company_name}”.`);
        break;
      }
    }
    if (planned.action === 'create') {
      const seen = new Set<string>();
      for (const s of spellings) {
        const m = matchCompany(s, db.companies);
        if (m.kind !== 'none') continue;
        for (const pd of m.possible) {
          if (seen.has(pd.company.company_id)) continue;
          seen.add(pd.company.company_id);
          planned.possibleDuplicates.push({ companyId: pd.company.company_id, name: pd.company.company_name, reason: pd.reason });
        }
      }
    }
    companies.push(planned);
  }
  // Similar names inside the file (e.g. "Savane Agro Collect" and "Savanne Agro Collect").
  for (const a of companies) {
    for (const b of companies) {
      if (a === b) continue;
      const why = weakSimilarity(a.name, b.name);
      if (why) a.possibleDuplicates.push({ companyId: b.companyId, name: b.name, reason: `${why}; also in this file (rows ${b.rows.join(', ')})` });
    }
  }

  // ------------------------------------------------------------- deals
  const year = Number(opts.today.slice(0, 4));
  const usedRefs = new Map<string, string>(db.deals.map((d) => [d.deal_reference.toUpperCase(), d.deal_reference]));
  const pseudoDeals: Db['deals'] = [...db.deals];

  for (const { row, p } of drafts) {
    if (row.status !== 'import') continue;
    const w = row.warnings;
    const notesOut: string[] = [importedFromNote(table.filename, row.rowNumber)];
    const dealType = p.dealType ?? opts.defaultDealType;
    const buys = dealType !== 'sale';
    const sells = dealType !== 'purchase';

    // Reference.
    if (p.reference) {
      const existing = usedRefs.get(p.reference.toUpperCase());
      if (existing) {
        const inFile = !db.deals.some((d) => d.deal_reference.toUpperCase() === p.reference!.toUpperCase());
        row.reference.note = inFile ? `“${p.reference}” appears more than once in this file: a new reference is given; the sheet reference is kept in the notes.` : `“${p.reference}” is already the reference of a deal in TradeDesk: a new reference is given; the sheet reference is kept in the notes.`;
        w.push(row.reference.note);
        notesOut.push(`Reference in the sheet: ${p.reference}`);
      } else {
        row.reference = { value: p.reference, source: 'sheet', note: null };
        usedRefs.set(p.reference.toUpperCase(), p.reference);
        pseudoDeals.push({ deal_reference: p.reference } as Db['deals'][number]);
      }
    }
    if (row.reference.source === 'generated') {
      row.reference.value = nextDealReference({ deals: pseudoDeals } as Db, opts.prefix, year);
      pseudoDeals.push({ deal_reference: row.reference.value } as Db['deals'][number]);
      usedRefs.set(row.reference.value.toUpperCase(), row.reference.value);
    }

    // Companies.
    row.supplierKey = p.supplier ? (keyOfName.get(p.supplier) ?? null) : null;
    row.customerKey = p.customer ? (keyOfName.get(p.customer) ?? null) : null;
    if (row.supplierKey && row.supplierKey === row.customerKey) w.push('The supplier and the customer are the same company.');

    // Sides of the deal for columns that do not say purchase or sale.
    let purchasePrice = p.purchasePrice;
    let sellingPrice = p.sellingPrice;
    let purchaseIncoterm = p.purchaseIncoterm ? { incoterm: p.purchaseIncoterm, place: p.purchasePlace } : null;
    let salesIncoterm = p.salesIncoterm ? { incoterm: p.salesIncoterm, place: p.salesPlace } : null;
    let purchaseRef = p.purchaseContractRef;
    let salesRef = p.salesContractRef;
    const oneSide = dealType === 'purchase' ? 'purchase' : dealType === 'sale' ? 'sale' : null;
    const unplaced = (what: string, shown: string) => {
      w.push(`${what} does not say purchase or sale and this is a ${dealType === 'intermediary' ? 'commission' : 'purchase-and-sale'} deal: not imported (kept in the notes). Map the column to the purchase or the sale side.`);
      notesOut.push(`${what} (sheet, side not stated): ${shown}`);
    };
    if (p.priceUnspecified) {
      if (oneSide === 'purchase' && !purchasePrice) purchasePrice = p.priceUnspecified;
      else if (oneSide === 'sale' && !sellingPrice) sellingPrice = p.priceUnspecified;
      else {
        const cur = p.priceUnspecified.currency ?? p.currency;
        unplaced('The price', `${p.priceUnspecified.amount}${cur ? ` ${cur}` : ''}`);
      }
    }
    if (p.incotermUnspecified) {
      if (oneSide === 'purchase' && !purchaseIncoterm) purchaseIncoterm = { incoterm: p.incotermUnspecified.incoterm, place: p.incotermUnspecified.place ?? p.purchasePlace };
      else if (oneSide === 'sale' && !salesIncoterm) salesIncoterm = { incoterm: p.incotermUnspecified.incoterm, place: p.incotermUnspecified.place ?? p.salesPlace };
      else unplaced('The Incoterm', `${p.incotermUnspecified.incoterm}${p.incotermUnspecified.place ? ` ${p.incotermUnspecified.place}` : ''}`);
    }
    if (p.contractRefUnspecified) {
      if (oneSide === 'purchase' && !purchaseRef) purchaseRef = p.contractRefUnspecified;
      else if (oneSide === 'sale' && !salesRef) salesRef = p.contractRefUnspecified;
      else unplaced('The contract reference', p.contractRefUnspecified);
    }

    // Currency: the currency column, else the currency written with the figures.
    const figureCurrencies = [purchasePrice, sellingPrice, p.purchaseValue, p.salesValue, p.amountPaid, p.amountReceived].map((m) => m?.currency).filter((c): c is string => !!c);
    const distinct = [...new Set(figureCurrencies)];
    let currency: string | null = null;
    if (p.currency) {
      currency = p.currency;
      const other = distinct.filter((c) => c !== p.currency);
      if (other.length) {
        w.push(`The currency column says ${p.currency} but a figure is written in ${other.join(', ')}: the currency is left empty.`);
        currency = null;
      }
    } else if (distinct.length === 1) currency = distinct[0];
    else if (distinct.length > 1) w.push(`Figures are written in several currencies (${distinct.join(', ')}): a deal holds one currency, so it is left empty.`);
    else if (opts.defaultCurrency) currency = opts.defaultCurrency;
    const hasFigures = [purchasePrice, sellingPrice, p.purchaseValue, p.salesValue, p.amountPaid, p.amountReceived].some(Boolean);
    if (hasFigures && !currency && !distinct.length && !p.currency) w.push('No currency is stated for the prices or amounts: the currency is left empty.');

    // Quantity and unit.
    const q = p.quantity;
    let unit: string | null = p.quantityUnit ?? p.quantityCellUnit;
    if (p.quantityUnit && p.quantityCellUnit && p.quantityUnit !== p.quantityCellUnit) w.push(`The unit column says ${p.quantityUnit} but the quantity is written in ${p.quantityCellUnit}: ${p.quantityUnit} is used.`);
    if (q !== null && !unit) {
      const def = defaultUnit(p.commodityId, db);
      if (def) {
        unit = def;
        w.push(`No unit is written for the quantity: TradeDesk uses ${def}, the usual unit of the commodity. Check it.`);
      } else w.push('No unit is written for the quantity.');
    }
    for (const [label, m] of [
      ['purchase price', purchasePrice],
      ['selling price', sellingPrice],
    ] as [string, Money | null][]) {
      if (m?.perUnit && unit && m.perUnit !== unit) w.push(`The ${label} is per ${m.perUnit} but the quantity is in ${unit}: nothing is converted. Check the figures.`);
    }
    const checkValue = (label: string, value: Money | null, price: Money | null) => {
      if (!value || q === null || !price) return;
      const expected = round2(q * price.amount);
      if (Math.abs(expected - value.amount) > Math.max(1, value.amount * 0.01)) w.push(`The ${label} (${value.amount}) differs from quantity × price (${expected}). The value written in the sheet is kept.`);
    };
    checkValue('purchase value', p.purchaseValue, purchasePrice);
    checkValue('sales value', p.salesValue, sellingPrice);

    // Status and payment terms.
    const st = p.status ? statusOf(p.status) : { commercial: null, shipment: null };
    if (p.status) notesOut.push(`Status (sheet): ${p.status}`);
    const methods = p.paymentTerms ? singlePaymentMethod(p.paymentTerms) : { method: null as PaymentMethod | null, all: [] as PaymentMethod[] };
    if (methods.all.length > 1) w.push(`The payment terms name several methods (${methods.all.join(', ')}): the payment method is left empty.`);
    if (p.period) notesOut.push(`Shipment period: ${p.period}`);
    if (p.quality.length) notesOut.push(`Quality: ${p.quality.join('; ')}`);
    if (p.tolerancePct !== null) notesOut.push(`Quantity tolerance: ±${p.tolerancePct}%`);
    notesOut.push(...p.notes);

    row.deal = {
      deal_type: dealType,
      commodity_id: p.commodityId,
      product_description: p.productDescription,
      agreement_date: p.agreementDate,
      currency,
      contracted_purchase_quantity: buys ? q : null,
      contracted_sales_quantity: sells ? q : null,
      quantity_unit: unit,
      quantity_tolerance_pct: p.tolerancePct,
      purchase_price_per_unit: purchasePrice?.amount ?? null,
      selling_price_per_unit: sellingPrice?.amount ?? null,
      ...(p.purchaseValue ? { purchase_contract_value: p.purchaseValue.amount } : {}),
      ...(p.salesValue ? { sales_contract_value: p.salesValue.amount } : {}),
      purchase_incoterm: purchaseIncoterm?.incoterm ?? null,
      purchase_named_place: purchaseIncoterm?.place ?? p.purchasePlace ?? null,
      sales_incoterm: salesIncoterm?.incoterm ?? null,
      sales_named_place: salesIncoterm?.place ?? p.salesPlace ?? null,
      country_of_origin: p.origin,
      country_of_destination: p.destination,
      port_of_loading: p.pol,
      port_of_discharge: p.pod,
      expected_shipment_date: p.expectedShipmentDate,
      actual_shipment_date: p.blDate,
      payment_terms: p.paymentTerms,
      payment_method: methods.method,
      ...(st.commercial ? { commercial_status: st.commercial } : {}),
      ...(p.bookingRef ? { booking_required: true } : {}),
    };
    const purchaseValue = p.purchaseValue?.amount ?? (q !== null && purchasePrice ? round2(q * purchasePrice.amount) : null);
    const salesValue = p.salesValue?.amount ?? (q !== null && sellingPrice ? round2(q * sellingPrice.amount) : null);

    // Contracts.
    const signed = opts.contractStatus === 'signed';
    const contractBase = (direction: 'purchase' | 'sale', reference: string): PlannedContract => ({
      direction,
      values: {
        contract_direction: direction,
        contract_type: 'contract',
        contract_reference: reference,
        commodity: p.productDescription ?? commodityName(p.commodityId, db),
        quality_specifications: p.quality.length ? p.quality.join('; ') : null,
        quantity: q,
        quantity_unit: unit,
        unit_price: (direction === 'purchase' ? purchasePrice : sellingPrice)?.amount ?? null,
        currency,
        total_value: direction === 'purchase' ? (p.purchaseValue?.amount ?? null) : (p.salesValue?.amount ?? null),
        incoterm: (direction === 'purchase' ? purchaseIncoterm : salesIncoterm)?.incoterm ?? null,
        incoterm_named_place: direction === 'purchase' ? (purchaseIncoterm?.place ?? p.purchasePlace) : (salesIncoterm?.place ?? p.salesPlace),
        shipment_period_start: p.periodStart,
        shipment_period_end: p.periodEnd,
        payment_terms: p.paymentTerms,
        contract_status: opts.contractStatus,
        internal_signature_status: signed ? 'signed' : 'unknown',
        counterparty_signature_status: signed ? 'signed' : 'unknown',
        signature_required: true,
        required_documents: [],
        quantity_tolerance_pct: p.tolerancePct,
      },
    });
    if (purchaseRef) row.contracts.push(contractBase('purchase', purchaseRef));
    if (salesRef) row.contracts.push(contractBase('sale', salesRef));

    // Lot (shipment), booking, containers.
    const containerCount = p.containerCount ?? (p.containers.length || null);
    if (p.containerCount !== null && p.containers.length && p.containerCount !== p.containers.length) w.push(`${p.containerCount} containers are announced but ${p.containers.length} container numbers are listed.`);
    const logistics = q !== null || p.pol || p.pod || p.vessel || p.voyage || p.blNumber || p.containers.length || containerCount !== null || p.etd || p.eta || p.bookingRef || p.shippingLine;
    if (logistics) {
      row.shipment = {
        commodity: p.productDescription ?? commodityName(p.commodityId, db),
        expected_quantity: q,
        quantity_unit: unit,
        port_of_loading: p.pol,
        port_of_discharge: p.pod,
        vessel_name: p.vessel,
        voyage_number: p.voyage,
        bill_of_lading_reference: p.blNumber,
        container_count: containerCount,
        estimated_departure: p.etd,
        estimated_arrival: p.eta,
        shipping_line: p.shippingLine,
        ...(st.shipment ? { shipment_status: st.shipment } : {}),
      };
    }
    if (p.bookingRef) {
      row.booking = {
        booking_reference: p.bookingRef,
        booking_required: true,
        booking_status: 'received',
        shipping_line: p.shippingLine,
        vessel_name: p.vessel,
        voyage_number: p.voyage,
        port_of_loading: p.pol,
        port_of_discharge: p.pod,
        estimated_departure: p.etd,
        estimated_arrival: p.eta,
        number_of_containers: containerCount,
        container_type: p.containerType,
        currency: null,
      };
    }
    row.containers = p.containers;

    // Payments.
    const payStatus = p.paymentStatusText ? paymentStatusOf(p.paymentStatusText) : null;
    if (p.paymentStatusText) notesOut.push(`Payment status (sheet): ${p.paymentStatusText}`);
    const both = !!(p.amountPaid && p.amountReceived);
    for (const [m, direction, due, label] of [
      [p.amountPaid, 'outgoing', purchaseValue, 'paid to the supplier'],
      [p.amountReceived, 'incoming', salesValue, 'received from the customer'],
    ] as [Money | null, 'incoming' | 'outgoing', number | null, string][]) {
      if (!m) continue;
      if (m.amount === 0) {
        notesOut.push(`Amount ${label}: 0`);
        continue;
      }
      const payCurrency = m.currency ?? currency;
      if (m.currency && currency && m.currency !== currency) w.push(`The amount ${label} is in ${m.currency}, the deal in ${currency}.`);
      let status: PaymentStatus;
      if (payStatus && !both && payStatus !== 'expected') status = payStatus;
      else if (due !== null && (!m.currency || m.currency === currency)) status = m.amount + 0.005 >= due ? 'paid' : 'partially_paid';
      else {
        status = 'paid';
        w.push(`The amount due is unknown: the ${m.amount} ${label} is recorded as paid for that amount.`);
      }
      if (payStatus === 'expected' && !both) w.push(`The payment status says “${p.paymentStatusText}” but an amount ${label} is written: the amount is recorded.`);
      row.payments.push({
        direction,
        values: {
          payment_direction: direction,
          amount_due: m.currency && currency && m.currency !== currency ? null : due,
          amount_paid: m.amount,
          currency: payCurrency,
          payment_status: status,
          payment_method: methods.method,
        },
      });
    }

    if (opts.keepIgnoredColumnsInNotes && p.ignored.length) notesOut.push(`Other columns: ${p.ignored.join('; ')}`);
    row.notes = notesOut.join('\n');

    // Safety net: every proposed record must pass its schema.
    const errors = [
      ...validate('deals', { ...row.deal, deal_id: 'DL-PREVIEW', deal_reference: row.reference.value, commercial_status: row.deal.commercial_status ?? 'agreement_reached', priority: 'normal', booking_required: true, notes: row.notes }),
      ...row.contracts.flatMap((c) => validate('contracts', { ...c.values, contract_id: 'CT-PREVIEW', version_number: 1 })),
      ...(row.shipment ? validate('shipments', { ...row.shipment, shipment_id: 'SH-PREVIEW', shipment_status: row.shipment.shipment_status ?? 'awaiting_supplier_preparation' }) : []),
      ...(row.booking ? validate('bookings', { ...row.booking, booking_id: 'BK-PREVIEW' }) : []),
      ...row.payments.flatMap((pm) => validate('payments', { ...pm.values, payment_id: 'PY-PREVIEW' })),
    ];
    if (errors.length) {
      row.status = 'error';
      row.errors.push(...errors);
      row.message = 'This row cannot be imported as it is.';
    }
  }

  const rows = drafts.map((d) => d.row);
  // Companies only used by rows in error are not created.
  const usedKeys = new Set(rows.filter((r) => r.status === 'import').flatMap((r) => [r.supplierKey, r.customerKey]).filter(Boolean) as string[]);
  const plannedCompanies = companies.filter((c) => usedKeys.has(c.key));
  if (ctx.dateOrder.ambiguous && !opts.dayMonthOrder) {
    const hint = ctx.dateOrder.dmy && !ctx.dateOrder.mdy ? ' Other dates in the file are written day/month/year: you can tell TradeDesk to read the file that way.' : ctx.dateOrder.mdy && !ctx.dateOrder.dmy ? ' Other dates in the file are written month/day/year: you can tell TradeDesk to read the file that way.' : '';
    planWarnings.push(`${ctx.dateOrder.ambiguous} date(s) such as 04/03/2026 could be read two ways and were left empty.${hint}`);
  }

  const skipped: Record<SkipReason, number> = { empty: 0, total: 0, repeated_header: 0, no_identity: 0, excluded: 0, already_imported: 0 };
  for (const r of rows) if (r.skipReason) skipped[r.skipReason]++;
  const importable = rows.filter((r) => r.status === 'import');
  return {
    filename: table.filename,
    sheetIndex,
    sheetName: sheet.name,
    headerRowIndex,
    headers,
    columns: columns.map((c) => ({ column: c.column, header: c.header, target: c.target })),
    options: opts,
    rows,
    companies: plannedCompanies,
    dateOrder: { ...ctx.dateOrder, chosen: opts.dayMonthOrder },
    decimalSeparators: Object.fromEntries(decimals),
    counts: {
      dataRows: rows.length,
      toImport: importable.length,
      skipped,
      errors: rows.filter((r) => r.status === 'error').length,
      rowsWithWarnings: importable.filter((r) => r.warnings.length).length,
      deals: importable.length,
      companiesToCreate: plannedCompanies.filter((c) => c.action === 'create').length,
      companiesLinked: plannedCompanies.filter((c) => c.action === 'link').length,
      possibleDuplicates: plannedCompanies.filter((c) => c.possibleDuplicates.length).length,
      contracts: importable.reduce((n, r) => n + r.contracts.length, 0),
      shipments: importable.filter((r) => r.shipment).length,
      bookings: importable.filter((r) => r.booking).length,
      containers: importable.reduce((n, r) => n + r.containers.length, 0),
      payments: importable.reduce((n, r) => n + r.payments.length, 0),
    },
    warnings: planWarnings,
  };
}
