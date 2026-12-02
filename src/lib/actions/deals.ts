/**
 * Deal actions: every write made from the Deals overview and the Deal workspace.
 * Pure functions over TradeStore. Each write is validated, versioned and logged by the store;
 * business records are never deleted (they are archived).
 */
import { DEFAULT_COMMODITIES, commodityShortName, dealFolderName } from '../domain/catalog';
import type { CommercialStatus, CompanyRole, ContractDirection, DocumentType, ExecutionStage, Label } from '../domain/enums';
import { blankRow } from '../domain/fields';
import type { Booking, Communication, Company, Container, Contract, Cost, Deal, FxRate, Payment, RequiredDocument, RowOf, Shipment, TradeDocument, VersionedTable } from '../domain/schemas';
import { isOpen } from '../engine/reminders';
import { normaliseContainerNumber } from '../engine/identifiers';
import { GENERATED_TEXT_MARKER } from '../engine/contractTemplates';
import { nextDealReference, type NewRow, type TradeStore, type WriteContext } from '../store/store';

export type WriteOpts = { source: string; expectedVersion?: number; reason?: string };

const ctxOf = (o: WriteOpts): WriteContext & { expectedVersion?: number } => ({
  actor: 'user',
  source: o.source,
  ...(o.reason ? { reason: o.reason } : {}),
  ...(o.expectedVersion !== undefined ? { expectedVersion: o.expectedVersion } : {}),
});

const round2 = (n: number) => Math.round(n * 100) / 100;
const product = (q: number | null | undefined, p: number | null | undefined) => (q !== null && q !== undefined && p !== null && p !== undefined ? round2(q * p) : null);

function requireReason(reason: string | null | undefined, what = 'this change'): string {
  const r = (reason ?? '').trim();
  if (!r) throw new Error(`A written reason is required for ${what}.`);
  return r;
}

function requireDate(date: string | null | undefined): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('A date written YYYY-MM-DD is required.');
  return date;
}

/** Inserts a row: every field not given is empty (null / [] / false). */
export function insertRow<T extends VersionedTable>(store: TradeStore, table: T, values: Partial<RowOf<T>>, opts: WriteOpts): RowOf<T> {
  return store.insert(table, blankRow(table, values) as unknown as NewRow<T>, ctxOf(opts));
}

export function updateRow<T extends VersionedTable>(store: TradeStore, table: T, id: string, patch: Partial<RowOf<T>>, opts: WriteOpts): RowOf<T> {
  return store.update(table, id, patch, ctxOf(opts));
}

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

export function createCompany(store: TradeStore, values: { company_name: string; roles: CompanyRole[]; country?: string | null }, opts: WriteOpts): Company {
  const name = values.company_name.trim();
  if (!name) throw new Error('A company name is required.');
  return insertRow(store, 'companies', { company_name: name, roles: values.roles, country: values.country ?? null }, opts);
}

// ---------------------------------------------------------------------------
// Deals
// ---------------------------------------------------------------------------

export type DealInput = Partial<Omit<Deal, 'deal_id' | 'deal_reference' | 'created_at' | 'updated_at' | 'record_version' | 'archived'>> & Pick<Deal, 'deal_type'>;

/**
 * Creates a deal with the next reference for the year, the required documents of its commodity
 * and, when ports or a quantity are known, a first shipment ("Lot 1").
 */
