/**
 * Business entities. Each Zod schema is the single source of truth for:
 *  - the TypeScript type used by the app,
 *  - validation of imported and extracted data,
 *  - the column order of the matching Google Sheets worksheet (see sheets/schema.ts).
 *
 * Unknown values are null. Nothing is defaulted to a fabricated value.
 */
import { z } from 'zod';
import {
  Actor,
  BookingStatus,
  CommercialStatus,
  CommunicationChannel,
  CompanyRole,
  ContractDirection,
  ContractStatus,
  ContractType,
  ClaimStatus,
  DrawingStatus,
  FacilityType,
  LotStatus,
  CostCategory,
  ExpenseCategory,
  ExpensePaidWith,
  ExpenseStatus,
  DealType,
  DocumentStage,
  DocumentStatus,
  DocumentType,
  ExecutionStage,
  ExtractionStatus,
  FigureStatus,
  OriginatingParty,
  PaymentDirection,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  Priority,
  QuoteDirection,
  QuoteSide,
  QuoteStatus,
  RequirementSource,
  RequirementStatus,
  ReviewStatus,
  ShipmentStatus,
  SignatureStatus,
  TaskSource,
  TaskStatus,
  TaskType,
  TrackingEventType,
} from './enums';

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const text = z.string().nullable();
const day = z.string().regex(ISO_DATE, 'Expected a date written YYYY-MM-DD').nullable();
const stamp = z.string().nullable();
const num = z.number().finite().nullable();
const flag = z.boolean();
const list = z.array(z.string());
const id = z.string().min(1);
const lang = z.enum(['fr', 'en']).nullable();
const oneOf = <K extends string>(v: { values: [K, ...K[]] }) => z.enum(v.values);
const maybe = <K extends string>(v: { values: [K, ...K[]] }) => z.enum(v.values).nullable();

/** System columns present on every editable business record. */
const META = {
  created_at: z.string(),
  updated_at: z.string(),
  record_version: z.number().int().nonnegative(),
  archived: flag,
};

export const DealSchema = z.object({
  deal_id: id,
  deal_reference: z.string(),
  deal_name: text,
  deal_type: oneOf(DealType),
  commodity_id: text,
  product_description: text,
  supplier_id: text,
  customer_id: text,
  intermediary_id: text,
  responsible_person: text,
  creation_date: day,
  agreement_date: day,
  currency: text,
  contracted_purchase_quantity: num,
  contracted_sales_quantity: num,
  quantity_unit: text,
  purchase_price_per_unit: num,
  selling_price_per_unit: num,
  purchase_contract_value: num,
  sales_contract_value: num,
  estimated_revenue: num,
  estimated_cost: num,
  estimated_gross_profit: num,
  actual_gross_profit: num,
  purchase_incoterm: text,
  purchase_named_place: text,
  sales_incoterm: text,
  sales_named_place: text,
  country_of_origin: text,
  country_of_destination: text,
  port_of_loading: text,
  port_of_discharge: text,
  expected_shipment_date: day,
  actual_shipment_date: day,
  expected_completion_date: day,
  payment_terms: text,
  payment_method: maybe(PaymentMethod),
  commercial_status: oneOf(CommercialStatus),
  execution_status: maybe(ExecutionStage),
  priority: oneOf(Priority),
  next_required_action: text,
  next_action_deadline: day,
  last_activity_date: day,
  drive_folder_id: text,
  drive_folder_url: text,
  notes: text,
  // Additions beyond the original column list:
  booking_required: flag, // false when the buyer or seller arranges freight
  quantity_tolerance_pct: num, // "more or less" tolerance stated in the contract, if any
  stage_override: maybe(ExecutionStage),
  stage_override_reason: text,
  ...META,
});
export type Deal = z.infer<typeof DealSchema>;

