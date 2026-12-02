/**
 * Turns the facts, events and deal match into proposed field updates (ProposedField[]), each
 * tied to the record it would change, with the value currently stored and a conflict flag.
 * Nothing is written here.
 */
import { isShippingDocument } from '../domain/catalog';
import type { DocumentType } from '../domain/enums';
import type { Contract, Db, Deal, FieldTarget, ProposedField } from '../domain/schemas';
import { findPort } from '../tracking/ports';
import type { AppSettings } from '../settings';
import { companyInValue, mentionsUs, type CompanyHit } from './companies';
import { eventSubject } from './events';
import type { Fact, Facts } from './facts';
import {
  contractsWithReference,
  dealDocuments,
  isColumn,
  isConflict,
  isFinalStage,
  joinField,
  latestVersions,
  recordOf,
  resolveBooking,
  resolveContract,
  resolvePayment,
  resolveShipment,
  splitField,
} from './records';
import { clip } from './text';
import type { Classification, ContractRelation, DetectedEvent, Line, SourceMeta } from './types';

type Value = string | number | boolean | null;
type Source = { evidence: string; page: number | null; certainty?: 'explicit' | 'inferred'; confidence?: 'high' | 'medium' | 'low' } | null;

export type ProposalInput = {
  db: Db;
  settings: AppSettings;
  type: DocumentType;
  classification: Classification;
  facts: Facts;
  events: DetectedEvent[];
  deal: Deal | null;
  relation: ContractRelation | null;
  meta: SourceMeta;
  companies: CompanyHit[];
  newDealRef: string | null;
  lines: Line[];
};

/** Incoming when we are the beneficiary or the customer reports paying; outgoing when we are the payer. */
export function paymentDirection(p: Pick<ProposalInput, 'facts' | 'db' | 'settings' | 'companies'>, deal: Deal | null): 'incoming' | 'outgoing' | null {
  const payerUs = p.facts.payer ? mentionsUs(p.facts.payer.value, p.db, p.settings) : false;
  const payeeUs = p.facts.payee ? mentionsUs(p.facts.payee.value, p.db, p.settings) : false;
  if (payeeUs && !payerUs) return 'incoming';
  if (payerUs && !payeeUs) return 'outgoing';
  const senderCo = p.companies.find((c) => c.via === 'email_domain')?.company ?? null;
  if (deal && senderCo) {
    if (senderCo.company_id === deal.customer_id) return 'incoming';
    if (senderCo.company_id === deal.supplier_id) return 'outgoing'; // the supplier confirms our payment
  }
  return null;
}

export function contractDirection(type: DocumentType, cls: Classification, existing: Contract | null): 'purchase' | 'sale' | null {
  if (type === 'purchase_contract') return 'purchase';
  if (type === 'sales_contract') return 'sale';
  if (cls.ourRole === 'buyer') return 'purchase';
  if (cls.ourRole === 'seller') return 'sale';
  return existing?.contract_direction ?? null;
}

function termsDiffer(existing: Contract, facts: Facts): string[] {
  const diffs: string[] = [];
  const cmp = (label: string, a: number | string | null | undefined, b: number | string | null | undefined) => {
    if (a === null || a === undefined || b === null || b === undefined) return;
    if (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) > 0.0005 * Math.max(a, b) : String(a).toUpperCase() !== String(b).toUpperCase()) diffs.push(label);
  };
  cmp('quantity', existing.quantity, facts.quantity?.value.value);
  cmp('price', existing.unit_price, facts.unitPrice?.value.amount);
  cmp('currency', existing.currency, facts.unitPrice?.value.currency ?? facts.totalAmount?.value.currency);
  cmp('Incoterm', existing.incoterm, facts.incoterm?.value.incoterm);
  cmp('total value', existing.total_value, facts.totalAmount?.value.amount);
  return diffs;
}

