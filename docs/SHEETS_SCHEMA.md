# Google Sheets database schema

Generated from `src/lib/domain/schemas.ts` (do not edit by hand; run
`UPDATE_DOCS=1 npx vitest run tests/unit/docs-schema.test.ts`).

Workbook: **TradeDesk — Commercial Operations**, one worksheet per entity, row 1 = column names.
Records are identified by their id column, never by row number. Lists are written as `a; b; c`,
structured values as JSON text, booleans as TRUE/FALSE, dates as YYYY-MM-DD.
Columns marked *system* are maintained by TradeDesk; edits to them in the sheet are overwritten.

## Deals

Id column: `deal_id`

| Column | Type | Notes |
|---|---|---|
| `deal_id` | string | required |
| `deal_reference` | string | required |
| `deal_name` | string | optional |
| `deal_type` | one of: back_to_back, purchase, sale, intermediary | required |
| `commodity_id` | string | optional |
| `product_description` | string | optional |
| `supplier_id` | string | optional |
| `customer_id` | string | optional |
| `intermediary_id` | string | optional |
| `responsible_person` | string | optional |
| `creation_date` | string | optional |
| `agreement_date` | string | optional |
| `currency` | string | optional |
| `contracted_purchase_quantity` | number | optional |
| `contracted_sales_quantity` | number | optional |
| `quantity_unit` | string | optional |
| `purchase_price_per_unit` | number | optional |
| `selling_price_per_unit` | number | optional |
| `purchase_contract_value` | number | optional |
| `sales_contract_value` | number | optional |
| `estimated_revenue` | number | optional, system |
| `estimated_cost` | number | optional, system |
| `estimated_gross_profit` | number | optional, system |
| `actual_gross_profit` | number | optional, system |
| `purchase_incoterm` | string | optional |
| `purchase_named_place` | string | optional |
| `sales_incoterm` | string | optional |
| `sales_named_place` | string | optional |
| `country_of_origin` | string | optional |
| `country_of_destination` | string | optional |
| `port_of_loading` | string | optional |
| `port_of_discharge` | string | optional |
| `expected_shipment_date` | string | optional |
| `actual_shipment_date` | string | optional |
| `expected_completion_date` | string | optional |
| `payment_terms` | string | optional |
| `payment_method` | one of: bank_transfer, cad, documentary_collection, letter_of_credit, other | optional |
| `commercial_status` | one of: initial_enquiry, offer_preparation, offer_sent, counteroffer_received, negotiation, agreement_reached, cancelled, disputed | required |
| `execution_status` | one of: negotiation, contracts, booking, shipment, draft_documents, final_documents, payments, completion, completed, cancelled, disputed | optional, system |
| `priority` | one of: low, normal, high, urgent | required |
| `next_required_action` | string | optional, system |
| `next_action_deadline` | string | optional, system |
| `last_activity_date` | string | optional, system |
| `drive_folder_id` | string | optional, system |
| `drive_folder_url` | string | optional |
| `notes` | string | optional |
| `booking_required` | boolean | required |
| `quantity_tolerance_pct` | number | optional |
| `stage_override` | one of: negotiation, contracts, booking, shipment, draft_documents, final_documents, payments, completion, completed, cancelled, disputed | optional |
| `stage_override_reason` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Contracts

Id column: `contract_id`

