/**
 * Counterparty analytics: supplier, customer and freight-forwarder performance, computed from
 * recorded dates only.
 *
 *  - Every metric carries its formula (shown as a tooltip) and its sample size n.
 *  - n = 0 gives value null, shown as "not enough data". Nothing is estimated or filled in.
 *  - No composite or arbitrary scores: each figure is a plain average, count or percentage.
 *  - Amounts are kept per currency; nothing is added across currencies.
 */
import { businessDaysBetween, diffDays } from '../dates';
import { DocumentType as DocumentTypeVocab, SHIPPING_DOCUMENT_TYPES, label, type DocumentType, type Label } from '../domain/enums';
import type { Booking, Company, Contract, Deal, Payment, Shipment, Task, TradeDocument } from '../domain/schemas';
import { workCalendar, type AppSettings } from '../settings';
import { hasDeparted, isLoaded, isUsable, shipmentChecklists, type ChecklistItemStatus } from './checklist';
import type { DbIndex } from './dbIndex';
import { taskText } from './developments';
import { customerExposure, type Exposure } from './finance';
import { effectiveDue, isOpen, isOverdue, outstanding } from './reminders';
import { currentContracts, etaSlipDays, type DealView } from './workflow';

const L = (en: string, fr: string): Label => ({ en, fr });

// ---------------------------------------------------------------------------- metrics

export type MetricUnit = 'days' | 'working_days' | 'pct';

export type MetricSample = { value: number; ref: string; dealId: string | null; from: string | null; to: string | null };

export type Metric = {
  key: string;
  label: Label;
  formula: Label;
  unit: MetricUnit;
  /** Average (or percentage); null when n = 0. */
  value: number | null;
  n: number;
  /** What one observation is: "shipments", "bookings", "documents"… */
  nUnit: Label;
  min: number | null;
  max: number | null;
  samples: MetricSample[];
};

function metric(key: string, label: Label, formula: Label, unit: MetricUnit, nUnit: Label, samples: MetricSample[]): Metric {
  const n = samples.length;
  const values = samples.map((s) => s.value);
  return {
    key,
    label,
    formula,
    unit,
    value: n ? values.reduce((a, b) => a + b, 0) / n : null,
    n,
    nUnit,
    min: n ? Math.min(...values) : null,
    max: n ? Math.max(...values) : null,
    samples,
  };
}

function pctMetric(key: string, label: Label, formula: Label, nUnit: Label, samples: MetricSample[]): Metric {
  const m = metric(key, label, formula, 'pct', nUnit, samples);
  // samples hold 1 (yes) or 0 (no): the mean × 100 is the percentage
  return { ...m, value: m.value === null ? null : m.value * 100, min: null, max: null };
}

const N_SHIPMENTS = L('shipments', 'expéditions');
const N_DOCUMENTS = L('documents', 'documents');
const N_PAYMENTS = L('payments', 'paiements');
const N_BOOKINGS = L('bookings', 'réservations');

// ---------------------------------------------------------------------------- relations

export type DealRole = 'supplier' | 'customer' | 'intermediary' | 'forwarder' | 'service';

export const DEAL_ROLE_LABELS: Record<DealRole, Label> = {
  supplier: L('Supplier', 'Fournisseur'),
  customer: L('Customer', 'Client'),
  intermediary: L('Intermediary', 'Intermédiaire'),
  forwarder: L('Freight forwarder', 'Transitaire'),
  service: L('Service provider', 'Prestataire'),
};

export type CompanyDeal = { deal: Deal; view: DealView | null; roles: DealRole[]; active: boolean };

/** Open = not archived, not cancelled and not yet completed. */
export function isActiveDeal(deal: Deal, view: DealView | null | undefined): boolean {
  if (deal.archived || deal.commercial_status === 'cancelled') return false;
  return view ? view.stage !== 'completed' && view.stage !== 'cancelled' : true;
}

function liveBookings(index: DbIndex, dealId: string): Booking[] {
  return (index.bookingsByDeal.get(dealId) ?? []).filter((b) => !b.archived);
}