export function createDeal(store: TradeStore, input: DealInput, opts: { today: string; prefix: string; source?: string; createFirstShipment?: boolean }): Deal {
  const source = opts.source ?? 'new-deal';
  return store.transaction((s) => {
    const db = s.getDb();
    const year = Number(opts.today.slice(0, 4));
    const ref = nextDealReference(db, opts.prefix, year);
    const commodity = (input.commodity_id && (db.commodities.find((c) => c.commodity_id === input.commodity_id && !c.archived) ?? DEFAULT_COMMODITIES.find((c) => c.commodity_id === input.commodity_id))) || null;
    const companyName = (id: string | null | undefined) => (id ? (db.companies.find((c) => c.company_id === id)?.company_name ?? null) : null);
    const unit = input.quantity_unit ?? commodity?.default_quantity_unit ?? null;
    const short = commodityShortName(input.commodity_id ?? null) ?? commodity?.name_en ?? null;
    const name = input.deal_name?.trim() || dealFolderName(ref, short, companyName(input.customer_id) ?? companyName(input.supplier_id));

    const deal = insertRow(
      s,
      'deals',
      {
        ...input,
        deal_reference: ref,
        deal_name: name,
        quantity_unit: unit,
        creation_date: input.creation_date ?? opts.today,
        commercial_status: input.commercial_status ?? 'agreement_reached',
        priority: input.priority ?? 'normal',
        booking_required: input.booking_required ?? true,
        purchase_contract_value: input.purchase_contract_value ?? product(input.contracted_purchase_quantity, input.purchase_price_per_unit),
        sales_contract_value: input.sales_contract_value ?? product(input.contracted_sales_quantity, input.selling_price_per_unit),
        stage_override: null,
        stage_override_reason: null,
      },
      { source },
    );

    const quantity = deal.contracted_sales_quantity ?? deal.contracted_purchase_quantity;
    let shipment: Shipment | null = null;
    if (opts.createFirstShipment !== false && (deal.port_of_loading || deal.port_of_discharge || quantity !== null)) {
      shipment = insertRow(
        s,
        'shipments',
        {
          deal_id: deal.deal_id,
          shipment_reference: `${ref}-1`,
          supplier_id: deal.supplier_id,
          customer_id: deal.customer_id,
          commodity: deal.product_description ?? commodity?.name_en ?? null,
          expected_quantity: quantity,
          quantity_unit: unit,
          port_of_loading: deal.port_of_loading,
          port_of_discharge: deal.port_of_discharge,
          shipment_status: 'awaiting_supplier_preparation',
          notes: 'Lot 1',
        },
        { source },
      );
    }

    // A broker does not handle shipping documents: no checklist for intermediary deals.
    if (deal.deal_type !== 'intermediary') {
      const toCustomer = !!deal.customer_id && (deal.deal_type === 'back_to_back' || deal.deal_type === 'sale');
      for (const t of commodity?.default_required_documents ?? []) {
        insertRow(
          s,
          'requiredDocuments',
          {
            deal_id: deal.deal_id,
            shipment_id: shipment?.shipment_id ?? null,
            document_type: t,
            requirement_source: 'commodity_default',
            required_for: toCustomer ? 'customer' : 'other',
            requirement_status: 'required',
          },
          { source },
        );
      }
    }
    return deal;
  });
}

/** Saves deal fields. Contract values follow quantity × price unless they are given explicitly. */
export function updateDeal(store: TradeStore, deal: Deal, patch: Partial<Deal>, opts: WriteOpts): Deal {
  const next: Partial<Deal> = { ...patch };
  const merged = { ...deal, ...patch };
  if (('contracted_purchase_quantity' in patch || 'purchase_price_per_unit' in patch) && !('purchase_contract_value' in patch)) next.purchase_contract_value = product(merged.contracted_purchase_quantity, merged.purchase_price_per_unit);
  if (('contracted_sales_quantity' in patch || 'selling_price_per_unit' in patch) && !('sales_contract_value' in patch)) next.sales_contract_value = product(merged.contracted_sales_quantity, merged.selling_price_per_unit);
  return updateRow(store, 'deals', deal.deal_id, next, { ...opts, expectedVersion: opts.expectedVersion ?? deal.record_version });
}