| Column | Type | Notes |
|---|---|---|
| `contract_id` | string | required |
| `deal_id` | string | optional |
| `contract_reference` | string | optional |
| `contract_type` | one of: contract, amendment, addendum | required |
| `contract_direction` | one of: purchase, sale | required |
| `originating_party` | one of: us, counterparty | optional |
| `supplier_id` | string | optional |
| `customer_id` | string | optional |
| `contract_date` | string | optional |
| `effective_date` | string | optional |
| `commodity` | string | optional |
| `quality_specifications` | string | optional |
| `quantity` | number | optional |
| `quantity_unit` | string | optional |
| `unit_price` | number | optional |
| `currency` | string | optional |
| `total_value` | number | optional |
| `incoterm` | string | optional |
| `incoterm_named_place` | string | optional |
| `shipment_period_start` | string | optional |
| `shipment_period_end` | string | optional |
| `payment_terms` | string | optional |
| `required_documents` | list | required |
| `signature_required` | boolean | required |
| `internal_signature_status` | one of: not_required, pending, signed, unknown | required |
| `counterparty_signature_status` | one of: not_required, pending, signed, unknown | required |
| `sent_date` | string | optional |
| `signed_date` | string | optional |
| `contract_status` | one of: required, being_prepared, received, awaiting_internal_approval, awaiting_manager_signature, sent_to_counterparty, awaiting_counterparty_signature, signed, amendment_pending, superseded, cancelled | required |
| `version_number` | number | required |
| `supersedes_contract_id` | string | optional |
| `document_id` | string | optional |
| `source_email_id` | string | optional |
| `notes` | string | optional |
| `quantity_tolerance_pct` | number | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Bookings

Id column: `booking_id`

| Column | Type | Notes |
|---|---|---|
| `booking_id` | string | required |
| `deal_id` | string | optional |
| `shipment_id` | string | optional |
| `booking_reference` | string | optional |
| `freight_forwarder_id` | string | optional |
| `shipping_line` | string | optional |
| `booking_required` | boolean | required |
| `request_date` | string | optional |
| `confirmation_date` | string | optional |
| `booking_status` | one of: not_required, required, request_pending, requested, awaiting_forwarder, received, confirmed, amended, cancelled, replaced | required |
| `vessel_name` | string | optional |
| `voyage_number` | string | optional |
| `port_of_loading` | string | optional |
| `port_of_discharge` | string | optional |
| `estimated_departure` | string | optional |
| `estimated_arrival` | string | optional |
| `cargo_cutoff_date` | string | optional |
| `documentation_cutoff_date` | string | optional |
| `container_type` | string | optional |
| `number_of_containers` | number | optional |
| `freight_cost` | number | optional |
| `currency` | string | optional |
| `last_follow_up_date` | string | optional |
| `next_follow_up_date` | string | optional |
| `document_id` | string | optional |
| `notes` | string | optional |
| `replaces_booking_id` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Shipments

Id column: `shipment_id`

| Column | Type | Notes |
|---|---|---|
| `shipment_id` | string | required |
| `deal_id` | string | optional |
| `booking_id` | string | optional |
| `shipment_reference` | string | optional |
| `supplier_id` | string | optional |
| `customer_id` | string | optional |
| `commodity` | string | optional |
| `expected_quantity` | number | optional |
| `shipped_quantity` | number | optional |
| `quantity_unit` | string | optional |
| `expected_loading_date` | string | optional |
| `actual_loading_date` | string | optional |
| `estimated_departure` | string | optional |
| `actual_departure` | string | optional |
| `estimated_arrival` | string | optional |
| `actual_arrival` | string | optional |
| `vessel_name` | string | optional |
| `voyage_number` | string | optional |
| `bill_of_lading_reference` | string | optional |
| `container_count` | number | optional |
| `shipment_status` | one of: awaiting_supplier_preparation, goods_being_prepared, awaiting_loading, loading_scheduled, container_loaded, awaiting_departure, departed, in_transit, arrived, delivered | required |
| `tracking_url` | string | optional |
| `last_update` | string | optional |
| `notes` | string | optional |
| `vessel_imo` | string | optional |
| `vessel_mmsi` | string | optional |
| `shipping_line` | string | optional |
| `port_of_loading` | string | optional |
| `port_of_discharge` | string | optional |
| `transhipment_port` | string | optional |
| `original_eta` | string | optional |
| `free_time_days` | number | optional |
| `supplier_last_contact_date` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Containers

Id column: `container_id`

| Column | Type | Notes |
|---|---|---|
| `container_id` | string | required |
| `shipment_id` | string | optional |
| `deal_id` | string | optional |
| `container_number` | string | required |
| `seal_number` | string | optional |
| `container_type` | string | optional |
| `packages` | number | optional |
| `package_type` | string | optional |
| `gross_weight_kg` | number | optional |
| `net_weight_kg` | number | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Tracking Events

