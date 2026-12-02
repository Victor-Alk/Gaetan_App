/**
 * Cross-document consistency checks for a deal, computed by ordinary code.
 *
 * Facts come only from extraction reviews that you approved (approved / partly approved),
 * for this deal's documents, plus the records already in TradeDesk (booking, shipment,
 * containers, contract). Each check is "pass", "mismatch" or "not enough data" and always
 * shows the values side by side with where they come from. Nothing is guessed.
 */
import { DocumentType as DocumentTypeVocab, type DocumentType, type Label } from '../domain/enums';
import type { Booking, Container, Contract, Deal, ExtractionReview, Shipment, TradeDocument } from '../domain/schemas';
import { isUsable } from './checklist';
import type { DbIndex } from './dbIndex';
import { normaliseContainerNumber, parseNumber } from './identifiers';
import { currentContracts } from './workflow';

export type CheckStatus = 'pass' | 'mismatch' | 'insufficient';
export type ValueKind = 'kg' | 'count' | 'text' | 'containers' | 'quantity' | 'money' | 'price';

export type FactSource = {
  kind: 'document' | 'booking' | 'shipment' | 'containers' | 'contract' | 'computed';
  label: Label;
  documentId?: string | null;
  documentType?: DocumentType;
};

export type FactValue = { source: FactSource; value: number | string | string[] };

export type ConsistencyCheck = {
  key: string;
  label: Label;
  kind: ValueKind;
  status: CheckStatus;
  values: FactValue[];
  /** Unit or currency shown with the values, when known. */
  unit: string | null;
  note: Label | null;
};

export type ShipmentConsistency = {
  shipment: Shipment | null;
  documentsWithFacts: number;
  checks: ConsistencyCheck[];
};

const L = (en: string, fr: string): Label => ({ en, fr });

const WEIGHT_TOLERANCE_KG = 0.5;
const MONEY_TOLERANCE = 0.01;

type DocFacts = { doc: TradeDocument; review: ExtractionReview; fields: Map<string, string | number | boolean | null> };

/** Fields of an approved review. For partly approved reviews, only the fields that were accepted. */
function acceptedFields(r: ExtractionReview): Map<string, string | number | boolean | null> {
  let accepted: Set<string> | null = null;
  let rejected: Set<string> | null = null;
  if (r.review_status === 'partially_approved' && r.reviewer_decision) {
    try {
      const d = JSON.parse(r.reviewer_decision) as { accepted?: unknown; rejected?: unknown };
      if (Array.isArray(d.accepted)) accepted = new Set(d.accepted.map(String));
      if (Array.isArray(d.rejected)) rejected = new Set(d.rejected.map(String));
    } catch {
      // unreadable decision: keep every field, as recorded
    }
  }
  const out = new Map<string, string | number | boolean | null>();
  for (const f of r.proposed_fields) {
    if (f.target !== 'document') continue;
    if (accepted && !accepted.has(f.field)) continue;
    if (rejected && rejected.has(f.field)) continue;
    if (!out.has(f.field)) out.set(f.field, f.value);
  }
  return out;
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[^\d.,\s ]/g, '').trim();
    if (!cleaned) return null;
    return parseNumber(cleaned);
  }
  return null;
}

function toText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function containerList(v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  const raw = Array.isArray(v) ? v.map(String) : String(v).split(/[;,\n]+/);
  const list = raw.map((x) => normaliseContainerNumber(x)).filter(Boolean);
  return list.length ? [...new Set(list)].sort() : null;
}

