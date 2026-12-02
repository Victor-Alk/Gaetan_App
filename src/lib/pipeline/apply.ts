/**
 * Applying a review: pure functions over TradeStore. Each action runs in one store.transaction,
 * so a failure part-way leaves the database exactly as it was.
 *
 * Rules enforced here (independently of what the review proposes):
 *  - payments change only with explicit payment evidence, never from an invoice;
 *  - payment, document dispatch and bank release stay independent;
 *  - a signed copy of a contract becomes a new version; the original row is kept;
 *  - a booking is "confirmed" only when that value was proposed from an explicit confirmation;
 *  - ETA changes create an "eta_update" tracking event and keep the first ETA in original_eta.
 */
import { commodityShortName, dealFolderName, isShippingDocument, storedFilename, subfolderFor } from '../domain/catalog';
import { DocumentType as DocumentTypeVocab, type Actor, type ContractStatus, type DocumentStage, type DocumentType, type SignatureStatus } from '../domain/enums';
import { blankRow, fieldKinds } from '../domain/fields';
import type { Booking, Contract, Db, Deal, ExtractionReview, FieldTarget, ProposedField, RowOf, Shipment, TradeDocument, VersionedTable } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { nextDealReference, type NewRow, type TradeStore, type WriteContext } from '../store/store';
import {
  TARGET_TABLE,
  dealDocuments,
  isColumn,
  isFinalStage,
  resolveBooking,
  resolveContract,
  resolveShipment,
  sameValue,
  splitField,
} from './records';
import { PIPELINE_SCHEMA_VERSION } from './types';

type Value = string | number | boolean | null;

export type ApplyRequest = {
  extractionId: string;
  mode: 'selected' | 'all_safe';
  /** Indexes into review.proposed_fields (mode "selected"). */
  selected?: number[];
  /** Corrected values, by index. */
  overrides?: Record<number, Value>;
  /** Deal chosen by the reviewer (assign another deal). */
  dealId?: string | null;
  /** Create a new deal from the proposed deal and contract fields. */
  createDeal?: boolean;
  /** Corrected document type. */
  documentType?: DocumentType | null;
  note?: string | null;
};

export type ApplyContext = { today: string; settings: AppSettings; actor: Actor };

export type AppliedChange = { target: FieldTarget; field: string; record_id: string | null; value: Value; previous: Value };

export type ApplyResult = {
  dealId: string | null;
  documentId: string | null;
  applied: AppliedChange[];
  skipped: { field: string; reason: string }[];
  created: { table: string; id: string }[];
  approvedDocuments: { document_id: string; document_type: string; reference: string | null; version: number }[];
  warnings: string[];
};

export function isSafeField(f: ProposedField): boolean {
  return f.certainty === 'explicit' && !f.conflict && f.confidence !== 'low';
}

const NOT_SAFE_REASON = (f: ProposedField) => (f.conflict ? 'conflicts with the stored value' : f.certainty !== 'explicit' ? 'inferred, not written in the document' : 'low confidence');