export const ContractSchema = z.object({
  contract_id: id,
  deal_id: text,
  contract_reference: text,
  contract_type: oneOf(ContractType),
  contract_direction: oneOf(ContractDirection),
  originating_party: maybe(OriginatingParty),
  supplier_id: text,
  customer_id: text,
  contract_date: day,
  effective_date: day,
  commodity: text,
  quality_specifications: text,
  quantity: num,
  quantity_unit: text,
  unit_price: num,
  currency: text,
  total_value: num,
  incoterm: text,
  incoterm_named_place: text,
  shipment_period_start: day,
  shipment_period_end: day,
  payment_terms: text,
  required_documents: list,
  signature_required: flag,
  internal_signature_status: oneOf(SignatureStatus),
  counterparty_signature_status: oneOf(SignatureStatus),
  sent_date: day,
  signed_date: day,
  contract_status: oneOf(ContractStatus),
  version_number: z.number().int().positive(),
  supersedes_contract_id: text,
  document_id: text,
  source_email_id: text,
  notes: text,
  quantity_tolerance_pct: num,
  ...META,
});
export type Contract = z.infer<typeof ContractSchema>;

export const BookingSchema = z.object({
  booking_id: id,
  deal_id: text,
  shipment_id: text,
  booking_reference: text,
  freight_forwarder_id: text,
  shipping_line: text,
  booking_required: flag,
  request_date: day,
  confirmation_date: day,
  booking_status: oneOf(BookingStatus),
  vessel_name: text,
  voyage_number: text,
  port_of_loading: text,
  port_of_discharge: text,
  estimated_departure: day,
  estimated_arrival: day,
  cargo_cutoff_date: day,
  documentation_cutoff_date: day,
  container_type: text,
  number_of_containers: num,
  freight_cost: num,
  currency: text,
  last_follow_up_date: day,
  next_follow_up_date: day,
  document_id: text,
  notes: text,
  replaces_booking_id: text,
  ...META,
});
export type Booking = z.infer<typeof BookingSchema>;

export const ShipmentSchema = z.object({
  shipment_id: id,
  deal_id: text,
  booking_id: text,
  shipment_reference: text,
  supplier_id: text,
  customer_id: text,
  commodity: text,
  expected_quantity: num,
  shipped_quantity: num,
  quantity_unit: text,
  expected_loading_date: day,
  actual_loading_date: day,
  estimated_departure: day,
  actual_departure: day,
  estimated_arrival: day,
  actual_arrival: day,
  vessel_name: text,
  voyage_number: text,
  bill_of_lading_reference: text,
  container_count: num,
  shipment_status: oneOf(ShipmentStatus),
  tracking_url: text,
  last_update: day,
  notes: text,
  // Tracking additions:
  vessel_imo: text,
  vessel_mmsi: text,
  shipping_line: text,
  port_of_loading: text, // UN/LOCODE where known (e.g. CIABJ), otherwise the name as written
  port_of_discharge: text,
  transhipment_port: text,
  original_eta: day, // first ETA received, kept to measure slippage
  free_time_days: num, // free days at destination before demurrage, as agreed with the line
  supplier_last_contact_date: day,
  ...META,
});
export type Shipment = z.infer<typeof ShipmentSchema>;

export const ContainerSchema = z.object({
  container_id: id,
  shipment_id: text,
  deal_id: text,
  container_number: z.string(),
  seal_number: text,
  container_type: text,
  packages: num,
  package_type: text,
  gross_weight_kg: num,
  net_weight_kg: num,
  notes: text,
  ...META,
});
export type Container = z.infer<typeof ContainerSchema>;

export const TrackingEventSchema = z.object({
  event_id: id,
  shipment_id: text,
  deal_id: text,
  event_type: oneOf(TrackingEventType),
  event_date: z.string(), // date or date-time when it happened or was reported
  value: text, // e.g. the new ETA for an eta_update
  location: text, // UN/LOCODE or place name
  latitude: num,
  longitude: num,
  source: z.enum(['manual', 'document', 'email', 'ais', 'carrier']),
  source_document_id: text,
  notes: text,
  ...META,
});
export type TrackingEvent = z.infer<typeof TrackingEventSchema>;

