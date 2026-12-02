/**
 * Positions by shipment month and an indicative mark-to-market, computed by ordinary code (never by
 * the AI).
 *
 * Same rules as the rest of the app:
 *  - units are never mixed in a position (one row per commodity and unit, as in positionBook);
 *  - prices are brought to a price per metric tonne (MT, kg or lb, see quotes.ts) and converted to
 *    the base currency only with a recorded exchange rate; anything that cannot be converted is
 *    listed with the reason, never valued at a guessed figure;
 *  - every line keeps what it was computed from, so the screen can explain it.
 */
import { diffDays } from '../dates';
import { INCOTERMS, type ContractDirection, type Label } from '../domain/enums';
import type { Contract, Db, Deal, FxRate, MarketPrice } from '../domain/schemas';
import type { DbIndex } from './dbIndex';
import { convert, type Conversion } from './finance';
import { pricePerTonne, priceUnitOf, type PriceUnit } from './quotes';
import { currentContracts } from './workflow';

const L = (en: string, fr: string): Label => ({ en, fr });

/** Tonnes in one unit (1 for MT, 0.001 for kg, 0.000453… for lb), from the same factors as quotes.ts. */
function tonnesPerUnit(unit: PriceUnit): number {
  return 1 / pricePerTonne({ price: 1, price_unit: unit })!;
}

type DealContract = { deal: Deal; contract: Contract };

/**
 * The current version of each contract of the deals that carry a position. Same filters as
 * positionBook (finance.ts): deal not archived, not cancelled, not an intermediary deal (we earn a
 * commission and hold no goods), with a commodity; contracts not archived, superseded or cancelled.
 */
function positionContracts(index: DbIndex, commodity_id?: string | null): DealContract[] {
  const out: DealContract[] = [];
  for (const deal of index.db.deals) {
    if (deal.archived || deal.deal_type === 'intermediary' || deal.commercial_status === 'cancelled' || !deal.commodity_id) continue;
    if (commodity_id && deal.commodity_id !== commodity_id) continue;
    for (const contract of currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived))) out.push({ deal, contract });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Positions by shipment month
// ---------------------------------------------------------------------------

export const UNSCHEDULED = 'unscheduled';

export type MonthSource = 'contract_shipment_period' | 'deal_expected_shipment' | null;

export type MonthPositionLine = {
  deal: Deal;
  contract: Contract;
  direction: ContractDirection;
  quantity: number;
  signed: boolean;
  /** Where the month was read from; null when unscheduled. */
  monthSource: MonthSource;
  date: string | null;
};

export type MonthPosition = {
  commodity_id: string;
  unit: string;
  /** 'YYYY-MM', or 'unscheduled' when neither the contract nor the deal has a shipment date. */
  month: string;
  boughtSigned: number;
  boughtPending: number;
  soldSigned: number;
  soldPending: number;
  /** Purchases, signed and pending. */
  long: number;
  /** Sales, signed and pending. */
  short: number;
  /** Positive = long. Signed contracts only. */
  netSigned: number;
  /** Positive = long. Signed and pending contracts. */
  net: number;
  lines: MonthPositionLine[];
};

/** Shipment month of a contract: its shipment period start, else the deal's expected shipment date. */
export function shipmentMonthOf(contract: Pick<Contract, 'shipment_period_start'>, deal: Pick<Deal, 'expected_shipment_date'>): { month: string; source: MonthSource; date: string | null } {
  if (contract.shipment_period_start) return { month: contract.shipment_period_start.slice(0, 7), source: 'contract_shipment_period', date: contract.shipment_period_start };
  if (deal.expected_shipment_date) return { month: deal.expected_shipment_date.slice(0, 7), source: 'deal_expected_shipment', date: deal.expected_shipment_date };
  return { month: UNSCHEDULED, source: null, date: null };
}

const monthOrder = (a: string, b: string) => (a === b ? 0 : a === UNSCHEDULED ? 1 : b === UNSCHEDULED ? -1 : a.localeCompare(b));

/**
 * Bought against sold per commodity, unit and shipment month, from the same contracts as positionBook.
 * Contracts without a quantity are left out (as in positionBook). "Signed" means contract_status
 * signed; every other live status counts as pending.
 */