export function contractRelation(db: Db, deal: Deal | null, type: DocumentType, facts: Facts, cls: Classification): ContractRelation {
  const ref = facts.documentReference?.value ?? null;
  if (!deal) {
    const elsewhere = ref ? contractsWithReference(db, ref) : [];
    if (elsewhere.length) return { kind: 'duplicate', existingContractId: elsewhere[0].contract_id, note: `Contract ${ref} already exists in TradeDesk` };
    return { kind: 'new', existingContractId: null, note: 'No existing deal matches: a new deal is proposed' };
  }
  const existing = ref ? resolveContract(db, deal.deal_id, ref, null) : null;
  if (existing) {
    if (type === 'contract_amendment') return { kind: 'amendment', existingContractId: existing.contract_id, note: `Amendment to contract ${existing.contract_reference} (version ${existing.version_number})` };
    const newSignature =
      cls.signatures.length > 0 && (existing.counterparty_signature_status !== 'signed' || existing.internal_signature_status !== 'signed');
    const diffs = termsDiffer(existing, facts);
    if (newSignature || diffs.length) {
      return {
        kind: 'new_version',
        existingContractId: existing.contract_id,
        note: `New version of contract ${existing.contract_reference} (version ${existing.version_number} is kept)${newSignature ? ': now signed' : ''}${diffs.length ? `; terms differ: ${diffs.join(', ')}` : ''}`,
      };
    }
    return { kind: 'duplicate', existingContractId: existing.contract_id, note: `Same content as contract ${existing.contract_reference} version ${existing.version_number}: nothing new to record` };
  }
  const direction = contractDirection(type, cls, null);
  const sameDir = direction ? resolveContract(db, deal.deal_id, null, direction) : null;
  if (sameDir) {
    return { kind: 'conflicting_leg', existingContractId: sameDir.contract_id, note: `Deal ${deal.deal_reference} already has a ${direction} contract (${sameDir.contract_reference ?? 'no reference'}) with a different reference` };
  }
  const otherDir = direction ? resolveContract(db, deal.deal_id, null, direction === 'purchase' ? 'sale' : 'purchase') : null;
  if (otherDir) return { kind: 'other_leg', existingContractId: null, note: `Other leg of deal ${deal.deal_reference}: the ${direction === 'sale' ? 'purchase' : 'sales'} contract ${otherDir.contract_reference ?? ''} is kept as it is` };
  return { kind: 'new', existingContractId: null, note: `First contract recorded on deal ${deal.deal_reference}` };
}

