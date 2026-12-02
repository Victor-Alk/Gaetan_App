/**
 * Deal matching. Evidence, strongest first: exact deal reference, contract reference, booking
 * reference, B/L reference, container number, known e-mail thread, invoice/payment reference,
 * then supplier + customer, commodity + quantity, destination.
 *
 * Levels:
 *  - strong: identifier evidence for exactly one deal;
 *  - probable: no identifier, but one deal clearly ahead on combined evidence;
 *  - multiple: two or more deals with equal (or nearly equal) top evidence: a person must choose;
 *  - none: nothing reliable. A company or a commodity alone is never enough.
 */
import type { Db, Deal } from '../domain/schemas';
import { findPort } from '../tracking/ports';
import type { CompanyHit } from './companies';
import type { Facts } from './facts';
import type { EmailMeta, MatchResult } from './types';

type Evidence = { identifier: number; combination: number; reasons: string[]; flags: Set<string> };

export const SCORE = {
  deal: 100,
  contract: 90,
  booking: 85,
  bl: 85,
  container: 80,
  thread: 75,
  reference: 70,
  supplier: 20,
  customer: 20,
  bothParties: 15,
  forwarder: 5,
  commodity: 5,
  quantity: 15,
  destination: 5,
  probable: 40,
};

function sameRef(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase();
}

function near(a: number | null | undefined, b: number | null | undefined, tol = 0.005): boolean {
  if (a === null || a === undefined || b === null || b === undefined || !b) return false;
  return Math.abs(a - b) / Math.abs(b) <= tol;
}