export function positionsByMonth(index: DbIndex, opts: { commodity_id?: string | null } = {}): MonthPosition[] {
  const rows = new Map<string, MonthPosition>();
  for (const { deal, contract: c } of positionContracts(index, opts.commodity_id)) {
    if (c.quantity === null) continue;
    const unit = c.quantity_unit ?? deal.quantity_unit ?? '?';
    const { month, source, date } = shipmentMonthOf(c, deal);
    const key = `${deal.commodity_id}|${unit}|${month}`;
    let r = rows.get(key);
    if (!r) {
      r = { commodity_id: deal.commodity_id!, unit, month, boughtSigned: 0, boughtPending: 0, soldSigned: 0, soldPending: 0, long: 0, short: 0, netSigned: 0, net: 0, lines: [] };
      rows.set(key, r);
    }
    const signed = c.contract_status === 'signed';
    if (c.contract_direction === 'purchase') signed ? (r.boughtSigned += c.quantity) : (r.boughtPending += c.quantity);
    else signed ? (r.soldSigned += c.quantity) : (r.soldPending += c.quantity);
    r.lines.push({ deal, contract: c, direction: c.contract_direction, quantity: c.quantity, signed, monthSource: source, date });
  }
  return [...rows.values()]
    .map((r) => {
      r.long = r.boughtSigned + r.boughtPending;
      r.short = r.soldSigned + r.soldPending;
      r.netSigned = r.boughtSigned - r.soldSigned;
      r.net = r.long - r.short;
      return r;
    })
    .sort((a, b) => a.commodity_id.localeCompare(b.commodity_id) || a.unit.localeCompare(b.unit) || monthOrder(a.month, b.month));
}

// ---------------------------------------------------------------------------
// Market reference
// ---------------------------------------------------------------------------

export type MarketReference = {
  price: MarketPrice;
  /** Per metric tonne in the base currency; null when it cannot be converted (see `problem`). */
  perTonne: number | null;
  /** Per metric tonne in the price's own currency; null when the unit is unknown. */
  perTonneLocal: number | null;
  source: string;
  date: string;
  basis: string | null;
  conversion: Conversion | null;
  /** Days between the price date and `today`, when `today` is given. */
  ageDays: number | null;
  problem: 'unknown_unit' | 'no_currency' | 'no_rate' | null;
};

/**
 * The latest market price of a commodity (by price date, then by creation time), per tonne in `base`.
 * Archived prices, prices without a value or a date, and (when `today` is given) prices dated after
 * today are ignored. Null when there is no such price.
 *
 * When the latest price cannot be converted (unit not MT/kg/lb, no currency, no recorded rate), it
 * is still returned, with perTonne null and the problem stated: an older price is never used in its
 * place without saying so.
 */
export function marketReference(db: Db, commodity_id: string, opts: { base: string; fx: FxRate[]; today?: string }): MarketReference | null {
  const latest = db.marketPrices
    .filter((p) => !p.archived && p.commodity_id === commodity_id && p.price !== null && p.price_date && (!opts.today || p.price_date <= opts.today))
    .sort((a, b) => b.price_date!.localeCompare(a.price_date!) || b.created_at.localeCompare(a.created_at))[0];
  if (!latest) return null;
  const date = latest.price_date!;
  const base = { price: latest, source: latest.source, date, basis: latest.basis, ageDays: opts.today ? diffDays(date, opts.today) : null };
  const perTonneLocal = pricePerTonne(latest);
  if (perTonneLocal === null) return { ...base, perTonne: null, perTonneLocal: null, conversion: null, problem: 'unknown_unit' };
  if (!latest.currency) return { ...base, perTonne: null, perTonneLocal, conversion: null, problem: 'no_currency' };
  const c = convert(perTonneLocal, latest.currency, opts.base, opts.fx);
  if (c.value === null) return { ...base, perTonne: null, perTonneLocal, conversion: null, problem: 'no_rate' };
  return { ...base, perTonne: c.value, perTonneLocal, conversion: c.conversion, problem: null };
}

// ---------------------------------------------------------------------------
// Basis comparison
// ---------------------------------------------------------------------------

function normPlace(s: string | null | undefined): string | null {
  if (!s) return null;
  const v = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return v || null;
}

