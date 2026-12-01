/**
 * Finds the existing record a proposed field applies to, and compares values. Shared by the
 * analysis (existing value, conflict) and by apply (which record to update).
 *
 * A field name may carry the id of the record it applies to: "customer_approval_date@DC-…".
 * New records that do not exist yet use "@new:<key>" (e.g. a container not yet in TradeDesk).
 */
import type { FieldTarget } from '../domain/schemas';
import type { Booking, Contract, Db, Deal, Payment, Shipment, TableName, TradeDocument } from '../domain/schemas';
import { columnsOf } from '../domain/fields';
import { findPort } from '../tracking/ports';
import { norm } from './text';

export const TARGET_TABLE: Record<FieldTarget, TableName> = {
  deal: 'deals',
  contract: 'contracts',
  booking: 'bookings',
  shipment: 'shipments',
  container: 'containers',
  document: 'documents',
  payment: 'payments',
  tracking: 'trackingEvents',
  company: 'companies',
};

export function splitField(field: string): { name: string; recordId: string | null; newKey: string | null } {
  const at = field.indexOf('@');
  if (at < 0) return { name: field, recordId: null, newKey: null };
  const name = field.slice(0, at);
  const rest = field.slice(at + 1);
  if (rest.startsWith('new:')) return { name, recordId: null, newKey: rest.slice(4) };
  return { name, recordId: rest, newKey: null };
}

export function joinField(name: string, recordId?: string | null, newKey?: string | null): string {
  if (recordId) return `${name}@${recordId}`;
  if (newKey) return `${name}@new:${newKey}`;
  return name;
}

const columnCache = new Map<TableName, Set<string>>();
export function isColumn(target: FieldTarget, name: string): boolean {
  const table = TARGET_TABLE[target];
  let cols = columnCache.get(table);
  if (!cols) {
    cols = new Set(columnsOf(table));
    columnCache.set(table, cols);
  }
  return cols.has(name);
}

/** Fields whose change is a normal step forward, not a contradiction. */
const PROGRESS_FIELDS = new Set([
  'booking_status',
  'document_status',
  'payment_status',
  'shipment_status',
  'contract_status',
  'internal_signature_status',
  'counterparty_signature_status',
  'deal_type',
  'commercial_status',
  'review_status',
]);
/** Dates the carrier or forwarder legitimately revises. */
const UPDATE_FIELDS = new Set(['estimated_departure', 'estimated_arrival', 'cargo_cutoff_date', 'documentation_cutoff_date', 'expected_loading_date']);

export function sameValue(name: string, a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || a === '') return b === null || b === undefined || b === '';
  if (b === null || b === undefined || b === '') return false;
  if (typeof a === 'number' || typeof b === 'number') {
    const x = Number(a);
    const y = Number(b);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return Math.abs(x - y) <= Math.max(0.0005 * Math.max(Math.abs(x), Math.abs(y)), 0.001);
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return String(a) === String(b);
  const sa = String(a);
  const sb = String(b);
  if (/port_of_|transhipment/.test(name)) {
    const pa = findPort(sa)?.code ?? sa;
    const pb = findPort(sb)?.code ?? sb;
    if (pa.toUpperCase() === pb.toUpperCase()) return true;
  }
  if (name === 'container_type') return sa.replace(/[\s'’′]/g, '').toUpperCase() === sb.replace(/[\s'’′]/g, '').toUpperCase();
  return norm(sa) === norm(sb);
}

export function isConflict(name: string, proposed: unknown, existing: unknown): boolean {
  if (existing === null || existing === undefined || existing === '') return false;
  if (Array.isArray(existing) && existing.length === 0) return false;
  if (PROGRESS_FIELDS.has(name) || UPDATE_FIELDS.has(name)) return false;
  const ex = Array.isArray(existing) ? existing.join('; ') : existing;
  return !sameValue(name, proposed, ex);
}

export function isUpdateField(name: string): boolean {
  return UPDATE_FIELDS.has(name);
}

// ---------------------------------------------------------------- resolvers

const live = <T extends { archived: boolean }>(rows: T[]) => rows.filter((r) => !r.archived);
const refEq = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '').toUpperCase();

export function resolveBooking(db: Db, dealId: string, bookingRef: string | null): Booking | null {
  const bookings = live(db.bookings).filter((b) => b.deal_id === dealId);
  if (bookingRef) {
    const exact = bookings.find((b) => refEq(b.booking_reference, bookingRef));
    if (exact) return exact;
  }
  const open = bookings.filter((b) => !b.booking_reference && ['required', 'request_pending', 'requested', 'awaiting_forwarder', 'received'].includes(b.booking_status));
  if (open.length === 1) return open[0];
  if (!bookingRef && bookings.length === 1) return bookings[0];
  return null;
}