export const DocumentSchema = z.object({
  document_id: id,
  deal_id: text,
  contract_id: text,
  shipment_id: text,
  booking_id: text,
  document_type: oneOf(DocumentType),
  document_reference: text,
  original_filename: text,
  stored_filename: text,
  document_version: z.number().int().positive(),
  document_status: oneOf(DocumentStatus),
  received_date: day,
  sent_to_customer_date: day,
  customer_approval_date: day,
  corrections_requested_date: day,
  final_version_received_date: day,
  sent_to_bank_date: day,
  bank_receipt_date: day,
  original_document_released_date: day,
  source_email_id: text,
  source_thread_id: text,
  drive_file_id: text,
  drive_file_url: text,
  file_hash: text,
  extraction_status: oneOf(ExtractionStatus),
  review_status: oneOf(ReviewStatus),
  supersedes_document_id: text,
  notes: text,
  document_stage: oneOf(DocumentStage),
  correction_details: text,
  drive_path: text, // folder path inside the TradeDesk Drive structure
  mime_type: text,
  size_bytes: num,
  page_count: num,
  ...META,
});
export type TradeDocument = z.infer<typeof DocumentSchema>;

export const RequiredDocumentSchema = z.object({
  required_document_id: id,
  deal_id: text,
  shipment_id: text,
  document_type: oneOf(DocumentType),
  description: text,
  requirement_source: oneOf(RequirementSource),
  originals_required: num,
  copies_required: num,
  required_for: z.enum(['customer', 'bank', 'customs', 'other']),
  requirement_status: oneOf(RequirementStatus),
  waived_reason: text,
  notes: text,
  ...META,
});
export type RequiredDocument = z.infer<typeof RequiredDocumentSchema>;

export const PaymentSchema = z.object({
  payment_id: id,
  deal_id: text,
  contract_id: text,
  invoice_id: text,
  payment_direction: oneOf(PaymentDirection),
  counterparty_id: text,
  payment_reference: text,
  amount_due: num,
  amount_paid: num,
  currency: text,
  due_date: day,
  payment_date: day,
  payment_method: maybe(PaymentMethod),
  payment_status: oneOf(PaymentStatus),
  bank_reference: text,
  supporting_document_id: text,
  notes: text,
  payment_type: maybe(PaymentType),
  ...META,
});
export type Payment = z.infer<typeof PaymentSchema>;

export const CompanySchema = z.object({
  company_id: id,
  company_name: z.string(),
  alternative_names: list,
  roles: z.array(oneOf(CompanyRole)),
  country: text,
  city: text,
  address: text,
  website: text,
  registration_details: text,
  products: text,
  currencies: list,
  payment_terms: text,
  email_domains: list,
  preferred_language: lang,
  credit_limit: num,
  credit_limit_currency: text,
  drive_folder_id: text,
  notes: text,
  /** Logo or photo: SHA-256 of the image kept in this browser (IndexedDB). */
  photo_id: text,
  /** The same image in the trader's Google Drive, so his other devices can show it. */
  photo_drive_id: text,
  ...META,
});
export type Company = z.infer<typeof CompanySchema>;

export const ContactSchema = z.object({
  contact_id: id,
  company_id: text,
  full_name: z.string(),
  position: text,
  email: text,
  alternative_emails: list,
  phone: text,
  whatsapp: text,
  preferred_language: lang,
  role: text,
  notes: text,
  photo_id: text,
  photo_drive_id: text,
  ...META,
});
export type Contact = z.infer<typeof ContactSchema>;

