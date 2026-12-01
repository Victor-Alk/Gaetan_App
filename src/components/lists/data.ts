/**
 * Row building and filter predicates for the list screens. The overview's KPI tiles use the same
 * functions, so a tile's number always equals the number of rows on the list it links to.
 */
import { addDays } from '@/lib/dates';
import type { Booking, Contract, Deal, Payment, Shipment, TradeDocument } from '@/lib/domain/schemas';
import type { Label } from '@/lib/domain/enums';
import { activeItems, hasDeparted, isLoaded, shipmentChecklists, type ChecklistItem } from '@/lib/engine/checklist';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { outstanding } from '@/lib/engine/reminders';
import { currentContracts, etaSlipDays } from '@/lib/engine/workflow';
import type { AppSettings } from '@/lib/settings';

const L = (en: string, fr: string): Label => ({ en, fr });

/** Deal still being worked on (not archived, not cancelled). Records without a deal count as open. */
export function dealIsOpen(index: DbIndex, dealId: string | null | undefined): boolean {
  if (!dealId) return true;
  const d = index.deals.get(dealId);
  return !!d && !d.archived && d.commercial_status !== 'cancelled';
}

export function dealOf(index: DbIndex, dealId: string | null | undefined): Deal | null {
  return dealId ? (index.deals.get(dealId) ?? null) : null;
}

// ============================================================================ contracts

export type ContractFilter = 'all' | 'unsigned' | 'internal' | 'counterparty' | 'signed' | 'purchase' | 'sale';
export const CONTRACT_FILTERS: { key: ContractFilter; label: Label }[] = [
  { key: 'all', label: L('All', 'Tous') },
  { key: 'unsigned', label: L('Not signed', 'Non signés') },
  { key: 'internal', label: L('Awaiting internal signature', 'Signature interne en attente') },
  { key: 'counterparty', label: L('Awaiting counterparty', 'Attente contrepartie') },
  { key: 'signed', label: L('Signed', 'Signés') },
  { key: 'purchase', label: L('Purchase', 'Achat') },
  { key: 'sale', label: L('Sale', 'Vente') },
];