export function dealRolesOf(index: DbIndex, deal: Deal, companyId: string): DealRole[] {
  const roles: DealRole[] = [];
  if (deal.supplier_id === companyId) roles.push('supplier');
  if (deal.customer_id === companyId) roles.push('customer');
  if (deal.intermediary_id === companyId) roles.push('intermediary');
  if (liveBookings(index, deal.deal_id).some((b) => b.freight_forwarder_id === companyId)) roles.push('forwarder');
  if (!roles.length) {
    const costs = (index.costsByDeal.get(deal.deal_id) ?? []).some((c) => !c.archived && c.counterparty_id === companyId);
    const pays = (index.paymentsByDeal.get(deal.deal_id) ?? []).some((p) => !p.archived && p.counterparty_id === companyId);
    if (costs || pays) roles.push('service');
  }
  return roles;
}

export function companyDeals(index: DbIndex, views: DealView[], companyId: string): CompanyDeal[] {
  const byDeal = new Map(views.map((v) => [v.deal.deal_id, v]));
  const out: CompanyDeal[] = [];
  for (const deal of index.db.deals) {
    const roles = dealRolesOf(index, deal, companyId);
    if (!roles.length) continue;
    const view = byDeal.get(deal.deal_id) ?? null;
    out.push({ deal, view, roles, active: isActiveDeal(deal, view) });
  }
  return out.sort((a, b) => b.deal.deal_reference.localeCompare(a.deal.deal_reference));
}

/** Payments made to or by the company (named counterparty, or the deal's customer/supplier when none is named). */
export function companyPayments(index: DbIndex, companyId: string): Payment[] {
  return index.db.payments.filter((p) => {
    if (p.archived || p.payment_status === 'cancelled') return false;
    if (p.counterparty_id) return p.counterparty_id === companyId;
    const deal = p.deal_id ? index.deals.get(p.deal_id) : undefined;
    if (!deal) return false;
    return p.payment_direction === 'incoming' ? deal.customer_id === companyId : deal.supplier_id === companyId;
  });
}

function currencyOf(index: DbIndex, p: Payment): string {
  return p.currency ?? (p.deal_id ? index.deals.get(p.deal_id)?.currency : null) ?? '?';
}

function addTo(m: Map<string, number>, k: string, v: number) {
  m.set(k, (m.get(k) ?? 0) + v);
}

/** Outstanding amounts per currency, never added across currencies. */
export function outstandingByCurrency(index: DbIndex, payments: Payment[], direction: 'incoming' | 'outgoing'): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of payments) {
    if (p.payment_direction !== direction || p.payment_status === 'paid') continue;
    const o = outstanding(p);
    if (o > 0) addTo(m, currencyOf(index, p), o);
  }
  return m;
}

export function paidByCurrency(index: DbIndex, payments: Payment[], direction: 'incoming' | 'outgoing'): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of payments) if (p.payment_direction === direction && p.amount_paid) addTo(m, currencyOf(index, p), p.amount_paid);
  return m;
}

export function companyOpenTasks(index: DbIndex, companyId: string): Task[] {
  return index.db.tasks.filter((t) => isOpen(t) && t.related_company_id === companyId);
}

export type CompanySummary = {
  company: Company;
  activeDeals: number;
  totalDeals: number;
  openTasks: number;
  overdueTasks: number;
  receivable: Map<string, number>;
  payable: Map<string, number>;
};

/** One line per company for the list screen. */
export function companySummaries(index: DbIndex, views: DealView[], today: string): Map<string, CompanySummary> {
  const out = new Map<string, CompanySummary>();
  for (const c of index.db.companies) out.set(c.company_id, { company: c, activeDeals: 0, totalDeals: 0, openTasks: 0, overdueTasks: 0, receivable: new Map(), payable: new Map() });
  const byDeal = new Map(views.map((v) => [v.deal.deal_id, v]));
  for (const deal of index.db.deals) {
    const ids = new Set<string>();
    for (const id of [deal.supplier_id, deal.customer_id, deal.intermediary_id]) if (id) ids.add(id);
    for (const b of liveBookings(index, deal.deal_id)) if (b.freight_forwarder_id) ids.add(b.freight_forwarder_id);
    const active = isActiveDeal(deal, byDeal.get(deal.deal_id));
    for (const id of ids) {
      const s = out.get(id);
      if (!s) continue;
      s.totalDeals++;
      if (active) s.activeDeals++;
    }
  }
  for (const t of index.db.tasks) {
    if (!t.related_company_id || !isOpen(t)) continue;
    const s = out.get(t.related_company_id);
    if (!s) continue;
    s.openTasks++;
    if (isOverdue(t, today)) s.overdueTasks++;
  }
  for (const c of index.db.companies) {
    const s = out.get(c.company_id)!;
    const pays = companyPayments(index, c.company_id);
    s.receivable = outstandingByCurrency(index, pays, 'incoming');
    s.payable = outstandingByCurrency(index, pays, 'outgoing');
  }
  return out;
}