export const TaskSchema = z.object({
  task_id: id,
  deal_id: text,
  shipment_id: text,
  related_company_id: text,
  task_type: oneOf(TaskType),
  description: z.string(),
  assigned_person: text,
  creation_date: day,
  due_date: day,
  priority: oneOf(Priority),
  status: oneOf(TaskStatus),
  completion_date: day,
  last_reminder_date: day,
  next_reminder_date: day,
  source: oneOf(TaskSource),
  notes: text,
  rule_id: text,
  dedupe_key: text,
  related_entity_type: text,
  related_entity_id: text,
  contact_id: text,
  closed_reason: z.enum(['completed', 'resolved_by_event', 'waived', 'cancelled']).nullable(),
  message_kind: text, // which follow-up template applies (see engine/correspondence.ts)
  ...META,
});
export type Task = z.infer<typeof TaskSchema>;

export const CommunicationSchema = z.object({
  communication_id: id,
  deal_id: text,
  company_id: text,
  gmail_message_id: text,
  thread_id: text,
  sender: text,
  recipients: text,
  subject: text,
  timestamp: z.string(),
  short_summary: text,
  communication_direction: z.enum(['incoming', 'outgoing', 'internal']),
  identified_action: text,
  source_link: text,
  associated_document_ids: list,
  channel: oneOf(CommunicationChannel),
  contact_id: text,
  follow_up_date: day,
  ...META,
});
export type Communication = z.infer<typeof CommunicationSchema>;

/**
 * A price quote from (or to) a counterparty on a given day: "Savane Agro offers RCN at 1,420 USD/MT
 * FOB Abidjan, valid until Friday". Kept as written (price, currency and unit as quoted); comparisons
 * convert to a price per tonne in one currency with a recorded exchange rate (engine/quotes.ts).
 */
export const QuoteSchema = z.object({
  quote_id: id,
  side: oneOf(QuoteSide),
  direction: oneOf(QuoteDirection),
  company_id: text,
  contact_id: text,
  commodity_id: text,
  product_description: text,
  origin: text,
  quality: text,
  price: num,
  currency: text,
  /** Unit the price is quoted per: MT, kg or lb; for a freight rate 20ft or 40ft (per container) or MT. */
  price_unit: text,
  incoterm: text,
  /** Incoterm place, or the port of loading for a freight rate. */
  place: text,
  /** Port of discharge (freight rates, CFR/CIF quotes). */
  destination: text,
  quantity: num,
  quantity_unit: text,
  shipment_period: text,
  payment_terms: text,
  quote_date: day,
  valid_until: day,
  channel: maybe(CommunicationChannel),
  status: oneOf(QuoteStatus),
  deal_id: text,
  document_id: text,
  /** The message the quote was read from, when it was pasted. */
  source_text: text,
  notes: text,
  ...META,
});
export type Quote = z.infer<typeof QuoteSchema>;

/** A lot of goods in a warehouse (bags of RCN, cartons of kernels, drums of CNSL), traced to its contract. */
export const LotSchema = z.object({
  lot_id: id,
  lot_reference: z.string(),
  commodity_id: text,
  deal_id: text,
  contract_id: text,
  supplier_id: text,
  warehouse: text,
  place: text,
  received_date: day,
  bags: num,
  /** Our weights, in kg. */
  gross_weight_kg: num,
  net_weight_kg: num,
  /** Net weight in the warehouse keeper's latest stock report, in kg. */
  keeper_weight_kg: num,
  keeper_report_date: day,
  /** Quality (RCN): outturn in lbs per 80 kg bag, nut count per kg, moisture and defectives in %. */
  kor_lbs: num,
  nut_count: num,
  moisture_pct: num,
  defective_pct: num,
  quality_test_date: day,
  quality_document_id: text,
  status: oneOf(LotStatus),
  shipment_id: text,
  /** The lot this one was split from, or the lots merged into it (comma-separated ids). */
  parent_lot_id: text,
  notes: text,
  ...META,
});
export type Lot = z.infer<typeof LotSchema>;