/** Sets the overall stage by hand. The reason is kept on the deal and in the activity log. */
export function setStageOverride(store: TradeStore, deal: Deal, stage: ExecutionStage, reason: string, opts: WriteOpts): Deal {
  const r = requireReason(reason, 'a manual stage');
  return updateRow(store, 'deals', deal.deal_id, { stage_override: stage, stage_override_reason: r }, { ...opts, reason: r, expectedVersion: opts.expectedVersion ?? deal.record_version });
}

export function clearStageOverride(store: TradeStore, deal: Deal, opts: WriteOpts): Deal {
  return updateRow(store, 'deals', deal.deal_id, { stage_override: null, stage_override_reason: null }, { ...opts, reason: opts.reason ?? 'Manual stage cleared: back to the stage derived from the tracks.', expectedVersion: opts.expectedVersion ?? deal.record_version });
}

/** Cancels a deal or marks it disputed (reason required), or sets another commercial status. */
export function setCommercialStatus(store: TradeStore, deal: Deal, status: CommercialStatus, reason: string | null, opts: WriteOpts): Deal {
  const r = status === 'cancelled' || status === 'disputed' ? requireReason(reason, status === 'cancelled' ? 'cancelling a deal' : 'marking a deal disputed') : (reason ?? undefined);
  return updateRow(store, 'deals', deal.deal_id, { commercial_status: status }, { ...opts, reason: r, expectedVersion: opts.expectedVersion ?? deal.record_version });
}

export function archiveDeal(store: TradeStore, deal: Deal, opts: WriteOpts): Deal {
  return updateRow(store, 'deals', deal.deal_id, { archived: true }, { ...opts, expectedVersion: opts.expectedVersion ?? deal.record_version });
}

export function restoreDeal(store: TradeStore, deal: Deal, opts: WriteOpts): Deal {
  return updateRow(store, 'deals', deal.deal_id, { archived: false }, { ...opts, expectedVersion: opts.expectedVersion ?? deal.record_version });
}

/**
 * Completes a deal: marks it "completed" (manual stage with the reason) and archives it.
 * Every outstanding item (blocker) must be waived with its own written reason.
 * Open tasks you created yourself are closed as waived; reminder tasks close automatically.
 */
export function completeDeal(store: TradeStore, deal: Deal, waivers: { blocker: Label; reason: string }[], blockers: Label[], today: string, opts: WriteOpts): Deal {
  if (blockers.length) {
    for (const b of blockers) {
      const w = waivers.find((x) => x.blocker.en === b.en);
      if (!w || !w.reason.trim()) throw new Error(`Each outstanding item needs a written reason before the deal can be completed (missing: ${b.en}).`);
    }
  }
  const reason = blockers.length ? `Completed with waivers: ${waivers.map((w) => `${w.blocker.en} — ${w.reason.trim()}`).join(' | ')}` : 'Completed: every track is done.';
  return store.transaction((s) => {
    const withStage = updateRow(s, 'deals', deal.deal_id, { stage_override: 'completed', stage_override_reason: reason }, { ...opts, reason, expectedVersion: opts.expectedVersion ?? deal.record_version });
    for (const t of s.getDb().tasks) {
      if (t.deal_id === deal.deal_id && t.source !== 'rule' && isOpen(t)) {
        updateRow(s, 'tasks', t.task_id, { status: 'cancelled', closed_reason: 'waived', completion_date: today, notes: reason }, { ...opts, reason });
      }
    }
    return updateRow(s, 'deals', deal.deal_id, { archived: true }, { ...opts, reason, expectedVersion: withStage.record_version });
  });
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

export function nextContractVersion(contracts: Contract[], dealId: string, direction: ContractDirection): number {
  const versions = contracts.filter((c) => c.deal_id === dealId && c.contract_direction === direction).map((c) => c.version_number);
  return (versions.length ? Math.max(...versions) : 0) + 1;
}

/** Creates or edits a contract. Total value = quantity × unit price when left empty. */
export function saveContract(store: TradeStore, values: Partial<Contract>, existing: Contract | null, opts: WriteOpts): Contract {
  const merged = { ...(existing ?? {}), ...values } as Partial<Contract>;
  // The total follows quantity × price unless it was set to something else by hand.
  const followsProduct = !existing || merged.total_value === null || merged.total_value === undefined || merged.total_value === product(existing.quantity, existing.unit_price);
  const total = followsProduct ? (product(merged.quantity, merged.unit_price) ?? merged.total_value ?? null) : (merged.total_value ?? null);
  if (existing) {
    return updateRow(store, 'contracts', existing.contract_id, { ...values, total_value: total }, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version });
  }
  if (!values.deal_id || !values.contract_direction) throw new Error('A contract needs a deal and a direction (purchase or sale).');
  return insertRow(
    store,
    'contracts',
    {
      contract_type: 'contract',
      contract_status: 'being_prepared',
      internal_signature_status: 'pending',
      counterparty_signature_status: 'pending',
      signature_required: true,
      required_documents: [],
      ...values,
      version_number: values.version_number ?? nextContractVersion(store.list('contracts'), values.deal_id, values.contract_direction),
      total_value: total,
    },
    opts,
  );
}