// ---------------------------------------------------------------------------- volumes and prices

export type PriceStat = { currency: string; avg: number; min: number; max: number; n: number };

export type VolumeRow = {
  commodityId: string | null;
  /** Commodity text from the contract when the deal has no catalogue commodity. */
  commodityText: string | null;
  unit: string;
  quantity: number;
  contracts: number;
  /** Quantity-weighted average price per currency. */
  prices: PriceStat[];
  firstDate: string | null;
  lastDate: string | null;
};

/**
 * Contracted volumes and prices with a counterparty, by commodity and unit, from the current
 * version of each contract. Brokerage (intermediary) deals are left out: no goods are bought or sold.
 */
export function contractVolumes(index: DbIndex, companyId: string, direction: 'purchase' | 'sale'): VolumeRow[] {
  const rows = new Map<string, VolumeRow & { _p: Map<string, { q: number; v: number; min: number; max: number; n: number }> }>();
  for (const deal of index.db.deals) {
    if (deal.commercial_status === 'cancelled' || deal.deal_type === 'intermediary') continue;
    const contracts = currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived));
    for (const c of contracts) {
      if (c.contract_direction !== direction) continue;
      const party = direction === 'purchase' ? (c.supplier_id ?? deal.supplier_id) : (c.customer_id ?? deal.customer_id);
      if (party !== companyId || c.quantity === null) continue;
      const unit = c.quantity_unit ?? deal.quantity_unit ?? '?';
      const key = `${deal.commodity_id ?? c.commodity ?? '?'}|${unit}`;
      let r = rows.get(key);
      if (!r) {
        r = { commodityId: deal.commodity_id, commodityText: deal.commodity_id ? null : c.commodity, unit, quantity: 0, contracts: 0, prices: [], firstDate: null, lastDate: null, _p: new Map() };
        rows.set(key, r);
      }
      r.quantity += c.quantity;
      r.contracts++;
      const d = c.contract_date ?? deal.agreement_date ?? deal.creation_date;
      if (d) {
        if (!r.firstDate || d < r.firstDate) r.firstDate = d;
        if (!r.lastDate || d > r.lastDate) r.lastDate = d;
      }
      if (c.unit_price !== null && c.currency) {
        const p = r._p.get(c.currency) ?? { q: 0, v: 0, min: Infinity, max: -Infinity, n: 0 };
        p.q += c.quantity;
        p.v += c.quantity * c.unit_price;
        p.min = Math.min(p.min, c.unit_price);
        p.max = Math.max(p.max, c.unit_price);
        p.n++;
        r._p.set(c.currency, p);
      }
    }
  }
  return [...rows.values()].map(({ _p, ...r }) => ({
    ...r,
    prices: [..._p.entries()].filter(([, p]) => p.q > 0).map(([currency, p]) => ({ currency, avg: p.v / p.q, min: p.min, max: p.max, n: p.n })),
  }));
}

/** Contract value per currency (current versions, priced contracts only). */
export function contractedValue(index: DbIndex, companyId: string, direction: 'purchase' | 'sale'): { byCurrency: Map<string, number>; contracts: number; withoutValue: number } {
  const byCurrency = new Map<string, number>();
  let contracts = 0;
  let withoutValue = 0;
  for (const deal of index.db.deals) {
    if (deal.commercial_status === 'cancelled' || deal.deal_type === 'intermediary') continue;
    for (const c of currentContracts((index.contractsByDeal.get(deal.deal_id) ?? []).filter((x) => !x.archived))) {
      if (c.contract_direction !== direction) continue;
      const party = direction === 'purchase' ? (c.supplier_id ?? deal.supplier_id) : (c.customer_id ?? deal.customer_id);
      if (party !== companyId) continue;
      contracts++;
      if (c.total_value === null || !c.currency) withoutValue++;
      else addTo(byCurrency, c.currency, c.total_value);
    }
  }
  return { byCurrency, contracts, withoutValue };
}