/** Ids of the current version of each contract (latest per deal and direction). */
export function currentContractIds(index: DbIndex): Set<string> {
  const ids = new Set<string>();
  for (const [, list] of index.contractsByDeal) for (const c of currentContracts(list.filter((x) => !x.archived))) ids.add(c.contract_id);
  for (const c of index.db.contracts) if (!c.deal_id && !c.archived && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled') ids.add(c.contract_id);
  return ids;
}

const INTERNAL = new Set(['awaiting_internal_approval', 'awaiting_manager_signature']);
const COUNTERPARTY = new Set(['sent_to_counterparty', 'awaiting_counterparty_signature']);

export function contractMatches(c: Contract, f: ContractFilter, current: Set<string>, index: DbIndex): boolean {
  const live = current.has(c.contract_id) && dealIsOpen(index, c.deal_id);
  switch (f) {
    case 'all':
      return true;
    case 'unsigned':
      return live && c.contract_status !== 'signed';
    case 'internal':
      return live && (INTERNAL.has(c.contract_status) || (c.internal_signature_status === 'pending' && c.contract_status !== 'signed' && !['required', 'being_prepared'].includes(c.contract_status)));
    case 'counterparty':
      return live && COUNTERPARTY.has(c.contract_status);
    case 'signed':
      return c.contract_status === 'signed';
    case 'purchase':
      return c.contract_direction === 'purchase';
    case 'sale':
      return c.contract_direction === 'sale';
  }
}

// ============================================================================ bookings

export type BookingFilter = 'all' | 'pending' | 'confirmed' | 'cutoff7' | 'cancelled';
export const BOOKING_FILTERS: { key: BookingFilter; label: Label }[] = [
  { key: 'all', label: L('All', 'Toutes') },
  { key: 'pending', label: L('Not yet confirmed', 'Pas encore confirmées') },
  { key: 'confirmed', label: L('Confirmed', 'Confirmées') },
  { key: 'cutoff7', label: L('Cut-off within 7 days', 'Clôture sous 7 jours') },
  { key: 'cancelled', label: L('Cancelled or replaced', 'Annulées ou remplacées') },
];

export const PENDING_BOOKING = new Set(['required', 'request_pending', 'requested', 'awaiting_forwarder']);
export const CONFIRMED_BOOKING = new Set(['confirmed', 'received', 'amended']);

export function nextCutoff(b: Booking, today: string): string | null {
  return [b.cargo_cutoff_date, b.documentation_cutoff_date].filter((d): d is string => !!d && d >= today).sort()[0] ?? null;
}

export function bookingMatches(b: Booking, f: BookingFilter, index: DbIndex, today: string): boolean {
  const open = dealIsOpen(index, b.deal_id);
  switch (f) {
    case 'all':
      return true;
    case 'pending':
      return open && PENDING_BOOKING.has(b.booking_status);
    case 'confirmed':
      return CONFIRMED_BOOKING.has(b.booking_status);
    case 'cutoff7': {
      if (!open || !CONFIRMED_BOOKING.has(b.booking_status)) return false;
      const s = b.shipment_id ? index.shipments.get(b.shipment_id) : undefined;
      if (s && isLoaded(s)) return false;
      const c = nextCutoff(b, today);
      return !!c && c <= addDays(today, 7);
    }
    case 'cancelled':
      return b.booking_status === 'cancelled' || b.booking_status === 'replaced';
  }
}

/** Shipments that need a booking (deal requires one) but have none yet. */
export function shipmentsWithoutBooking(index: DbIndex): Shipment[] {
  return index.db.shipments.filter((s) => {
    if (s.archived || !s.deal_id || isLoaded(s)) return false;
    const deal = index.deals.get(s.deal_id);
    if (!deal || deal.archived || !deal.booking_required || deal.commercial_status !== 'agreement_reached') return false;
    return !(index.bookingsByDeal.get(s.deal_id) ?? []).some((b) => !b.archived && b.shipment_id === s.shipment_id && !['cancelled', 'replaced', 'not_required'].includes(b.booking_status));
  });
}

// ============================================================================ shipments

export type ShipmentFilter = 'all' | 'preparing' | 'loading_week' | 'at_sea' | 'delayed' | 'arrived';
export const SHIPMENT_FILTERS: { key: ShipmentFilter; label: Label }[] = [
  { key: 'all', label: L('All', 'Toutes') },
  { key: 'preparing', label: L('Preparing', 'En préparation') },
  { key: 'loading_week', label: L('Loading in the next 7 days', 'Chargement sous 7 jours') },
  { key: 'at_sea', label: L('At sea', 'En mer') },
  { key: 'delayed', label: L('Delayed', 'En retard') },
  { key: 'arrived', label: L('Arrived', 'Arrivées') },
];

export function hasArrived(s: Shipment): boolean {
  return !!s.actual_arrival || s.shipment_status === 'arrived' || s.shipment_status === 'delivered';
}

/** Why a shipment counts as delayed, or null. */
export function delayReason(s: Shipment, today: string, settings: AppSettings): Label | null {
  if (hasArrived(s)) return null;
  const slip = etaSlipDays(s);
  if (slip !== null && slip >= settings.tracking.eta_slip_alert_days) return L(`ETA moved +${slip} d`, `ETA décalée +${slip} j`);
  if (!isLoaded(s) && s.expected_loading_date && s.expected_loading_date < today) return L('Loading date passed', 'Date de chargement dépassée');
  if (!hasDeparted(s) && s.estimated_departure && s.estimated_departure < today) return L('ETD passed, no departure recorded', 'ETD dépassée, départ non enregistré');
  if (hasDeparted(s) && s.estimated_arrival && s.estimated_arrival < today) return L('ETA passed, no arrival recorded', 'ETA dépassée, arrivée non enregistrée');
  return null;
}

export function shipmentMatches(s: Shipment, f: ShipmentFilter, index: DbIndex, today: string, settings: AppSettings): boolean {
  const open = dealIsOpen(index, s.deal_id);
  switch (f) {
    case 'all':
      return true;
    case 'preparing':
      return open && !isLoaded(s);
    case 'loading_week':
      return open && !isLoaded(s) && !!s.expected_loading_date && s.expected_loading_date >= today && s.expected_loading_date <= addDays(today, 7);
    case 'at_sea':
      return hasDeparted(s) && !hasArrived(s);
    case 'delayed':
      return open && delayReason(s, today, settings) !== null;
    case 'arrived':
      return hasArrived(s);
  }
}

// ============================================================================ documents

export type DocumentFilter = 'all' | 'awaiting_approval' | 'corrections' | 'missing' | 'at_bank';
export const DOCUMENT_FILTERS: { key: DocumentFilter; label: Label }[] = [
  { key: 'all', label: L('All received', 'Tous les reçus') },
  { key: 'awaiting_approval', label: L('Awaiting customer approval', 'Attente approbation client') },
  { key: 'corrections', label: L('Corrections requested', 'Corrections demandées') },
  { key: 'missing', label: L('Missing (expected, not received)', 'Manquants (attendus, non reçus)') },
  { key: 'at_bank', label: L('At the bank', 'À la banque') },
];

export function documentMatches(d: TradeDocument, f: Exclude<DocumentFilter, 'missing'>, index: DbIndex): boolean {
  if (d.archived) return false;
  switch (f) {
    case 'all':
      return true;
    case 'awaiting_approval':
      return dealIsOpen(index, d.deal_id) && !!d.deal_id && d.document_status === 'sent_to_customer';
    case 'corrections':
      return dealIsOpen(index, d.deal_id) && d.document_status === 'corrections_requested';
    case 'at_bank':
      return d.document_status === 'sent_to_bank' || d.document_status === 'received_by_bank';
  }
}

export type MissingDoc = { key: string; deal: Deal; shipment: Shipment | null; item: ChecklistItem; overdue: boolean };

/** Required documents not received yet, on checklists that are due (goods loaded or documents started). */
export function missingDocuments(index: DbIndex): MissingDoc[] {
  const out: MissingDoc[] = [];
  for (const deal of index.db.deals) {
    if (deal.archived || deal.commercial_status === 'cancelled') continue;
    for (const cl of shipmentChecklists(index, deal.deal_id)) {
      if (!cl.due) continue;
      for (const item of activeItems(cl)) {
        if (item.latestDraft || item.latestFinal) continue;
        out.push({ key: `${deal.deal_id}:${cl.shipment?.shipment_id ?? '-'}:${item.requirement.required_document_id}`, deal, shipment: cl.shipment, item, overdue: !!cl.shipment && hasDeparted(cl.shipment) });
      }
    }
  }
  return out;
}

// ============================================================================ payments

export type PaymentFilter = 'all' | 'outstanding' | 'overdue' | 'due7' | 'paid';
export const PAYMENT_FILTERS: { key: PaymentFilter; label: Label }[] = [
  { key: 'outstanding', label: L('Outstanding', 'En attente') },
  { key: 'overdue', label: L('Overdue', 'En retard') },
  { key: 'due7', label: L('Due in 7 days', 'Échéance sous 7 jours') },
  { key: 'paid', label: L('Paid', 'Payés') },
  { key: 'all', label: L('All', 'Tous') },
];

export function isOutstanding(p: Payment): boolean {
  if (p.archived || p.payment_status === 'paid' || p.payment_status === 'cancelled') return false;
  return p.amount_due === null || outstanding(p) > 0;
}

export function paymentMatches(p: Payment, f: PaymentFilter, index: DbIndex, today: string): boolean {
  if (p.archived) return false;
  const open = dealIsOpen(index, p.deal_id);
  switch (f) {
    case 'all':
      return true;
    case 'outstanding':
      return open && isOutstanding(p);
    case 'overdue':
      return open && isOutstanding(p) && !!p.due_date && p.due_date < today;
    case 'due7':
      return open && isOutstanding(p) && !!p.due_date && p.due_date >= today && p.due_date <= addDays(today, 7);
    case 'paid':
      return p.payment_status === 'paid';
  }
}
