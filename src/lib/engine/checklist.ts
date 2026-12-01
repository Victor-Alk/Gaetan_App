/**
 * Required-documents checklist: for each required document type of a shipment, which draft and
 * final versions exist and where each one stands. Expected documents are never confused with
 * received ones.
 */
import type { DocumentType, ShipmentStatus } from '../domain/enums';
import type { RequiredDocument, Shipment, TradeDocument } from '../domain/schemas';
import type { DbIndex } from './dbIndex';

export type ChecklistItemStatus =
  | 'missing'
  | 'draft_received'
  | 'sent_to_customer'
  | 'corrections_requested'
  | 'approved'
  | 'final_received'
  | 'sent_to_bank'
  | 'received_by_bank'
  | 'released'
  | 'waived';

export type ChecklistItem = {
  requirement: RequiredDocument;
  type: DocumentType;
  latestDraft: TradeDocument | null;
  latestFinal: TradeDocument | null;
  versions: TradeDocument[];
  status: ChecklistItemStatus;
};

export type ShipmentChecklist = {
  shipment: Shipment | null;
  /** True once documents are expected: goods loaded, or some document already arrived. */
  due: boolean;
  items: ChecklistItem[];
};

const LOADED_OR_LATER: ShipmentStatus[] = ['container_loaded', 'awaiting_departure', 'departed', 'in_transit', 'arrived', 'delivered'];

export function isLoaded(s: Shipment): boolean {
  return LOADED_OR_LATER.includes(s.shipment_status) || !!s.actual_loading_date;
}

export function hasDeparted(s: Shipment): boolean {
  return ['departed', 'in_transit', 'arrived', 'delivered'].includes(s.shipment_status) || !!s.actual_departure;
}

export function isUsable(d: TradeDocument): boolean {
  return !d.archived && d.document_status !== 'unrelated' && d.document_status !== 'rejected';
}

function isFinal(d: TradeDocument): boolean {
  return d.document_stage === 'final' || d.document_stage === 'signed';
}

function latest(docs: TradeDocument[]): TradeDocument | null {
  const current = docs.filter((d) => d.document_status !== 'superseded');
  const pool = current.length ? current : docs;
  return [...pool].sort((a, b) => b.document_version - a.document_version || (b.received_date ?? '').localeCompare(a.received_date ?? ''))[0] ?? null;
}

function itemStatus(req: RequiredDocument, draft: TradeDocument | null, final: TradeDocument | null): ChecklistItemStatus {
  if (req.requirement_status === 'waived') return 'waived';
  if (final) {
    if (final.original_document_released_date || final.document_status === 'released') return 'released';
    if (final.bank_receipt_date || final.document_status === 'received_by_bank') return 'received_by_bank';
    if (final.sent_to_bank_date || final.document_status === 'sent_to_bank') return 'sent_to_bank';
    return 'final_received';
  }
  if (draft) {
    if (draft.document_status === 'corrections_requested') return 'corrections_requested';
    if (draft.customer_approval_date || draft.document_status === 'approved') return 'approved';
    if (draft.sent_to_customer_date || draft.document_status === 'sent_to_customer') return 'sent_to_customer';
    return 'draft_received';
  }
  return 'missing';
}

export function shipmentChecklists(index: DbIndex, dealId: string): ShipmentChecklist[] {
  const shipments = (index.shipmentsByDeal.get(dealId) ?? []).filter((s) => !s.archived);
  const required = (index.requiredByDeal.get(dealId) ?? []).filter((r) => !r.archived);
  const docs = (index.documentsByDeal.get(dealId) ?? []).filter(isUsable);
  const singleShipment = shipments.length === 1 ? shipments[0] : null;

  const docsFor = (shipmentId: string | null, type: DocumentType) =>
    docs.filter((d) => d.document_type === type && (d.shipment_id === shipmentId || (!d.shipment_id && (shipmentId === null || singleShipment?.shipment_id === shipmentId))));

  const groups = new Map<string | null, RequiredDocument[]>();
  for (const r of required) {
    const key = r.shipment_id ?? singleShipment?.shipment_id ?? null;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: ShipmentChecklist[] = [];
  for (const [shipmentId, reqs] of groups) {
    const shipment = shipmentId ? (index.shipments.get(shipmentId) ?? null) : null;
    const items = reqs.map((requirement) => {
      const versions = docsFor(shipmentId, requirement.document_type);
      const latestDraft = latest(versions.filter((d) => !isFinal(d)));
      const latestFinal = latest(versions.filter(isFinal));
      return { requirement, type: requirement.document_type, latestDraft, latestFinal, versions, status: itemStatus(requirement, latestDraft, latestFinal) };
    });
    const anyReceived = items.some((i) => i.latestDraft || i.latestFinal);
    out.push({ shipment, due: shipment ? isLoaded(shipment) || anyReceived : anyReceived, items });
  }
  // Shipments first in reference order, deal-level checklist last.
  return out.sort((a, b) => (a.shipment?.shipment_reference ?? '~').localeCompare(b.shipment?.shipment_reference ?? '~'));
}

export function activeItems(c: ShipmentChecklist): ChecklistItem[] {
  return c.items.filter((i) => i.status !== 'waived');
}