export function companyContracts(index: DbIndex, companyId: string): Contract[] {
  return index.db.contracts
    .filter((c) => !c.archived && (c.supplier_id === companyId || c.customer_id === companyId || (c.deal_id && dealPartyMatch(index, c, companyId))))
    .sort((a, b) => (b.contract_date ?? '').localeCompare(a.contract_date ?? ''));
}

function dealPartyMatch(index: DbIndex, c: Contract, companyId: string): boolean {
  const deal = c.deal_id ? index.deals.get(c.deal_id) : undefined;
  if (!deal) return false;
  if (c.contract_direction === 'purchase') return !c.supplier_id && deal.supplier_id === companyId;
  return !c.customer_id && deal.customer_id === companyId;
}

// ---------------------------------------------------------------------------- supplier

export type Issue = { kind: 'loading_overdue' | 'corrections_pending' | 'drafts_missing' | 'task_overdue'; label: Label; dealId: string | null; date: string | null };

export type SupplierAnalytics = {
  shipments: number;
  loadingDelay: Metric;
  onTime: Metric;
  draftDocs: Metric;
  corrections: Metric;
  issues: Issue[];
  purchases: VolumeRow[];
};

function supplierShipments(index: DbIndex, companyId: string): Shipment[] {
  return index.db.shipments.filter((s) => {
    if (s.archived) return false;
    const deal = s.deal_id ? index.deals.get(s.deal_id) : undefined;
    if (deal?.commercial_status === 'cancelled') return false;
    return (s.supplier_id ?? deal?.supplier_id) === companyId;
  });
}

function shipmentDocs(index: DbIndex, s: Shipment): TradeDocument[] {
  const docs = (s.deal_id ? (index.documentsByDeal.get(s.deal_id) ?? []) : []).filter(isUsable);
  const single = s.deal_id ? (index.shipmentsByDeal.get(s.deal_id) ?? []).filter((x) => !x.archived).length === 1 : false;
  return docs.filter((d) => d.shipment_id === s.shipment_id || (!d.shipment_id && single));
}

const SHIPPING = new Set<DocumentType>(SHIPPING_DOCUMENT_TYPES);
const refOf = (index: DbIndex, s: Shipment) => s.shipment_reference ?? (s.deal_id ? index.deals.get(s.deal_id)?.deal_reference : null) ?? s.shipment_id;

/** The corrected version received after a correction request, if any. */
function correctedVersion(docs: TradeDocument[], d: TradeDocument): TradeDocument | null {
  const after = d.corrections_requested_date;
  if (!after) return null;
  const candidates = docs.filter(
    (x) => x.document_id !== d.document_id && x.received_date && x.received_date >= after && (x.supersedes_document_id === d.document_id || (x.document_type === d.document_type && x.document_version > d.document_version)),
  );
  return candidates.sort((a, b) => (a.received_date ?? '').localeCompare(b.received_date ?? ''))[0] ?? null;
}