/** "FOB Abidjan" → { incoterm: 'FOB', place: 'Abidjan' }; "bord champ" → { incoterm: null, place: 'bord champ' }. */
export function parseBasis(basis: string | null | undefined): { incoterm: string | null; place: string | null } {
  if (!basis?.trim()) return { incoterm: null, place: null };
  const tokens = basis.trim().split(/[\s,/;:()-]+/).filter(Boolean);
  const i = tokens.findIndex((t) => (INCOTERMS as readonly string[]).includes(t.toUpperCase()));
  if (i < 0) return { incoterm: null, place: basis.trim() };
  const place = tokens.filter((_, j) => j !== i).join(' ');
  return { incoterm: tokens[i].toUpperCase(), place: place || null };
}

/**
 * Whether a contract's delivery basis differs from the market reference's basis.
 *  - true: known to differ (different Incoterm, a market basis without an Incoterm such as
 *    "bord champ", or different places);
 *  - false: same Incoterm and same place (one name containing the other counts as the same:
 *    "Abidjan" and "Port of Abidjan");
 *  - null: cannot tell (no Incoterm on the contract, no market basis, or a place missing on one side).
 * Places are compared as written: a UN/LOCODE ("CIABJ") and a name ("Abidjan") count as different.
 */
export function basisDiffers(contractIncoterm: string | null, contractPlace: string | null, marketBasis: string | null): boolean | null {
  const ci = contractIncoterm?.trim().toUpperCase() || null;
  if (!ci || !marketBasis?.trim()) return null;
  const m = parseBasis(marketBasis);
  if (!m.incoterm) return true;
  if (m.incoterm !== ci) return true;
  const cp = normPlace(contractPlace);
  const mp = normPlace(m.place);
  if (!cp || !mp) return null;
  const same = cp === mp || ` ${cp} `.includes(` ${mp} `) || ` ${mp} `.includes(` ${cp} `);
  return !same;
}

// ---------------------------------------------------------------------------
// Mark-to-market
// ---------------------------------------------------------------------------

export type MtmExclusionReason = 'no_quantity' | 'no_price' | 'unknown_unit' | 'no_rate' | 'no_market_reference';

export type MtmLine = {
  contract: Contract;
  deal: Deal;
  commodity_id: string;
  direction: ContractDirection;
  signed: boolean;
  quantity: number | null;
  /** Quantity unit as written on the contract (or the deal). */
  unit: string | null;
  tonnes: number | null;
  /** Contract currency (or the deal's). */
  currency: string | null;
  /** Contract price per tonne in its own currency. */
  contractPerTonne: number | null;
  /** Contract price per tonne in the base currency. */
  contractPerTonneBase: number | null;
  /** Rate used for the contract price, when it is not in the base currency. */
  conversion: Conversion | null;
  /** Market reference per tonne in the base currency. */
  marketPerTonne: number | null;
  /** Gain (positive) or loss per tonne for us: market − price for a purchase, price − market for a sale. */
  differencePerTonne: number | null;
  /** differencePerTonne × tonnes, in the base currency; null when excluded. */
  mtm: number | null;
  excluded: { reason: MtmExclusionReason; text: Label } | null;
  /** "CFR Ho Chi Minh City" — the contract's Incoterm and place (or the deal's for that direction). */
  contractBasis: string | null;
  marketBasis: string | null;
  /** See basisDiffers(): true when the contract and the market reference are on different bases. */
  basisDiffers: boolean | null;
};

export type MtmTotal = {
  commodity_id: string;
  /** The market price used for every line of this commodity (source, date, basis inside). */
  reference: MarketReference | null;
  /** Sum over signed contracts that could be valued; null when none could. */
  signed: number | null;
  /** Sum over signed and pending contracts that could be valued; null when none could. */
  includingPending: number | null;
  purchases: number | null;
  sales: number | null;
  valuedLines: number;
  excludedLines: number;
  /** False when some contract of this commodity could not be valued. */
  complete: boolean;
  /** Some valued line is on a different basis from the market reference. */
  basisDiffers: boolean;
  /** Some valued line's basis could not be compared. */
  basisUnknown: boolean;
};

export type MarkToMarket = {
  base: string;
  today: string;
  lines: MtmLine[];
  totals: MtmTotal[];
  notes: Label[];
};

const CLOSED_STAGES = new Set(['completed', 'cancelled']);