/** A bank financing line (pre-export finance, trade line, overdraft). */
export const FacilitySchema = z.object({
  facility_id: id,
  bank_name: z.string(),
  facility_name: text,
  facility_type: oneOf(FacilityType),
  limit_amount: num,
  currency: text,
  /** Alert once usage reaches this share of the limit (percent). */
  alert_threshold_pct: num,
  start_date: day,
  expiry_date: day,
  interest_terms: text,
  notes: text,
  ...META,
});
export type Facility = z.infer<typeof FacilitySchema>;

/** Money drawn on a facility, usually to finance one deal, repaid when the customer pays. */
export const FacilityDrawingSchema = z.object({
  drawing_id: id,
  facility_id: z.string(),
  deal_id: text,
  amount: num,
  currency: text,
  draw_date: day,
  expected_repayment_date: day,
  repayment_date: day,
  status: oneOf(DrawingStatus),
  reference: text,
  notes: text,
  ...META,
});
export type FacilityDrawing = z.infer<typeof FacilityDrawingSchema>;

/** A market price reference (official farm-gate price, a market report, an index), with its source. */
export const MarketPriceSchema = z.object({
  market_price_id: id,
  commodity_id: text,
  price_date: day,
  price: num,
  currency: text,
  price_unit: text,
  /** Where the price applies: "bord champ", "FOB Abidjan", "CFR Tuticorin". */
  basis: text,
  source: z.string(),
  source_url: text,
  notes: text,
  ...META,
});
export type MarketPrice = z.infer<typeof MarketPriceSchema>;

/** A business expense paid by the trader, to be reimbursed by his employer. */
export const ExpenseSchema = z.object({
  expense_id: id,
  expense_date: day,
  vendor: text,
  description: text,
  category: maybe(ExpenseCategory),
  /** Total paid, taxes included, in `currency`. */
  amount: num,
  currency: text,
  vat_amount: num,
  paid_with: maybe(ExpensePaidWith),
  place: text,
  deal_id: text,
  /** Receipt: SHA-256 of the file kept in this browser (IndexedDB), its Drive copy and its name. */
  receipt_id: text,
  receipt_drive_id: text,
  receipt_filename: text,
  claim_id: text,
  status: oneOf(ExpenseStatus),
  reimbursed_amount: num,
  reimbursed_date: day,
  /** How the values were filled in: typed, read from the receipt's text, or proposed by Claude and checked. */
  filled_by: z.enum(['manual', 'text', 'ai']).nullable(),
  notes: text,
  ...META,
});
export type Expense = z.infer<typeof ExpenseSchema>;

/** A reimbursement request sent to the employer, grouping expenses. */
export const ExpenseClaimSchema = z.object({
  claim_id: id,
  claim_reference: z.string(),
  recipient_name: text,
  recipient_email: text,
  currency: text,
  /** Amount requested in `currency`, fixed when the claim is prepared. */
  total_amount: num,
  prepared_date: day,
  sent_date: day,
  status: oneOf(ClaimStatus),
  reimbursed_amount: num,
  reimbursed_date: day,
  /** When to ask again whether it has been reimbursed (set by "Pas encore"). */
  next_check_date: day,
  gmail_draft_id: text,
  /**
   * How it left: 'auto' = sent by TradeDesk with Gmail on its own (Frais → Réglages → Envoi
   * automatique), 'gmail' = sent with Gmail from TradeDesk on his click, 'manual' = from his own
   * mail program. Empty while it is being prepared.
   */
  send_method: z.enum(['auto', 'gmail', 'manual']).nullable(),
  /** Gmail ids of the sent message (users.messages.send), for the link and the follow-up in the same thread. */
  gmail_message_id: text,
  gmail_thread_id: text,
  /** Last time TradeDesk tried to send it (ISO time): an attempt with no answer is checked in Sent mail before any new try. */
  send_attempted_at: stamp,
  /** Why the last attempt failed, in his language; cleared once sent. */
  send_error: text,
  notes: text,
  ...META,
});
export type ExpenseClaim = z.infer<typeof ExpenseClaimSchema>;