export function buildProposals(p: ProposalInput): { fields: ProposedField[]; ambiguities: string[] } {
  const { db, facts, deal, type, classification: cls, meta } = p;
  const out: ProposedField[] = [];
  const ambiguities: string[] = [];
  const add = (target: FieldTarget, field: string, value: Value | undefined, src: Source | Fact<unknown>, opts: { certainty?: 'explicit' | 'inferred'; confidence?: 'high' | 'medium' | 'low'; alternatives?: string[] } = {}) => {
    if (value === null || value === undefined || value === '') return;
    if (out.some((f) => f.target === target && f.field === field)) return;
    out.push({
      target,
      field,
      value,
      evidence: src?.evidence ? clip(src.evidence) : null,
      page: src?.page ?? null,
      certainty: opts.certainty ?? src?.certainty ?? 'explicit',
      confidence: opts.confidence ?? src?.confidence ?? 'high',
      alternatives: opts.alternatives ?? (src && 'alternatives' in src && Array.isArray(src.alternatives) ? src.alternatives : []),
      existing_value: null,
      conflict: false,
    });
  };
  const dateSrc: Source = meta.email?.date
    ? { evidence: `E-mail dated ${meta.email.date}${meta.email.from.address ? ` from ${meta.email.from.address}` : ''}`, page: null }
    : facts.documentDate
      ? facts.documentDate
      : { evidence: `Received ${meta.receivedDate}`, page: null, certainty: 'inferred', confidence: 'medium' };
  const eventDate = meta.email?.date ?? facts.documentDate?.value ?? meta.receivedDate;
  const isContract = type === 'purchase_contract' || type === 'sales_contract' || type === 'contract_amendment';

  // ------------------------------------------------------------ document (the file itself)
  if (facts.documentReference && type !== 'payment_proof' && type !== 'correspondence') add('document', 'document_reference', facts.documentReference.value, facts.documentReference);
  if (facts.documentDate) add('document', 'document_date', facts.documentDate.value, facts.documentDate);

  // ------------------------------------------------------------ contracts
  if (isContract) {
    const rel = p.relation;
    const existing = rel?.existingContractId ? (db.contracts.find((c) => c.contract_id === rel.existingContractId) ?? null) : null;
    const direction = contractDirection(type, cls, existing);
    const suffix = existing && rel && rel.kind !== 'conflicting_leg' ? existing.contract_id : null;
    const cf = (name: string, value: Value | undefined, src: Source | Fact<unknown>, opts?: Parameters<typeof add>[4]) => add('contract', joinField(name, suffix), value, src, opts);
    if (!direction) ambiguities.push('Cannot tell whether this is a purchase or a sales contract: our company is not named as buyer or seller.');
    cf('contract_reference', facts.documentReference?.value, facts.documentReference);
    if (!existing) {
      cf('contract_direction', direction, { evidence: cls.reason ?? '', page: 1, certainty: 'inferred', confidence: 'high' });
      cf('contract_type', type === 'contract_amendment' ? 'amendment' : 'contract', { evidence: cls.reason ?? '', page: 1, certainty: 'inferred', confidence: 'high' });
    }
    cf('contract_date', facts.documentDate?.value, facts.documentDate);
    cf('commodity', facts.commodityText?.value, facts.commodityText);
    cf('quality_specifications', facts.quality?.value, facts.quality);
    if (facts.quantity) {
      cf('quantity', facts.quantity.value.value, facts.quantity);
      cf('quantity_unit', facts.quantity.value.unit, facts.quantity);
    }
    if (facts.unitPrice) {
      cf('unit_price', facts.unitPrice.value.amount, facts.unitPrice);
      cf('currency', facts.unitPrice.value.currency, facts.unitPrice);
    }
    if (facts.totalAmount) cf('total_value', facts.totalAmount.value.amount, facts.totalAmount);
    if (facts.incoterm) {
      cf('incoterm', facts.incoterm.value.incoterm, facts.incoterm);
      cf('incoterm_named_place', facts.incoterm.value.place, facts.incoterm);
    }
    cf('shipment_period_start', facts.periodStart?.value, facts.periodStart);
    cf('shipment_period_end', facts.periodEnd?.value, facts.periodEnd);
    cf('payment_terms', facts.paymentTerms?.value, facts.paymentTerms);
    if (facts.requiredDocs) cf('required_documents', facts.requiredDocs.value.join('; '), facts.requiredDocs);
    cf('quantity_tolerance_pct', facts.tolerancePct?.value, facts.tolerancePct);
    const sellerCo = facts.seller ? companyInValue(facts.seller.value, db, p.settings) : null;
    const buyerCo = facts.buyer ? companyInValue(facts.buyer.value, db, p.settings) : null;
    if (direction === 'purchase') {
      if (sellerCo) cf('supplier_id', sellerCo.company_id, facts.seller);
      else if (facts.seller && !mentionsUs(facts.seller.value, db, p.settings)) ambiguities.push(`Seller “${clip(facts.seller.value, 80)}” is not in your company list. Add the company first if you want it linked.`);
    }
    if (direction === 'sale') {
      if (buyerCo) cf('customer_id', buyerCo.company_id, facts.buyer);
      else if (facts.buyer && !mentionsUs(facts.buyer.value, db, p.settings)) ambiguities.push(`Buyer “${clip(facts.buyer.value, 80)}” is not in your company list. Add the company first if you want it linked.`);
    }
    // Signatures: a party is "signed" only when the document shows its named signature.
    const counterRole = direction === 'purchase' ? 'seller' : direction === 'sale' ? 'buyer' : null;
    const ourRole = direction === 'purchase' ? 'buyer' : direction === 'sale' ? 'seller' : null;
    const theirs = cls.signatures.find((s) => s.role === counterRole);
    const ours = cls.signatures.find((s) => s.role === ourRole);
    const unnamed = cls.signatures.find((s) => s.role === 'other' || s.role === 'shipper');
    if (theirs) cf('counterparty_signature_status', 'signed', { evidence: theirs.evidence, page: theirs.page });
    if (ours) cf('internal_signature_status', 'signed', { evidence: ours.evidence, page: ours.page });
    if (!theirs && unnamed) {
      cf('counterparty_signature_status', 'signed', { evidence: unnamed.evidence, page: unnamed.page }, { certainty: 'inferred', confidence: 'low' });
      ambiguities.push('The contract is signed, but the signature does not say for which party. Check before approving.');
    }
    // Never assume unsigned = signed: without a named signature nothing is proposed for the signature status.
    if (rel && (rel.kind === 'duplicate' || rel.kind === 'conflicting_leg')) ambiguities.push(rel.note);

    // Deal fields for a new deal or for the other leg of an existing deal.
    const newDeal = !deal;
    const otherLeg = rel?.kind === 'other_leg' || (rel?.kind === 'new' && !!deal);
    if ((newDeal || otherLeg) && direction) {
      const df = (name: string, value: Value | undefined, src: Source | Fact<unknown>, opts?: Parameters<typeof add>[4]) => add('deal', name, value, src, opts);
      if (newDeal) {
        df('deal_reference', p.newDealRef, { evidence: `Next free reference with prefix ${p.settings.reference_prefix}`, page: null, certainty: 'inferred', confidence: 'medium' });
        df('deal_type', direction, { evidence: cls.reason ?? '', page: 1, certainty: 'inferred', confidence: 'medium' });
        df('commercial_status', 'agreement_reached', { evidence: 'A contract has been issued for this business', page: 1, certainty: 'inferred', confidence: 'medium' });
        df('commodity_id', facts.commodityId?.value, facts.commodityId);
        df('product_description', facts.commodityText?.value, facts.commodityText);
        df('currency', facts.unitPrice?.value.currency ?? facts.totalAmount?.value.currency, facts.unitPrice ?? facts.totalAmount);
        df('quantity_unit', facts.quantity?.value.unit, facts.quantity);
        df('payment_terms', facts.paymentTerms?.value, facts.paymentTerms);
        df('quantity_tolerance_pct', facts.tolerancePct?.value, facts.tolerancePct);
      } else if (deal && (deal.deal_type === 'purchase' || deal.deal_type === 'sale') && deal.deal_type !== direction) {
        df('deal_type', 'back_to_back', { evidence: rel?.note ?? '', page: null, certainty: 'inferred', confidence: 'high' });
      }
      const price = facts.unitPrice && (!facts.unitPrice.value.perUnit || facts.unitPrice.value.perUnit === facts.quantity?.value.unit) ? facts.unitPrice : null;
      if (facts.unitPrice && !price) ambiguities.push(`Price is per ${facts.unitPrice.value.perUnit} but the quantity is in ${facts.quantity?.value.unit ?? 'an unstated unit'}; the deal price was not set.`);
      const placePort = facts.incoterm?.value.place ? findPort(facts.incoterm.value.place) : null;
      if (direction === 'purchase') {
        if (sellerCo) df('supplier_id', sellerCo.company_id, facts.seller);
        df('contracted_purchase_quantity', facts.quantity?.value.value, facts.quantity);
        df('purchase_price_per_unit', price?.value.amount, price);
        df('purchase_incoterm', facts.incoterm?.value.incoterm, facts.incoterm);
        df('purchase_named_place', facts.incoterm?.value.place, facts.incoterm);
        df('country_of_origin', facts.originCountry?.value, facts.originCountry);
        if (facts.pol) df('port_of_loading', facts.pol.value, facts.pol);
        else if (placePort && ['FOB', 'FAS', 'FCA'].includes(facts.incoterm!.value.incoterm)) df('port_of_loading', placePort.code, facts.incoterm, { certainty: 'inferred', confidence: 'medium' });
      } else {
        if (buyerCo) df('customer_id', buyerCo.company_id, facts.buyer);
        df('contracted_sales_quantity', facts.quantity?.value.value, facts.quantity);
        df('selling_price_per_unit', price?.value.amount, price);
        df('sales_incoterm', facts.incoterm?.value.incoterm, facts.incoterm);
        df('sales_named_place', facts.incoterm?.value.place, facts.incoterm);
        if (facts.pod) df('port_of_discharge', facts.pod.value, facts.pod);
        else if (placePort && ['CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'].includes(facts.incoterm!.value.incoterm)) {
          df('port_of_discharge', placePort.code, facts.incoterm, { certainty: 'inferred', confidence: 'medium' });
          df('country_of_destination', placePort.country, facts.incoterm, { certainty: 'inferred', confidence: 'medium' });
        }
        if (newDeal) df('country_of_origin', facts.originCountry?.value, facts.originCountry);
      }
    }
  }

  // ------------------------------------------------------------ booking
  if ((type === 'booking_confirmation' || type === 'booking_request') && deal) {
    const bookingRef = facts.documentReference?.value ?? null;
    const booking = resolveBooking(db, deal.deal_id, bookingRef);
    const bf = (name: string, value: Value | undefined, src: Source | Fact<unknown>, opts?: Parameters<typeof add>[4]) => add('booking', joinField(name, booking?.booking_id ?? null), value, src, opts);
    bf('booking_reference', bookingRef, facts.documentReference);
    const confirmed = p.events.find((e) => e.event === 'booking_confirmed');
    if (confirmed) {
      bf('booking_status', 'confirmed', { evidence: confirmed.evidence, page: confirmed.page });
      bf('confirmation_date', facts.documentDate?.value ?? meta.email?.date ?? null, facts.documentDate ?? dateSrc);
    }
    bf('vessel_name', facts.vessel?.value, facts.vessel);
    bf('voyage_number', facts.voyage?.value, facts.voyage);
    bf('shipping_line', facts.shippingLine?.value, facts.shippingLine);
    bf('port_of_loading', facts.pol?.value, facts.pol);
    bf('port_of_discharge', facts.pod?.value, facts.pod);
    bf('estimated_departure', facts.etd?.value, facts.etd);
    bf('estimated_arrival', facts.eta?.value, facts.eta);
    bf('cargo_cutoff_date', facts.cargoCutoff?.value, facts.cargoCutoff);
    bf('documentation_cutoff_date', facts.docCutoff?.value, facts.docCutoff);
    if (facts.equipment) {
      bf('number_of_containers', facts.equipment.value.count, facts.equipment);
      bf('container_type', facts.equipment.value.type, facts.equipment);
    }
    // The vessel's IMO number (only with a valid check digit) goes on the booking's shipment, where
    // vessel tracking reads it (live AIS map, carrier events).
    if (facts.imo && facts.imo.confidence === 'high' && booking?.shipment_id) add('shipment', joinField('vessel_imo', booking.shipment_id), facts.imo.value, facts.imo);
    const fwd = p.companies.find((c) => c.company.roles.includes('freight_forwarder'));
    if (fwd) bf('freight_forwarder_id', fwd.company.company_id, { evidence: fwd.line?.text ?? `Sender domain ${fwd.name}`, page: fwd.line?.page ?? null });
  }

  // ------------------------------------------------------------ shipping documents
  if (isShippingDocument(type)) {
    const blRef = type === 'bill_of_lading' ? (facts.documentReference?.value ?? null) : (facts.labelledRefs.find((r) => r.kind === 'bill_of_lading')?.value ?? null);
    const shipment = deal ? resolveShipment(db, deal.deal_id, { blRef, containers: facts.containers.map((c) => c.number) }) : null;
    if (type === 'bill_of_lading' && deal) {
      const sf = (name: string, value: Value | undefined, src: Source | Fact<unknown>, opts?: Parameters<typeof add>[4]) => add('shipment', joinField(name, shipment?.shipment_id ?? null), value, src, opts);
      sf('bill_of_lading_reference', facts.documentReference?.value, facts.documentReference);
      sf('vessel_name', facts.vessel?.value, facts.vessel);
      if (facts.imo && facts.imo.confidence === 'high') sf('vessel_imo', facts.imo.value, facts.imo);
      sf('voyage_number', facts.voyage?.value, facts.voyage);
      sf('port_of_loading', facts.pol?.value, facts.pol);
      sf('port_of_discharge', facts.pod?.value, facts.pod);
      if (!shipment) ambiguities.push(`Deal ${deal.deal_reference} has no single shipment this B/L clearly belongs to; shipment details will be added to a new shipment unless you choose one.`);
    }
    // Info kept with the document.
    add('document', 'net_weight_kg', facts.netKg?.value, facts.netKg);
    add('document', 'gross_weight_kg', facts.grossKg?.value, facts.grossKg);
    if (facts.packages) add('document', 'packages', facts.packages.value.count, facts.packages);
    add('document', 'consignee', facts.consignee?.value, facts.consignee);
    add('document', 'notify_party', facts.notify?.value, facts.notify);
    add('document', 'shipper', facts.shipper?.value, facts.shipper);
    if (facts.containers.length) add('document', 'container_numbers', facts.containers.map((c) => c.number).join('; '), { evidence: facts.containers[0].evidence, page: facts.containers[0].page });
    if (deal) {
      const single = facts.containers.length === 1;
      for (const c of facts.containers.filter((x) => x.valid)) {
        const row = db.containers.find((r) => !r.archived && r.container_number === c.number);
        if (row && row.deal_id !== deal.deal_id) {
          ambiguities.push(`Container ${c.number} is recorded on another deal.`);
          continue;
        }
        const key = row ? { id: row.container_id, nk: null } : { id: null, nk: c.number };
        const kf = (name: string, value: Value | undefined, src: Source | Fact<unknown>) => add('container', joinField(name, key.id, key.nk), value, src);
        if (!row) kf('container_number', c.number, { evidence: c.evidence, page: c.page });
        kf('seal_number', c.seal, { evidence: c.evidence, page: c.page });
        kf('packages', c.packages ?? (single ? facts.packages?.value.count : null), c.packages !== null ? { evidence: c.evidence, page: c.page } : facts.packages);
        kf('package_type', single && facts.packages?.value.type ? facts.packages.value.type : null, facts.packages);
        kf('net_weight_kg', c.netKg ?? (single ? facts.netKg?.value : null), c.netKg !== null ? { evidence: c.evidence, page: c.page } : facts.netKg);
        kf('gross_weight_kg', c.grossKg ?? (single ? facts.grossKg?.value : null), c.grossKg !== null ? { evidence: c.evidence, page: c.page } : facts.grossKg);
      }
    }
  }

  // ------------------------------------------------------------ invoices: facts only, never a payment
  if (type === 'commercial_invoice' || type === 'proforma_invoice') {
    if (facts.totalAmount) {
      add('document', 'total_amount', facts.totalAmount.value.amount, facts.totalAmount);
      add('document', 'currency', facts.totalAmount.value.currency, facts.totalAmount);
    }
    if (facts.balanceDue) add('document', 'balance_due', facts.balanceDue.value.amount, facts.balanceDue);
    if (facts.quantity) add('document', 'quantity', facts.quantity.value.value, facts.quantity);
    if (facts.unitPrice) add('document', 'unit_price', facts.unitPrice.value.amount, facts.unitPrice);
  }

  // ------------------------------------------------------------ payments (explicit payment evidence only)
  const payEvent = p.events.find((e) => e.event === 'payment_received' || e.event === 'payment_made');
  if (payEvent && deal && type !== 'commercial_invoice' && type !== 'proforma_invoice') {
    const amount = facts.paymentAmount ?? facts.totalAmount;
    const senderCo = p.companies.find((c) => c.via === 'email_domain')?.company ?? null;
    const finalDirection = paymentDirection(p, deal);
    if (!amount) {
      ambiguities.push('A payment is mentioned but no amount could be read: nothing will be marked paid.');
    } else {
      const refs = [...facts.knownRefs.map((k) => k.value), ...facts.labelledRefs.map((r) => r.value)];
      const { payment, how } = resolvePayment(db, deal.deal_id, { direction: finalDirection, amount: amount.value.amount, refs });
      const date = facts.valueDate?.value ?? meta.email?.date ?? null;
      const dateFact = facts.valueDate ?? (meta.email?.date ? dateSrc : null);
      const pf = (name: string, value: Value | undefined, src: Source | Fact<unknown>, opts?: Parameters<typeof add>[4]) => add('payment', joinField(name, payment?.payment_id ?? null, payment ? null : 'payment'), value, src, opts);
      if (payment) {
        const total = Math.round(((payment.amount_paid ?? 0) + amount.value.amount) * 100) / 100;
        const due = payment.amount_due;
        pf('amount_paid', payment.amount_paid ? total : amount.value.amount, amount);
        pf('currency', amount.value.currency, amount);
        pf('payment_date', date, dateFact);
        pf('payment_status', due !== null && total + 0.005 < due ? 'partially_paid' : 'paid', { evidence: payEvent.evidence, page: payEvent.page }, { confidence: how === 'amount matches the amount due' ? 'high' : 'medium' });
        if (how && how !== 'amount matches the amount due') ambiguities.push(`The payment was linked to the expected payment because of the ${how}; check it is the right one.`);
      } else {
        if (!finalDirection) ambiguities.push('Cannot tell whether this payment was received or made; choose before approving.');
        pf('payment_direction', finalDirection, { evidence: payEvent.evidence, page: payEvent.page }, { certainty: 'inferred', confidence: 'medium' });
        pf('counterparty_id', senderCo?.company_id ?? (finalDirection === 'incoming' ? deal.customer_id : finalDirection === 'outgoing' ? deal.supplier_id : null), { evidence: payEvent.evidence, page: payEvent.page }, { certainty: 'inferred', confidence: 'medium' });
        pf('amount_paid', amount.value.amount, amount);
        pf('currency', amount.value.currency, amount);
        pf('payment_date', date, dateFact);
        pf('payment_status', 'paid', { evidence: payEvent.evidence, page: payEvent.page });
        pf('payment_reference', refs.find((r) => /^(?:SC|PC)-/i.test(r)) ?? null, null, { certainty: 'inferred', confidence: 'medium' });
      }
      const bankRef = facts.bankReference ?? (type === 'payment_proof' ? facts.documentReference : null);
      const bankRefKey = payment ? joinField('bank_reference', payment.payment_id) : joinField('bank_reference', null, 'payment');
      add('payment', bankRefKey, bankRef?.value, bankRef);
    }
  }

  // ------------------------------------------------------------ document events from messages
  if (deal) {
    const docs = dealDocuments(db, deal.deal_id);
    const subjectText = (e: DetectedEvent) => `${e.evidence}\n${meta.email?.subject ?? ''}`;
    const knownDocRef = (text: string) => docs.find((d) => d.document_reference && text.toUpperCase().includes(d.document_reference.toUpperCase()))?.document_reference ?? null;
    const pickDrafts = (e: DetectedEvent): typeof docs => {
      const text = subjectText(e);
      const subj = eventSubject(e.evidence);
      const subjAll = subj.types.length ? subj : eventSubject(text);
      const ref = knownDocRef(e.evidence) ?? knownDocRef(text);
      let pool = docs.filter((d) => !isFinalStage(d.document_stage));
      if (subjAll.types.length) pool = pool.filter((d) => subjAll.types.includes(d.document_type));
      if (ref) {
        const byRef = pool.filter((d) => d.document_reference?.toUpperCase() === ref.toUpperCase());
        if (byRef.length) pool = byRef;
      }
      if (subj.version !== null) return pool.filter((d) => d.document_version === subj.version);
      if (!subjAll.types.length && !subjAll.allDrafts && !ref) return [];
      const latest = latestVersions(pool).filter((d) => d.document_status !== 'superseded');
      // "The draft B/L" without a version: the latest version received before the message.
      const before = latest.filter((d) => !d.received_date || d.received_date <= eventDate);
      if (before.length < latest.length) ambiguities.push('A newer version of a document arrived after this message; only the version the message refers to is proposed.');
      return before;
    };
    const describe = (d: (typeof docs)[number]) => `${d.document_type.replace(/_/g, ' ')}${d.document_reference ? ` ${d.document_reference}` : ''} v${d.document_version}`;

    for (const e of p.events) {
      const o = e.aiOnly ? { certainty: 'inferred' as const, confidence: 'low' as const } : {};
      if (e.event === 'approval') {
        const targets = pickDrafts(e);
        const ver = eventSubject(e.evidence).version;
        if (!targets.length) {
          ambiguities.push(ver !== null ? `The message approves version ${ver} of a document that is not in TradeDesk yet. Process that version first; nothing is marked approved.` : 'The message approves documents that could not be identified in this deal; choose them by hand. Nothing is marked approved.');
        }
        for (const d of targets) {
          add('document', joinField('customer_approval_date', d.document_id), eventDate, dateSrc, o);
          add('document', joinField('document_status', d.document_id), 'approved', { evidence: `${e.evidence} → ${describe(d)}`, page: e.page }, o);
        }
      }
      if (e.event === 'corrections_requested') {
        const targets = pickDrafts(e);
        if (!targets.length) ambiguities.push('Corrections are requested, but the document concerned could not be identified in this deal.');
        for (const d of targets) {
          add('document', joinField('corrections_requested_date', d.document_id), eventDate, dateSrc, o);
          add('document', joinField('document_status', d.document_id), 'corrections_requested', { evidence: `${e.evidence} → ${describe(d)}`, page: e.page }, o);
          add('document', joinField('correction_details', d.document_id), e.details ?? e.evidence, { evidence: e.details ?? e.evidence, page: e.page }, o);
        }
      }
      if (e.event === 'documents_received_by_bank' || e.event === 'documents_sent_to_bank' || e.event === 'documents_released') {
        const blRef = facts.labelledRefs.find((r) => r.kind === 'bill_of_lading')?.value ?? facts.knownRefs.find((k) => k.kind === 'bill_of_lading')?.value ?? null;
        const shipment = resolveShipment(db, deal.deal_id, { blRef, containers: facts.containers.map((c) => c.number) });
        const finals = latestVersions(docs.filter((d) => isFinalStage(d.document_stage) && (!shipment || !d.shipment_id || d.shipment_id === shipment.shipment_id)));
        const field = e.event === 'documents_received_by_bank' ? 'bank_receipt_date' : e.event === 'documents_sent_to_bank' ? 'sent_to_bank_date' : 'original_document_released_date';
        const status = e.event === 'documents_received_by_bank' ? 'received_by_bank' : e.event === 'documents_sent_to_bank' ? 'sent_to_bank' : 'released';
        let targets = finals;
        if (e.event === 'documents_received_by_bank') {
          const sent = finals.filter((d) => d.sent_to_bank_date && !d.bank_receipt_date);
          targets = sent.length ? sent : finals.filter((d) => !d.bank_receipt_date);
        }
        if (!targets.length) ambiguities.push('The bank message refers to original documents that are not recorded as final documents on this deal.');
        for (const d of targets) {
          add('document', joinField(field, d.document_id), eventDate, dateSrc, o);
          add('document', joinField('document_status', d.document_id), status, { evidence: `${e.evidence} → ${describe(d)}`, page: e.page }, o);
        }
      }
      if (e.event === 'vessel_departed') {
        const shipment = resolveShipment(db, deal.deal_id, { blRef: facts.knownRefs.find((k) => k.kind === 'bill_of_lading')?.value ?? null });
        const date = facts.atd?.value ?? null;
        if (!shipment) ambiguities.push('A departure is reported but the shipment could not be identified.');
        else if (!date) ambiguities.push('A departure is reported without a departure date; record the date by hand.');
        else {
          add('shipment', joinField('actual_departure', shipment.shipment_id), date, facts.atd, o);
          add('shipment', joinField('shipment_status', shipment.shipment_id), 'departed', { evidence: e.evidence, page: e.page }, o);
        }
      }
    }
  }

  return { fields: attachExisting(out, db, deal), ambiguities };
}

/** Fills existing_value and conflict for each field from the record it applies to. */
export function attachExisting(fields: ProposedField[], db: Db, deal: Deal | null): ProposedField[] {
  return fields.map((f) => {
    const { name, recordId } = splitField(f.field);
    let rec: Record<string, unknown> | null = null;
    if (recordId) rec = recordOf(db, f.target, recordId);
    else if (f.target === 'deal' && deal) rec = deal as unknown as Record<string, unknown>;
    if (!rec || !isColumn(f.target, name)) return { ...f, existing_value: null, conflict: false };
    let existing = rec[name] as unknown;
    if (Array.isArray(existing)) existing = existing.length ? existing.join('; ') : null;
    const ev = existing === undefined ? null : (existing as string | number | boolean | null);
    return { ...f, existing_value: ev, conflict: isConflict(name, f.value, ev) };
  });
}