/**
 * Which deals still carry open contracts for the mark-to-market:
 *  - the positionBook filters (not archived, not cancelled, not intermediary, with a commodity);
 *  - and not finished: CommercialStatus has no "completed" value, so completion is read from the
 *    execution stage that TradeDesk derives and stores on the deal (execution_status 'completed' or
 *    'cancelled'), or a manual stage_override to either. Completed deals are normally archived too.
 * 'disputed' deals stay open: their contracts still carry price risk. A contract stays open until its
 * deal is finished: delivery is not tracked per contract, so a shipped but unpaid back-to-back deal
 * still shows both legs, whose market effects offset and leave the locked-in margin.
 */
function isOpenForMtm(deal: Deal): boolean {
  if (deal.execution_status && CLOSED_STAGES.has(deal.execution_status)) return false;
  if (deal.stage_override && CLOSED_STAGES.has(deal.stage_override)) return false;
  return true;
}

/**
 * INDICATIVE mark-to-market of open contracts against the latest market reference of their commodity.
 *   purchase: (market − contract price) × tonnes        sale: (contract price − market) × tonnes
 * all per tonne in `base`. A positive figure is a gain for us.
 *
 * This is not a valuation: incoterm and basis differences between the market reference and the
 * contract (e.g. a CFR Ho Chi Minh City sale against an FOB Abidjan market price, which leaves out
 * freight) are NOT adjusted, nor are quality, timing or financing. Each line says whether its basis
 * differs (`basisDiffers`), and the totals say so too, for the screen to show.
 *
 * Lines that cannot be valued are kept with the reason: no quantity, no price, a unit that is not
 * MT/kg/lb, no recorded exchange rate (for the contract or the market price), or no market reference.
 */