export function resolveShipment(db: Db, dealId: string, hints: { blRef?: string | null; containers?: string[]; bookingId?: string | null }): Shipment | null {
  const shipments = live(db.shipments).filter((s) => s.deal_id === dealId);
  if (hints.blRef) {
    const s = shipments.find((x) => refEq(x.bill_of_lading_reference, hints.blRef));
    if (s) return s;
  }
  for (const c of hints.containers ?? []) {
    const row = live(db.containers).find((x) => refEq(x.container_number, c) && x.deal_id === dealId);
    const s = row?.shipment_id ? shipments.find((x) => x.shipment_id === row.shipment_id) : null;
    if (s) return s;
  }
  if (hints.bookingId) {
    const s = shipments.find((x) => x.booking_id === hints.bookingId);
    if (s) return s;
  }
  return shipments.length === 1 ? shipments[0] : null;
}

/** Current (non-superseded) contract with this reference, or the current one in this direction. */
export function resolveContract(db: Db, dealId: string, ref: string | null, direction: 'purchase' | 'sale' | null): Contract | null {
  const contracts = live(db.contracts).filter((c) => c.deal_id === dealId && c.contract_status !== 'cancelled');
  const latest = (rows: Contract[]) => [...rows].sort((a, b) => b.version_number - a.version_number)[0] ?? null;
  if (ref) {
    const same = contracts.filter((c) => refEq(c.contract_reference, ref));
    if (same.length) return latest(same);
  }
  if (direction) return latest(contracts.filter((c) => c.contract_direction === direction && c.contract_status !== 'superseded'));
  return null;
}

export function contractsWithReference(db: Db, ref: string): Contract[] {
  return live(db.contracts).filter((c) => refEq(c.contract_reference, ref));
}

export function resolvePayment(db: Db, dealId: string, args: { direction: 'incoming' | 'outgoing' | null; amount: number | null; refs: string[] }): { payment: Payment | null; how: string | null } {
  const pays = live(db.payments).filter((p) => p.deal_id === dealId && p.payment_status !== 'cancelled' && (!args.direction || p.payment_direction === args.direction));
  const open = pays.filter((p) => p.payment_status !== 'paid');
  if (args.amount !== null) {
    const byAmount = open.filter((p) => p.amount_due !== null && (Math.abs(p.amount_due - args.amount!) < 0.01 || Math.abs(p.amount_due - (p.amount_paid ?? 0) - args.amount!) < 0.01));
    if (byAmount.length === 1) return { payment: byAmount[0], how: 'amount matches the amount due' };
  }
  const byRef = open.filter((p) => args.refs.some((r) => refEq(p.payment_reference, r)));
  if (byRef.length === 1) return { payment: byRef[0], how: `payment reference ${byRef[0].payment_reference}` };
  if (open.length === 1 && args.direction) return { payment: open[0], how: 'only open payment in this direction' };
  return { payment: null, how: null };
}

export function dealDocuments(db: Db, dealId: string): TradeDocument[] {
  return live(db.documents).filter((d) => d.deal_id === dealId && d.document_status !== 'unrelated' && d.document_status !== 'rejected');
}

export function isFinalStage(stage: string): boolean {
  return stage === 'final' || stage === 'signed';
}

/** Latest version per (type, shipment), ignoring superseded ones when a newer version exists. */
export function latestVersions(docs: TradeDocument[]): TradeDocument[] {
  const groups = new Map<string, TradeDocument[]>();
  for (const d of docs) {
    const k = `${d.document_type}|${d.shipment_id ?? ''}|${isFinalStage(d.document_stage) ? 'F' : 'D'}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  return [...groups.values()].map((g) => [...g].sort((a, b) => b.document_version - a.document_version)[0]);
}

export function recordOf(db: Db, target: FieldTarget, id: string): Record<string, unknown> | null {
  const table = TARGET_TABLE[target];
  const idField: Record<TableName, string> = {
    deals: 'deal_id',
    contracts: 'contract_id',
    bookings: 'booking_id',
    shipments: 'shipment_id',
    containers: 'container_id',
    trackingEvents: 'event_id',
    documents: 'document_id',
    requiredDocuments: 'required_document_id',
    payments: 'payment_id',
    costs: 'cost_id',
    fxRates: 'fx_id',
    companies: 'company_id',
    contacts: 'contact_id',
    tasks: 'task_id',
    communications: 'communication_id',
    commodities: 'commodity_id',
    extractionReviews: 'extraction_id',
    activityLog: 'log_id',
    settings: 'key',
  };
  const rows = db[table] as unknown as Record<string, unknown>[];
  return rows.find((r) => r[idField[table]] === id) ?? null;
}

/** Deal id of any record, used to check a field still belongs to the chosen deal. */
export function dealOfRecord(db: Db, target: FieldTarget, id: string): string | null {
  const r = recordOf(db, target, id);
  if (!r) return null;
  if (target === 'deal') return id;
  return (r.deal_id as string | null) ?? null;
}

export function dealById(db: Db, id: string | null | undefined): Deal | null {
  return id ? (db.deals.find((d) => d.deal_id === id) ?? null) : null;
}