Id column: `event_id`

| Column | Type | Notes |
|---|---|---|
| `event_id` | string | required |
| `shipment_id` | string | optional |
| `deal_id` | string | optional |
| `event_type` | one of: eta_update, etd_update, departure, transhipment, arrival, position_report, discharge, note | required |
| `event_date` | string | required |
| `value` | string | optional |
| `location` | string | optional |
| `latitude` | number | optional |
| `longitude` | number | optional |
| `source` | one of: manual, document, email, ais, carrier | required |
| `source_document_id` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Documents

Id column: `document_id`

| Column | Type | Notes |
|---|---|---|
| `document_id` | string | required |
| `deal_id` | string | optional |
| `contract_id` | string | optional |
| `shipment_id` | string | optional |
| `booking_id` | string | optional |
| `document_type` | one of: purchase_contract, sales_contract, contract_amendment, booking_request, booking_confirmation, proforma_invoice, commercial_invoice, packing_list, bill_of_lading, certificate_of_origin, phytosanitary_certificate, fumigation_certificate, weight_certificate, quality_certificate, inspection_certificate, certificate_of_analysis, insurance_certificate, export_declaration, safety_data_sheet, payment_proof, bank_document, correspondence, other, unknown | required |
| `document_reference` | string | optional |
| `original_filename` | string | optional |
| `stored_filename` | string | optional, system |
| `document_version` | number | required |
| `document_status` | one of: expected, received, sent_to_customer, corrections_requested, approved, sent_to_bank, received_by_bank, released, superseded, unrelated, rejected | required |
| `received_date` | string | optional |
| `sent_to_customer_date` | string | optional |
| `customer_approval_date` | string | optional |
| `corrections_requested_date` | string | optional |
| `final_version_received_date` | string | optional |
| `sent_to_bank_date` | string | optional |
| `bank_receipt_date` | string | optional |
| `original_document_released_date` | string | optional |
| `source_email_id` | string | optional |
| `source_thread_id` | string | optional |
| `drive_file_id` | string | optional, system |
| `drive_file_url` | string | optional |
| `file_hash` | string | optional, system |
| `extraction_status` | one of: not_started, pending, extracted, failed, skipped | required |
| `review_status` | one of: not_required, pending, approved, partially_approved, rejected, unrelated | required |
| `supersedes_document_id` | string | optional |
| `notes` | string | optional |
| `document_stage` | one of: draft, final, signed, copy, unknown | required |
| `correction_details` | string | optional |
| `drive_path` | string | optional |
| `mime_type` | string | optional |
| `size_bytes` | number | optional |
| `page_count` | number | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Required Documents

Id column: `required_document_id`

| Column | Type | Notes |
|---|---|---|
| `required_document_id` | string | required |
| `deal_id` | string | optional |
| `shipment_id` | string | optional |
| `document_type` | one of: purchase_contract, sales_contract, contract_amendment, booking_request, booking_confirmation, proforma_invoice, commercial_invoice, packing_list, bill_of_lading, certificate_of_origin, phytosanitary_certificate, fumigation_certificate, weight_certificate, quality_certificate, inspection_certificate, certificate_of_analysis, insurance_certificate, export_declaration, safety_data_sheet, payment_proof, bank_document, correspondence, other, unknown | required |
| `description` | string | optional |
| `requirement_source` | one of: commodity_default, contract, destination, manual | required |
| `originals_required` | number | optional |
| `copies_required` | number | optional |
| `required_for` | one of: customer, bank, customs, other | required |
| `requirement_status` | one of: required, waived | required |
| `waived_reason` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Payments

Id column: `payment_id`