export function supplierAnalytics(index: DbIndex, companyId: string, today: string, settings: AppSettings): SupplierAnalytics {
  const shipments = supplierShipments(index, companyId);
  const loading: MetricSample[] = [];
  const onTime: MetricSample[] = [];
  const drafts: MetricSample[] = [];
  const corrections: MetricSample[] = [];
  const issues: Issue[] = [];

  for (const s of shipments) {
    const ref = refOf(index, s);
    if (s.expected_loading_date && s.actual_loading_date) {
      loading.push({ value: diffDays(s.expected_loading_date, s.actual_loading_date), ref, dealId: s.deal_id, from: s.expected_loading_date, to: s.actual_loading_date });
      onTime.push({ value: s.actual_loading_date <= s.expected_loading_date ? 1 : 0, ref, dealId: s.deal_id, from: s.expected_loading_date, to: s.actual_loading_date });
    }
    if (!isLoaded(s) && s.expected_loading_date && s.expected_loading_date < today) {
      issues.push({ kind: 'loading_overdue', label: L(`${ref}: loading expected ${s.expected_loading_date} not confirmed`, `${ref} : chargement prévu le ${s.expected_loading_date} non confirmé`), dealId: s.deal_id, date: s.expected_loading_date });
    }
    const docs = shipmentDocs(index, s);
    const draftDates = docs.filter((d) => d.document_stage === 'draft' && SHIPPING.has(d.document_type) && d.received_date).map((d) => d.received_date!);
    if (s.actual_departure && draftDates.length) {
      const first = draftDates.sort()[0];
      drafts.push({ value: diffDays(s.actual_departure, first), ref, dealId: s.deal_id, from: s.actual_departure, to: first });
    }
    for (const d of docs.filter((x) => x.corrections_requested_date)) {
      const fixed = correctedVersion(docs, d);
      if (fixed) corrections.push({ value: diffDays(d.corrections_requested_date!, fixed.received_date!), ref: `${ref} · ${label(DocumentTypeVocab, d.document_type, 'en')}`, dealId: s.deal_id, from: d.corrections_requested_date, to: fixed.received_date });
      else if (d.document_status === 'corrections_requested')
        issues.push({ kind: 'corrections_pending', label: L(`${ref}: corrected ${label(DocumentTypeVocab, d.document_type, 'en').toLowerCase()} awaited since ${d.corrections_requested_date}`, `${ref} : ${label(DocumentTypeVocab, d.document_type, 'fr').toLowerCase()} corrigé(e) attendu(e) depuis le ${d.corrections_requested_date}`), dealId: s.deal_id, date: d.corrections_requested_date });
    }
  }
  // Draft documents still missing on shipments that have sailed.
  const dealIds = new Set(shipments.map((s) => s.deal_id).filter((x): x is string => !!x));
  for (const dealId of dealIds) {
    for (const cl of shipmentChecklists(index, dealId)) {
      if (!cl.shipment || !shipments.includes(cl.shipment) || !hasDeparted(cl.shipment)) continue;
      const missing = cl.items.filter((i) => i.status === 'missing').length;
      if (missing) issues.push({ kind: 'drafts_missing', label: L(`${refOf(index, cl.shipment)}: ${missing} draft document(s) not received since departure`, `${refOf(index, cl.shipment)} : ${missing} document(s) provisoire(s) non reçu(s) depuis le départ`), dealId, date: cl.shipment.actual_departure });
    }
  }
  for (const t of companyOpenTasks(index, companyId).filter((x) => isOverdue(x, today))) {
    const text = taskText(t, index, settings);
    issues.push({ kind: 'task_overdue', label: L(`Overdue follow-up: ${text.en}`, `Relance en retard : ${text.fr}`), dealId: t.deal_id, date: t.due_date });
  }

  return {
    shipments: shipments.length,
    loadingDelay: metric(
      'loading_delay',
      L('Average loading delay', 'Retard moyen au chargement'),
      L('Average of (actual loading date − expected loading date as recorded), in calendar days, over shipments with both dates. Positive = loaded late, negative = early.', 'Moyenne de (date de chargement réelle − date de chargement prévue enregistrée), en jours calendaires, sur les expéditions ayant les deux dates. Positif = en retard, négatif = en avance.'),
      'days',
      N_SHIPMENTS,
      loading,
    ),
    onTime: pctMetric(
      'loading_on_time',
      L('Shipments loaded on time', 'Expéditions chargées à temps'),
      L('Share of shipments whose actual loading date is on or before the expected loading date, over shipments with both dates.', 'Part des expéditions dont la date de chargement réelle est au plus tard la date prévue, sur les expéditions ayant les deux dates.'),
      N_SHIPMENTS,
      onTime,
    ),
    draftDocs: metric(
      'draft_documents',
      L('Average time to provide draft documents', 'Délai moyen de remise des documents provisoires'),
      L('Average of (date the first draft shipping document was received − actual departure date), in calendar days, over departed shipments with at least one draft received.', "Moyenne de (date de réception du premier document provisoire − date de départ réelle), en jours calendaires, sur les expéditions parties ayant au moins un document provisoire reçu."),
      'days',
      N_SHIPMENTS,
      drafts,
    ),
    corrections: metric(
      'document_corrections',
      L('Average time to correct documents', 'Délai moyen de correction des documents'),
      L('Average of (date the corrected version was received − date corrections were requested), in calendar days, over documents for which a corrected version has been received.', 'Moyenne de (date de réception de la version corrigée − date de la demande de correction), en jours calendaires, sur les documents dont la version corrigée a été reçue.'),
      'days',
      N_DOCUMENTS,
      corrections,
    ),
    issues: issues.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')),
    purchases: contractVolumes(index, companyId, 'purchase'),
  };
}

// ---------------------------------------------------------------------------- customer