/** A new version (amendment) of a contract. The previous version can be marked superseded. */
export function newContractVersion(store: TradeStore, previous: Contract, values: Partial<Contract>, markPreviousSuperseded: boolean, opts: WriteOpts): Contract {
  return store.transaction((s) => {
    const { contract_id: _id, created_at: _c, updated_at: _u, record_version: _r, archived: _a, ...rest } = previous;
    void _id;
    void _c;
    void _u;
    void _r;
    void _a;
    const next = saveContract(
      s,
      {
        ...rest,
        contract_status: 'being_prepared',
        internal_signature_status: 'pending',
        counterparty_signature_status: 'pending',
        sent_date: null,
        signed_date: null,
        document_id: null,
        source_email_id: null,
        total_value: null,
        ...values,
        version_number: nextContractVersion(s.list('contracts'), previous.deal_id ?? '', previous.contract_direction),
        supersedes_contract_id: previous.contract_id,
      },
      null,
      opts,
    );
    if (markPreviousSuperseded) updateRow(s, 'contracts', previous.contract_id, { contract_status: 'superseded' }, { ...opts, reason: `Replaced by version ${next.version_number}` });
    return next;
  });
}

export function markContractSent(store: TradeStore, c: Contract, date: string, opts: WriteOpts): Contract {
  requireDate(date);
  const bothSigned = c.internal_signature_status === 'signed' && c.counterparty_signature_status === 'signed';
  return updateRow(
    store,
    'contracts',
    c.contract_id,
    {
      sent_date: date,
      contract_status: bothSigned ? 'signed' : 'sent_to_counterparty',
      counterparty_signature_status: c.counterparty_signature_status === 'signed' || c.counterparty_signature_status === 'not_required' ? c.counterparty_signature_status : 'pending',
    },
    { ...opts, expectedVersion: opts.expectedVersion ?? c.record_version },
  );
}

/** Records signatures. The contract is "signed" once both sides are signed (or not required). */
export function markContractSigned(store: TradeStore, c: Contract, args: { date: string; internal: boolean; counterparty: boolean }, opts: WriteOpts): Contract {
  requireDate(args.date);
  if (!args.internal && !args.counterparty) throw new Error('Choose which signature was received.');
  const internal = args.internal ? 'signed' : c.internal_signature_status;
  const counterparty = args.counterparty ? 'signed' : c.counterparty_signature_status;
  const done = (s: string) => s === 'signed' || s === 'not_required';
  let status = c.contract_status;
  if (done(internal) && done(counterparty)) status = 'signed';
  else if (internal === 'signed') status = 'awaiting_counterparty_signature';
  else if (counterparty === 'signed') status = 'awaiting_manager_signature';
  return updateRow(
    store,
    'contracts',
    c.contract_id,
    { internal_signature_status: internal, counterparty_signature_status: counterparty, contract_status: status, signed_date: status === 'signed' ? args.date : c.signed_date },
    { ...opts, expectedVersion: opts.expectedVersion ?? c.record_version },
  );
}

