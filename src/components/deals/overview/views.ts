/**
 * Filters, built-in views and saved views for the Deals overview.
 * Saved views and table preferences live in this browser only (localStorage); a failure to read
 * or write them never blocks the screen.
 */
import type { ExecutionStage, Label, Priority } from '@/lib/domain/enums';
import { needsAttention } from '@/lib/engine/briefing';
import { hasDeparted } from '@/lib/engine/checklist';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { currentContracts, type DealView } from '@/lib/engine/workflow';

export type DealFilters = {
  q: string;
  commodity: string | null;
  stage: ExecutionStage | null;
  supplier: string | null;
  customer: string | null;
  attention: boolean;
  priority: Priority | null;
  preset: 'transit' | 'signatures' | null;
};

export const EMPTY_FILTERS: DealFilters = { q: '', commodity: null, stage: null, supplier: null, customer: null, attention: false, priority: null, preset: null };

export type ViewMode = 'compact' | 'detailed' | 'kanban' | 'calendar' | 'archived';

export type SavedView = { id: string; name: string; filters: DealFilters; columns: string[] | null; mode: ViewMode };

export type BuiltInView = SavedView & { label: Label };

export const BUILT_IN_VIEWS: BuiltInView[] = [
  { id: 'builtin:all', name: 'All open deals', label: { en: 'All open deals', fr: 'Toutes les affaires ouvertes' }, filters: EMPTY_FILTERS, columns: null, mode: 'compact' },
  { id: 'builtin:attention', name: 'Needs attention', label: { en: 'Needs attention', fr: 'À traiter' }, filters: { ...EMPTY_FILTERS, attention: true }, columns: null, mode: 'detailed' },
  { id: 'builtin:transit', name: 'In transit', label: { en: 'In transit', fr: 'En mer' }, filters: { ...EMPTY_FILTERS, preset: 'transit' }, columns: null, mode: 'compact' },
  { id: 'builtin:signatures', name: 'Awaiting signatures', label: { en: 'Awaiting signatures', fr: 'Signatures en attente' }, filters: { ...EMPTY_FILTERS, preset: 'signatures' }, columns: null, mode: 'compact' },
];

const VIEWS_KEY = 'tradedesk.deals.views.v1';
const PREFS_KEY = 'tradedesk.deals.table.v1';

export function loadSavedViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(VIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedView[];
    return Array.isArray(parsed) ? parsed.filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string').map((v) => ({ ...v, filters: { ...EMPTY_FILTERS, ...(v.filters ?? {}) } })) : [];
  } catch {
    return [];
  }
}

export function storeSavedViews(views: SavedView[]): boolean {
  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
    return true;
  } catch {
    return false;
  }
}

export type WidthPreset = 'narrow' | 'normal' | 'wide';
export type TablePrefs = { columns: string[] | null; widths: Record<string, number>; preset: WidthPreset; pageSize: number; mode: ViewMode };

export const DEFAULT_PREFS: TablePrefs = { columns: null, widths: {}, preset: 'normal', pageSize: 25, mode: 'compact' };

export function loadPrefs(): TablePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as Partial<TablePrefs>;
    return { ...DEFAULT_PREFS, ...p, widths: { ...(p.widths ?? {}) } };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function storePrefs(prefs: TablePrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* convenience only */
  }
}

// ---------------------------------------------------------------- predicates

/** Same definition as the overview tile: an overdue task or any track needing attention. */
export { needsAttention };

export function inTransit(v: DealView): boolean {
  return v.shipments.some((s) => hasDeparted(s) && !s.actual_arrival && s.shipment_status !== 'arrived' && s.shipment_status !== 'delivered');
}

const WAITING_SIGNATURE = new Set(['awaiting_internal_approval', 'awaiting_manager_signature', 'sent_to_counterparty', 'awaiting_counterparty_signature', 'received']);

export function awaitingSignatures(v: DealView): boolean {
  return currentContracts(v.contracts).some(
    (c) => WAITING_SIGNATURE.has(c.contract_status) || (c.contract_status !== 'signed' && c.contract_status !== 'being_prepared' && c.contract_status !== 'required' && (c.internal_signature_status === 'pending' || c.counterparty_signature_status === 'pending')),
  );
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Text searched for a deal: references, names, counterparties, vessels, B/L, containers. */
export function searchText(v: DealView, index: DbIndex): string {
  const d = v.deal;
  const parts: (string | null | undefined)[] = [
    d.deal_reference,
    d.deal_name,
    d.product_description,
    d.notes,
    index.companies.get(d.supplier_id ?? '')?.company_name,
    index.companies.get(d.customer_id ?? '')?.company_name,
    ...v.contracts.map((c) => c.contract_reference),
    ...v.bookings.flatMap((b) => [b.booking_reference, b.vessel_name]),
    ...v.shipments.flatMap((s) => [s.shipment_reference, s.vessel_name, s.bill_of_lading_reference]),
    ...v.shipments.flatMap((s) => (index.containersByShipment.get(s.shipment_id) ?? []).map((c) => c.container_number)),
  ];
  return norm(parts.filter(Boolean).join(' '));
}

export function matchesFilters(v: DealView, f: DealFilters, index: DbIndex): boolean {
  const d = v.deal;
  if (f.commodity && d.commodity_id !== f.commodity) return false;
  if (f.stage && v.stage !== f.stage) return false;
  if (f.supplier && d.supplier_id !== f.supplier) return false;
  if (f.customer && d.customer_id !== f.customer) return false;
  if (f.priority && d.priority !== f.priority) return false;
  if (f.attention && !needsAttention(v)) return false;
  if (f.preset === 'transit' && !inTransit(v)) return false;
  if (f.preset === 'signatures' && !awaitingSignatures(v)) return false;
  const q = norm(f.q.trim());
  if (q) {
    const hay = searchText(v, index);
    const compactHay = hay.replace(/[\s\-/]/g, '');
    if (!q.split(/\s+/).every((w) => hay.includes(w) || compactHay.includes(w.replace(/[\s\-/]/g, '')))) return false;
  }
  return true;
}

export function filtersFromParams(params: URLSearchParams | null): DealFilters {
  const f: DealFilters = { ...EMPTY_FILTERS };
  if (!params) return f;
  const commodity = params.get('commodity');
  if (commodity) f.commodity = commodity;
  const stage = params.get('stage');
  if (stage) f.stage = stage as ExecutionStage;
  const filter = params.get('filter');
  if (filter === 'attention') f.attention = true;
  if (filter === 'transit') f.preset = 'transit';
  if (filter === 'signatures') f.preset = 'signatures';
  const q = params.get('q');
  if (q) f.q = q;
  const supplier = params.get('supplier');
  if (supplier) f.supplier = supplier;
  const customer = params.get('customer');
  if (customer) f.customer = customer;
  const priority = params.get('priority');
  if (priority) f.priority = priority as Priority;
  return f;
}

export function activeFilterCount(f: DealFilters): number {
  return [f.q.trim(), f.commodity, f.stage, f.supplier, f.customer, f.attention || null, f.priority, f.preset].filter(Boolean).length;
}

export function sameFilters(a: DealFilters, b: DealFilters): boolean {
  return JSON.stringify({ ...EMPTY_FILTERS, ...a }) === JSON.stringify({ ...EMPTY_FILTERS, ...b });
}