export type CustomerAnalytics = {
  sales: VolumeRow[];
  contracted: { byCurrency: Map<string, number>; contracts: number; withoutValue: number };
  received: Map<string, number>;
  receivable: Map<string, number>;
  approval: Metric;
  approvalShipments: number;
  paymentDelay: Metric;
  exposure: Exposure[];
};

export function customerAnalytics(index: DbIndex, companyId: string): CustomerAnalytics {
  const payments = companyPayments(index, companyId);
  const approvals: MetricSample[] = [];
  const shipmentsSeen = new Set<string>();
  for (const deal of index.db.deals) {
    if (deal.customer_id !== companyId || deal.deal_type === 'purchase' || deal.deal_type === 'intermediary') continue;
    for (const d of (index.documentsByDeal.get(deal.deal_id) ?? []).filter(isUsable)) {
      if (!d.sent_to_customer_date || !d.customer_approval_date) continue;
      approvals.push({ value: diffDays(d.sent_to_customer_date, d.customer_approval_date), ref: `${deal.deal_reference} · ${label(DocumentTypeVocab, d.document_type, 'en')}`, dealId: deal.deal_id, from: d.sent_to_customer_date, to: d.customer_approval_date });
      shipmentsSeen.add(d.shipment_id ?? deal.deal_id);
    }
  }
  const delays: MetricSample[] = [];
  for (const p of payments) {
    if (p.payment_direction !== 'incoming' || !p.due_date || !p.payment_date) continue;
    const ref = p.payment_reference ?? (p.deal_id ? index.deals.get(p.deal_id)?.deal_reference : null) ?? p.payment_id;
    delays.push({ value: diffDays(p.due_date, p.payment_date), ref, dealId: p.deal_id, from: p.due_date, to: p.payment_date });
  }
  return {
    sales: contractVolumes(index, companyId, 'sale'),
    contracted: contractedValue(index, companyId, 'sale'),
    received: paidByCurrency(index, payments, 'incoming'),
    receivable: outstandingByCurrency(index, payments, 'incoming'),
    approval: metric(
      'document_approval',
      L('Average document approval time', "Délai moyen d'approbation des documents"),
      L('Average of (customer approval date − date sent to the customer), in calendar days, over draft documents with both dates.', "Moyenne de (date d'approbation par le client − date d'envoi au client), en jours calendaires, sur les documents provisoires ayant les deux dates."),
      'days',
      N_DOCUMENTS,
      approvals,
    ),
    approvalShipments: shipmentsSeen.size,
    paymentDelay: metric(
      'payment_delay',
      L('Average payment delay', 'Retard moyen de paiement'),
      L('Average of (payment date − due date), in calendar days, over payments received from this customer with both dates. Positive = paid late.', "Moyenne de (date de paiement − date d'échéance), en jours calendaires, sur les paiements reçus de ce client ayant les deux dates. Positif = payé en retard."),
      'days',
      N_PAYMENTS,
      delays,
    ),
    exposure: customerExposure(index).filter((e) => e.company_id === companyId),
  };
}

// ---------------------------------------------------------------------------- freight forwarder

export type FreightStat = { containerType: string; currency: string; avgPerContainer: number; min: number; max: number; n: number; containers: number };

export type DelayedShipment = { shipment: Shipment; booking: Booking | null; departureDelay: number | null; etaSlip: number | null };

export type ForwarderAnalytics = {
  bookings: number;
  confirmation: Metric;
  amended: number;
  cancelled: number;
  replaced: number;
  freight: FreightStat[];
  ongoing: Shipment[];
  delayed: DelayedShipment[];
};

export function forwarderBookings(index: DbIndex, companyId: string): Booking[] {
  return index.db.bookings.filter((b) => !b.archived && b.freight_forwarder_id === companyId);
}

