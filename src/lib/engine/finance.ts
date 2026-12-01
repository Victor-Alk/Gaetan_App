/**
 * Deal profitability, computed by ordinary code (never by the AI).
 *  - Estimated figures come from contracts and estimated cost lines.
 *  - Confirmed figures come from invoices/payments and confirmed cost lines.
 *  - A missing cost is never shown as zero: expected-but-missing categories are listed and the
 *    result is flagged incomplete.
 *  - Amounts in another currency are converted only with a recorded rate (source and date kept);
 *    without one they are listed as "not converted".
 */
import { CostCategory as CostCategoryVocab, type CostCategory, type Label } from '../domain/enums';
import type { Cost, Deal, FxRate, Payment } from '../domain/schemas';
import type { DbIndex } from './dbIndex';
import { currentContracts } from './workflow';

export type Conversion = { from: string; to: string; rate: number; source: string; date: string | null };

/** Finds the most recent recorded rate between two currencies (direct or inverse). */
export function findRate(fx: FxRate[], from: string, to: string): Conversion | null {
  if (from === to) return { from, to, rate: 1, source: 'same currency', date: null };
  const live = fx.filter((r) => !r.archived);
  const direct = live.filter((r) => r.from_currency === from && r.to_currency === to).sort((a, b) => (b.rate_date ?? '').localeCompare(a.rate_date ?? ''))[0];
  if (direct) return { from, to, rate: direct.rate, source: direct.source, date: direct.rate_date };
  const inverse = live.filter((r) => r.from_currency === to && r.to_currency === from).sort((a, b) => (b.rate_date ?? '').localeCompare(a.rate_date ?? ''))[0];
  if (inverse) return { from, to, rate: 1 / inverse.rate, source: `${inverse.source} (inverse)`, date: inverse.rate_date };
  return null;
}

export type Converted = { value: number | null; conversion: Conversion | null };

export function convert(amount: number | null, from: string | null, to: string, fx: FxRate[]): Converted {
  if (amount === null) return { value: null, conversion: null };
  const r = findRate(fx, from ?? to, to);
  if (!r) return { value: null, conversion: null };
  return { value: amount * r.rate, conversion: r.rate === 1 ? null : r };
}

export type CostLine = { cost: Cost; inDealCurrency: number | null; conversion: Conversion | null };

export type DealFinance = {
  currency: string | null;
  quantity: number | null;
  unit: string | null;
  revenueExpected: number | null;
  revenueInvoiced: number | null;
  revenueReceived: number;
  purchaseExpected: number | null;
  purchaseInvoiced: number | null;
  purchasePaid: number;
  costLines: CostLine[];
  costsEstimated: number;
  costsConfirmed: number;
  unconvertedCosts: Cost[];
  missingCategories: CostCategory[];
  expectedGrossProfit: number | null;
  actualGrossProfit: number | null;
  actualReason: Label | null;
  profitPerUnit: number | null;
  marginPct: number | null;
  receivableOutstanding: number;
  payableOutstanding: number;
  cashCommitted: number;
  complete: boolean;
  warnings: Label[];
  conversions: Conversion[];
};