function coerce(target: FieldTarget, name: string, value: Value): unknown {
  const kinds = fieldKinds(TARGET_TABLE[target]);
  const k = kinds[name];
  if (!k) return value;
  if (value === null || value === '') return k.kind === 'list' ? [] : k.kind === 'boolean' ? false : null;
  switch (k.kind) {
    case 'number': {
      const n = typeof value === 'number' ? value : Number(String(value).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`“${value}” is not a number (${name}).`);
      return n;
    }
    case 'boolean':
      return value === true || value === 'true';
    case 'list':
      return String(value)
        .split(/\s*[;,]\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
    default:
      return typeof value === 'string' ? value.trim() : String(value);
  }
}

function sig(v: unknown): SignatureStatus | null {
  return v === 'signed' || v === 'pending' || v === 'unknown' || v === 'not_required' ? v : null;
}

function contractStatusFor(internal: SignatureStatus, counter: SignatureStatus, previous: ContractStatus | null): ContractStatus {
  const ok = (s: SignatureStatus) => s === 'signed' || s === 'not_required';
  if (ok(internal) && ok(counter)) return 'signed';
  if (ok(counter)) return 'awaiting_manager_signature';
  if (ok(internal)) return 'awaiting_counterparty_signature';
  if (!previous || previous === 'required' || previous === 'being_prepared') return 'received';
  return previous === 'superseded' ? 'received' : previous;
}

function stageGroup(stage: DocumentStage): 'final' | 'draft' | 'copy' {
  if (isFinalStage(stage)) return 'final';
  if (stage === 'copy') return 'copy';
  return 'draft';
}

const VERSIONED_TYPES = (t: DocumentType) => t !== 'correspondence' && t !== 'payment_proof' && t !== 'bank_document' && t !== 'unknown' && t !== 'other';

const INFO_LABELS: Record<string, string> = {
  document_date: 'Document date',
  net_weight_kg: 'Net weight (kg)',
  gross_weight_kg: 'Gross weight (kg)',
  packages: 'Packages',
  consignee: 'Consignee',
  notify_party: 'Notify',
  shipper: 'Shipper',
  container_numbers: 'Containers',
  total_amount: 'Total',
  currency: 'Currency',
  balance_due: 'Balance due',
  quantity: 'Quantity',
  unit_price: 'Unit price',
  email_from: 'From',
  email_subject: 'Subject',
};

export function applyReview(store: TradeStore, req: ApplyRequest, ctx: ApplyContext): ApplyResult {
  return store.transaction((s) => applyInner(s, req, ctx));
}

function applyInner(store: TradeStore, req: ApplyRequest, ctx: ApplyContext): ApplyResult {
  const review = store.get('extractionReviews', req.extractionId);
  if (!review) throw new Error('This review no longer exists.');
  if (review.review_status !== 'pending') throw new Error('This document has already been reviewed.');
  const w: WriteContext = { actor: ctx.actor, source: `extraction:${review.extraction_id}` };
  const result: ApplyResult = { dealId: null, documentId: review.document_id, applied: [], skipped: [], created: [], approvedDocuments: [], warnings: [] };
  const db = () => store.getDb();
  let doc = review.document_id ? (store.get('documents', review.document_id) ?? null) : null;
  const type: DocumentType = req.documentType ?? review.document_type;

  // ---- which fields
  const all = review.proposed_fields.map((f, i) => (req.overrides && i in req.overrides ? { ...f, value: req.overrides[i] } : f));
  const chosen = new Set<number>(req.mode === 'all_safe' ? all.map((f, i) => (isSafeField(f) ? i : -1)).filter((i) => i >= 0) : (req.selected ?? []));
  all.forEach((f, i) => {
    if (!chosen.has(i) && !(req.createDeal && f.target === 'deal')) result.skipped.push({ field: f.field, reason: req.mode === 'all_safe' ? NOT_SAFE_REASON(f) : 'not selected' });
  });
  let fields = all.filter((f, i) => chosen.has(i) || (req.createDeal && f.target === 'deal'));

  // ---- deal
  let deal: Deal | null = null;
  if (req.createDeal) {
    deal = createDeal(store, all.filter((f) => f.target === 'deal'), fields, type, ctx, w, result);
  } else {
    const id = req.dealId ?? review.proposed_deal_id;
    deal = id ? (store.get('deals', id) ?? null) : null;
    if (!deal) throw new Error('Choose the deal this document belongs to (or create a new deal) before approving.');
    // Fields tied to records of another deal (the reviewer changed the deal) are not applied.
    fields = fields.filter((f) => {
      const { recordId } = splitField(f.field);
      if (!recordId) return true;
      const rec = store.get(TARGET_TABLE[f.target] as VersionedTable, recordId) as { deal_id?: string | null; document_id?: string } | undefined;
      const owner = f.target === 'deal' ? recordId : (rec?.deal_id ?? null);
      if (rec && (owner === deal!.deal_id || (f.target === 'document' && owner === null))) return true;
      result.skipped.push({ field: f.field, reason: 'belongs to another deal; reprocess the document for this deal' });
      return false;
    });
  }
  result.dealId = deal.deal_id;

  const by = (t: FieldTarget) => fields.filter((f) => f.target === t);

  // ---- deal fields (existing deal)
  if (!req.createDeal) {
    const patch: Record<string, unknown> = {};
    for (const f of by('deal')) {
      const { name } = splitField(f.field);
      if (!isColumn('deal', name) || name === 'deal_reference' || name === 'deal_id') continue;
      patch[name] = coerce('deal', name, f.value);
    }
    if (Object.keys(patch).length) {
      const before = store.get('deals', deal.deal_id)!;
      store.update('deals', deal.deal_id, patch as Partial<Deal>, w);
      for (const [k, v] of Object.entries(patch)) result.applied.push({ target: 'deal', field: k, record_id: deal.deal_id, value: v as Value, previous: (before as Record<string, unknown>)[k] as Value });
    }
  }

  // ---- contract
  let contractId: string | null = null;
  const contractFields = by('contract');
  if (contractFields.length) contractId = applyContract(store, contractFields, deal, doc, type, w, result);

  // ---- booking (and its shipment)
  let bookingId: string | null = null;
  let shipmentId: string | null = null;
  const bookingFields = by('booking');
  if (bookingFields.length) {
    const r = applyBooking(store, bookingFields, deal, doc, ctx, w, result);
    bookingId = r.bookingId;
    shipmentId = r.shipmentId;
  }

  // ---- shipment
  const shipmentFields = by('shipment');
  if (shipmentFields.length) shipmentId = applyShipment(store, shipmentFields, deal, doc, shipmentId, ctx, w, result);

  // ---- containers
  const containerFields = by('container');
  if (containerFields.length) applyContainers(store, containerFields, deal, shipmentId, w, result);

  // ---- payments
  const paymentFields = by('payment');
  if (paymentFields.length) applyPayments(store, paymentFields, deal, doc, type, review, w, result);

  // ---- other documents (approval, corrections, bank)
  const docFields = by('document');
  const byDoc = new Map<string, ProposedField[]>();
  const own: ProposedField[] = [];
  for (const f of docFields) {
    const { recordId } = splitField(f.field);
    if (recordId && recordId !== doc?.document_id) byDoc.set(recordId, [...(byDoc.get(recordId) ?? []), f]);
    else own.push(f);
  }
  for (const [id, fs] of byDoc) {
    const target = store.get('documents', id);
    if (!target) {
      result.skipped.push({ field: fs[0].field, reason: 'document no longer exists' });
      continue;
    }
    const patch: Record<string, unknown> = {};
    for (const f of fs) {
      const { name } = splitField(f.field);
      if (isColumn('document', name)) patch[name] = coerce('document', name, f.value);
    }
    if (!Object.keys(patch).length) continue;
    store.update('documents', id, patch as Partial<TradeDocument>, w);
    for (const [k, v] of Object.entries(patch)) result.applied.push({ target: 'document', field: k, record_id: id, value: v as Value, previous: (target as Record<string, unknown>)[k] as Value });
    if (patch.document_status === 'approved' || patch.customer_approval_date) {
      result.approvedDocuments.push({ document_id: id, document_type: target.document_type, reference: target.document_reference, version: target.document_version });
    }
  }

  // ---- file the document itself
  if (doc) {
    doc = fileDocument(store, doc, own, deal, type, { shipmentId, bookingId, contractId }, ctx, w, result);
  }

  // ---- record the message in Communications
  if (doc && (review.source_kind === 'email' || review.source_kind === 'text')) {
    const info = (n: string) => all.find((f) => f.target === 'document' && f.field === n)?.value ?? null;
    const from = (info('email_from') as string | null) ?? null;
    const to = (info('email_to') as string | null) ?? null;
    // ingest.ts marks mail the trader sent (Gmail label SENT); anything else was received.
    const direction: 'incoming' | 'outgoing' = info('email_direction') === 'outgoing' ? 'outgoing' : 'incoming';
    // The counterparty is the sender of a received message, the recipients of a sent one.
    const party = direction === 'outgoing' ? to : from;
    const partyCo = party ? db().companies.find((c) => c.email_domains.some((d) => party.toLowerCase().includes(`@${d.toLowerCase()}`))) : null;
    const c = store.insert(
      'communications',
      blankRow('communications', {
        deal_id: deal.deal_id,
        company_id: partyCo?.company_id ?? null,
        gmail_message_id: doc.source_email_id,
        thread_id: doc.source_thread_id,
        sender: from,
        recipients: to,
        subject: (info('email_subject') as string | null) ?? doc.original_filename,
        timestamp: `${doc.received_date ?? ctx.today}T00:00:00Z`,
        short_summary: summaryOf(review, result),
        communication_direction: direction,
        channel: review.source_kind === 'email' ? 'email' : 'note',
        associated_document_ids: [doc.document_id, ...result.approvedDocuments.map((a) => a.document_id), ...[...byDoc.keys()].filter((k) => !result.approvedDocuments.some((a) => a.document_id === k))],
      }) as unknown as NewRow<'communications'>,
      w,
    );
    result.created.push({ table: 'communications', id: c.communication_id });
  }

  // ---- close the review
  const partly = result.skipped.length > 0 && result.applied.length + result.created.length > 0;
  store.update(
    'extractionReviews',
    review.extraction_id,
    {
      review_status: result.applied.length + result.created.length > 0 && partly ? 'partially_approved' : 'approved',
      proposed_deal_id: deal.deal_id,
      document_type: type,
      reviewed_at: new Date().toISOString(),
      reviewer_decision: JSON.stringify({
        action: req.createDeal ? 'create_deal' : req.mode === 'all_safe' ? 'approve_all_safe' : 'approve_selected',
        deal_id: deal.deal_id,
        deal_reference: deal.deal_reference,
        document_type: type,
        applied: result.applied,
        created: result.created,
        skipped: result.skipped,
        approved_documents: result.approvedDocuments,
        corrected_values: req.overrides ? Object.keys(req.overrides).map((i) => review.proposed_fields[Number(i)]?.field) : [],
        note: req.note ?? null,
        actor: ctx.actor,
      }),
    },
    w,
  );
  return result;
}

function summaryOf(review: ExtractionReview, r: ApplyResult): string {
  const ev = review.commercial_event?.replace(/_/g, ' ') ?? 'message';
  const docs = r.approvedDocuments.map((d) => `${d.document_type.replace(/_/g, ' ')} ${d.reference ?? ''} v${d.version}`.replace(/\s+/g, ' ')).join(', ');
  return `${ev.charAt(0).toUpperCase()}${ev.slice(1)}${docs ? `: ${docs}` : ''}`;
}

// ---------------------------------------------------------------- new deal

function createDeal(store: TradeStore, dealFields: ProposedField[], chosen: ProposedField[], type: DocumentType, ctx: ApplyContext, w: WriteContext, result: ApplyResult): Deal {
  const db = store.getDb();
  const v: Record<string, unknown> = {};
  for (const f of dealFields) {
    const { name } = splitField(f.field);
    if (isColumn('deal', name)) v[name] = coerce('deal', name, f.value);
  }
  const year = Number(ctx.today.slice(0, 4));
  let ref = (v.deal_reference as string | undefined) ?? null;
  if (!ref || db.deals.some((d) => d.deal_reference === ref)) ref = nextDealReference(db, ctx.settings.reference_prefix, year);
  const direction = (chosen.find((f) => f.target === 'contract' && splitField(f.field).name === 'contract_direction')?.value as string | undefined) ?? (type === 'purchase_contract' ? 'purchase' : type === 'sales_contract' ? 'sale' : null);
  const dealType = (v.deal_type as Deal['deal_type'] | undefined) ?? (direction === 'purchase' ? 'purchase' : direction === 'sale' ? 'sale' : 'back_to_back');
  const company = (id: unknown) => (typeof id === 'string' ? (db.companies.find((c) => c.company_id === id)?.company_name ?? null) : null);
  const counterparty = company(v.customer_id) ?? company(v.supplier_id);
  const commodityId = (v.commodity_id as string | null) ?? null;
  const salesF = (v.sales_incoterm as string | null) ?? null;
  const row = blankRow('deals', {
    ...(v as Partial<Deal>),
    deal_reference: ref,
    deal_type: dealType,
    deal_name: dealFolderName(ref, commodityShortName(commodityId), counterparty),
    commercial_status: (v.commercial_status as Deal['commercial_status'] | undefined) ?? 'agreement_reached',
    priority: 'normal',
    responsible_person: ctx.settings.user_name || null,
    creation_date: ctx.today,
    booking_required: !(dealType === 'sale' && salesF && ['EXW', 'FCA', 'FAS', 'FOB'].includes(salesF)),
  });
  if (typeof row.contracted_purchase_quantity === 'number' && typeof row.purchase_price_per_unit === 'number') row.purchase_contract_value = Math.round(row.contracted_purchase_quantity * row.purchase_price_per_unit * 100) / 100;
  if (typeof row.contracted_sales_quantity === 'number' && typeof row.selling_price_per_unit === 'number') row.sales_contract_value = Math.round(row.contracted_sales_quantity * row.selling_price_per_unit * 100) / 100;
  const deal = store.insert('deals', row as unknown as NewRow<'deals'>, w);
  result.created.push({ table: 'deals', id: deal.deal_id });
  for (const f of dealFields) result.applied.push({ target: 'deal', field: splitField(f.field).name, record_id: deal.deal_id, value: f.value, previous: null });
  // Required documents from the commodity defaults.
  const commodity = commodityId ? db.commodities.find((c) => c.commodity_id === commodityId) : null;
  for (const t of commodity?.default_required_documents ?? []) {
    const rd = store.insert(
      'requiredDocuments',
      blankRow('requiredDocuments', {
        deal_id: deal.deal_id,
        document_type: t,
        requirement_source: 'commodity_default',
        originals_required: t === 'bill_of_lading' ? 3 : 1,
        copies_required: t === 'bill_of_lading' ? 3 : 2,
        required_for: 'customer',
        requirement_status: 'required',
      }) as unknown as NewRow<'requiredDocuments'>,
      w,
    );
    result.created.push({ table: 'requiredDocuments', id: rd.required_document_id });
  }
  if (!commodity) result.warnings.push('No commodity recognised: add the required documents on the deal page.');
  return deal;
}

// ---------------------------------------------------------------- contracts

function applyContract(store: TradeStore, fields: ProposedField[], deal: Deal, doc: TradeDocument | null, type: DocumentType, w: WriteContext, result: ApplyResult): string | null {
  const db = store.getDb();
  const v: Record<string, unknown> = {};
  let suffixId: string | null = null;
  for (const f of fields) {
    const { name, recordId } = splitField(f.field);
    if (recordId) suffixId = recordId;
    if (isColumn('contract', name)) v[name] = coerce('contract', name, f.value);
  }
  const ref = (v.contract_reference as string | undefined) ?? null;
  const suffix = suffixId ? (store.get('contracts', suffixId) ?? null) : null;
  const existing: Contract | null = suffix && suffix.deal_id === deal.deal_id ? suffix : ref ? resolveContract(db, deal.deal_id, ref, null) : null;

  if (existing) {
    const changes = Object.entries(v).filter(([k, val]) => !sameValue(k, val, Array.isArray((existing as Record<string, unknown>)[k]) ? ((existing as Record<string, unknown>)[k] as string[]).join('; ') : (existing as Record<string, unknown>)[k]) && !(Array.isArray(val) && JSON.stringify(val) === JSON.stringify((existing as Record<string, unknown>)[k])));
    if (!changes.length && type !== 'contract_amendment') {
      result.warnings.push(`Contract ${existing.contract_reference ?? ''} version ${existing.version_number} already holds these values: no new version created.`);
      if (doc) store.update('contracts', existing.contract_id, { document_id: existing.document_id ?? doc.document_id }, w);
      return existing.contract_id;
    }
    const versions = db.contracts.filter((c) => c.deal_id === deal.deal_id && c.contract_reference && c.contract_reference === existing.contract_reference);
    const nextVersion = Math.max(existing.version_number, ...versions.map((c) => c.version_number)) + 1;
    const internal = sig(v.internal_signature_status) ?? existing.internal_signature_status;
    const counter = sig(v.counterparty_signature_status) ?? existing.counterparty_signature_status;
    const { contract_id: _id, created_at: _c, updated_at: _u, record_version: _r, archived: _a, ...base } = existing;
    void _id;
    void _c;
    void _u;
    void _r;
    void _a;
    const row = {
      ...base,
      ...(v as Partial<Contract>),
      contract_type: type === 'contract_amendment' ? 'amendment' : existing.contract_type,
      internal_signature_status: internal,
      counterparty_signature_status: counter,
      contract_status: contractStatusFor(internal, counter, existing.contract_status),
      version_number: nextVersion,
      supersedes_contract_id: existing.contract_id,
      document_id: doc?.document_id ?? null,
      source_email_id: doc?.source_email_id ?? null,
    } as NewRow<'contracts'>;
    const created = store.insert('contracts', row, w);
    store.update('contracts', existing.contract_id, { contract_status: 'superseded' }, { ...w, reason: `Replaced by version ${nextVersion}` });
    result.created.push({ table: 'contracts', id: created.contract_id });
    for (const [k, val] of changes) result.applied.push({ target: 'contract', field: k, record_id: created.contract_id, value: val as Value, previous: (existing as Record<string, unknown>)[k] as Value });
    return created.contract_id;
  }

  const direction = (v.contract_direction as 'purchase' | 'sale' | undefined) ?? (type === 'purchase_contract' ? 'purchase' : type === 'sales_contract' ? 'sale' : null);
  if (!direction) throw new Error('Say whether this contract is a purchase or a sale (contract direction) before approving.');
  const internal = sig(v.internal_signature_status) ?? 'pending';
  const counter = sig(v.counterparty_signature_status) ?? 'pending';
  const row = blankRow('contracts', {
    ...(v as Partial<Contract>),
    deal_id: deal.deal_id,
    contract_type: (v.contract_type as Contract['contract_type'] | undefined) ?? (type === 'contract_amendment' ? 'amendment' : 'contract'),
    contract_direction: direction,
    supplier_id: (v.supplier_id as string | undefined) ?? (direction === 'purchase' ? deal.supplier_id : null),
    customer_id: (v.customer_id as string | undefined) ?? (direction === 'sale' ? deal.customer_id : null),
    signature_required: true,
    internal_signature_status: internal,
    counterparty_signature_status: counter,
    contract_status: contractStatusFor(internal, counter, null),
    version_number: 1,
    document_id: doc?.document_id ?? null,
    source_email_id: doc?.source_email_id ?? null,
  });
  const created = store.insert('contracts', row as unknown as NewRow<'contracts'>, w);
  result.created.push({ table: 'contracts', id: created.contract_id });
  for (const [k, val] of Object.entries(v)) result.applied.push({ target: 'contract', field: k, record_id: created.contract_id, value: val as Value, previous: null });
  // A purchase-only (or sale-only) deal that now has both legs is a purchase-and-sale deal.
  const current = store.get('deals', deal.deal_id)!;
  if ((current.deal_type === 'purchase' && direction === 'sale') || (current.deal_type === 'sale' && direction === 'purchase')) {
    store.update('deals', deal.deal_id, { deal_type: 'back_to_back' }, { ...w, reason: 'Both purchase and sales contracts are now recorded' });
    result.applied.push({ target: 'deal', field: 'deal_type', record_id: deal.deal_id, value: 'back_to_back', previous: current.deal_type });
  }
  return created.contract_id;
}

// ---------------------------------------------------------------- bookings and shipments

function values(target: FieldTarget, fields: ProposedField[]): { v: Record<string, unknown>; recordId: string | null } {
  const v: Record<string, unknown> = {};
  let recordId: string | null = null;
  for (const f of fields) {
    const s = splitField(f.field);
    if (s.recordId) recordId = s.recordId;
    if (isColumn(target, s.name)) v[s.name] = coerce(target, s.name, f.value);
  }
  return { v, recordId };
}

function applyBooking(store: TradeStore, fields: ProposedField[], deal: Deal, doc: TradeDocument | null, ctx: ApplyContext, w: WriteContext, result: ApplyResult): { bookingId: string; shipmentId: string | null } {
  const db = store.getDb();
  const { v, recordId } = values('booking', fields);
  let booking: Booking | null = recordId ? (store.get('bookings', recordId) ?? null) : null;
  if (booking && booking.deal_id !== deal.deal_id) booking = null;
  if (!booking) booking = resolveBooking(db, deal.deal_id, (v.booking_reference as string | undefined) ?? null);
  if (booking) {
    const before = booking;
    booking = store.update('bookings', booking.booking_id, { ...(v as Partial<Booking>), document_id: doc?.document_id ?? booking.document_id }, w);
    for (const [k, val] of Object.entries(v)) if (!sameValue(k, val, (before as Record<string, unknown>)[k])) result.applied.push({ target: 'booking', field: k, record_id: booking.booking_id, value: val as Value, previous: (before as Record<string, unknown>)[k] as Value });
  } else {
    booking = store.insert(
      'bookings',
      blankRow('bookings', {
        ...(v as Partial<Booking>),
        deal_id: deal.deal_id,
        booking_required: true,
        booking_status: (v.booking_status as Booking['booking_status'] | undefined) ?? 'received',
        document_id: doc?.document_id ?? null,
      }) as unknown as NewRow<'bookings'>,
      w,
    );
    result.created.push({ table: 'bookings', id: booking.booking_id });
    for (const [k, val] of Object.entries(v)) result.applied.push({ target: 'booking', field: k, record_id: booking.booking_id, value: val as Value, previous: null });
  }

  // Link (or create) the shipment the booking is for.
  const fresh = store.getDb();
  let shipment: Shipment | null = booking.shipment_id ? (store.get('shipments', booking.shipment_id) ?? null) : null;
  if (!shipment) {
    const candidates = fresh.shipments.filter((s) => !s.archived && s.deal_id === deal.deal_id && (!s.booking_id || s.booking_id === booking!.booking_id));
    shipment = candidates.length === 1 ? candidates[0] : null;
  }
  if (!shipment && !fresh.shipments.some((s) => !s.archived && s.deal_id === deal.deal_id)) {
    const n = fresh.shipments.filter((s) => s.deal_id === deal.deal_id).length + 1;
    shipment = store.insert(
      'shipments',
      blankRow('shipments', {
        deal_id: deal.deal_id,
        booking_id: booking.booking_id,
        shipment_reference: `${deal.deal_reference}-${n}`,
        supplier_id: deal.supplier_id,
        customer_id: deal.customer_id,
        commodity: deal.product_description,
        expected_quantity: deal.contracted_sales_quantity ?? deal.contracted_purchase_quantity,
        quantity_unit: deal.quantity_unit,
        shipment_status: 'awaiting_supplier_preparation',
      }) as unknown as NewRow<'shipments'>,
      w,
    );
    result.created.push({ table: 'shipments', id: shipment.shipment_id });
  }
  if (!shipment) {
    result.warnings.push('The deal has several shipments: link the booking to its shipment on the deal page.');
    return { bookingId: booking.booking_id, shipmentId: null };
  }
  if (booking.shipment_id !== shipment.shipment_id) store.update('bookings', booking.booking_id, { shipment_id: shipment.shipment_id }, w);
  if (shipment.booking_id !== booking.booking_id) store.update('shipments', shipment.shipment_id, { booking_id: booking.booking_id }, w);
  syncShipment(
    store,
    shipment.shipment_id,
    {
      vessel_name: booking.vessel_name,
      voyage_number: booking.voyage_number,
      shipping_line: booking.shipping_line,
      port_of_loading: booking.port_of_loading,
      port_of_discharge: booking.port_of_discharge,
      estimated_departure: booking.estimated_departure,
      estimated_arrival: booking.estimated_arrival,
    },
    { overwrite: false, documentId: doc?.document_id ?? null, today: ctx.today },
    w,
    result,
  );
  return { bookingId: booking.booking_id, shipmentId: shipment.shipment_id };
}

/** Writes shipment values; ETD/ETA changes create tracking events and keep the first ETA. */
function syncShipment(
  store: TradeStore,
  shipmentId: string,
  patch: Partial<Shipment>,
  opts: { overwrite: boolean; documentId: string | null; today: string },
  w: WriteContext,
  result: ApplyResult,
) {
  const current = store.get('shipments', shipmentId);
  if (!current) return;
  const out: Partial<Shipment> = {};
  for (const [k, val] of Object.entries(patch) as [keyof Shipment, unknown][]) {
    if (val === null || val === undefined || val === '') continue;
    const cur = current[k];
    if (sameValue(k, val, cur)) continue;
    if (k === 'estimated_arrival') {
      (out as Record<string, unknown>).estimated_arrival = val;
      if (!current.original_eta) out.original_eta = (current.estimated_arrival ?? val) as string;
      const ev = store.insert(
        'trackingEvents',
        blankRow('trackingEvents', { shipment_id: shipmentId, deal_id: current.deal_id, event_type: 'eta_update', event_date: opts.today, value: val as string, location: current.port_of_discharge ?? (patch.port_of_discharge as string | null) ?? null, source: 'document', source_document_id: opts.documentId, notes: cur ? `Previous ETA ${cur}` : 'First ETA received' }) as unknown as NewRow<'trackingEvents'>,
        w,
      );
      result.created.push({ table: 'trackingEvents', id: ev.event_id });
    } else if (k === 'estimated_departure') {
      (out as Record<string, unknown>).estimated_departure = val;
      if (cur) {
        const ev = store.insert(
          'trackingEvents',
          blankRow('trackingEvents', { shipment_id: shipmentId, deal_id: current.deal_id, event_type: 'etd_update', event_date: opts.today, value: val as string, location: current.port_of_loading ?? null, source: 'document', source_document_id: opts.documentId, notes: `Previous ETD ${cur}` }) as unknown as NewRow<'trackingEvents'>,
          w,
        );
        result.created.push({ table: 'trackingEvents', id: ev.event_id });
      }
    } else if (k === 'actual_departure') {
      (out as Record<string, unknown>).actual_departure = val;
      const ev = store.insert(
        'trackingEvents',
        blankRow('trackingEvents', { shipment_id: shipmentId, deal_id: current.deal_id, event_type: 'departure', event_date: val as string, location: current.port_of_loading ?? null, source: 'document', source_document_id: opts.documentId }) as unknown as NewRow<'trackingEvents'>,
        w,
      );
      result.created.push({ table: 'trackingEvents', id: ev.event_id });
    } else if (!cur || opts.overwrite) {
      (out as Record<string, unknown>)[k] = val;
    }
  }
  if (Object.keys(out).length) {
    store.update('shipments', shipmentId, out, w);
    for (const [k, val] of Object.entries(out)) result.applied.push({ target: 'shipment', field: k, record_id: shipmentId, value: val as Value, previous: (current as Record<string, unknown>)[k] as Value });
  }
}

function applyShipment(store: TradeStore, fields: ProposedField[], deal: Deal, doc: TradeDocument | null, knownShipmentId: string | null, ctx: ApplyContext, w: WriteContext, result: ApplyResult): string | null {
  const db = store.getDb();
  const { v, recordId } = values('shipment', fields);
  let shipment = recordId ? (store.get('shipments', recordId) ?? null) : knownShipmentId ? (store.get('shipments', knownShipmentId) ?? null) : null;
  if (shipment && shipment.deal_id !== deal.deal_id) shipment = null;
  if (!shipment) shipment = resolveShipment(db, deal.deal_id, { blRef: (v.bill_of_lading_reference as string | undefined) ?? null });
  if (!shipment) {
    if (db.shipments.some((s) => !s.archived && s.deal_id === deal.deal_id)) {
      result.warnings.push('Several shipments on this deal: shipment details were not applied. Update the right shipment on the deal page.');
      for (const f of fields) result.skipped.push({ field: f.field, reason: 'shipment not identified' });
      return null;
    }
    const n = db.shipments.filter((s) => s.deal_id === deal.deal_id).length + 1;
    shipment = store.insert(
      'shipments',
      blankRow('shipments', { deal_id: deal.deal_id, shipment_reference: `${deal.deal_reference}-${n}`, supplier_id: deal.supplier_id, customer_id: deal.customer_id, commodity: deal.product_description, quantity_unit: deal.quantity_unit, shipment_status: 'awaiting_supplier_preparation' }) as unknown as NewRow<'shipments'>,
      w,
    );
    result.created.push({ table: 'shipments', id: shipment.shipment_id });
  }
  const status = v.shipment_status as Shipment['shipment_status'] | undefined;
  delete v.shipment_status;
  syncShipment(store, shipment.shipment_id, v as Partial<Shipment>, { overwrite: true, documentId: doc?.document_id ?? null, today: ctx.today }, w, result);
  if (status) {
    const before = store.get('shipments', shipment.shipment_id)!;
    store.update('shipments', shipment.shipment_id, { shipment_status: status }, w);
    result.applied.push({ target: 'shipment', field: 'shipment_status', record_id: shipment.shipment_id, value: status, previous: before.shipment_status });
  }
  return shipment.shipment_id;
}

function applyContainers(store: TradeStore, fields: ProposedField[], deal: Deal, shipmentId: string | null, w: WriteContext, result: ApplyResult) {
  const groups = new Map<string, ProposedField[]>();
  for (const f of fields) {
    const s = splitField(f.field);
    const key = s.recordId ? `id:${s.recordId}` : s.newKey ? `new:${s.newKey}` : 'new:?';
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const [key, fs] of groups) {
    const v: Record<string, unknown> = {};
    for (const f of fs) {
      const { name } = splitField(f.field);
      if (isColumn('container', name)) v[name] = coerce('container', name, f.value);
    }
    if (key.startsWith('id:')) {
      const id = key.slice(3);
      const before = store.get('containers', id);
      if (!before || before.deal_id !== deal.deal_id) continue;
      store.update('containers', id, v, w);
      for (const [k, val] of Object.entries(v)) if (!sameValue(k, val, (before as Record<string, unknown>)[k])) result.applied.push({ target: 'container', field: k, record_id: id, value: val as Value, previous: (before as Record<string, unknown>)[k] as Value });
    } else {
      const number = (v.container_number as string | undefined) ?? key.slice(4);
      if (!number || number === '?') continue;
      const shipment = shipmentId ?? resolveShipment(store.getDb(), deal.deal_id, { containers: [number] })?.shipment_id ?? null;
      const c = store.insert('containers', blankRow('containers', { ...v, container_number: number, deal_id: deal.deal_id, shipment_id: shipment }) as unknown as NewRow<'containers'>, w);
      result.created.push({ table: 'containers', id: c.container_id });
    }
  }
}

// ---------------------------------------------------------------- payments

function applyPayments(store: TradeStore, fields: ProposedField[], deal: Deal, doc: TradeDocument | null, type: DocumentType, review: ExtractionReview, w: WriteContext, result: ApplyResult) {
  if (type === 'commercial_invoice' || type === 'proforma_invoice') {
    for (const f of fields) result.skipped.push({ field: f.field, reason: 'an invoice is not evidence of payment' });
    return;
  }
  const explicit = review.commercial_event === 'payment_received' || review.commercial_event === 'payment_made';
  const { v, recordId } = values('payment', fields);
  if (!explicit) {
    for (const k of ['amount_paid', 'payment_status', 'payment_date']) {
      if (k in v) {
        delete v[k];
        result.skipped.push({ field: k, reason: 'no explicit payment evidence in this document' });
      }
    }
  }
  if (!Object.keys(v).length) return;
  const existing = recordId ? (store.get('payments', recordId) ?? null) : null;
  if (existing) {
    if (existing.deal_id !== deal.deal_id) return;
    store.update('payments', existing.payment_id, { ...v, supporting_document_id: doc?.document_id ?? existing.supporting_document_id }, w);
    for (const [k, val] of Object.entries(v)) result.applied.push({ target: 'payment', field: k, record_id: existing.payment_id, value: val as Value, previous: (existing as Record<string, unknown>)[k] as Value });
    return;
  }
  if (!explicit) return;
  const direction = v.payment_direction as 'incoming' | 'outgoing' | undefined;
  if (!direction) throw new Error('Say whether this payment was received or made (payment direction) before approving.');
  const p = store.insert(
    'payments',
    blankRow('payments', {
      ...v,
      deal_id: deal.deal_id,
      payment_direction: direction,
      payment_status: (v.payment_status as RowOf<'payments'>['payment_status'] | undefined) ?? 'paid',
      supporting_document_id: doc?.document_id ?? null,
    }) as unknown as NewRow<'payments'>,
    w,
  );
  result.created.push({ table: 'payments', id: p.payment_id });
}

// ---------------------------------------------------------------- filing

export function drivePathFor(db: Db, deal: Deal | null, type: DocumentType, stage: DocumentStage): string {
  if (!deal) return 'TradeDesk/99 - Documents Awaiting Classification';
  const name = (id: string | null) => (id ? (db.companies.find((c) => c.company_id === id)?.company_name ?? null) : null);
  const folder = dealFolderName(deal.deal_reference, commodityShortName(deal.commodity_id), name(deal.customer_id) ?? name(deal.supplier_id));
  return `TradeDesk/${deal.archived ? '02 - Completed Deals' : '01 - Active Deals'}/${folder}/${subfolderFor(type, stage)}`;
}

function fileDocument(
  store: TradeStore,
  doc: TradeDocument,
  own: ProposedField[],
  deal: Deal,
  type: DocumentType,
  links: { shipmentId: string | null; bookingId: string | null; contractId: string | null },
  ctx: ApplyContext,
  w: WriteContext,
  result: ApplyResult,
): TradeDocument {
  const db = store.getDb();
  const stage = doc.document_stage;
  const patch: Partial<TradeDocument> = {};
  const info: string[] = [];
  for (const f of own) {
    const { name } = splitField(f.field);
    if (isColumn('document', name) && name !== 'document_type' && name !== 'deal_id') (patch as Record<string, unknown>)[name] = coerce('document', name, f.value);
    else if (INFO_LABELS[name] && !name.startsWith('email_')) info.push(`${INFO_LABELS[name]}: ${f.value}`);
  }
  const blRef = (own.find((f) => f.field === 'document_reference')?.value as string | undefined) ?? doc.document_reference;
  const containers = String(own.find((f) => f.field === 'container_numbers')?.value ?? '')
    .split(/;\s*/)
    .filter(Boolean);
  const shipmentId = links.shipmentId ?? (isShippingDocument(type) ? (resolveShipment(db, deal.deal_id, { blRef: type === 'bill_of_lading' ? blRef : null, containers })?.shipment_id ?? null) : null);

  // Versions: same type and shipment in this deal.
  let version = 1;
  let supersedes: string | null = null;
  if (VERSIONED_TYPES(type)) {
    const previous = dealDocuments(db, deal.deal_id)
      .filter((d) => d.document_id !== doc.document_id && d.document_type === type && (d.shipment_id ?? null) === (shipmentId ?? null))
      .sort((a, b) => b.document_version - a.document_version);
    const latest = previous[0] ?? null;
    if (latest) {
      version = latest.document_version + 1;
      supersedes = latest.document_id;
      // Only a draft replacing a draft, or a final replacing a final, supersedes the previous one.
      if (stageGroup(latest.document_stage) === stageGroup(stage) && stageGroup(stage) !== 'copy' && latest.document_status !== 'superseded') {
        store.update('documents', latest.document_id, { document_status: 'superseded' }, { ...w, reason: `Replaced by version ${version}` });
        result.applied.push({ target: 'document', field: 'document_status', record_id: latest.document_id, value: 'superseded', previous: latest.document_status });
      }
    }
  }
  const next: Partial<TradeDocument> = {
    ...patch,
    deal_id: deal.deal_id,
    shipment_id: shipmentId ?? doc.shipment_id,
    booking_id: links.bookingId ?? doc.booking_id,
    contract_id: links.contractId ?? doc.contract_id,
    document_type: type,
    document_version: version,
    supersedes_document_id: supersedes,
    stored_filename: storedFilename({ dealReference: deal.deal_reference, type, stage, version, date: doc.received_date ?? ctx.today, originalFilename: doc.original_filename }),
    drive_path: drivePathFor(db, deal, type, stage),
    final_version_received_date: isShippingDocument(type) && isFinalStage(stage) ? (doc.final_version_received_date ?? doc.received_date) : doc.final_version_received_date,
    extraction_status: 'extracted',
    review_status: 'approved',
    notes: info.length ? [doc.notes, `Extracted: ${info.join('; ')}`].filter(Boolean).join('\n') : doc.notes,
  };
  const updated = store.update('documents', doc.document_id, next, w);
  for (const [k, val] of Object.entries(patch)) result.applied.push({ target: 'document', field: k, record_id: doc.document_id, value: val as Value, previous: (doc as Record<string, unknown>)[k] as Value });
  return updated;
}

// ---------------------------------------------------------------- other review actions

function closeWithoutApplying(store: TradeStore, extractionId: string, status: 'rejected' | 'unrelated', reason: string | null, ctx: ApplyContext) {
  return store.transaction((s) => {
    const review = s.get('extractionReviews', extractionId);
    if (!review) throw new Error('This review no longer exists.');
    if (review.review_status !== 'pending') throw new Error('This document has already been reviewed.');
    const w: WriteContext = { actor: ctx.actor, source: `extraction:${extractionId}`, reason: reason ?? undefined };
    if (review.document_id && s.get('documents', review.document_id)) {
      s.update('documents', review.document_id, { document_status: status, review_status: status }, w);
    }
    s.update('extractionReviews', extractionId, { review_status: status, reviewed_at: new Date().toISOString(), reviewer_decision: JSON.stringify({ action: status === 'rejected' ? 'reject' : 'mark_unrelated', reason, actor: ctx.actor }) }, w);
  });
}

export function rejectReview(store: TradeStore, extractionId: string, reason: string | null, ctx: ApplyContext): void {
  closeWithoutApplying(store, extractionId, 'rejected', reason, ctx);
}

export function markUnrelated(store: TradeStore, extractionId: string, reason: string | null, ctx: ApplyContext): void {
  closeWithoutApplying(store, extractionId, 'unrelated', reason, ctx);
}

/** Reprocess: replaces the proposals of a pending review with a new analysis. */
export function replaceAnalysis(
  store: TradeStore,
  extractionId: string,
  a: { documentType: DocumentType; stage: DocumentStage; dealId: string | null; level: ExtractionReview['match_level']; candidates: string[]; reasons: string[]; event: string | null; fields: ProposedField[]; ambiguities: string[]; injection: string[]; modelVersion: string },
  ctx: ApplyContext,
): void {
  store.transaction((s) => {
    const review = s.get('extractionReviews', extractionId);
    if (!review) throw new Error('This review no longer exists.');
    if (review.review_status !== 'pending') throw new Error('This document has already been reviewed.');
    const w: WriteContext = { actor: ctx.actor, source: `extraction:${extractionId}`, reason: 'Reprocessed' };
    s.update(
      'extractionReviews',
      extractionId,
      {
        document_type: a.documentType,
        proposed_deal_id: a.dealId,
        match_level: a.level,
        candidate_deal_ids: a.candidates,
        match_reasons: a.reasons,
        commercial_event: a.event,
        proposed_fields: a.fields,
        ambiguities: a.ambiguities,
        injection_warnings: a.injection,
        model_version: a.modelVersion,
        schema_version: PIPELINE_SCHEMA_VERSION,
        extraction_date: new Date().toISOString(),
      },
      w,
    );
    if (review.document_id && s.get('documents', review.document_id)) s.update('documents', review.document_id, { document_type: a.documentType, document_stage: a.stage }, w);
  });
}

export const DOCUMENT_TYPES = DocumentTypeVocab.values;