function docLabel(doc: TradeDocument): Label {
  const t = DocumentTypeVocab.labels[doc.document_type] ?? { en: doc.document_type, fr: doc.document_type };
  const stageEn = doc.document_stage === 'final' || doc.document_stage === 'signed' ? 'final' : doc.document_stage === 'draft' ? 'draft' : null;
  const stageFr = stageEn === 'final' ? 'définitif' : stageEn === 'draft' ? 'provisoire' : null;
  const ref = doc.document_reference ? ` ${doc.document_reference}` : '';
  return L(`${t.en}${ref}${stageEn ? ` (${stageEn} v${doc.document_version})` : ` (v${doc.document_version})`}`, `${t.fr}${ref}${stageFr ? ` (${stageFr} v${doc.document_version})` : ` (v${doc.document_version})`}`);
}

function docSource(doc: TradeDocument): FactSource {
  return { kind: 'document', label: docLabel(doc), documentId: doc.document_id, documentType: doc.document_type };
}

/** Latest usable, non-superseded version of each document type that has approved facts. */
function latestFacts(all: DocFacts[]): DocFacts[] {
  const byType = new Map<string, DocFacts>();
  for (const f of all) {
    if (f.doc.document_status === 'superseded') continue;
    const prev = byType.get(f.doc.document_type);
    const rank = (x: DocFacts) => x.doc.document_version * 10 + (x.doc.document_stage === 'final' || x.doc.document_stage === 'signed' ? 1 : 0);
    if (!prev || rank(f) > rank(prev) || (rank(f) === rank(prev) && (f.review.reviewed_at ?? '') > (prev.review.reviewed_at ?? ''))) byType.set(f.doc.document_type, f);
  }
  return [...byType.values()].sort((a, b) => a.doc.document_type.localeCompare(b.doc.document_type));
}

function numbersAgree(values: number[], tolerance: number): boolean {
  if (values.length < 2) return true;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return max - min <= tolerance;
}

function judge(values: FactValue[], agree: () => boolean): CheckStatus {
  if (values.length < 2) return 'insufficient';
  return agree() ? 'pass' : 'mismatch';
}