export function matchDeal(args: {
  facts: Facts;
  companies: CompanyHit[];
  email: EmailMeta | null;
  db: Db;
  dealPrefixes: string[];
  preassignedDealId?: string | null;
  /** Further thread ids of the e-mail, e.g. its Gmail thread id (documents store it as source_thread_id). */
  threadIds?: string[];
}): MatchResult {
  const { facts, companies, email, db } = args;
  const deals = new Map(db.deals.map((d) => [d.deal_id, d]));
  const refOf = (id: string) => deals.get(id)?.deal_reference ?? id;

  if (args.preassignedDealId && deals.has(args.preassignedDealId)) {
    return { level: 'strong', dealId: args.preassignedDealId, candidates: [args.preassignedDealId], reasons: [`Assigned to deal ${refOf(args.preassignedDealId)} by you`], unknownDealRefs: [] };
  }

  const ev = new Map<string, Evidence>();
  const add = (dealId: string | null | undefined, kind: 'identifier' | 'combination', points: number, reason: string, flag: string) => {
    if (!dealId || !deals.has(dealId)) return;
    const e = ev.get(dealId) ?? { identifier: 0, combination: 0, reasons: [], flags: new Set<string>() };
    if (e.flags.has(flag)) return;
    e.flags.add(flag);
    e[kind] += points;
    e.reasons.push(reason);
    ev.set(dealId, e);
  };

  // ---- identifiers
  const unknownDealRefs: string[] = [];
  const dealRefs = new Set([...facts.dealRefs.map((r) => r.value.toUpperCase()), ...facts.knownRefs.filter((k) => k.kind === 'deal').map((k) => k.value.toUpperCase())]);
  for (const ref of dealRefs) {
    const d = db.deals.find((x) => sameRef(x.deal_reference, ref));
    if (d) add(d.deal_id, 'identifier', SCORE.deal, `Exact deal reference ${d.deal_reference}`, `deal:${ref}`);
    else unknownDealRefs.push(ref);
  }
  const refValues = new Set([...facts.knownRefs.map((k) => k.value), ...facts.labelledRefs.map((r) => r.value)]);
  if (facts.documentReference) refValues.add(facts.documentReference.value);
  for (const v of refValues) {
    for (const c of db.contracts) if (sameRef(c.contract_reference, v)) add(c.deal_id, 'identifier', SCORE.contract, `Contract reference ${c.contract_reference}`, `contract:${v}`);
    for (const b of db.bookings) if (sameRef(b.booking_reference, v)) add(b.deal_id, 'identifier', SCORE.booking, `Booking reference ${b.booking_reference}`, `booking:${v}`);
    for (const s of db.shipments) if (sameRef(s.bill_of_lading_reference, v)) add(s.deal_id, 'identifier', SCORE.bl, `Bill of lading ${s.bill_of_lading_reference}`, `bl:${v}`);
    for (const d of db.documents) if (d.deal_id && sameRef(d.document_reference, v)) add(d.deal_id, 'identifier', SCORE.reference, `Document reference ${d.document_reference}`, `doc:${v}`);
    for (const p of db.payments) if (sameRef(p.payment_reference, v)) add(p.deal_id, 'identifier', SCORE.reference, `Payment reference ${p.payment_reference}`, `pay:${v}`);
  }
  for (const c of facts.containers.filter((x) => x.valid)) {
    for (const row of db.containers) if (sameRef(row.container_number, c.number)) add(row.deal_id, 'identifier', SCORE.container, `Container ${c.number}`, `container:${c.number}`);
  }
  const threadIds = [...new Set([email?.threadId, email?.inReplyTo, ...(args.threadIds ?? [])].filter((x): x is string => !!x))];
  for (const t of threadIds) {
    for (const d of db.documents) if (d.deal_id && (d.source_thread_id === t || d.source_email_id === t)) add(d.deal_id, 'identifier', SCORE.thread, 'Same e-mail thread as a document already filed', `thread:${t}`);
    for (const c of db.communications) if (c.deal_id && (c.thread_id === t || c.gmail_message_id === t)) add(c.deal_id, 'identifier', SCORE.thread, 'Same e-mail thread as a recorded message', `thread:${t}`);
  }

  // ---- combined evidence (open deals only)
  const open = db.deals.filter((d) => !d.archived && d.commercial_status !== 'cancelled');
  const quantities: number[] = [];
  if (facts.quantity?.value.unit === 'MT') quantities.push(facts.quantity.value.value);
  if (facts.quantity?.value.unit === 'kg') quantities.push(facts.quantity.value.value / 1000);
  if (facts.netKg) quantities.push(facts.netKg.value / 1000);
  const podCodes = new Set<string>();
  if (facts.pod) podCodes.add(findPort(facts.pod.value)?.code ?? facts.pod.value);
  if (facts.incoterm?.value.place && ['CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'].includes(facts.incoterm.value.incoterm)) {
    const p = findPort(facts.incoterm.value.place);
    if (p) podCodes.add(p.code);
  }
  for (const d of open) {
    const supplierHit = companies.find((c) => c.company.company_id === d.supplier_id);
    const customerHit = companies.find((c) => c.company.company_id === d.customer_id);
    if (supplierHit) add(d.deal_id, 'combination', SCORE.supplier, `Supplier ${supplierHit.company.company_name}${supplierHit.via === 'email_domain' ? ' (sender’s e-mail domain)' : ''}`, 'supplier');
    if (customerHit) add(d.deal_id, 'combination', SCORE.customer, `Customer ${customerHit.company.company_name}${customerHit.via === 'email_domain' ? ' (sender’s e-mail domain)' : ''}`, 'customer');
    if (supplierHit && customerHit) add(d.deal_id, 'combination', SCORE.bothParties, 'Supplier and customer both match', 'both');
    const fwd = db.bookings.filter((b) => b.deal_id === d.deal_id && !b.archived).map((b) => b.freight_forwarder_id);
    const fwdHit = companies.find((c) => fwd.includes(c.company.company_id));
    if (fwdHit) add(d.deal_id, 'combination', SCORE.forwarder, `Forwarder ${fwdHit.company.company_name} works on this deal`, 'forwarder');
    if (supplierHit || customerHit || fwdHit) {
      if (facts.commodityId && facts.commodityId.value === d.commodity_id) add(d.deal_id, 'combination', SCORE.commodity, 'Same commodity', 'commodity');
      const dealQty = [d.contracted_purchase_quantity, d.contracted_sales_quantity, ...db.shipments.filter((s) => s.deal_id === d.deal_id).flatMap((s) => [s.expected_quantity, s.shipped_quantity])];
      const q = quantities.find((x) => dealQty.some((y) => near(x, y)));
      if (q !== undefined) add(d.deal_id, 'combination', SCORE.quantity, `Quantity ${q} MT matches`, 'quantity');
      const dealPod = d.port_of_discharge ?? findPort(d.sales_named_place)?.code ?? null;
      if (dealPod && podCodes.has(dealPod)) add(d.deal_id, 'combination', SCORE.destination, `Destination ${findPort(dealPod)?.name ?? dealPod} matches`, 'destination');
    }
  }

  // ---- decision
  const ranked = [...ev.entries()].map(([dealId, e]) => ({ dealId, ...e, total: e.identifier + e.combination })).sort((a, b) => b.identifier - a.identifier || b.total - a.total);
  const withId = ranked.filter((r) => r.identifier > 0);
  const unknownNote = unknownDealRefs.map((r) => `The document refers to ${r}, which is not a deal in TradeDesk`);

  if (withId.length) {
    const [top, second] = withId;
    if (!second || top.identifier - second.identifier >= 20) {
      return { level: 'strong', dealId: top.dealId, candidates: [top.dealId], reasons: [...top.reasons, ...unknownNote], unknownDealRefs };
    }
    const tied = withId.filter((r) => top.identifier - r.identifier < 20);
    return {
      level: 'multiple',
      dealId: null,
      candidates: tied.map((r) => r.dealId),
      reasons: [...tied.map((r) => `${refOf(r.dealId)}: ${r.reasons.join(', ')}`), 'References from more than one deal appear in the document'],
      unknownDealRefs,
    };
  }

  const combo = ranked.filter((r) => r.combination > 0).sort((a, b) => b.combination - a.combination);
  const [top, second] = combo;
  if (top && top.combination >= SCORE.probable) {
    const close = combo.filter((r) => top.combination - r.combination < 10);
    if (close.length > 1) {
      return {
        level: 'multiple',
        dealId: null,
        candidates: close.map((r) => r.dealId),
        reasons: [...close.map((r) => `${refOf(r.dealId)}: ${r.reasons.join(', ')}`), 'No contract, booking, B/L or container reference identifies a single deal', ...unknownNote],
        unknownDealRefs,
      };
    }
    if (unknownDealRefs.length) {
      return { level: 'none', dealId: null, candidates: combo.slice(0, 5).map((r) => r.dealId), reasons: [...unknownNote, `Closest open deal: ${refOf(top.dealId)} (${top.reasons.join(', ')})`], unknownDealRefs };
    }
    return { level: 'probable', dealId: top.dealId, candidates: [top.dealId, ...(second && second.combination >= 20 ? [second.dealId] : [])], reasons: top.reasons, unknownDealRefs };
  }
  return {
    level: 'none',
    dealId: null,
    candidates: combo.filter((r) => r.combination >= 20).slice(0, 5).map((r) => r.dealId),
    reasons: [...(combo.length ? [`Only weak clues (${combo[0].reasons.join(', ')}): not enough to choose a deal`] : ['No reference, company or quantity links this document to a deal']), ...unknownNote],
    unknownDealRefs,
  };
}

export function dealLabel(d: Deal | undefined | null): string {
  return d ? d.deal_reference : '';
}