| Column | Type | Notes |
|---|---|---|
| `payment_id` | string | required |
| `deal_id` | string | optional |
| `contract_id` | string | optional |
| `invoice_id` | string | optional |
| `payment_direction` | one of: incoming, outgoing | required |
| `counterparty_id` | string | optional |
| `payment_reference` | string | optional |
| `amount_due` | number | optional |
| `amount_paid` | number | optional |
| `currency` | string | optional |
| `due_date` | string | optional |
| `payment_date` | string | optional |
| `payment_method` | one of: bank_transfer, cad, documentary_collection, letter_of_credit, other | optional |
| `payment_status` | one of: expected, partially_paid, paid, cancelled | required |
| `bank_reference` | string | optional |
| `supporting_document_id` | string | optional |
| `notes` | string | optional |
| `payment_type` | one of: advance, balance, partial, full, commission, service | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Costs

Id column: `cost_id`

| Column | Type | Notes |
|---|---|---|
| `cost_id` | string | required |
| `deal_id` | string | optional |
| `shipment_id` | string | optional |
| `category` | one of: freight, inland_transport, handling, inspection, bank_charges, financing, commission, export_duties, insurance, quantity_adjustment, other | required |
| `description` | string | optional |
| `amount` | number | optional |
| `currency` | string | optional |
| `figure_status` | one of: estimated, confirmed | required |
| `counterparty_id` | string | optional |
| `document_id` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Exchange Rates

Id column: `fx_id`

| Column | Type | Notes |
|---|---|---|
| `fx_id` | string | required |
| `rate_date` | string | optional |
| `from_currency` | string | required |
| `to_currency` | string | required |
| `rate` | number | required |
| `source` | string | required |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Companies

Id column: `company_id`

| Column | Type | Notes |
|---|---|---|
| `company_id` | string | required |
| `company_name` | string | required |
| `alternative_names` | list | required |
| `roles` | list | required |
| `country` | string | optional |
| `city` | string | optional |
| `address` | string | optional |
| `website` | string | optional |
| `registration_details` | string | optional |
| `products` | string | optional |
| `currencies` | list | required |
| `payment_terms` | string | optional |
| `email_domains` | list | required |
| `preferred_language` | one of: fr, en | optional |
| `credit_limit` | number | optional |
| `credit_limit_currency` | string | optional |
| `drive_folder_id` | string | optional, system |
| `notes` | string | optional |
| `photo_id` | string | optional |
| `photo_drive_id` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Contacts

Id column: `contact_id`

| Column | Type | Notes |
|---|---|---|
| `contact_id` | string | required |
| `company_id` | string | optional |
| `full_name` | string | required |
| `position` | string | optional |
| `email` | string | optional |
| `alternative_emails` | list | required |
| `phone` | string | optional |
| `whatsapp` | string | optional |
| `preferred_language` | one of: fr, en | optional |
| `role` | string | optional |
| `notes` | string | optional |
| `photo_id` | string | optional |
| `photo_drive_id` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Tasks and Reminders

Id column: `task_id`

| Column | Type | Notes |
|---|---|---|
| `task_id` | string | required |
| `deal_id` | string | optional |
| `shipment_id` | string | optional |
| `related_company_id` | string | optional |
| `task_type` | one of: follow_up_supplier, follow_up_customer, follow_up_forwarder, follow_up_bank, internal, send_document, review, payment, other | required |
| `description` | string | required |
| `assigned_person` | string | optional |
| `creation_date` | string | optional |
| `due_date` | string | optional |
| `priority` | one of: low, normal, high, urgent | required |
| `status` | one of: open, snoozed, done, cancelled | required |
| `completion_date` | string | optional |
| `last_reminder_date` | string | optional |
| `next_reminder_date` | string | optional |
| `source` | one of: rule, user, extraction, email | required |
| `notes` | string | optional |
| `rule_id` | string | optional |
| `dedupe_key` | string | optional |
| `related_entity_type` | string | optional |
| `related_entity_id` | string | optional |
| `contact_id` | string | optional |
| `closed_reason` | one of: completed, resolved_by_event, waived, cancelled | optional |
| `message_kind` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Communications

Id column: `communication_id`