function sumOf(containers: Container[], field: 'net_weight_kg' | 'gross_weight_kg' | 'packages'): number | null {
  if (!containers.length) return null;
  if (containers.some((c) => c[field] === null)) return null;
  return containers.reduce((s, c) => s + (c[field] ?? 0), 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function checksFor(args: { deal: Deal; shipment: Shipment | null; booking: Booking | null; containers: Container[]; facts: DocFacts[]; contract: Contract | null; singleShipment: boolean }): ConsistencyCheck[] {
  const { deal, shipment, booking, containers, facts, contract, singleShipment } = args;
  const checks: ConsistencyCheck[] = [];
  const containersSource: FactSource = { kind: 'containers', label: L(`Containers recorded (${containers.length})`, `Conteneurs saisis (${containers.length})`) };

  // ------------------------------------------------------------ net weight
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const n = toNumber(f.fields.get('net_weight_kg'));
      if (n !== null) values.push({ source: docSource(f.doc), value: n });
    }
    const sum = sumOf(containers, 'net_weight_kg');
    if (sum !== null) values.push({ source: containersSource, value: sum });
    checks.push({ key: 'net_weight_kg', label: L('Net weight', 'Poids net'), kind: 'kg', unit: 'kg', values, status: judge(values, () => numbersAgree(values.map((v) => v.value as number), WEIGHT_TOLERANCE_KG)), note: null });
  }

  // ------------------------------------------------------------ gross weight (documents only)
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const n = toNumber(f.fields.get('gross_weight_kg'));
      if (n !== null) values.push({ source: docSource(f.doc), value: n });
    }
    checks.push({
      key: 'gross_weight_kg',
      label: L('Gross weight', 'Poids brut'),
      kind: 'kg',
      unit: 'kg',
      values,
      status: judge(values, () => numbersAgree(values.map((v) => v.value as number), WEIGHT_TOLERANCE_KG)),
      note: L('Compared between documents only: container gross weights may include the container itself (VGM).', 'Comparé entre documents uniquement : le poids brut des conteneurs peut inclure le conteneur lui-même (VGM).'),
    });
  }

  // ------------------------------------------------------------ packages
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const n = toNumber(f.fields.get('packages'));
      if (n !== null) values.push({ source: docSource(f.doc), value: n });
    }
    const sum = sumOf(containers, 'packages');
    if (sum !== null) values.push({ source: containersSource, value: sum });
    checks.push({ key: 'packages', label: L('Number of packages', 'Nombre de colis'), kind: 'count', unit: null, values, status: judge(values, () => numbersAgree(values.map((v) => v.value as number), 0)), note: null });
  }

  // ------------------------------------------------------------ container numbers
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const list = containerList(f.fields.get('container_numbers'));
      if (list) values.push({ source: docSource(f.doc), value: list });
    }
    if (containers.length) values.push({ source: containersSource, value: [...new Set(containers.map((c) => normaliseContainerNumber(c.container_number)))].sort() });
    const key = (v: FactValue) => (v.value as string[]).join('|');
    checks.push({ key: 'container_numbers', label: L('Container numbers', 'Numéros de conteneurs'), kind: 'containers', unit: null, values, status: judge(values, () => values.every((v) => key(v) === key(values[0]))), note: null });
  }

  // ------------------------------------------------------------ number of containers
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const n = toNumber(f.fields.get('container_count') ?? f.fields.get('number_of_containers'));
      if (n !== null) values.push({ source: docSource(f.doc), value: n });
    }
    if (booking?.number_of_containers !== null && booking?.number_of_containers !== undefined)
      values.push({ source: { kind: 'booking', label: L(`Booking ${booking.booking_reference ?? ''}`.trim(), `Réservation ${booking.booking_reference ?? ''}`.trim()) }, value: booking.number_of_containers });
    if (shipment?.container_count !== null && shipment?.container_count !== undefined)
      values.push({ source: { kind: 'shipment', label: L(`Shipment ${shipment.shipment_reference ?? ''}`.trim(), `Expédition ${shipment.shipment_reference ?? ''}`.trim()) }, value: shipment.container_count });
    if (containers.length) values.push({ source: containersSource, value: containers.length });
    checks.push({ key: 'container_count', label: L('Number of containers', 'Nombre de conteneurs'), kind: 'count', unit: null, values, status: judge(values, () => numbersAgree(values.map((v) => v.value as number), 0)), note: null });
  }

  // ------------------------------------------------------------ vessel
  {
    const values: FactValue[] = [];
    for (const f of facts) {
      const s = toText(f.fields.get('vessel_name'));
      if (s) values.push({ source: docSource(f.doc), value: s });
    }
    if (booking?.vessel_name) values.push({ source: { kind: 'booking', label: L(`Booking ${booking.booking_reference ?? ''}`.trim(), `Réservation ${booking.booking_reference ?? ''}`.trim()) }, value: booking.vessel_name });
    if (shipment?.vessel_name) values.push({ source: { kind: 'shipment', label: L(`Shipment ${shipment.shipment_reference ?? ''}`.trim(), `Expédition ${shipment.shipment_reference ?? ''}`.trim()) }, value: shipment.vessel_name });
    const norm = (v: FactValue) => String(v.value).toUpperCase().replace(/^(M\/?V|MV\.?)\s+/, '').replace(/\s+/g, ' ').trim();
    checks.push({ key: 'vessel_name', label: L('Vessel', 'Navire'), kind: 'text', unit: null, values, status: judge(values, () => values.every((v) => norm(v) === norm(values[0]))), note: null });
  }

  // ------------------------------------------------------------ invoice arithmetic
  const invoice = facts.find((f) => f.doc.document_type === 'commercial_invoice') ?? null;
  {
    const values: FactValue[] = [];
    let note: Label | null = null;
    if (invoice) {
      const q = toNumber(invoice.fields.get('quantity'));
      const p = toNumber(invoice.fields.get('unit_price'));
      const total = toNumber(invoice.fields.get('total_amount'));
      if (q !== null && p !== null) values.push({ source: { kind: 'computed', label: L(`Quantity × unit price (${q} × ${p})`, `Quantité × prix unitaire (${q} × ${p})`) }, value: round2(q * p) });
      if (total !== null) values.push({ source: docSource(invoice.doc), value: total });
      if (q === null || p === null || total === null) note = L('The invoice facts need quantity, unit price and total amount.', 'Il faut la quantité, le prix unitaire et le montant total de la facture.');
    } else note = L('No approved facts from a commercial invoice yet.', 'Pas encore de données approuvées issues d’une facture commerciale.');
    const currency = invoice ? toText(invoice.fields.get('currency')) : null;
    checks.push({ key: 'invoice_amount', label: L('Invoice total = quantity × unit price', 'Total facture = quantité × prix unitaire'), kind: 'money', unit: currency, values, status: values.length < 2 ? 'insufficient' : numbersAgree(values.map((v) => v.value as number), MONEY_TOLERANCE) ? 'pass' : 'mismatch', note });
  }

  // ------------------------------------------------------------ quantity against contract
  {
    const values: FactValue[] = [];
    const tolerance = deal.quantity_tolerance_pct ?? contract?.quantity_tolerance_pct ?? null;
    let reference: number | null = null;
    let referenceUnit: string | null = null;
    if (singleShipment || !shipment) {
      if (contract?.quantity !== null && contract?.quantity !== undefined) {
        reference = contract.quantity;
        referenceUnit = contract.quantity_unit ?? deal.quantity_unit;
        values.push({ source: { kind: 'contract', label: L(`Contract ${contract.contract_reference ?? ''} v${contract.version_number}`, `Contrat ${contract.contract_reference ?? ''} v${contract.version_number}`) }, value: contract.quantity });
      }
    } else if (shipment.expected_quantity !== null) {
      reference = shipment.expected_quantity;
      referenceUnit = shipment.quantity_unit ?? deal.quantity_unit;
      values.push({ source: { kind: 'shipment', label: L(`Lot ${shipment.shipment_reference ?? ''} (expected)`, `Lot ${shipment.shipment_reference ?? ''} (prévu)`) }, value: shipment.expected_quantity });
    }
    let unitClash = false;
    for (const f of facts) {
      if (!['commercial_invoice', 'bill_of_lading', 'packing_list', 'weight_certificate'].includes(f.doc.document_type)) continue;
      const q = toNumber(f.fields.get('quantity'));
      if (q === null) continue;
      const u = toText(f.fields.get('quantity_unit'));
      if (u && referenceUnit && u.toUpperCase() !== referenceUnit.toUpperCase()) unitClash = true;
      values.push({ source: docSource(f.doc), value: q });
    }
    let status: CheckStatus;
    let note: Label | null = null;
    if (reference === null || values.length < 2) status = 'insufficient';
    else if (unitClash) {
      status = 'insufficient';
      note = L('Quantities are stated in different units; compare them by hand.', 'Les quantités sont exprimées dans des unités différentes ; comparez-les à la main.');
    } else {
      const allowed = tolerance !== null ? (reference * tolerance) / 100 : 0;
      const ok = values.slice(1).every((v) => Math.abs((v.value as number) - (reference as number)) <= allowed + 1e-9);
      status = ok ? 'pass' : 'mismatch';
      note = tolerance !== null ? L(`Tolerance ± ${tolerance}% (${round2(allowed)} ${referenceUnit ?? ''})`.trim(), `Tolérance ± ${tolerance} % (${round2(allowed)} ${referenceUnit ?? ''})`.trim()) : L('No quantity tolerance recorded: an exact match is required.', 'Aucune tolérance de quantité enregistrée : la quantité doit être identique.');
    }
    checks.push({ key: 'quantity', label: singleShipment || !shipment ? L('Quantity within contract tolerance', 'Quantité dans la tolérance du contrat') : L('Quantity against the lot', 'Quantité par rapport au lot'), kind: 'quantity', unit: referenceUnit, values, status, note });
  }

  // ------------------------------------------------------------ price and currency against contract
  {
    const values: FactValue[] = [];
    if (contract?.unit_price !== null && contract?.unit_price !== undefined) values.push({ source: { kind: 'contract', label: L(`Contract ${contract.contract_reference ?? ''} v${contract.version_number}`, `Contrat ${contract.contract_reference ?? ''} v${contract.version_number}`) }, value: contract.unit_price });
    if (invoice) {
      const p = toNumber(invoice.fields.get('unit_price'));
      if (p !== null) values.push({ source: docSource(invoice.doc), value: p });
    }
    checks.push({ key: 'unit_price', label: L('Unit price against contract', 'Prix unitaire par rapport au contrat'), kind: 'price', unit: contract?.currency ?? deal.currency, values, status: judge(values, () => numbersAgree(values.map((v) => v.value as number), 0.005)), note: null });
  }
  {
    const values: FactValue[] = [];
    if (contract?.currency) values.push({ source: { kind: 'contract', label: L(`Contract ${contract.contract_reference ?? ''} v${contract.version_number}`, `Contrat ${contract.contract_reference ?? ''} v${contract.version_number}`) }, value: contract.currency.toUpperCase() });
    if (invoice) {
      const c = toText(invoice.fields.get('currency'));
      if (c) values.push({ source: docSource(invoice.doc), value: c.toUpperCase() });
    }
    checks.push({ key: 'currency', label: L('Invoice currency against contract', 'Devise de la facture par rapport au contrat'), kind: 'text', unit: null, values, status: judge(values, () => values.every((v) => v.value === values[0].value)), note: null });
  }
  // ------------------------------------------------------------ payment terms against contract
  {
    const values: FactValue[] = [];
    if (contract?.payment_terms) values.push({ source: { kind: 'contract', label: L(`Contract ${contract.contract_reference ?? ''} v${contract.version_number}`, `Contrat ${contract.contract_reference ?? ''} v${contract.version_number}`) }, value: contract.payment_terms });
    if (invoice) {
      const pt = toText(invoice.fields.get('payment_terms'));
      if (pt) values.push({ source: docSource(invoice.doc), value: pt });
    }
    let status: CheckStatus = 'insufficient';
    let note: Label | null = null;
    if (values.length >= 2) {
      const [a, b] = values.map((v) => termsSignature(String(v.value)));
      if (a.parts.length && b.parts.length) status = a.key === b.key ? 'pass' : 'mismatch';
      else if (a.text === b.text) status = 'pass';
      else note = L('Written differently: compare them by eye.', 'Écrites différemment : comparez-les.');
    }
    checks.push({ key: 'payment_terms', label: L('Payment terms against contract', 'Conditions de paiement par rapport au contrat'), kind: 'text', unit: null, values, status, note });
  }

  return checks;
}