export const SpecFieldSchema = z.object({
  key: z.string(),
  label_en: z.string(),
  label_fr: z.string(),
  unit: z.string().nullable(), // null when the unit is set by each contract
});
export type SpecField = z.infer<typeof SpecFieldSchema>;

export const CommoditySchema = z.object({
  commodity_id: id,
  name_en: z.string(),
  name_fr: z.string(),
  default_quantity_unit: z.string(),
  allowed_units: list,
  specification_fields: z.array(SpecFieldSchema),
  default_required_documents: z.array(oneOf(DocumentType)),
  notes: text,
  ...META,
});
export type Commodity = z.infer<typeof CommoditySchema>;

export const FieldTarget = z.enum(['deal', 'contract', 'booking', 'shipment', 'document', 'payment', 'container', 'tracking', 'company']);
export type FieldTarget = z.infer<typeof FieldTarget>;

export const ProposedFieldSchema = z.object({
  target: FieldTarget,
  field: z.string(),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  evidence: z.string().nullable(),
  page: z.number().int().nullable(),
  certainty: z.enum(['explicit', 'inferred']),
  confidence: z.enum(['high', 'medium', 'low']),
  alternatives: z.array(z.string()),
  existing_value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  conflict: z.boolean(),
});
export type ProposedField = z.infer<typeof ProposedFieldSchema>;

export const ExtractionReviewSchema = z.object({
  extraction_id: id,
  document_id: text,
  source_kind: z.enum(['document', 'email', 'text']),
  proposed_deal_id: text,
  match_level: z.enum(['strong', 'probable', 'multiple', 'none']),
  candidate_deal_ids: list,
  match_reasons: list,
  document_type: oneOf(DocumentType),
  commercial_event: text,
  proposed_fields: z.array(ProposedFieldSchema),
  ambiguities: list,
  injection_warnings: list,
  extraction_date: z.string(),
  model_version: z.string(), // 'deterministic' or the Claude model id
  schema_version: z.string(),
  review_status: oneOf(ReviewStatus),
  reviewer_decision: text, // JSON describing what was applied
  reviewed_at: text,
  notes: text,
  ...META,
});
export type ExtractionReview = z.infer<typeof ExtractionReviewSchema>;

export const ActivityLogSchema = z.object({
  log_id: id,
  timestamp: z.string(),
  actor: oneOf(Actor),
  action: z.string(),
  entity_type: z.string(),
  entity_id: text,
  deal_id: text,
  field: text,
  previous_value: text,
  new_value: text,
  source: text,
  notes: text,
});
export type ActivityLog = z.infer<typeof ActivityLogSchema>;

export const CostSchema = z.object({
  cost_id: id,
  deal_id: text,
  shipment_id: text,
  category: oneOf(CostCategory),
  description: text,
  amount: num,
  currency: text,
  figure_status: oneOf(FigureStatus),
  counterparty_id: text,
  document_id: text,
  notes: text,
  ...META,
});
export type Cost = z.infer<typeof CostSchema>;

export const FxRateSchema = z.object({
  fx_id: id,
  rate_date: day,
  from_currency: z.string(),
  to_currency: z.string(),
  rate: z.number().positive(),
  source: z.string(),
  notes: text,
  ...META,
});
export type FxRate = z.infer<typeof FxRateSchema>;

export const SettingSchema = z.object({
  key: id,
  value: z.string(),
  notes: text,
});
export type Setting = z.infer<typeof SettingSchema>;