export function forwarderAnalytics(index: DbIndex, companyId: string, settings: AppSettings): ForwarderAnalytics {
  const cal = workCalendar(settings);
  const bookings = forwarderBookings(index, companyId);
  const samples: MetricSample[] = [];
  const freight = new Map<string, { values: number[]; containers: number }>();
  for (const b of bookings) {
    const ref = b.booking_reference ?? (b.deal_id ? index.deals.get(b.deal_id)?.deal_reference : null) ?? b.booking_id;
    if (b.request_date && b.confirmation_date) samples.push({ value: businessDaysBetween(b.request_date, b.confirmation_date, cal), ref, dealId: b.deal_id, from: b.request_date, to: b.confirmation_date });
    if (b.freight_cost !== null && b.number_of_containers && b.number_of_containers > 0 && b.currency && b.booking_status !== 'cancelled') {
      const key = `${b.container_type ?? ''}|${b.currency}`;
      const f = freight.get(key) ?? { values: [], containers: 0 };
      f.values.push(b.freight_cost / b.number_of_containers);
      f.containers += b.number_of_containers;
      freight.set(key, f);
    }
  }
  const ids = new Set(bookings.map((b) => b.booking_id));
  const bookingOf = new Map<string, Booking>();
  for (const b of bookings) if (b.shipment_id) bookingOf.set(b.shipment_id, b);
  const linked = index.db.shipments.filter((s) => !s.archived && (bookingOf.has(s.shipment_id) || (s.booking_id && ids.has(s.booking_id))));
  for (const s of linked) if (!bookingOf.has(s.shipment_id) && s.booking_id) bookingOf.set(s.shipment_id, index.bookings.get(s.booking_id)!);
  const arrived = (s: Shipment) => !!s.actual_arrival || s.shipment_status === 'arrived' || s.shipment_status === 'delivered';
  const delayed: DelayedShipment[] = [];
  for (const s of linked) {
    const b = bookingOf.get(s.shipment_id) ?? null;
    const plannedEtd = b?.estimated_departure ?? s.estimated_departure;
    const departureDelay = plannedEtd && s.actual_departure ? diffDays(plannedEtd, s.actual_departure) : null;
    const slip = etaSlipDays(s);
    if ((departureDelay ?? 0) > 0 || (slip ?? 0) > 0) delayed.push({ shipment: s, booking: b, departureDelay, etaSlip: slip });
  }
  return {
    bookings: bookings.length,
    confirmation: metric(
      'booking_confirmation',
      L('Average booking confirmation time', 'Délai moyen de confirmation des réservations'),
      L('Average of the working days from the booking request date to the confirmation date (weekends and holidays set in Settings are not counted), over bookings with both dates.', 'Moyenne des jours ouvrés entre la date de demande de réservation et la date de confirmation (week-ends et jours fériés des Paramètres exclus), sur les réservations ayant les deux dates.'),
      'working_days',
      N_BOOKINGS,
      samples,
    ),
    amended: bookings.filter((b) => b.booking_status === 'amended').length,
    cancelled: bookings.filter((b) => b.booking_status === 'cancelled').length,
    replaced: bookings.filter((b) => b.booking_status === 'replaced').length,
    freight: [...freight.entries()].map(([k, f]) => {
      const [containerType, currency] = k.split('|');
      return { containerType, currency, avgPerContainer: f.values.reduce((a, b) => a + b, 0) / f.values.length, min: Math.min(...f.values), max: Math.max(...f.values), n: f.values.length, containers: f.containers };
    }),
    ongoing: linked.filter((s) => !arrived(s)),
    delayed,
  };
}

// ---------------------------------------------------------------------------- deadlines and documents

export type Deadline = { date: string; label: Label; kind: 'task' | 'payment' | 'loading' | 'cutoff' | 'arrival'; dealId: string | null; overdue: boolean };