const TERM_WORDS: [RegExp, string][] = [
  [/\bCAD\b|cash\s+against\s+documents|contre\s+documents/i, 'CAD'],
  [/\bL\/?C\b|letter\s+of\s+credit|cr[ée]dit\s+documentaire/i, 'LC'],
  [/\bT\/?T\b|telegraphic\s+transfer|virement/i, 'TT'],
  [/advance|avance|acompte|prepayment/i, 'ADVANCE'],
  [/\bD\/?P\b|documents\s+against\s+payment/i, 'DP'],
];

/**
 * "30% advance, balance CAD" and "30 % avance, solde contre documents" → the same signature:
 * each percentage with the payment method written next to it. Used to compare an invoice's
 * payment terms with the contract's without guessing; when no percentage or method is found the
 * texts are only compared as written.
 */
export function termsSignature(text: string): { parts: string[]; key: string; text: string } {
  const clean = text.replace(/\s+/g, ' ').trim();
  const parts: string[] = [];
  const re = /(\d{1,3}(?:[.,]\d+)?)\s*%([^%\d,;]{0,40})/g;
  let total = 0;
  for (const m of clean.matchAll(re)) {
    const pct = Number(m[1].replace(',', '.'));
    total += pct;
    const method = TERM_WORDS.find(([w]) => w.test(m[2]))?.[1] ?? '?';
    parts.push(`${pct}:${method}`);
  }
  // "balance CAD" / "solde CAD" without a percentage: the rest up to 100 %.
  const balance = /(balance|solde|reste)([^%\d,;]{0,30})/i.exec(clean);
  if (parts.length && balance && total < 100) parts.push(`${Math.round((100 - total) * 100) / 100}:${TERM_WORDS.find(([w]) => w.test(balance[2]))?.[1] ?? '?'}`);
  if (!parts.length) {
    const method = TERM_WORDS.find(([w]) => w.test(clean))?.[1];
    if (method) parts.push(`100:${method}`);
  }
  parts.sort();
  return { parts, key: parts.join('|'), text: clean.toLowerCase() };
}