| Column | Type | Notes |
|---|---|---|
| `communication_id` | string | required |
| `deal_id` | string | optional |
| `company_id` | string | optional |
| `gmail_message_id` | string | optional |
| `thread_id` | string | optional |
| `sender` | string | optional |
| `recipients` | string | optional |
| `subject` | string | optional |
| `timestamp` | string | required |
| `short_summary` | string | optional |
| `communication_direction` | one of: incoming, outgoing, internal | required |
| `identified_action` | string | optional |
| `source_link` | string | optional |
| `associated_document_ids` | list | required |
| `channel` | one of: email, whatsapp, call, meeting, note | required |
| `contact_id` | string | optional |
| `follow_up_date` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Quotes

Id column: `quote_id`

| Column | Type | Notes |
|---|---|---|
| `quote_id` | string | required |
| `side` | one of: buy, sell, freight | required |
| `direction` | one of: received, sent | required |
| `company_id` | string | optional |
| `contact_id` | string | optional |
| `commodity_id` | string | optional |
| `product_description` | string | optional |
| `origin` | string | optional |
| `quality` | string | optional |
| `price` | number | optional |
| `currency` | string | optional |
| `price_unit` | string | optional |
| `incoterm` | string | optional |
| `place` | string | optional |
| `destination` | string | optional |
| `quantity` | number | optional |
| `quantity_unit` | string | optional |
| `shipment_period` | string | optional |
| `payment_terms` | string | optional |
| `quote_date` | string | optional |
| `valid_until` | string | optional |
| `channel` | one of: email, whatsapp, call, meeting, note | optional |
| `status` | one of: open, accepted, declined, withdrawn | required |
| `deal_id` | string | optional |
| `document_id` | string | optional |
| `source_text` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Stock Lots

Id column: `lot_id`

| Column | Type | Notes |
|---|---|---|
| `lot_id` | string | required |
| `lot_reference` | string | required |
| `commodity_id` | string | optional |
| `deal_id` | string | optional |
| `contract_id` | string | optional |
| `supplier_id` | string | optional |
| `warehouse` | string | optional |
| `place` | string | optional |
| `received_date` | string | optional |
| `bags` | number | optional |
| `gross_weight_kg` | number | optional |
| `net_weight_kg` | number | optional |
| `keeper_weight_kg` | number | optional |
| `keeper_report_date` | string | optional |
| `kor_lbs` | number | optional |
| `nut_count` | number | optional |
| `moisture_pct` | number | optional |
| `defective_pct` | number | optional |
| `quality_test_date` | string | optional |
| `quality_document_id` | string | optional |
| `status` | one of: in_warehouse, allocated, stuffed, shipped, sold_locally, written_off | required |
| `shipment_id` | string | optional |
| `parent_lot_id` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Bank Facilities

Id column: `facility_id`

| Column | Type | Notes |
|---|---|---|
| `facility_id` | string | required |
| `bank_name` | string | required |
| `facility_name` | string | optional |
| `facility_type` | one of: pre_export, trade_line, overdraft, lc_line, other | required |
| `limit_amount` | number | optional |
| `currency` | string | optional |
| `alert_threshold_pct` | number | optional |
| `start_date` | string | optional |
| `expiry_date` | string | optional |
| `interest_terms` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Facility Drawings

Id column: `drawing_id`

| Column | Type | Notes |
|---|---|---|
| `drawing_id` | string | required |
| `facility_id` | string | required |
| `deal_id` | string | optional |
| `amount` | number | optional |
| `currency` | string | optional |
| `draw_date` | string | optional |
| `expected_repayment_date` | string | optional |
| `repayment_date` | string | optional |
| `status` | one of: planned, drawn, repaid, cancelled | required |
| `reference` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Market Prices

Id column: `market_price_id`

| Column | Type | Notes |
|---|---|---|
| `market_price_id` | string | required |
| `commodity_id` | string | optional |
| `price_date` | string | optional |
| `price` | number | optional |
| `currency` | string | optional |
| `price_unit` | string | optional |
| `basis` | string | optional |
| `source` | string | required |
| `source_url` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Expenses

Id column: `expense_id`

