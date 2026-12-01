/**
 * Lookup tables over the database, built once per change and shared by all engines.
 */
import type {
  Booking,
  Commodity,
  Communication,
  Company,
  Contact,
  Container,
  Contract,
  Cost,
  Db,
  Deal,
  ExtractionReview,
  Payment,
  RequiredDocument,
  Shipment,
  Task,
  TrackingEvent,
  TradeDocument,
} from '../domain/schemas';

export type DbIndex = {
  db: Db;
  deals: Map<string, Deal>;
  companies: Map<string, Company>;
  contacts: Map<string, Contact>;
  commodities: Map<string, Commodity>;
  shipments: Map<string, Shipment>;
  bookings: Map<string, Booking>;
  contracts: Map<string, Contract>;
  documents: Map<string, TradeDocument>;
  payments: Map<string, Payment>;
  contractsByDeal: Map<string, Contract[]>;
  bookingsByDeal: Map<string, Booking[]>;
  shipmentsByDeal: Map<string, Shipment[]>;
  documentsByDeal: Map<string, TradeDocument[]>;
  requiredByDeal: Map<string, RequiredDocument[]>;
  paymentsByDeal: Map<string, Payment[]>;
  costsByDeal: Map<string, Cost[]>;
  tasksByDeal: Map<string, Task[]>;
  commsByDeal: Map<string, Communication[]>;
  commsByCompany: Map<string, Communication[]>;
  containersByShipment: Map<string, Container[]>;
  trackingByShipment: Map<string, TrackingEvent[]>;
  contactsByCompany: Map<string, Contact[]>;
  reviewsByDocument: Map<string, ExtractionReview[]>;
  /** `${entity_id}:${field}` → ISO timestamp of the latest change to that field. */
  lastFieldChange: Map<string, string>;
};

function group<T>(rows: T[], key: (r: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

function byId<T>(rows: T[], key: (r: T) => string): Map<string, T> {
  return new Map(rows.map((r) => [key(r), r]));
}

export function buildIndex(db: Db): DbIndex {
  const lastFieldChange = new Map<string, string>();
  for (const log of db.activityLog) {
    if (!log.entity_id || !log.field) continue;
    const k = `${log.entity_id}:${log.field}`;
    const prev = lastFieldChange.get(k);
    if (!prev || log.timestamp > prev) lastFieldChange.set(k, log.timestamp);
  }
  const live = <T extends { archived?: boolean }>(rows: T[]) => rows;
  return {
    db,
    deals: byId(db.deals, (d) => d.deal_id),
    companies: byId(db.companies, (c) => c.company_id),
    contacts: byId(db.contacts, (c) => c.contact_id),
    commodities: byId(db.commodities, (c) => c.commodity_id),
    shipments: byId(db.shipments, (s) => s.shipment_id),
    bookings: byId(db.bookings, (b) => b.booking_id),
    contracts: byId(db.contracts, (c) => c.contract_id),
    documents: byId(db.documents, (d) => d.document_id),
    payments: byId(db.payments, (p) => p.payment_id),
    contractsByDeal: group(live(db.contracts), (c) => c.deal_id),
    bookingsByDeal: group(db.bookings, (b) => b.deal_id),
    shipmentsByDeal: group(db.shipments, (s) => s.deal_id),
    documentsByDeal: group(db.documents, (d) => d.deal_id),
    requiredByDeal: group(db.requiredDocuments, (r) => r.deal_id),
    paymentsByDeal: group(db.payments, (p) => p.deal_id),
    costsByDeal: group(db.costs, (c) => c.deal_id),
    tasksByDeal: group(db.tasks, (t) => t.deal_id),
    commsByDeal: group(db.communications, (c) => c.deal_id),
    commsByCompany: group(db.communications, (c) => c.company_id),
    containersByShipment: group(db.containers, (c) => c.shipment_id),
    trackingByShipment: group(db.trackingEvents, (e) => e.shipment_id),
    contactsByCompany: group(db.contacts, (c) => c.company_id),
    reviewsByDocument: group(db.extractionReviews, (r) => r.document_id),
    lastFieldChange,
  };
}

/** Date (YYYY-MM-DD) when a field last changed, else when the record was created. */
export function fieldSince(index: DbIndex, entityId: string, field: string, createdAt: string): string {
  return (index.lastFieldChange.get(`${entityId}:${field}`) ?? createdAt).slice(0, 10);
}

export function companyName(index: DbIndex, id: string | null | undefined): string {
  if (!id) return '';
  return index.companies.get(id)?.company_name ?? '';
}

export function primaryContact(index: DbIndex, companyId: string | null | undefined): Contact | null {
  if (!companyId) return null;
  return (index.contactsByCompany.get(companyId) ?? []).find((c) => !c.archived) ?? null;
}