export function markToMarket(index: DbIndex, opts: { base: string; fx: FxRate[]; today: string; commodity_id?: string | null }): MarkToMarket {
  const { base, fx, today } = opts;
  const refs = new Map<string, MarketReference | null>();
  const refOf = (commodity: string) => {
    if (!refs.has(commodity)) refs.set(commodity, marketReference(index.db, commodity, { base, fx, today }));
    return refs.get(commodity)!;
  };
  const lines: MtmLine[] = [];

  for (const { deal, contract: c } of positionContracts(index, opts.commodity_id)) {
    if (!isOpenForMtm(deal)) continue;
    const commodity = deal.commodity_id!;
    const ref = refOf(commodity);
    const purchase = c.contract_direction === 'purchase';
    const unitRaw = c.quantity_unit ?? deal.quantity_unit;
    const unit = priceUnitOf(unitRaw);
    const currency = c.currency ?? deal.currency;
    const incoterm = c.incoterm ?? (purchase ? deal.purchase_incoterm : deal.sales_incoterm);
    const place = c.incoterm_named_place ?? (purchase ? deal.purchase_named_place : deal.sales_named_place);
    const line: MtmLine = {
      contract: c,
      deal,
      commodity_id: commodity,
      direction: c.contract_direction,
      signed: c.contract_status === 'signed',
      quantity: c.quantity,
      unit: unitRaw,
      tonnes: c.quantity !== null && unit ? c.quantity * tonnesPerUnit(unit) : null,
      currency,
      contractPerTonne: c.unit_price !== null && unit ? pricePerTonne({ price: c.unit_price, price_unit: unit }) : null,
      contractPerTonneBase: null,
      conversion: null,
      marketPerTonne: ref?.perTonne ?? null,
      differencePerTonne: null,
      mtm: null,
      excluded: null,
      contractBasis: [incoterm, place].filter(Boolean).join(' ') || null,
      marketBasis: ref?.basis ?? null,
      basisDiffers: ref ? basisDiffers(incoterm, place, ref.basis) : null,
    };
    if (line.contractPerTonne !== null && currency) {
      const conv = convert(line.contractPerTonne, currency, base, fx);
      line.contractPerTonneBase = conv.value;
      line.conversion = conv.conversion;
    }

    const exclude = (reason: MtmExclusionReason, text: Label) => (line.excluded = { reason, text });
    if (c.quantity === null) exclude('no_quantity', L('No quantity on the contract', 'Pas de quantité au contrat'));
    else if (c.unit_price === null) exclude('no_price', L('No unit price on the contract', 'Pas de prix unitaire au contrat'));
    else if (!unit) exclude('unknown_unit', L(`Quantity unit "${unitRaw ?? '—'}" cannot be converted to tonnes`, `Unité de quantité « ${unitRaw ?? '—'} » non convertible en tonnes`));
    else if (!currency) exclude('no_rate', L('Contract currency not recorded', 'Devise du contrat non renseignée'));
    else if (line.contractPerTonneBase === null) exclude('no_rate', L(`No ${currency}→${base} exchange rate recorded`, `Aucun taux ${currency}→${base} enregistré`));
    else if (!ref) exclude('no_market_reference', L('No market price recorded for this commodity', 'Aucun prix de marché enregistré pour ce produit'));
    else if (ref.problem === 'unknown_unit') exclude('no_market_reference', L(`Latest market price (${ref.date}) is per "${ref.price.price_unit ?? '—'}", which cannot be converted to tonnes`, `Le dernier prix de marché (${ref.date}) est exprimé par « ${ref.price.price_unit ?? '—'} », non convertible en tonnes`));
    else if (ref.problem === 'no_currency') exclude('no_market_reference', L(`Latest market price (${ref.date}) has no currency`, `Le dernier prix de marché (${ref.date}) n'a pas de devise`));
    else if (ref.problem === 'no_rate') exclude('no_rate', L(`No ${ref.price.currency}→${base} rate recorded for the market price of ${ref.date}`, `Aucun taux ${ref.price.currency}→${base} enregistré pour le prix de marché du ${ref.date}`));
    else {
      const market = ref.perTonne!;
      const contractPrice = line.contractPerTonneBase!;
      line.differencePerTonne = purchase ? market - contractPrice : contractPrice - market;
      line.mtm = line.differencePerTonne * line.tonnes!;
    }
    lines.push(line);
  }

  lines.sort((a, b) => a.commodity_id.localeCompare(b.commodity_id) || a.deal.deal_reference.localeCompare(b.deal.deal_reference) || a.direction.localeCompare(b.direction));

  const byCommodity = new Map<string, MtmLine[]>();
  for (const l of lines) byCommodity.set(l.commodity_id, [...(byCommodity.get(l.commodity_id) ?? []), l]);
  const sumOf = (ls: MtmLine[]) => (ls.length ? ls.reduce((s, l) => s + l.mtm!, 0) : null);
  const totals: MtmTotal[] = [...byCommodity.entries()].map(([commodity_id, ls]) => {
    const valued = ls.filter((l) => l.mtm !== null);
    return {
      commodity_id,
      reference: refOf(commodity_id),
      signed: sumOf(valued.filter((l) => l.signed)),
      includingPending: sumOf(valued),
      purchases: sumOf(valued.filter((l) => l.direction === 'purchase')),
      sales: sumOf(valued.filter((l) => l.direction === 'sale')),
      valuedLines: valued.length,
      excludedLines: ls.length - valued.length,
      complete: valued.length === ls.length,
      basisDiffers: valued.some((l) => l.basisDiffers === true),
      basisUnknown: valued.some((l) => l.basisDiffers === null),
    };
  });

  const notes: Label[] = [
    L(
      `Indicative only: each contract is compared with the latest market price of its commodity, per tonne in ${base}. Differences of Incoterm or place between the contract and the market reference (freight, insurance, local costs), quality and timing are not adjusted.`,
      `Indicatif seulement : chaque contrat est comparé au dernier prix de marché de son produit, par tonne en ${base}. Les écarts d'Incoterm ou de lieu entre le contrat et la référence de marché (fret, assurance, frais locaux), de qualité et de calendrier ne sont pas corrigés.`,
    ),
    L('Purchase: (market − contract price) × quantity. Sale: (contract price − market) × quantity. A positive figure is a gain.', 'Achat : (marché − prix du contrat) × quantité. Vente : (prix du contrat − marché) × quantité. Un chiffre positif est un gain.'),
  ];
  if (totals.some((t) => t.basisDiffers)) notes.push(L('Some contracts are on a different basis from the market reference: their figures include that difference.', 'Certains contrats sont sur une autre base que la référence de marché : leurs chiffres incluent cet écart.'));

  return { base, today, lines, totals, notes };
}