/** Consistency checks for each shipment (lot) of a deal, plus deal-level documents without a lot. */
export function dealConsistency(index: DbIndex, dealId: string): ShipmentConsistency[] {
  const deal = index.deals.get(dealId);
  if (!deal) return [];
  const shipments = (index.shipmentsByDeal.get(dealId) ?? []).filter((s) => !s.archived).sort((a, b) => (a.shipment_reference ?? '').localeCompare(b.shipment_reference ?? ''));
  const single = shipments.length === 1 ? shipments[0] : null;
  const docs = (index.documentsByDeal.get(dealId) ?? []).filter(isUsable);

  const allFacts: (DocFacts & { shipmentId: string | null })[] = [];
  for (const doc of docs) {
    const reviews = (index.reviewsByDocument.get(doc.document_id) ?? []).filter((r) => !r.archived && (r.review_status === 'approved' || r.review_status === 'partially_approved'));
    for (const review of reviews) {
      const fields = acceptedFields(review);
      if (fields.size) allFacts.push({ doc, review, fields, shipmentId: doc.shipment_id ?? single?.shipment_id ?? null });
    }
  }

  const contracts = currentContracts((index.contractsByDeal.get(dealId) ?? []).filter((c) => !c.archived));
  const direction = deal.deal_type === 'purchase' ? 'purchase' : 'sale';
  const contract = contracts.find((c) => c.contract_direction === direction) ?? contracts[0] ?? null;

  const groups: (Shipment | null)[] = shipments.length ? [...shipments] : [null];
  if (shipments.length && allFacts.some((f) => f.shipmentId === null)) groups.push(null);

  return groups.map((shipment) => {
    const facts = latestFacts(allFacts.filter((f) => f.shipmentId === (shipment?.shipment_id ?? null)));
    const containers = shipment ? (index.containersByShipment.get(shipment.shipment_id) ?? []).filter((c) => !c.archived) : [];
    const booking =
      (shipment?.booking_id ? index.bookings.get(shipment.booking_id) : undefined) ??
      (index.bookingsByDeal.get(dealId) ?? []).find((b) => !b.archived && b.shipment_id === shipment?.shipment_id && !['cancelled', 'replaced'].includes(b.booking_status)) ??
      null;
    return {
      shipment,
      documentsWithFacts: facts.length,
      checks: checksFor({ deal, shipment, booking: booking && !booking.archived ? booking : null, containers, facts, contract, singleShipment: shipments.length <= 1 }),
    };
  });
}

export function consistencySummary(groups: ShipmentConsistency[]): Record<CheckStatus, number> {
  const out: Record<CheckStatus, number> = { pass: 0, mismatch: 0, insufficient: 0 };
  for (const g of groups) for (const c of g.checks) out[c.status]++;
  return out;
}