/** What is coming up with this company: open tasks, payments due, loadings, cut-offs, arrivals. */
export function companyDeadlines(index: DbIndex, companyId: string, today: string, settings: AppSettings, horizonDays = 45): Deadline[] {
  const out: Deadline[] = [];
  const within = (d: string) => diffDays(today, d) <= horizonDays;
  for (const t of companyOpenTasks(index, companyId)) {
    const due = effectiveDue(t);
    if (due && within(due)) out.push({ date: due, label: taskText(t, index, settings), kind: 'task', dealId: t.deal_id, overdue: isOverdue(t, today) });
  }
  for (const p of companyPayments(index, companyId)) {
    if (p.payment_status === 'paid' || !p.due_date || !within(p.due_date)) continue;
    const amount = `${currencyOf(index, p)} ${outstanding(p).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}`;
    out.push({
      date: p.due_date,
      label: p.payment_direction === 'incoming' ? L(`Payment expected from them: ${amount}`, `Paiement attendu de leur part : ${amount}`) : L(`Payment due to them: ${amount}`, `Paiement à leur verser : ${amount}`),
      kind: 'payment',
      dealId: p.deal_id,
      overdue: p.due_date < today,
    });
  }
  for (const s of index.db.shipments) {
    if (s.archived) continue;
    const deal = s.deal_id ? index.deals.get(s.deal_id) : undefined;
    if (!deal || deal.archived || deal.commercial_status === 'cancelled') continue;
    const ref = refOf(index, s);
    if ((s.supplier_id ?? deal.supplier_id) === companyId && !isLoaded(s) && s.expected_loading_date && s.expected_loading_date >= today && within(s.expected_loading_date))
      out.push({ date: s.expected_loading_date, label: L(`Loading expected: ${ref}`, `Chargement prévu : ${ref}`), kind: 'loading', dealId: deal.deal_id, overdue: false });
    if ((s.customer_id ?? deal.customer_id) === companyId && hasDeparted(s) && !s.actual_arrival && s.estimated_arrival && s.estimated_arrival >= today && within(s.estimated_arrival))
      out.push({ date: s.estimated_arrival, label: L(`Expected arrival: ${ref}`, `Arrivée prévue : ${ref}`), kind: 'arrival', dealId: deal.deal_id, overdue: false });
  }
  for (const b of forwarderBookings(index, companyId)) {
    if (!['confirmed', 'received', 'amended'].includes(b.booking_status)) continue;
    const s = b.shipment_id ? index.shipments.get(b.shipment_id) : undefined;
    if (s && isLoaded(s)) continue;
    const ref = b.booking_reference ?? b.booking_id;
    for (const [d, en, fr] of [
      [b.cargo_cutoff_date, 'Cargo cut-off', 'Clôture marchandise'],
      [b.documentation_cutoff_date, 'Documentation cut-off', 'Clôture documentaire'],
    ] as const) {
      if (d && d >= today && within(d)) out.push({ date: d, label: L(`${en}: booking ${ref}`, `${fr} : réservation ${ref}`), kind: 'cutoff', dealId: b.deal_id, overdue: false });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export type OutstandingDocument = {
  dealId: string;
  dealRef: string;
  shipmentRef: string | null;
  type: DocumentType;
  status: ChecklistItemStatus;
  /** Who is expected to act next. */
  waitingOn: 'supplier' | 'customer' | 'us' | 'bank';
};

export const CHECKLIST_STATUS_LABELS: Record<ChecklistItemStatus, Label> = {
  missing: L('Not received', 'Non reçu'),
  draft_received: L('Draft received', 'Provisoire reçu'),
  sent_to_customer: L('Sent to customer', 'Envoyé au client'),
  corrections_requested: L('Corrections requested', 'Corrections demandées'),
  approved: L('Approved, final awaited', 'Approuvé, définitif attendu'),
  final_received: L('Final received', 'Définitif reçu'),
  sent_to_bank: L('Sent to bank', 'Envoyé à la banque'),
  received_by_bank: L('Received by bank', 'Reçu par la banque'),
  released: L('Originals released', 'Originaux libérés'),
  waived: L('Waived', 'Dispensé'),
};

const WAITING_ON: Record<ChecklistItemStatus, OutstandingDocument['waitingOn'] | null> = {
  missing: 'supplier',
  corrections_requested: 'supplier',
  approved: 'supplier',
  draft_received: 'us',
  final_received: 'us',
  sent_to_customer: 'customer',
  sent_to_bank: 'bank',
  received_by_bank: 'bank',
  released: null,
  waived: null,
};

/** Checklist documents not yet completed on the company's open deals (shipments where documents are due). */
export function companyOutstandingDocuments(index: DbIndex, views: DealView[], companyId: string): OutstandingDocument[] {
  const out: OutstandingDocument[] = [];
  const byDeal = new Map(views.map((v) => [v.deal.deal_id, v]));
  for (const deal of index.db.deals) {
    if (!isActiveDeal(deal, byDeal.get(deal.deal_id))) continue;
    const isCustomer = deal.customer_id === companyId;
    for (const cl of shipmentChecklists(index, deal.deal_id)) {
      if (!cl.due) continue;
      const supplier = cl.shipment?.supplier_id ?? deal.supplier_id;
      if (supplier !== companyId && !isCustomer) continue;
      for (const item of cl.items) {
        const waitingOn = WAITING_ON[item.status];
        if (!waitingOn) continue;
        out.push({ dealId: deal.deal_id, dealRef: deal.deal_reference, shipmentRef: cl.shipment?.shipment_reference ?? null, type: item.type, status: item.status, waitingOn });
      }
    }
  }
  return out;
}