| Column | Type | Notes |
|---|---|---|
| `expense_id` | string | required |
| `expense_date` | string | optional |
| `vendor` | string | optional |
| `description` | string | optional |
| `category` | one of: travel, lodging, meals, local_transport, fuel, telecom, samples, fees, entertainment, office, other | optional |
| `amount` | number | optional |
| `currency` | string | optional |
| `vat_amount` | number | optional |
| `paid_with` | one of: personal_card, cash, mobile_money, bank_transfer, company_card | optional |
| `place` | string | optional |
| `deal_id` | string | optional |
| `receipt_id` | string | optional |
| `receipt_drive_id` | string | optional |
| `receipt_filename` | string | optional |
| `claim_id` | string | optional |
| `status` | one of: to_claim, claimed, reimbursed, partly_reimbursed, rejected, not_claimable | required |
| `reimbursed_amount` | number | optional |
| `reimbursed_date` | string | optional |
| `filled_by` | one of: manual, text, ai | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Expense Claims

Id column: `claim_id`

| Column | Type | Notes |
|---|---|---|
| `claim_id` | string | required |
| `claim_reference` | string | required |
| `recipient_name` | string | optional |
| `recipient_email` | string | optional |
| `currency` | string | optional |
| `total_amount` | number | optional |
| `prepared_date` | string | optional |
| `sent_date` | string | optional |
| `status` | one of: draft, sent, reimbursed, partly_reimbursed, rejected | required |
| `reimbursed_amount` | number | optional |
| `reimbursed_date` | string | optional |
| `next_check_date` | string | optional |
| `gmail_draft_id` | string | optional |
| `send_method` | one of: auto, gmail, manual | optional |
| `gmail_message_id` | string | optional |
| `gmail_thread_id` | string | optional |
| `send_attempted_at` | string | optional |
| `send_error` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Commodities

Id column: `commodity_id`

| Column | Type | Notes |
|---|---|---|
| `commodity_id` | string | required |
| `name_en` | string | required |
| `name_fr` | string | required |
| `default_quantity_unit` | string | required |
| `allowed_units` | list | required |
| `specification_fields` | json | required |
| `default_required_documents` | list | required |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Extraction Review

Id column: `extraction_id`

| Column | Type | Notes |
|---|---|---|
| `extraction_id` | string | required |
| `document_id` | string | optional |
| `source_kind` | one of: document, email, text | required |
| `proposed_deal_id` | string | optional |
| `match_level` | one of: strong, probable, multiple, none | required |
| `candidate_deal_ids` | list | required |
| `match_reasons` | list | required |
| `document_type` | one of: purchase_contract, sales_contract, contract_amendment, booking_request, booking_confirmation, proforma_invoice, commercial_invoice, packing_list, bill_of_lading, certificate_of_origin, phytosanitary_certificate, fumigation_certificate, weight_certificate, quality_certificate, inspection_certificate, certificate_of_analysis, insurance_certificate, export_declaration, safety_data_sheet, payment_proof, bank_document, correspondence, other, unknown | required |
| `commercial_event` | string | optional |
| `proposed_fields` | json | required |
| `ambiguities` | list | required |
| `injection_warnings` | list | required |
| `extraction_date` | string | required |
| `model_version` | string | required |
| `schema_version` | string | required |
| `review_status` | one of: not_required, pending, approved, partially_approved, rejected, unrelated | required |
| `reviewer_decision` | string | optional |
| `reviewed_at` | string | optional |
| `notes` | string | optional |
| `created_at` | string | required, system |
| `updated_at` | string | required, system |
| `record_version` | number | required, system |
| `archived` | boolean | required |

## Activity Log

Id column: `log_id`

| Column | Type | Notes |
|---|---|---|
| `log_id` | string | required |
| `timestamp` | string | required |
| `actor` | one of: user, system, ai_extraction, import, sheet_edit | required |
| `action` | string | required |
| `entity_type` | string | required |
| `entity_id` | string | optional |
| `deal_id` | string | optional |
| `field` | string | optional |
| `previous_value` | string | optional |
| `new_value` | string | optional |
| `source` | string | optional |
| `notes` | string | optional |

## Settings

Id column: `key`

| Column | Type | Notes |
|---|---|---|
| `key` | string | required |
| `value` | string | required |
| `notes` | string | optional |
