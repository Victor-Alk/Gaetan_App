/**
 * Output schema of the Claude extraction (structured outputs). Constraints of the structured
 * output JSON Schema subset are respected: no numeric or string length limits, no recursion,
 * every object closed (the SDK helper adds additionalProperties: false), nullable fields
 * instead of optional ones.
 */
import { z } from 'zod';
import { DocumentStage, DocumentType } from '../domain/enums';

export const AI_SCHEMA_VERSION = 'ai-1';

const certainty = z.enum(['explicit', 'inferred']);

/** A value read from the document, with where it was found. */
const Field = z.object({
  value: z.string().nullable(),
  source_excerpt: z.string().nullable(),
  page: z.number().int().nullable(),
  certainty,
  uncertainty: z.string().nullable(),
  alternatives: z.array(z.string()),
});

const Reference = z.object({
  value: z.string(),
  source_excerpt: z.string().nullable(),
  page: z.number().int().nullable(),
});

export const AiExtractionSchema = z.object({
  document_type: z.enum(DocumentType.values),
  document_stage: z.enum(DocumentStage.values).nullable(),
  signature_status: z.enum(['signed_by_all_parties', 'signed_by_some_parties', 'unsigned', 'not_applicable', 'unknown']),
  document_reference: Field,
  language: z.enum(['en', 'fr', 'other']).nullable(),
  commercial_event: z
    .enum([
      'approval',
      'corrections_requested',
      'booking_confirmed',
      'contract_signed',
      'documents_sent_to_bank',
      'documents_received_by_bank',
      'documents_released',
      'payment_received',
      'payment_made',
      'vessel_departed',
      'none',
    ])
    .nullable(),
  document_date: Field,
  companies: z.array(
    z.object({
      name: z.string(),
      role: z.enum(['seller', 'buyer', 'shipper', 'consignee', 'notify_party', 'forwarder', 'shipping_line', 'bank', 'payer', 'payee', 'inspection', 'other']),
      address: z.string().nullable(),
      country: z.string().nullable(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
    }),
  ),
  contacts: z.array(
    z.object({
      name: z.string(),
      company_name: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  contract_references: z.array(Reference),
  booking_references: z.array(Reference),
  bill_of_lading_references: z.array(Reference),
  container_numbers: z.array(
    z.object({
      number: z.string(),
      seal_number: z.string().nullable(),
      packages: z.number().nullable(),
      net_weight_kg: z.number().nullable(),
      gross_weight_kg: z.number().nullable(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
    }),
  ),
  transport: z.object({
    vessel_name: Field,
    voyage_number: Field,
    shipping_line: Field,
  }),
  commodity: Field,
  quality_specifications: z.array(
    z.object({
      parameter: z.string(),
      value: z.string(),
      unit: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  quantities: z.array(
    z.object({
      kind: z.enum(['contract_quantity', 'shipped_quantity', 'net_weight', 'gross_weight', 'packages', 'containers', 'other']),
      value: z.number().nullable(),
      unit: z.string().nullable(),
      package_type: z.string().nullable(),
      approximate: z.boolean(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
    }),
  ),
  prices: z.array(
    z.object({
      kind: z.enum(['unit_price', 'total_value', 'balance_due', 'freight', 'other']),
      amount: z.number().nullable(),
      currency: z.string().nullable(),
      per_unit: z.string().nullable(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
    }),
  ),
  currencies: z.array(z.string()),
  incoterms: z.array(
    z.object({
      incoterm: z.string(),
      named_place: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  locations: z.array(
    z.object({
      kind: z.enum(['port_of_loading', 'port_of_discharge', 'place_of_delivery', 'transhipment_port', 'country_of_origin', 'country_of_destination', 'other']),
      name: z.string(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  shipment_dates: z.array(
    z.object({
      kind: z.enum(['etd', 'eta', 'actual_departure', 'actual_arrival', 'cargo_cutoff', 'documentation_cutoff', 'shipment_period_start', 'shipment_period_end', 'loading', 'shipped_on_board', 'other']),
      date_iso: z.string().nullable(),
      raw_text: z.string(),
      approximate: z.boolean(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
    }),
  ),
  payment_information: z.array(
    z.object({
      kind: z.enum(['payment_terms', 'payment_made', 'payment_received', 'amount_due', 'bank_details', 'other']),
      text: z.string().nullable(),
      amount: z.number().nullable(),
      currency: z.string().nullable(),
      date_iso: z.string().nullable(),
      bank_reference: z.string().nullable(),
      payer: z.string().nullable(),
      payee: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  required_documents: z.array(
    z.object({
      document_type: z.enum(DocumentType.values),
      originals: z.number().nullable(),
      copies: z.number().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  approval_information: z.array(
    z.object({
      kind: z.enum(['approval_given', 'approval_requested', 'corrections_requested', 'rejection']),
      document_description: z.string().nullable(),
      document_reference: z.string().nullable(),
      document_version: z.number().int().nullable(),
      requested_changes: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  requested_actions: z.array(
    z.object({
      action: z.string(),
      requested_by: z.string().nullable(),
      source_excerpt: z.string().nullable(),
    }),
  ),
  field_evidence: z.array(
    z.object({
      field: z.string(),
      value: z.string().nullable(),
      source_excerpt: z.string().nullable(),
      page: z.number().int().nullable(),
      certainty,
    }),
  ),
  ambiguities: z.array(z.string()),
  conflicts: z.array(
    z.object({
      field: z.string(),
      values: z.array(z.string()),
      source_excerpt: z.string().nullable(),
    }),
  ),
  injection_warnings: z.array(z.string()),
  requires_human_review: z.boolean(),
});

export type AiExtraction = z.infer<typeof AiExtractionSchema>;