const L = (en: string, fr: string): Label => ({ en, fr });
const SEA_BUYER_PAYS = ['EXW', 'FCA', 'FAS', 'FOB'];
const SEA_SELLER_PAYS = ['CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];

/** Cost categories the Incoterms imply we pay, so their absence is flagged. */
export function expectedCategories(deal: Deal): CostCategory[] {
  const out: CostCategory[] = [];
  const buy = deal.purchase_incoterm?.toUpperCase() ?? '';
  const sell = deal.sales_incoterm?.toUpperCase() ?? '';
  if (deal.deal_type === 'intermediary') return out;
  if (SEA_SELLER_PAYS.includes(sell) && (SEA_BUYER_PAYS.includes(buy) || deal.deal_type === 'sale')) out.push('freight');
  if (['CIF', 'CIP'].includes(sell)) out.push('insurance');
  if (buy === 'EXW') out.push('inland_transport');
  return out;
}

function sum(ps: (number | null | undefined)[]): number {
  return ps.reduce<number>((s, v) => s + (v ?? 0), 0);
}

export function dealFinance(index: DbIndex, deal: Deal): DealFinance {
  const cur = deal.currency;
  const fx = index.db.fxRates;
  const warnings: Label[] = [];
  const conversions: Conversion[] = [];
  const contracts = currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived));
  const sale = contracts.find((c) => c.contract_direction === 'sale');
  const purchase = contracts.find((c) => c.contract_direction === 'purchase');
  const payments = (index.paymentsByDeal.get(deal.deal_id) ?? []).filter((p) => !p.archived && p.payment_status !== 'cancelled');
  const incoming = payments.filter((p) => p.payment_direction === 'incoming');
  const supplierPayments = payments.filter((p) => p.payment_direction === 'outgoing' && (p.counterparty_id === deal.supplier_id || !p.counterparty_id));
  const otherOutgoing = payments.filter((p) => p.payment_direction === 'outgoing' && !supplierPayments.includes(p));

  const inDeal = (amount: number | null, currency: string | null): number | null => {
    if (amount === null) return null;
    if (!cur || !currency || currency === cur) return amount;
    const c = convert(amount, currency, cur, fx);
    if (c.conversion) conversions.push(c.conversion);
    return c.value;
  };
  const sumPayments = (ps: Payment[], field: 'amount_due' | 'amount_paid') => {
    let total = 0;
    let any = false;
    for (const p of ps) {
      const v = inDeal(p[field], p.currency);
      if (v === null) {
        if (p[field] !== null) warnings.push(L(`Payment ${p.payment_reference ?? p.payment_id} in ${p.currency} has no exchange rate`, `Paiement ${p.payment_reference ?? p.payment_id} en ${p.currency} sans taux de change`));
        continue;
      }
      total += v;
      any = true;
    }
    return any ? total : null;
  };

  const isCommission = deal.deal_type === 'intermediary';
  const revenueExpected = isCommission ? sumPayments(incoming, 'amount_due') : inDeal(sale?.total_value ?? deal.sales_contract_value, sale?.currency ?? cur);
  const revenueInvoiced = incoming.length ? sumPayments(incoming, 'amount_due') : null;
  const revenueReceived = sumPayments(incoming, 'amount_paid') ?? 0;
  const purchaseExpected = isCommission ? 0 : inDeal(purchase?.total_value ?? deal.purchase_contract_value, purchase?.currency ?? cur);
  const purchaseInvoiced = isCommission ? 0 : supplierPayments.length ? sumPayments(supplierPayments, 'amount_due') : null;
  const purchasePaid = sumPayments(supplierPayments, 'amount_paid') ?? 0;

  const costs = (index.costsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived);
  const costLines: CostLine[] = costs.map((cost) => {
    if (!cur || !cost.currency || cost.currency === cur) return { cost, inDealCurrency: cost.amount, conversion: null };
    const c = convert(cost.amount, cost.currency, cur, fx);
    if (c.conversion) conversions.push(c.conversion);
    return { cost, inDealCurrency: c.value, conversion: c.conversion };
  });
  const unconvertedCosts = costLines.filter((l) => l.inDealCurrency === null && l.cost.amount !== null).map((l) => l.cost);
  for (const c of unconvertedCosts) warnings.push(L(`${CostCategoryVocab.labels[c.category].en} in ${c.currency} not converted: no ${c.currency}→${cur} rate recorded`, `${CostCategoryVocab.labels[c.category].fr} en ${c.currency} non converti : aucun taux ${c.currency}→${cur} enregistré`));
  const costsEstimated = sum(costLines.filter((l) => l.cost.figure_status === 'estimated').map((l) => l.inDealCurrency));
  const costsConfirmed = sum(costLines.filter((l) => l.cost.figure_status === 'confirmed').map((l) => l.inDealCurrency));
  const otherPaymentsCost = sumPayments(otherOutgoing, 'amount_due') ?? 0;

  const present = new Set(costs.map((c) => c.category));
  const missingCategories = expectedCategories(deal).filter((c) => !present.has(c));
  for (const m of missingCategories) warnings.push(L(`${CostCategoryVocab.labels[m].en} expected under the Incoterms but not recorded`, `${CostCategoryVocab.labels[m].fr} attendu selon les Incoterms mais non saisi`));

  const expectedGrossProfit = revenueExpected !== null && purchaseExpected !== null ? revenueExpected - purchaseExpected - costsEstimated - costsConfirmed - otherPaymentsCost : null;
  let actualGrossProfit: number | null = null;
  let actualReason: Label | null = null;
  // Recorded invoices must cover the contract (within the quantity tolerance) before an
  // "actual" profit means anything; a 20 % advance is not the purchase cost.
  const minCoverage = 1 - (deal.quantity_tolerance_pct ?? 5) / 100 - 0.01;
  const salesCoverage = revenueInvoiced !== null && revenueExpected ? revenueInvoiced / revenueExpected : null;
  const purchaseCoverage = purchaseInvoiced !== null && purchaseExpected ? purchaseInvoiced / purchaseExpected : null;
  const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)} %`);
  if (revenueInvoiced === null) actualReason = L('No customer invoice recorded yet', 'Aucune facture client enregistrée');
  else if (purchaseInvoiced === null) actualReason = L('No supplier invoice recorded yet', 'Aucune facture fournisseur enregistrée');
  else if (!isCommission && ((salesCoverage !== null && salesCoverage < minCoverage) || (purchaseCoverage !== null && purchaseCoverage < minCoverage))) {
    actualReason = L(
      `Invoices recorded do not yet cover the contracts (sales ${pct(salesCoverage)}, purchase ${pct(purchaseCoverage)})`,
      `Les factures enregistrées ne couvrent pas encore les contrats (ventes ${pct(salesCoverage)}, achats ${pct(purchaseCoverage)})`,
    );
  } else if (costLines.some((l) => l.cost.figure_status === 'estimated')) {
    actualGrossProfit = revenueInvoiced - purchaseInvoiced - costsConfirmed - otherPaymentsCost;
    actualReason = L('Some costs are still estimates; only confirmed costs are deducted', 'Certains coûts sont encore estimés ; seuls les coûts confirmés sont déduits');
  } else actualGrossProfit = revenueInvoiced - purchaseInvoiced - costsConfirmed - otherPaymentsCost;

  const quantity = deal.contracted_sales_quantity ?? deal.contracted_purchase_quantity;
  const profitPerUnit = expectedGrossProfit !== null && quantity ? expectedGrossProfit / quantity : null;
  const marginPct = expectedGrossProfit !== null && revenueExpected ? (expectedGrossProfit / revenueExpected) * 100 : null;
  const receivableOutstanding = incoming.reduce((s, p) => s + Math.max(0, (inDeal(p.amount_due, p.currency) ?? 0) - (inDeal(p.amount_paid, p.currency) ?? 0)), 0);
  const payableOutstanding = [...supplierPayments, ...otherOutgoing].reduce((s, p) => s + Math.max(0, (inDeal(p.amount_due, p.currency) ?? 0) - (inDeal(p.amount_paid, p.currency) ?? 0)), 0);
  const paidOut = sum([...supplierPayments, ...otherOutgoing].map((p) => inDeal(p.amount_paid, p.currency)));
  const cashCommitted = Math.max(0, paidOut - revenueReceived);

  return {
    currency: cur,
    quantity,
    unit: deal.quantity_unit,
    revenueExpected,
    revenueInvoiced,
    revenueReceived,
    purchaseExpected,
    purchaseInvoiced,
    purchasePaid,
    costLines,
    costsEstimated,
    costsConfirmed,
    unconvertedCosts,
    missingCategories,
    expectedGrossProfit,
    actualGrossProfit,
    actualReason,
    profitPerUnit,
    marginPct,
    receivableOutstanding,
    payableOutstanding,
    cashCommitted,
    complete: missingCategories.length === 0 && unconvertedCosts.length === 0 && revenueExpected !== null && purchaseExpected !== null,
    warnings,
    conversions: dedupeConversions(conversions),
  };
}

function dedupeConversions(cs: Conversion[]): Conversion[] {
  const m = new Map<string, Conversion>();
  for (const c of cs) m.set(`${c.from}>${c.to}@${c.date}`, c);
  return [...m.values()];
}

/**
 * Adds amounts in different currencies into a base currency using recorded rates.
 * Anything without a rate is returned separately, per currency, never dropped.
 */
export function totalInBase(items: { amount: number | null; currency: string | null }[], base: string, fx: FxRate[]): { total: number; unconverted: Map<string, number>; conversions: Conversion[] } {
  let total = 0;
  const unconverted = new Map<string, number>();
  const conversions: Conversion[] = [];
  for (const i of items) {
    if (i.amount === null) continue;
    const c = convert(i.amount, i.currency ?? base, base, fx);
    if (c.value === null) unconverted.set(i.currency ?? '?', (unconverted.get(i.currency ?? '?') ?? 0) + i.amount);
    else {
      total += c.value;
      if (c.conversion) conversions.push(c.conversion);
    }
  }
  return { total, unconverted, conversions: dedupeConversions(conversions) };
}

// ---------------------------------------------------------------------------
// Position book
// ---------------------------------------------------------------------------

export type PositionRow = {
  commodity_id: string;
  unit: string;
  boughtSigned: number;
  soldSigned: number;
  boughtPending: number;
  soldPending: number;
  /** Positive = long (bought, not yet sold). */
  openSigned: number;
  openIncludingPending: number;
  avgBuyPrice: Map<string, number>;
  avgSellPrice: Map<string, number>;
  dealIds: string[];
};

/** Bought against sold per commodity and unit, from the current version of each contract. Units are never mixed. */
export function positionBook(index: DbIndex): PositionRow[] {
  const rows = new Map<string, PositionRow & { _buyVal: Map<string, [number, number]>; _sellVal: Map<string, [number, number]> }>();
  for (const deal of index.db.deals) {
    if (deal.archived || deal.deal_type === 'intermediary' || deal.commercial_status === 'cancelled' || !deal.commodity_id) continue;
    for (const c of currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((x) => !x.archived))) {
      if (c.quantity === null) continue;
      const unit = c.quantity_unit ?? deal.quantity_unit ?? '?';
      const key = `${deal.commodity_id}|${unit}`;
      let r = rows.get(key);
      if (!r) {
        r = { commodity_id: deal.commodity_id, unit, boughtSigned: 0, soldSigned: 0, boughtPending: 0, soldPending: 0, openSigned: 0, openIncludingPending: 0, avgBuyPrice: new Map(), avgSellPrice: new Map(), dealIds: [], _buyVal: new Map(), _sellVal: new Map() };
        rows.set(key, r);
      }
      const signed = c.contract_status === 'signed';
      const buy = c.contract_direction === 'purchase';
      if (buy) signed ? (r.boughtSigned += c.quantity) : (r.boughtPending += c.quantity);
      else signed ? (r.soldSigned += c.quantity) : (r.soldPending += c.quantity);
      if (c.unit_price !== null && c.currency) {
        const m = buy ? r._buyVal : r._sellVal;
        const [q, v] = m.get(c.currency) ?? [0, 0];
        m.set(c.currency, [q + c.quantity, v + c.quantity * c.unit_price]);
      }
      if (!r.dealIds.includes(deal.deal_id)) r.dealIds.push(deal.deal_id);
    }
  }
  return [...rows.values()].map(({ _buyVal, _sellVal, ...r }) => {
    for (const [cur, [q, v]] of _buyVal) if (q) r.avgBuyPrice.set(cur, v / q);
    for (const [cur, [q, v]] of _sellVal) if (q) r.avgSellPrice.set(cur, v / q);
    r.openSigned = r.boughtSigned - r.soldSigned;
    r.openIncludingPending = r.boughtSigned + r.boughtPending - r.soldSigned - r.soldPending;
    return r;
  });
}

// ---------------------------------------------------------------------------
// Counterparty exposure
// ---------------------------------------------------------------------------

export type Exposure = { company_id: string; currency: string; receivable: number; unshippedSales: number; total: number; limit: number | null; limitCurrency: string | null; usedPct: number | null };

/** What each customer owes us plus contracted sales not yet invoiced, against its credit limit. */
export function customerExposure(index: DbIndex): Exposure[] {
  const out = new Map<string, Exposure>();
  for (const deal of index.db.deals) {
    if (deal.archived || !deal.customer_id || deal.commercial_status === 'cancelled') continue;
    const payments = (index.paymentsByDeal.get(deal.deal_id) ?? []).filter((p) => !p.archived && p.payment_direction === 'incoming' && p.payment_status !== 'cancelled');
    for (const p of payments) {
      const cur = p.currency ?? deal.currency ?? '?';
      const key = `${deal.customer_id}|${cur}`;
      const e = out.get(key) ?? { company_id: deal.customer_id, currency: cur, receivable: 0, unshippedSales: 0, total: 0, limit: null, limitCurrency: null, usedPct: null };
      e.receivable += Math.max(0, (p.amount_due ?? 0) - (p.amount_paid ?? 0));
      out.set(key, e);
    }
    const invoiced = payments.reduce((s, p) => s + (p.amount_due ?? 0), 0);
    const sale = currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived)).find((c) => c.contract_direction === 'sale');
    if (sale?.total_value && sale.currency) {
      const key = `${deal.customer_id}|${sale.currency}`;
      const e = out.get(key) ?? { company_id: deal.customer_id, currency: sale.currency, receivable: 0, unshippedSales: 0, total: 0, limit: null, limitCurrency: null, usedPct: null };
      e.unshippedSales += Math.max(0, sale.total_value - invoiced);
      out.set(key, e);
    }
  }
  return [...out.values()].map((e) => {
    const company = index.companies.get(e.company_id);
    const total = e.receivable + e.unshippedSales;
    const limit = company?.credit_limit ?? null;
    const sameCur = company?.credit_limit_currency === e.currency;
    return { ...e, total, limit, limitCurrency: company?.credit_limit_currency ?? null, usedPct: limit && sameCur ? (total / limit) * 100 : null };
  });
}