/** Registry of every worksheet. Order here is the order of tabs in the workbook. */
export const TABLES = {
  deals: { sheet: 'Deals', schema: DealSchema, idField: 'deal_id', prefix: 'DL' },
  contracts: { sheet: 'Contracts', schema: ContractSchema, idField: 'contract_id', prefix: 'CT' },
  bookings: { sheet: 'Bookings', schema: BookingSchema, idField: 'booking_id', prefix: 'BK' },
  shipments: { sheet: 'Shipments', schema: ShipmentSchema, idField: 'shipment_id', prefix: 'SH' },
  containers: { sheet: 'Containers', schema: ContainerSchema, idField: 'container_id', prefix: 'CN' },
  trackingEvents: { sheet: 'Tracking Events', schema: TrackingEventSchema, idField: 'event_id', prefix: 'TE' },
  documents: { sheet: 'Documents', schema: DocumentSchema, idField: 'document_id', prefix: 'DC' },
  requiredDocuments: { sheet: 'Required Documents', schema: RequiredDocumentSchema, idField: 'required_document_id', prefix: 'RD' },
  payments: { sheet: 'Payments', schema: PaymentSchema, idField: 'payment_id', prefix: 'PY' },
  costs: { sheet: 'Costs', schema: CostSchema, idField: 'cost_id', prefix: 'CO' },
  fxRates: { sheet: 'Exchange Rates', schema: FxRateSchema, idField: 'fx_id', prefix: 'FX' },
  companies: { sheet: 'Companies', schema: CompanySchema, idField: 'company_id', prefix: 'CP' },
  contacts: { sheet: 'Contacts', schema: ContactSchema, idField: 'contact_id', prefix: 'PC' },
  tasks: { sheet: 'Tasks and Reminders', schema: TaskSchema, idField: 'task_id', prefix: 'TK' },
  communications: { sheet: 'Communications', schema: CommunicationSchema, idField: 'communication_id', prefix: 'CM' },
  quotes: { sheet: 'Quotes', schema: QuoteSchema, idField: 'quote_id', prefix: 'QT' },
  lots: { sheet: 'Stock Lots', schema: LotSchema, idField: 'lot_id', prefix: 'LT' },
  facilities: { sheet: 'Bank Facilities', schema: FacilitySchema, idField: 'facility_id', prefix: 'FA' },
  facilityDrawings: { sheet: 'Facility Drawings', schema: FacilityDrawingSchema, idField: 'drawing_id', prefix: 'DW' },
  marketPrices: { sheet: 'Market Prices', schema: MarketPriceSchema, idField: 'market_price_id', prefix: 'MP' },
  expenses: { sheet: 'Expenses', schema: ExpenseSchema, idField: 'expense_id', prefix: 'EP' },
  expenseClaims: { sheet: 'Expense Claims', schema: ExpenseClaimSchema, idField: 'claim_id', prefix: 'NF' },
  commodities: { sheet: 'Commodities', schema: CommoditySchema, idField: 'commodity_id', prefix: 'CY' },
  extractionReviews: { sheet: 'Extraction Review', schema: ExtractionReviewSchema, idField: 'extraction_id', prefix: 'EX' },
  activityLog: { sheet: 'Activity Log', schema: ActivityLogSchema, idField: 'log_id', prefix: 'LG' },
  settings: { sheet: 'Settings', schema: SettingSchema, idField: 'key', prefix: 'ST' },
} as const;

export type TableName = keyof typeof TABLES;
export type RowOf<T extends TableName> = z.infer<(typeof TABLES)[T]['schema']>;
export type Db = { [T in TableName]: RowOf<T>[] };

/** Tables whose rows carry created_at / updated_at / record_version / archived. */
export type VersionedTable = Exclude<TableName, 'activityLog' | 'settings'>;

export function emptyDb(): Db {
  const db = {} as Db;
  for (const t of Object.keys(TABLES) as TableName[]) (db as Record<string, unknown[]>)[t] = [];
  return db;
}

export function idOf<T extends TableName>(table: T, row: RowOf<T>): string {
  return (row as Record<string, unknown>)[TABLES[table].idField] as string;
}