/** Saves a contract prepared with the generator: status "being prepared", prepared by us, next version. */
export function saveGeneratedContract(
  store: TradeStore,
  args: { deal: Deal; direction: ContractDirection; text: string; templateName: string; reference: string | null; contractDate: string | null; requiredDocuments: DocumentType[]; supersedes: Contract | null; today: string },
  opts: WriteOpts,
): Contract {
  const { deal, direction } = args;
  const purchase = direction === 'purchase';
  const quantity = purchase ? deal.contracted_purchase_quantity : deal.contracted_sales_quantity;
  const price = purchase ? deal.purchase_price_per_unit : deal.selling_price_per_unit;
  return saveContract(
    store,
    {
      deal_id: deal.deal_id,
      contract_direction: direction,
      contract_type: args.supersedes ? 'amendment' : 'contract',
      originating_party: 'us',
      contract_status: 'being_prepared',
      contract_reference: args.reference,
      contract_date: args.contractDate,
      supplier_id: purchase ? deal.supplier_id : null,
      customer_id: purchase ? null : deal.customer_id,
      commodity: deal.product_description,
      quantity,
      quantity_unit: deal.quantity_unit,
      unit_price: price,
      currency: deal.currency,
      total_value: product(quantity, price),
      incoterm: purchase ? deal.purchase_incoterm : deal.sales_incoterm,
      incoterm_named_place: purchase ? deal.purchase_named_place : deal.sales_named_place,
      payment_terms: deal.payment_terms,
      required_documents: args.requiredDocuments,
      quantity_tolerance_pct: deal.quantity_tolerance_pct,
      supersedes_contract_id: args.supersedes?.contract_id ?? null,
      notes: `${GENERATED_TEXT_MARKER} ${args.templateName} · ${args.today}\n${args.text}`,
    },
    null,
    opts,
  );
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

export function saveBooking(store: TradeStore, values: Partial<Booking>, existing: Booking | null, opts: WriteOpts): Booking {
  return store.transaction((s) => {
    const b = existing
      ? updateRow(s, 'bookings', existing.booking_id, values, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
      : insertRow(s, 'bookings', { booking_required: true, booking_status: 'requested', ...values }, opts);
    linkBookingAndShipment(s, b.booking_id, b.shipment_id, opts);
    return b;
  });
}

function linkBookingAndShipment(store: TradeStore, bookingId: string, shipmentId: string | null, opts: WriteOpts) {
  if (!shipmentId) return;
  const sh = store.get('shipments', shipmentId);
  if (sh && !sh.booking_id) updateRow(store, 'shipments', sh.shipment_id, { booking_id: bookingId }, { source: opts.source });
}

export function markBookingFollowedUp(store: TradeStore, b: Booking, today: string, opts: WriteOpts): Booking {
  return updateRow(store, 'bookings', b.booking_id, { last_follow_up_date: today }, { ...opts, expectedVersion: opts.expectedVersion ?? b.record_version });
}

/** Records a replacement booking; the old one is kept, marked "replaced", and the lot follows the new one. */
export function replaceBooking(store: TradeStore, old: Booking, values: Partial<Booking>, opts: WriteOpts): Booking {
  return store.transaction((s) => {
    const next = insertRow(s, 'bookings', { booking_required: true, booking_status: 'requested', deal_id: old.deal_id, shipment_id: old.shipment_id, freight_forwarder_id: old.freight_forwarder_id, port_of_loading: old.port_of_loading, port_of_discharge: old.port_of_discharge, container_type: old.container_type, number_of_containers: old.number_of_containers, currency: old.currency, ...values, replaces_booking_id: old.booking_id }, opts);
    updateRow(s, 'bookings', old.booking_id, { booking_status: 'replaced' }, { ...opts, reason: `Replaced by booking ${next.booking_reference ?? next.booking_id}` });
    if (old.shipment_id) {
      const sh = s.get('shipments', old.shipment_id);
      if (sh && sh.booking_id === old.booking_id) updateRow(s, 'shipments', sh.shipment_id, { booking_id: next.booking_id }, opts);
    }
    return next;
  });
}

// ---------------------------------------------------------------------------
// Shipments and containers
// ---------------------------------------------------------------------------

/** Saves a lot. The first ETA ever recorded is kept as original_eta to measure slippage. */
export function saveShipment(store: TradeStore, values: Partial<Shipment>, existing: Shipment | null, opts: WriteOpts): Shipment {
  return store.transaction((s) => {
    const merged = { ...(existing ?? {}), ...values } as Partial<Shipment>;
    const patch: Partial<Shipment> = { ...values };
    if (!merged.original_eta && merged.estimated_arrival) patch.original_eta = merged.estimated_arrival;
    const sh = existing
      ? updateRow(s, 'shipments', existing.shipment_id, patch, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
      : insertRow(s, 'shipments', { shipment_status: 'awaiting_supplier_preparation', ...patch }, opts);
    if (sh.booking_id) {
      const b = s.get('bookings', sh.booking_id);
      if (b && !b.shipment_id) updateRow(s, 'bookings', b.booking_id, { shipment_id: sh.shipment_id }, { source: opts.source });
    }
    return sh;
  });
}

export function saveContainer(store: TradeStore, values: Partial<Container>, existing: Container | null, opts: WriteOpts): Container {
  const v = { ...values };
  if (typeof v.container_number === 'string') v.container_number = normaliseContainerNumber(v.container_number);
  if (!existing && !v.container_number) throw new Error('A container number is required.');
  return existing
    ? updateRow(store, 'containers', existing.container_id, v, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
    : insertRow(store, 'containers', v, opts);
}

// ---------------------------------------------------------------------------
// Payments, costs, exchange rates
// ---------------------------------------------------------------------------

export function savePayment(store: TradeStore, values: Partial<Payment>, existing: Payment | null, opts: WriteOpts): Payment {
  return existing
    ? updateRow(store, 'payments', existing.payment_id, values, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
    : insertRow(store, 'payments', { payment_status: 'expected', ...values }, opts);
}

/** Records money received (incoming) or paid (outgoing). Adds to what was already paid. */
export function recordPayment(store: TradeStore, p: Payment, args: { amount: number; date: string; bankReference: string | null; method?: Payment['payment_method'] }, opts: WriteOpts): Payment {
  requireDate(args.date);
  if (!Number.isFinite(args.amount) || args.amount <= 0) throw new Error('Enter the amount received or paid.');
  const paid = round2((p.amount_paid ?? 0) + args.amount);
  const status: Payment['payment_status'] = p.amount_due !== null && paid + 1e-9 < p.amount_due ? 'partially_paid' : 'paid';
  const bank = args.bankReference?.trim() ? (p.bank_reference ? `${p.bank_reference}; ${args.bankReference.trim()}` : args.bankReference.trim()) : p.bank_reference;
  return updateRow(
    store,
    'payments',
    p.payment_id,
    { amount_paid: paid, payment_date: args.date, payment_status: status, bank_reference: bank, payment_method: args.method ?? p.payment_method },
    { ...opts, expectedVersion: opts.expectedVersion ?? p.record_version },
  );
}

export function saveCost(store: TradeStore, values: Partial<Cost>, existing: Cost | null, opts: WriteOpts): Cost {
  return existing
    ? updateRow(store, 'costs', existing.cost_id, values, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
    : insertRow(store, 'costs', { figure_status: 'estimated', ...values }, opts);
}

export function addFxRate(store: TradeStore, values: Pick<FxRate, 'from_currency' | 'to_currency' | 'rate' | 'source'> & Partial<FxRate>, opts: WriteOpts): FxRate {
  if (!(values.rate > 0)) throw new Error('The rate must be a positive number.');
  if (!values.source?.trim()) throw new Error('Say where the rate comes from (bank, date of the transfer…).');
  return insertRow(store, 'fxRates', { ...values, from_currency: values.from_currency.toUpperCase(), to_currency: values.to_currency.toUpperCase() }, opts);
}

// ---------------------------------------------------------------------------
// Communications
// ---------------------------------------------------------------------------

/** A call, meeting, WhatsApp, email or note. A follow-up date creates a reminder. */
export function saveCommunication(store: TradeStore, values: Partial<Communication>, existing: Communication | null, opts: WriteOpts): Communication {
  return existing
    ? updateRow(store, 'communications', existing.communication_id, values, { ...opts, expectedVersion: opts.expectedVersion ?? existing.record_version })
    : insertRow(store, 'communications', { associated_document_ids: [], communication_direction: 'internal', channel: 'note', timestamp: new Date().toISOString(), ...values }, opts);
}

// ---------------------------------------------------------------------------
// Documents and requirements
// ---------------------------------------------------------------------------

export type DocumentEvent = 'sent_to_customer' | 'customer_approved' | 'corrections_requested' | 'final_received' | 'sent_to_bank' | 'received_by_bank' | 'released';

export const DOCUMENT_EVENT_LABELS: Record<DocumentEvent, Label> = {
  sent_to_customer: { en: 'Sent to customer', fr: 'Envoyé au client' },
  customer_approved: { en: 'Approved by customer', fr: 'Approuvé par le client' },
  corrections_requested: { en: 'Corrections requested', fr: 'Corrections demandées' },
  final_received: { en: 'Final version received', fr: 'Version définitive reçue' },
  sent_to_bank: { en: 'Sent to bank', fr: 'Envoyé à la banque' },
  received_by_bank: { en: 'Received by bank', fr: 'Reçu par la banque' },
  released: { en: 'Originals released', fr: 'Originaux libérés' },
};

/** Records what happened to a document, with its date (and details for corrections). */
export function recordDocumentEvent(store: TradeStore, doc: TradeDocument, event: DocumentEvent, date: string, details: string | null, opts: WriteOpts): TradeDocument {
  requireDate(date);
  let patch: Partial<TradeDocument>;
  switch (event) {
    case 'sent_to_customer':
      patch = { sent_to_customer_date: date, document_status: 'sent_to_customer' };
      break;
    case 'customer_approved':
      patch = { customer_approval_date: date, document_status: 'approved' };
      break;
    case 'corrections_requested':
      patch = { corrections_requested_date: date, correction_details: requireReason(details, 'a correction request (what must be corrected)'), document_status: 'corrections_requested' };
      break;
    case 'final_received':
      patch = { final_version_received_date: date };
      break;
    case 'sent_to_bank':
      patch = { sent_to_bank_date: date, document_status: 'sent_to_bank' };
      break;
    case 'received_by_bank':
      patch = { bank_receipt_date: date, document_status: 'received_by_bank' };
      break;
    case 'released':
      patch = { original_document_released_date: date, document_status: 'released' };
      break;
  }
  const reason = details?.trim() ? details.trim() : undefined;
  return updateRow(store, 'documents', doc.document_id, patch, { ...opts, reason: opts.reason ?? reason, expectedVersion: opts.expectedVersion ?? doc.record_version });
}

/** Same event on several documents at once (all or nothing). */
export function recordDocumentEvents(store: TradeStore, docs: TradeDocument[], event: DocumentEvent, date: string, details: string | null, opts: WriteOpts): TradeDocument[] {
  return store.transaction((s) => docs.map((d) => recordDocumentEvent(s, d, event, date, details, { source: opts.source, reason: opts.reason, expectedVersion: d.record_version })));
}

export function waiveRequirement(store: TradeStore, req: RequiredDocument, reason: string, opts: WriteOpts): RequiredDocument {
  const r = requireReason(reason, 'waiving a required document');
  return updateRow(store, 'requiredDocuments', req.required_document_id, { requirement_status: 'waived', waived_reason: r }, { ...opts, reason: r, expectedVersion: opts.expectedVersion ?? req.record_version });
}

export function restoreRequirement(store: TradeStore, req: RequiredDocument, opts: WriteOpts): RequiredDocument {
  return updateRow(store, 'requiredDocuments', req.required_document_id, { requirement_status: 'required', waived_reason: null }, { ...opts, expectedVersion: opts.expectedVersion ?? req.record_version });
}

export function addRequirement(
  store: TradeStore,
  values: { deal_id: string; shipment_id: string | null; document_type: DocumentType; required_for: RequiredDocument['required_for']; originals_required?: number | null; copies_required?: number | null; notes?: string | null; description?: string | null },
  opts: WriteOpts,
): RequiredDocument {
  return insertRow(store, 'requiredDocuments', { ...values, requirement_source: 'manual', requirement_status: 'required' }, opts);
}

/**
 * Draft contracts for a deal created from a confirmation (a pasted recap or an accepted quote):
 * one per leg the deal has (purchase from the supplier, sale to the customer), "being prepared",
 * filled from the deal's terms. The reminder engine then asks the trader to finish and send them:
 * he checks and approves, nothing is sent by TradeDesk. Legs without a counterparty are skipped
 * unless `always` (a contract he says is already signed); `directions` limits it to one side.
 */
export function draftContractsForDeal(store: TradeStore, deal: Deal, opts: WriteOpts & { today: string; origin: string; directions?: ContractDirection[]; always?: boolean }): Contract[] {
  const out: Contract[] = [];
  const short = deal.deal_reference.replace(/-\d{4}-/, '-');
  const legs: { dir: ContractDirection; party: string | null; qty: number | null; price: number | null; inc: string | null; place: string | null }[] = [
    { dir: 'purchase', party: deal.supplier_id, qty: deal.contracted_purchase_quantity, price: deal.purchase_price_per_unit, inc: deal.purchase_incoterm, place: deal.purchase_named_place },
    { dir: 'sale', party: deal.customer_id, qty: deal.contracted_sales_quantity, price: deal.selling_price_per_unit, inc: deal.sales_incoterm, place: deal.sales_named_place },
  ];
  for (const leg of legs) {
    const hasLeg = leg.dir === 'purchase' ? deal.deal_type !== 'sale' : deal.deal_type !== 'purchase';
    if (opts.directions && !opts.directions.includes(leg.dir)) continue;
    if (!hasLeg || (!leg.party && !opts.always) || deal.deal_type === 'intermediary') continue;
    out.push(
      saveContract(
        store,
        {
          deal_id: deal.deal_id,
          contract_direction: leg.dir,
          contract_reference: `${leg.dir === 'purchase' ? 'PC' : 'SC'}-${short}`,
          originating_party: 'us',
          supplier_id: leg.dir === 'purchase' ? leg.party : null,
          customer_id: leg.dir === 'sale' ? leg.party : null,
          commodity: deal.product_description,
          quantity: leg.qty,
          quantity_unit: deal.quantity_unit,
          unit_price: leg.price,
          currency: deal.currency,
          incoterm: leg.inc,
          incoterm_named_place: leg.place,
          payment_terms: deal.payment_terms,
          quantity_tolerance_pct: deal.quantity_tolerance_pct,
          contract_date: opts.today,
          notes: `Draft prepared from ${opts.origin}: check the terms before sending.`,
        },
        null,
        opts,
      ),
    );
  }
  return out;
}
