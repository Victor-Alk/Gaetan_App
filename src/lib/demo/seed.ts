/**
 * Demonstration workspace. Every company, person, vessel, reference and figure here is
 * fictional and marked "Demo". Dates are relative to `today` so the demo always looks current.
 * Vessels deliberately have no IMO number, so they can never be confused with real ships.
 */
import { addDays } from '../dates';
import { DEFAULT_COMMODITIES, dealFolderName, storedFilename, subfolderFor } from '../domain/catalog';
import type { DocumentStage, DocumentStatus, DocumentType } from '../domain/enums';
import { blankRow } from '../domain/fields';
import { emptyDb, type Company, type Db, type RowOf, type VersionedTable } from '../domain/schemas';
import { claimTotals } from '../engine/expenses';
import { addDemoFinance } from './seedFinance';
import { addDemoStock } from './seedStock';
import { containerCheckDigit } from '../engine/identifiers';
import { defaultSettings, settingsToRows } from '../settings';
import { TradeStore, type NewRow } from '../store/store';

export const DEMO_PREFIX = 'DEMO';

export function demoContainerNumber(serial: number): string {
  const first10 = `DMOU${String(serial).padStart(6, '0')}`;
  return `${first10}${containerCheckDigit(first10)}`;
}

export function buildDemoDb(today: string): Db {
  const year = Number(today.slice(0, 4));
  const T = (n: number) => addDays(today, n);
  let clock = T(-70);
  const counters: Record<string, number> = {};
  const store = new TradeStore(emptyDb(), {
    now: () => new Date(`${clock}T09:00:00.000Z`),
    newId: (prefix) => {
      counters[prefix] = (counters[prefix] ?? 0) + 1;
      return `${prefix}-D${String(counters[prefix]).padStart(4, '0')}`;
    },
  });
  const ctx = { actor: 'import' as const, source: 'demo-seed' };
  const at = (n: number) => {
    clock = T(n);
  };
  function add<K extends VersionedTable>(table: K, values: Partial<RowOf<K>>): RowOf<K> {
    return store.insert(table, blankRow(table, values) as unknown as NewRow<K>, ctx);
  }
  function upd<K extends VersionedTable>(table: K, id: string, patch: Partial<RowOf<K>>, actor: 'user' | 'system' | 'ai_extraction' = 'user') {
    return store.update(table, id, patch, { actor, source: 'demo-seed' });
  }

  // ---------------------------------------------------------------- settings
  const settings = defaultSettings(today);
  settings.reference_prefix = DEMO_PREFIX;
  settings.manager_name = 'Manager (Demo)';
  settings.expenses = { ...settings.expenses, manager_email: 'manager@example.com', manager_language: 'fr', claim_currency: 'EUR' };
  settings.company = {
    name: 'Demo Trading Desk SARL (Demo)',
    address: 'Plateau, Abidjan (demo address)',
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    email: 'desk@example.com',
    phone: '+225 00 00 00 00 (demo)',
    registration: 'RCCM demo — not a real registration',
  };
  settings.clause_templates = [
    {
      id: 'TPL-RCN-SALE',
      name: 'Standard RCN sales contract (demo template)',
      text: [
        '1. QUALITY: As per specifications stated in this contract. Quality and weight final at loading as per independent inspection certificate.',
        '2. PAYMENT: Cash against documents (CAD) through the Buyer’s bank. Documents to be presented within 21 days of the bill of lading date.',
        '3. FORCE MAJEURE: Neither party shall be liable for delay or failure caused by events beyond its reasonable control, provided notice is given within 7 days.',
        '4. ARBITRATION: Any dispute shall be settled by arbitration under the rules agreed by the parties. The award shall be final and binding.',
        '5. GOVERNING LAW: This contract is governed by the law stated in the Terms section.',
      ].join('\n'),
    },
  ];
  for (const row of settingsToRows(settings)) store.setSetting(row.key, row.value, ctx);

  // ---------------------------------------------------------------- commodities
  for (const c of DEFAULT_COMMODITIES) add('commodities', c);

  // ---------------------------------------------------------------- companies & contacts
  const company = (values: Partial<Company> & Pick<Company, 'company_name' | 'roles'>) => add('companies', values);
  const S1 = company({ company_name: 'Savane Agro Collect (Demo)', roles: ['supplier'], country: "Côte d'Ivoire", city: 'Korhogo', products: 'Raw cashew nuts', currencies: ['USD', 'XOF'], email_domains: ['savane-agro.example'], preferred_language: 'fr', payment_terms: '30% advance, balance before loading', notes: 'Fictional demo supplier.' });
  const S2 = company({ company_name: 'Bandama Noix SARL (Demo)', alternative_names: ['Bandama Noix', 'BANDAMA NOIX S.A.R.L.'], roles: ['supplier'], country: "Côte d'Ivoire", city: 'Bouaké', products: 'Raw cashew nuts', currencies: ['USD'], email_domains: ['bandama-noix.example'], preferred_language: 'fr', payment_terms: '20% advance, balance against loading documents' });
  const S3 = company({ company_name: 'Lagune CNSL Industries (Demo)', alternative_names: ['Lagune CNSL'], roles: ['supplier'], country: "Côte d'Ivoire", city: 'Abidjan', products: 'CNSL, cashew kernels', currencies: ['USD', 'EUR', 'XOF'], email_domains: ['lagune-cnsl.example'], preferred_language: 'fr' });
  const C1 = company({ company_name: 'Mekong Cashew Processing Co. (Demo)', alternative_names: ['Mekong Cashew Processing', 'MEKONG CASHEW'], roles: ['customer'], country: 'Vietnam', city: 'Ho Chi Minh City', products: 'Raw cashew nuts', currencies: ['USD'], email_domains: ['mekong-cashew.example'], preferred_language: 'en', credit_limit: 900000, credit_limit_currency: 'USD', payment_terms: 'CAD' });
  const C2 = company({ company_name: 'Coromandel Kernels Pvt Ltd (Demo)', alternative_names: ['Coromandel Kernels', 'COROMANDEL KERNELS PVT. LTD.'], roles: ['customer'], country: 'India', city: 'Tuticorin', products: 'Raw cashew nuts', currencies: ['USD'], email_domains: ['coromandel-kernels.example'], preferred_language: 'en', credit_limit: 500000, credit_limit_currency: 'USD', payment_terms: 'CAD' });
  const C3 = company({ company_name: 'Hanse Nut Import GmbH (Demo)', alternative_names: ['Hanse Nut Import'], roles: ['customer'], country: 'Germany', city: 'Hamburg', products: 'Cashew kernels', currencies: ['EUR'], email_domains: ['hanse-nut.example'], preferred_language: 'en', credit_limit: 400000, credit_limit_currency: 'EUR' });
  const C4 = company({ company_name: 'Rhine Chemical Trading BV (Demo)', alternative_names: ['Rhine Chemical Trading'], roles: ['customer'], country: 'Netherlands', city: 'Rotterdam', products: 'CNSL', currencies: ['USD'], email_domains: ['rhine-chemical.example'], preferred_language: 'en', credit_limit: 120000, credit_limit_currency: 'USD' });
  const C5 = company({ company_name: 'Malabar Nut Exports (Demo)', alternative_names: ['Malabar Nut Exports'], roles: ['customer'], country: 'India', city: 'Kochi', products: 'Raw cashew nuts', currencies: ['USD'], email_domains: ['malabar-nut.example'], preferred_language: 'en', credit_limit: 450000, credit_limit_currency: 'USD' });
  const F1 = company({ company_name: 'Ebrié Logistics (Demo)', alternative_names: ['Ebrie Logistics'], roles: ['freight_forwarder'], country: "Côte d'Ivoire", city: 'Abidjan', email_domains: ['ebrie-logistics.example'], preferred_language: 'fr' });
  const F2 = company({ company_name: 'Port Bouët Transit (Demo)', roles: ['freight_forwarder'], country: "Côte d'Ivoire", city: 'Abidjan', email_domains: ['portbouet-transit.example'], preferred_language: 'fr' });
  const L1 = company({ company_name: 'Atlantic Demo Line', roles: ['shipping_line'], country: 'Demo', notes: 'Fictional shipping line for the demo.' });
  const L2 = company({ company_name: 'Equator Demo Shipping', roles: ['shipping_line'], country: 'Demo', notes: 'Fictional shipping line for the demo.' });
  const B1 = company({ company_name: 'Banque du Plateau (Demo)', roles: ['bank'], country: "Côte d'Ivoire", city: 'Abidjan', email_domains: ['banque-plateau.example'], preferred_language: 'fr' });
  company({ company_name: 'Saigon Trade Bank (Demo)', roles: ['bank'], country: 'Vietnam', city: 'Ho Chi Minh City', email_domains: ['saigon-trade-bank.example'], preferred_language: 'en' });
  const I1 = company({ company_name: 'Lagoon Inspection Services (Demo)', roles: ['inspection_company'], country: "Côte d'Ivoire", city: 'Abidjan', preferred_language: 'fr' });

  const contact = (company_id: string, full_name: string, position: string, email: string, preferred_language: 'fr' | 'en', whatsapp: string | null = null) =>
    add('contacts', { company_id, full_name, position, email, preferred_language, whatsapp, phone: whatsapp });
  const kAwa = contact(S1.company_id, 'Awa Koné (Demo)', 'Directrice commerciale', 'awa.kone@savane-agro.example', 'fr', '+225 07 00 00 01');
  const kYao = contact(S2.company_id, 'Yao Kouassi (Demo)', 'Gérant', 'yao@bandama-noix.example', 'fr', '+225 07 00 00 02');
  const kMariam = contact(S3.company_id, 'Mariam Traoré (Demo)', 'Export manager', 'mariam@lagune-cnsl.example', 'fr', '+225 07 00 00 03');
  const kLinh = contact(C1.company_id, 'Linh Nguyen (Demo)', 'Purchasing manager', 'linh.nguyen@mekong-cashew.example', 'en', '+84 900 000 001');
  const kRavi = contact(C2.company_id, 'Ravi Subramanian (Demo)', 'Director', 'ravi@coromandel-kernels.example', 'en', '+91 90000 00002');
  const kAnna = contact(C3.company_id, 'Anna Becker (Demo)', 'Head of purchasing', 'anna.becker@hanse-nut.example', 'en');
  const kPieter = contact(C4.company_id, 'Pieter de Vries (Demo)', 'Trader', 'pieter@rhine-chemical.example', 'en');
  const kSuresh = contact(C5.company_id, 'Suresh Menon (Demo)', 'Logistics manager', 'suresh@malabar-nut.example', 'en', '+91 90000 00005');
  const kJean = contact(F1.company_id, 'Jean-Marc Aké (Demo)', 'Responsable maritime', 'booking@ebrie-logistics.example', 'fr', '+225 07 00 00 06');
  contact(F2.company_id, 'Fatou Diallo (Demo)', 'Opérations', 'ops@portbouet-transit.example', 'fr');
  contact(B1.company_id, 'Service Remises Documentaires (Demo)', 'Trade finance', 'remdoc@banque-plateau.example', 'fr');

  const COMPANY_NAME: Record<string, string> = Object.fromEntries(store.list('companies').map((c) => [c.company_id, c.company_name]));

  // ---------------------------------------------------------------- helpers
  let containerSerial = 260001;
  function containers(shipment_id: string, deal_id: string, n: number, type: string, netKgEach: number, packagesEach: number, packageType: string) {
    for (let i = 0; i < n; i++) {
      add('containers', {
        shipment_id,
        deal_id,
        container_number: demoContainerNumber(containerSerial++),
        seal_number: `DS${String(880000 + containerSerial)}`,
        container_type: type,
        packages: packagesEach,
        package_type: packageType,
        net_weight_kg: netKgEach,
        gross_weight_kg: Math.round(netKgEach * 1.012),
      });
    }
  }

  type DocOpts = {
    deal: RowOf<'deals'>;
    shipment?: RowOf<'shipments'> | null;
    contract_id?: string | null;
    booking_id?: string | null;
    type: DocumentType;
    stage: DocumentStage;
    status: DocumentStatus;
    version?: number;
    reference?: string | null;
    received: string;
    sent_to_customer?: string | null;
    approved?: string | null;
    corrections?: string | null;
    correction_details?: string | null;
    final_received?: string | null;
    sent_to_bank?: string | null;
    bank_receipt?: string | null;
    released?: string | null;
    supersedes?: string | null;
  };
  function doc(o: DocOpts) {
    at(Number(o.received ? diff(o.received) : 0));
    const customerName = COMPANY_NAME[o.deal.customer_id ?? o.deal.supplier_id ?? ''] ?? null;
    const folder = dealFolderName(o.deal.deal_reference, shortName(o.deal.commodity_id), customerName);
    const stored = storedFilename({ dealReference: o.deal.deal_reference, type: o.type, stage: o.stage, version: o.version ?? 1, date: o.received, originalFilename: 'document.pdf' });
    const root = o.deal.archived ? '02 - Completed Deals' : '01 - Active Deals';
    return add('documents', {
      deal_id: o.deal.deal_id,
      shipment_id: o.shipment?.shipment_id ?? null,
      contract_id: o.contract_id ?? null,
      booking_id: o.booking_id ?? null,
      document_type: o.type,
      document_reference: o.reference ?? null,
      original_filename: `${o.type.replace(/_/g, ' ')} ${o.deal.deal_reference}${o.stage === 'draft' ? ' draft' : ''}.pdf`,
      stored_filename: stored,
      document_version: o.version ?? 1,
      document_status: o.status,
      document_stage: o.stage,
      received_date: o.received,
      sent_to_customer_date: o.sent_to_customer ?? null,
      customer_approval_date: o.approved ?? null,
      corrections_requested_date: o.corrections ?? null,
      correction_details: o.correction_details ?? null,
      final_version_received_date: o.final_received ?? null,
      sent_to_bank_date: o.sent_to_bank ?? null,
      bank_receipt_date: o.bank_receipt ?? null,
      original_document_released_date: o.released ?? null,
      supersedes_document_id: o.supersedes ?? null,
      extraction_status: 'extracted',
      review_status: 'approved',
      drive_path: `TradeDesk/${root}/${folder}/${subfolderFor(o.type, o.stage)}`,
      mime_type: 'application/pdf',
      notes: 'Demonstration record: no file is attached.',
    });
  }
  const diff = (iso: string) => Math.round((Date.parse(iso) - Date.parse(today)) / 86_400_000);

  function requirements(deal: RowOf<'deals'>, shipment: RowOf<'shipments'> | null, types: DocumentType[]) {
    for (const t of types) {
      add('requiredDocuments', {
        deal_id: deal.deal_id,
        shipment_id: shipment?.shipment_id ?? null,
        document_type: t,
        requirement_source: 'commodity_default',
        originals_required: t === 'bill_of_lading' ? 3 : 1,
        copies_required: t === 'bill_of_lading' ? 3 : 2,
        required_for: 'customer',
        requirement_status: 'required',
      });
    }
  }
  const DEFAULT_DOCS = Object.fromEntries(DEFAULT_COMMODITIES.map((c) => [c.commodity_id, c.default_required_documents]));

  /** Draft set: each required type received, optionally sent to customer and approved. */
  function draftSet(deal: RowOf<'deals'>, shipment: RowOf<'shipments'>, types: DocumentType[], o: { received: string; sent?: string | null; approved?: string | null; blRef?: string | null }) {
    const out: Record<string, RowOf<'documents'>> = {};
    for (const t of types) {
      out[t] = doc({
        deal,
        shipment,
        type: t,
        stage: 'draft',
        status: o.approved ? 'approved' : o.sent ? 'sent_to_customer' : 'received',
        reference: t === 'bill_of_lading' ? (o.blRef ?? null) : null,
        received: o.received,
        sent_to_customer: o.sent ?? null,
        approved: o.approved ?? null,
      });
    }
    return out;
  }
  function finalSet(deal: RowOf<'deals'>, shipment: RowOf<'shipments'>, types: DocumentType[], drafts: Record<string, RowOf<'documents'>>, o: { received: string; bank?: string | null; bankReceipt?: string | null; released?: string | null; blRef?: string | null }) {
    for (const t of types) {
      const status: DocumentStatus = o.released ? 'released' : o.bankReceipt ? 'received_by_bank' : o.bank ? 'sent_to_bank' : 'received';
      doc({
        deal,
        shipment,
        type: t,
        stage: 'final',
        status,
        version: (drafts[t]?.document_version ?? 1) + 1,
        supersedes: drafts[t]?.document_id ?? null,
        reference: t === 'bill_of_lading' ? (o.blRef ?? null) : null,
        received: o.received,
        final_received: o.received,
        sent_to_bank: o.bank ?? null,
        bank_receipt: o.bankReceipt ?? null,
        released: o.released ?? null,
      });
    }
  }

  function deal(values: Partial<RowOf<'deals'>> & Pick<RowOf<'deals'>, 'deal_reference' | 'deal_type' | 'commercial_status' | 'priority'>) {
    const v = { ...values };
    if (v.contracted_purchase_quantity && v.purchase_price_per_unit) v.purchase_contract_value = round2(v.contracted_purchase_quantity * v.purchase_price_per_unit);
    if (v.contracted_sales_quantity && v.selling_price_per_unit) v.sales_contract_value = round2(v.contracted_sales_quantity * v.selling_price_per_unit);
    const customerName = COMPANY_NAME[v.customer_id ?? v.supplier_id ?? ''] ?? null;
    return add('deals', {
      quantity_unit: 'MT',
      booking_required: true,
      responsible_person: 'Gaetan',
      drive_folder_url: null,
      drive_folder_id: `demo-folder-${v.deal_reference}`,
      deal_name: v.deal_name ?? dealFolderName(v.deal_reference, shortName(v.commodity_id ?? null), customerName),
      ...v,
    });
  }

  function contract(dealRow: RowOf<'deals'>, direction: 'purchase' | 'sale', values: Partial<RowOf<'contracts'>>) {
    const isPurchase = direction === 'purchase';
    return add('contracts', {
      deal_id: dealRow.deal_id,
      contract_type: 'contract',
      contract_direction: direction,
      supplier_id: isPurchase ? dealRow.supplier_id : (values.supplier_id ?? null),
      customer_id: isPurchase ? null : dealRow.customer_id,
      commodity: dealRow.product_description,
      quantity: isPurchase ? dealRow.contracted_purchase_quantity : dealRow.contracted_sales_quantity,
      quantity_unit: 'MT',
      unit_price: isPurchase ? dealRow.purchase_price_per_unit : dealRow.selling_price_per_unit,
      currency: dealRow.currency,
      total_value: isPurchase ? dealRow.purchase_contract_value : dealRow.sales_contract_value,
      incoterm: isPurchase ? dealRow.purchase_incoterm : dealRow.sales_incoterm,
      incoterm_named_place: isPurchase ? dealRow.purchase_named_place : dealRow.sales_named_place,
      payment_terms: isPurchase ? '30% advance, balance before loading' : 'Cash against documents (CAD)',
      required_documents: [],
      signature_required: true,
      internal_signature_status: 'signed',
      counterparty_signature_status: 'signed',
      contract_status: 'signed',
      version_number: 1,
      originating_party: isPurchase ? 'counterparty' : 'us',
      ...values,
    });
  }

  function payment(dealRow: RowOf<'deals'>, values: Partial<RowOf<'payments'>> & Pick<RowOf<'payments'>, 'payment_direction' | 'payment_status'>) {
    return add('payments', { deal_id: dealRow.deal_id, currency: dealRow.currency, ...values });
  }
  function cost(dealRow: RowOf<'deals'>, values: Partial<RowOf<'costs'>> & Pick<RowOf<'costs'>, 'category' | 'figure_status'>) {
    return add('costs', { deal_id: dealRow.deal_id, currency: dealRow.currency, ...values });
  }
  function comm(dealRow: RowOf<'deals'> | null, values: Partial<RowOf<'communications'>> & Pick<RowOf<'communications'>, 'communication_direction' | 'channel' | 'timestamp'>) {
    return add('communications', { deal_id: dealRow?.deal_id ?? null, associated_document_ids: [], ...values });
  }
  function tracking(shipment: RowOf<'shipments'>, values: Partial<RowOf<'trackingEvents'>> & Pick<RowOf<'trackingEvents'>, 'event_type' | 'event_date' | 'source'>) {
    return add('trackingEvents', { shipment_id: shipment.shipment_id, deal_id: shipment.deal_id, ...values });
  }

  const RCN = 'CY-RCN';
  const KER = 'CY-KERNEL';
  const CNSL = 'CY-CNSL';
  const ref = (n: number) => `${DEMO_PREFIX}-${year}-${String(n).padStart(4, '0')}`;

  // ================================================================ D10 — completed and archived (0028)
  at(-75);
  const d10 = deal({ deal_reference: ref(28), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S1.company_id, customer_id: C1.company_id, creation_date: T(-75), agreement_date: T(-74), currency: 'USD', contracted_purchase_quantity: 400, contracted_sales_quantity: 400, purchase_price_per_unit: 1150, selling_price_per_unit: 1310, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Ho Chi Minh City', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Vietnam', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', expected_shipment_date: T(-62), actual_shipment_date: T(-61), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'normal' });
  contract(d10, 'purchase', { contract_reference: 'PC-DEMO-0028', contract_date: T(-74), signed_date: T(-72) });
  contract(d10, 'sale', { contract_reference: 'SC-DEMO-0028', contract_date: T(-74), signed_date: T(-71) });
  const b10 = add('bookings', { deal_id: d10.deal_id, booking_reference: 'DMB-260028', freight_forwarder_id: F1.company_id, shipping_line: L1.company_name, booking_required: true, request_date: T(-70), confirmation_date: T(-68), booking_status: 'confirmed', vessel_name: 'DEMO KAPOK', voyage_number: '028E', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', estimated_departure: T(-61), estimated_arrival: T(-27), container_type: "40' HC", number_of_containers: 16, freight_cost: 37600, currency: 'USD' });
  const s10 = add('shipments', { deal_id: d10.deal_id, booking_id: b10.booking_id, shipment_reference: `${d10.deal_reference}-1`, supplier_id: S1.company_id, customer_id: C1.company_id, commodity: 'Raw cashew nuts', expected_quantity: 400, shipped_quantity: 399.6, quantity_unit: 'MT', expected_loading_date: T(-63), actual_loading_date: T(-63), estimated_departure: T(-61), actual_departure: T(-61), estimated_arrival: T(-27), actual_arrival: T(-28), vessel_name: 'DEMO KAPOK', voyage_number: '028E', bill_of_lading_reference: 'DEMOBL260028', container_count: 16, shipment_status: 'delivered', shipping_line: L1.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', original_eta: T(-27), free_time_days: 14 });
  upd('bookings', b10.booking_id, { shipment_id: s10.shipment_id });
  requirements(d10, s10, DEFAULT_DOCS[RCN]);
  const dr10 = draftSet(d10, s10, DEFAULT_DOCS[RCN], { received: T(-58), sent: T(-57), approved: T(-55), blRef: 'DEMOBL260028' });
  finalSet(d10, s10, DEFAULT_DOCS[RCN], dr10, { received: T(-52), bank: T(-51), bankReceipt: T(-48), released: T(-40), blRef: 'DEMOBL260028' });
  payment(d10, { payment_direction: 'outgoing', payment_type: 'advance', counterparty_id: S1.company_id, amount_due: 138000, amount_paid: 138000, due_date: T(-72), payment_date: T(-72), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d10, { payment_direction: 'outgoing', payment_type: 'balance', counterparty_id: S1.company_id, amount_due: 322000, amount_paid: 322000, due_date: T(-64), payment_date: T(-64), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d10, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C1.company_id, amount_due: 524000, amount_paid: 524000, due_date: T(-42), payment_date: T(-41), payment_method: 'cad', payment_status: 'paid', payment_reference: 'SC-DEMO-0028' });
  cost(d10, { category: 'freight', amount: 37600, figure_status: 'confirmed', counterparty_id: F1.company_id });
  cost(d10, { category: 'inspection', amount: 1400, figure_status: 'confirmed', counterparty_id: I1.company_id });
  cost(d10, { category: 'bank_charges', amount: 820, figure_status: 'confirmed' });
  at(-38);
  upd('deals', d10.deal_id, { archived: true, actual_gross_profit: null });

  // ================================================================ D1 — in transit, ETA slipped (0031)
  at(-45);
  const d1 = deal({ deal_reference: ref(31), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin, KOR 47 lbs basis", supplier_id: S1.company_id, customer_id: C1.company_id, creation_date: T(-45), agreement_date: T(-42), currency: 'USD', contracted_purchase_quantity: 500, contracted_sales_quantity: 500, purchase_price_per_unit: 1180, selling_price_per_unit: 1365, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Ho Chi Minh City', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Vietnam', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', expected_shipment_date: T(-12), actual_shipment_date: T(-12), expected_completion_date: T(25), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'high', quantity_tolerance_pct: 5 });
  at(-40);
  contract(d1, 'purchase', { contract_reference: 'PC-DEMO-0031', contract_date: T(-41), signed_date: T(-40), quality_specifications: 'KOR 47 lbs/80 kg basis, nut count max 200/kg, moisture max 10%, defective max 8% (demo values)' });
  const sc1 = contract(d1, 'sale', { contract_reference: 'SC-DEMO-0031', contract_date: T(-41), signed_date: T(-38), sent_date: T(-41) });
  at(-32);
  const b1 = add('bookings', { deal_id: d1.deal_id, booking_reference: 'DMB-260031', freight_forwarder_id: F1.company_id, shipping_line: L1.company_name, booking_required: true, request_date: T(-32), confirmation_date: T(-30), booking_status: 'confirmed', vessel_name: 'DEMO HARMATTAN', voyage_number: '031E', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', estimated_departure: T(-12), estimated_arrival: T(18), cargo_cutoff_date: T(-15), documentation_cutoff_date: T(-16), container_type: "40' HC", number_of_containers: 20, freight_cost: 49000, currency: 'USD' });
  const s1 = add('shipments', { deal_id: d1.deal_id, booking_id: b1.booking_id, shipment_reference: `${d1.deal_reference}-1`, supplier_id: S1.company_id, customer_id: C1.company_id, commodity: 'Raw cashew nuts', expected_quantity: 500, shipped_quantity: 499.84, quantity_unit: 'MT', expected_loading_date: T(-15), actual_loading_date: T(-15), estimated_departure: T(-12), actual_departure: T(-12), estimated_arrival: T(21), vessel_name: 'DEMO HARMATTAN', voyage_number: '031E', bill_of_lading_reference: 'DEMOBL260031', container_count: 20, shipment_status: 'in_transit', shipping_line: L1.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', transhipment_port: 'SGSIN', original_eta: T(18), free_time_days: 14, last_update: T(-2) });
  upd('bookings', b1.booking_id, { shipment_id: s1.shipment_id });
  containers(s1.shipment_id, d1.deal_id, 20, "40' HC", 24992, 312, 'jute bags');
  requirements(d1, s1, DEFAULT_DOCS[RCN]);
  const dr1 = draftSet(d1, s1, DEFAULT_DOCS[RCN], { received: T(-9), sent: T(-8), approved: T(-6), blRef: 'DEMOBL260031' });
  finalSet(d1, s1, DEFAULT_DOCS[RCN], dr1, { received: T(-3), bank: T(-2), blRef: 'DEMOBL260031' });
  tracking(s1, { event_type: 'departure', event_date: T(-12), location: 'CIABJ', source: 'email', notes: 'Sailed per forwarder notice' });
  tracking(s1, { event_type: 'eta_update', event_date: T(-12), value: T(18), location: 'VNSGN', source: 'document' });
  at(-2);
  tracking(s1, { event_type: 'eta_update', event_date: T(-2), value: T(21), location: 'VNSGN', source: 'email', notes: 'Line advises 3-day delay at transhipment port' });
  payment(d1, { payment_direction: 'outgoing', payment_type: 'advance', counterparty_id: S1.company_id, contract_id: null, amount_due: 177000, amount_paid: 177000, due_date: T(-38), payment_date: T(-37), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d1, { payment_direction: 'outgoing', payment_type: 'balance', counterparty_id: S1.company_id, amount_due: 413000, amount_paid: 413000, due_date: T(-16), payment_date: T(-16), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d1, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C1.company_id, contract_id: sc1.contract_id, amount_due: 682281.6, amount_paid: null, due_date: T(5), payment_method: 'cad', payment_status: 'expected', payment_reference: 'SC-DEMO-0031', notes: 'Invoice value on shipped quantity 499.84 MT' });
  cost(d1, { category: 'freight', amount: 49000, figure_status: 'confirmed', counterparty_id: F1.company_id });
  cost(d1, { category: 'inspection', amount: 1500, figure_status: 'estimated', counterparty_id: I1.company_id });
  cost(d1, { category: 'bank_charges', amount: 900, figure_status: 'estimated', counterparty_id: B1.company_id });
  comm(d1, { communication_direction: 'incoming', channel: 'email', timestamp: `${T(-2)}T10:12:00Z`, sender: 'booking@ebrie-logistics.example', subject: 'DMB-260031 / DEMO HARMATTAN — revised ETA', short_summary: 'Forwarder reports a 3-day delay at Singapore transhipment; new ETA Ho Chi Minh City ' + T(21) + '.', company_id: F1.company_id, contact_id: kJean.contact_id, identified_action: 'Inform customer of revised ETA' });
  comm(d1, { communication_direction: 'outgoing', channel: 'email', timestamp: `${T(-2)}T14:40:00Z`, sender: 'desk@example.com', recipients: 'linh.nguyen@mekong-cashew.example', subject: 'SC-DEMO-0031 — documents at bank, revised ETA', short_summary: 'Informed customer that originals are with the bank and of the new ETA.', company_id: C1.company_id, contact_id: kLinh.contact_id });

  // ================================================================ D14 — purchase only, open long position (0030)
  at(-9);
  const d14 = deal({ deal_reference: ref(30), deal_type: 'purchase', commodity_id: RCN, product_description: 'Raw cashew nuts, Côte d’Ivoire origin, warehouse Abidjan', supplier_id: S1.company_id, customer_id: null, creation_date: T(-9), agreement_date: T(-8), currency: 'USD', contracted_purchase_quantity: 150, purchase_price_per_unit: 1170, purchase_incoterm: 'FCA', purchase_named_place: 'Abidjan warehouse', country_of_origin: "Côte d'Ivoire", port_of_loading: 'CIABJ', expected_shipment_date: null, payment_terms: '100% at delivery to warehouse', payment_method: 'bank_transfer', commercial_status: 'agreement_reached', priority: 'normal', booking_required: false, notes: 'Bought for stock; buyer not yet found.' });
  contract(d14, 'purchase', { contract_reference: 'PC-DEMO-0030', contract_date: T(-8), signed_date: T(-7), payment_terms: '100% at delivery to warehouse' });
  payment(d14, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S1.company_id, amount_due: 175500, due_date: T(12), payment_method: 'bank_transfer', payment_status: 'expected' });

  // ================================================================ D2 — booking requested, not confirmed (0034)
  at(-20);
  const d2 = deal({ deal_reference: ref(34), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S2.company_id, customer_id: C2.company_id, creation_date: T(-20), agreement_date: T(-17), currency: 'USD', contracted_purchase_quantity: 250, contracted_sales_quantity: 250, purchase_price_per_unit: 1175, selling_price_per_unit: 1340, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Tuticorin', country_of_origin: "Côte d'Ivoire", country_of_destination: 'India', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', expected_shipment_date: T(12), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'high' });
  contract(d2, 'purchase', { contract_reference: 'PC-DEMO-0034', contract_date: T(-16), signed_date: T(-15) });
  contract(d2, 'sale', { contract_reference: 'SC-DEMO-0034', contract_date: T(-16), signed_date: T(-14), sent_date: T(-16) });
  at(-5);
  const b2 = add('bookings', { deal_id: d2.deal_id, freight_forwarder_id: F1.company_id, booking_required: true, request_date: T(-5), booking_status: 'requested', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', container_type: "40' HC", number_of_containers: 10, freight_cost: null, currency: 'USD', notes: 'Requested by email; awaiting forwarder confirmation.' });
  const s2 = add('shipments', { deal_id: d2.deal_id, booking_id: b2.booking_id, shipment_reference: `${d2.deal_reference}-1`, supplier_id: S2.company_id, customer_id: C2.company_id, commodity: 'Raw cashew nuts', expected_quantity: 250, quantity_unit: 'MT', expected_loading_date: T(10), estimated_departure: T(12), shipment_status: 'awaiting_supplier_preparation', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', free_time_days: 10 });
  upd('bookings', b2.booking_id, { shipment_id: s2.shipment_id });
  requirements(d2, s2, DEFAULT_DOCS[RCN]);
  payment(d2, { payment_direction: 'outgoing', payment_type: 'advance', counterparty_id: S2.company_id, amount_due: 58750, due_date: T(2), payment_method: 'bank_transfer', payment_status: 'expected' });
  payment(d2, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C2.company_id, amount_due: 335000, due_date: null, payment_method: 'cad', payment_status: 'expected', notes: 'Due on presentation of documents' });
  cost(d2, { category: 'freight', amount: 19000, figure_status: 'estimated', counterparty_id: F1.company_id, description: '10 × 40\' HC, estimate' });
  comm(d2, { communication_direction: 'outgoing', channel: 'email', timestamp: `${T(-5)}T09:30:00Z`, sender: 'desk@example.com', recipients: 'booking@ebrie-logistics.example', subject: `${d2.deal_reference} — booking request 10 × 40' HC Abidjan → Tuticorin`, short_summary: 'Booking request sent to forwarder.', company_id: F1.company_id, contact_id: kJean.contact_id });

  // ================================================================ D3 — sales contract awaiting manager signature (0035)
  at(-14);
  const d3 = deal({ deal_reference: ref(35), deal_type: 'back_to_back', commodity_id: CNSL, product_description: 'Cashew Nut Shell Liquid, technical grade', supplier_id: S3.company_id, customer_id: C4.company_id, creation_date: T(-14), agreement_date: T(-11), currency: 'USD', contracted_purchase_quantity: 100, contracted_sales_quantity: 100, purchase_price_per_unit: 540, selling_price_per_unit: 735, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CIF', sales_named_place: 'Rotterdam', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Netherlands', port_of_loading: 'CIABJ', port_of_discharge: 'NLRTM', expected_shipment_date: T(25), payment_terms: '30% advance, balance CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'normal' });
  contract(d3, 'purchase', { contract_reference: 'PC-DEMO-0035', contract_date: T(-11), signed_date: T(-10) });
  at(-6);
  contract(d3, 'sale', { contract_reference: 'SC-DEMO-0035', contract_date: T(-7), contract_status: 'awaiting_manager_signature', internal_signature_status: 'pending', counterparty_signature_status: 'pending', signed_date: null, originating_party: 'us' });
  const s3 = add('shipments', { deal_id: d3.deal_id, shipment_reference: `${d3.deal_reference}-1`, supplier_id: S3.company_id, customer_id: C4.company_id, commodity: 'CNSL', expected_quantity: 100, quantity_unit: 'MT', expected_loading_date: T(23), estimated_departure: T(25), shipment_status: 'awaiting_supplier_preparation', port_of_loading: 'CIABJ', port_of_discharge: 'NLRTM' });
  requirements(d3, s3, DEFAULT_DOCS[CNSL]);
  payment(d3, { payment_direction: 'incoming', payment_type: 'advance', counterparty_id: C4.company_id, amount_due: 22050, due_date: T(9), payment_method: 'bank_transfer', payment_status: 'expected' });
  cost(d3, { category: 'freight', amount: 9500, figure_status: 'estimated', description: "5 × 20' with flexitanks, estimate" });
  cost(d3, { category: 'handling', amount: 1200000, currency: 'XOF', figure_status: 'estimated', description: 'Flexitank filling and handling' });

  // ================================================================ D4 — drafts awaiting customer approval (0036)
  at(-30);
  const d4 = deal({ deal_reference: ref(36), deal_type: 'back_to_back', commodity_id: KER, product_description: 'Cashew kernels W320, vacuum packed', supplier_id: S3.company_id, customer_id: C3.company_id, creation_date: T(-30), agreement_date: T(-28), currency: 'EUR', contracted_purchase_quantity: 31.752, contracted_sales_quantity: 31.752, purchase_price_per_unit: 5900, selling_price_per_unit: 6450, purchase_incoterm: 'FCA', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Hamburg', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Germany', port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', expected_shipment_date: T(-8), actual_shipment_date: T(-8), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'normal' });
  contract(d4, 'purchase', { contract_reference: 'PC-DEMO-0036', contract_date: T(-28), signed_date: T(-27) });
  contract(d4, 'sale', { contract_reference: 'SC-DEMO-0036', contract_date: T(-28), signed_date: T(-26), sent_date: T(-28) });
  at(-20);
  const b4 = add('bookings', { deal_id: d4.deal_id, booking_reference: 'DMB-260036', freight_forwarder_id: F2.company_id, shipping_line: L2.company_name, booking_required: true, request_date: T(-20), confirmation_date: T(-19), booking_status: 'confirmed', vessel_name: 'DEMO LAGUNA', voyage_number: '036N', port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', estimated_departure: T(-8), estimated_arrival: T(9), cargo_cutoff_date: T(-11), container_type: "40' HC", number_of_containers: 2, freight_cost: 4200, currency: 'EUR' });
  const s4 = add('shipments', { deal_id: d4.deal_id, booking_id: b4.booking_id, shipment_reference: `${d4.deal_reference}-1`, supplier_id: S3.company_id, customer_id: C3.company_id, commodity: 'Cashew kernels W320', expected_quantity: 31.752, shipped_quantity: 31.752, quantity_unit: 'MT', expected_loading_date: T(-11), actual_loading_date: T(-11), estimated_departure: T(-8), actual_departure: T(-8), estimated_arrival: T(9), vessel_name: 'DEMO LAGUNA', voyage_number: '036N', bill_of_lading_reference: 'DEMOBL260036', container_count: 2, shipment_status: 'in_transit', shipping_line: L2.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', original_eta: T(9), free_time_days: 7 });
  upd('bookings', b4.booking_id, { shipment_id: s4.shipment_id });
  containers(s4.shipment_id, d4.deal_id, 2, "40' HC", 15876, 700, 'cartons');
  requirements(d4, s4, DEFAULT_DOCS[KER]);
  draftSet(d4, s4, DEFAULT_DOCS[KER], { received: T(-5), sent: T(-4), blRef: 'DEMOBL260036' });
  tracking(s4, { event_type: 'departure', event_date: T(-8), location: 'CIABJ', source: 'email' });
  tracking(s4, { event_type: 'eta_update', event_date: T(-8), value: T(9), location: 'DEHAM', source: 'document' });
  payment(d4, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S3.company_id, amount_due: 187336.8, amount_paid: 187336.8, due_date: T(-12), payment_date: T(-12), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d4, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C3.company_id, amount_due: 204800.4, due_date: T(12), payment_method: 'cad', payment_status: 'expected' });
  cost(d4, { category: 'freight', amount: 4200, figure_status: 'confirmed', counterparty_id: F2.company_id });
  cost(d4, { category: 'inland_transport', amount: 450000, currency: 'XOF', figure_status: 'confirmed', description: 'Warehouse to port' });
  comm(d4, { communication_direction: 'outgoing', channel: 'email', timestamp: `${T(-4)}T11:05:00Z`, sender: 'desk@example.com', recipients: 'anna.becker@hanse-nut.example', subject: 'SC-DEMO-0036 — draft shipping documents for your approval', short_summary: 'Sent 6 draft documents to the customer for approval.', company_id: C3.company_id, contact_id: kAnna.contact_id });

  // ================================================================ D5 — one contract, three shipments (0037)
  at(-55);
  const d5 = deal({ deal_reference: ref(37), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin — 1,000 MT in three lots", supplier_id: S2.company_id, customer_id: C1.company_id, creation_date: T(-55), agreement_date: T(-52), currency: 'USD', contracted_purchase_quantity: 1000, contracted_sales_quantity: 1000, purchase_price_per_unit: 1160, selling_price_per_unit: 1330, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Ho Chi Minh City', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Vietnam', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', expected_shipment_date: T(-25), actual_shipment_date: T(-25), payment_terms: 'CAD per lot', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'high', quantity_tolerance_pct: 5 });
  contract(d5, 'purchase', { contract_reference: 'PC-DEMO-0037', contract_date: T(-52), signed_date: T(-50), shipment_period_start: T(-30), shipment_period_end: T(40) });
  contract(d5, 'sale', { contract_reference: 'SC-DEMO-0037', contract_date: T(-52), signed_date: T(-49), shipment_period_start: T(-30), shipment_period_end: T(40) });
  at(-35);
  const b5a = add('bookings', { deal_id: d5.deal_id, booking_reference: 'DMB-260037A', freight_forwarder_id: F1.company_id, shipping_line: L2.company_name, booking_required: true, request_date: T(-35), confirmation_date: T(-33), booking_status: 'confirmed', vessel_name: 'DEMO BAOBAB', voyage_number: '037A', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', estimated_departure: T(-25), estimated_arrival: T(3), container_type: "40' HC", number_of_containers: 16, freight_cost: 39200, currency: 'USD' });
  const s5a = add('shipments', { deal_id: d5.deal_id, booking_id: b5a.booking_id, shipment_reference: `${d5.deal_reference}-A`, supplier_id: S2.company_id, customer_id: C1.company_id, commodity: 'Raw cashew nuts', expected_quantity: 400, shipped_quantity: 400.2, quantity_unit: 'MT', expected_loading_date: T(-27), actual_loading_date: T(-27), estimated_departure: T(-25), actual_departure: T(-25), estimated_arrival: T(3), vessel_name: 'DEMO BAOBAB', voyage_number: '037A', bill_of_lading_reference: 'DEMOBL260037A', container_count: 16, shipment_status: 'in_transit', shipping_line: L2.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', original_eta: T(3), free_time_days: 14 });
  upd('bookings', b5a.booking_id, { shipment_id: s5a.shipment_id });
  containers(s5a.shipment_id, d5.deal_id, 16, "40' HC", 25012, 313, 'jute bags');
  requirements(d5, s5a, DEFAULT_DOCS[RCN]);
  const dr5a = draftSet(d5, s5a, DEFAULT_DOCS[RCN], { received: T(-22), sent: T(-21), approved: T(-19), blRef: 'DEMOBL260037A' });
  finalSet(d5, s5a, DEFAULT_DOCS[RCN], dr5a, { received: T(-14), bank: T(-12), bankReceipt: T(-8), blRef: 'DEMOBL260037A' });
  tracking(s5a, { event_type: 'departure', event_date: T(-25), location: 'CIABJ', source: 'email' });
  tracking(s5a, { event_type: 'eta_update', event_date: T(-25), value: T(3), location: 'VNSGN', source: 'document' });
  at(-6);
  const b5b = add('bookings', { deal_id: d5.deal_id, booking_reference: 'DMB-260037B', freight_forwarder_id: F1.company_id, shipping_line: L2.company_name, booking_required: true, request_date: T(-9), confirmation_date: T(-6), booking_status: 'confirmed', vessel_name: 'DEMO SAVANNA', voyage_number: '037B', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', estimated_departure: T(6), estimated_arrival: T(38), cargo_cutoff_date: T(2), documentation_cutoff_date: T(3), container_type: "40' HC", number_of_containers: 14, freight_cost: 34300, currency: 'USD' });
  const s5b = add('shipments', { deal_id: d5.deal_id, booking_id: b5b.booking_id, shipment_reference: `${d5.deal_reference}-B`, supplier_id: S2.company_id, customer_id: C1.company_id, commodity: 'Raw cashew nuts', expected_quantity: 350, quantity_unit: 'MT', expected_loading_date: T(3), estimated_departure: T(6), estimated_arrival: T(38), vessel_name: 'DEMO SAVANNA', voyage_number: '037B', shipment_status: 'loading_scheduled', shipping_line: L2.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', original_eta: T(38), free_time_days: 14 });
  upd('bookings', b5b.booking_id, { shipment_id: s5b.shipment_id });
  requirements(d5, s5b, DEFAULT_DOCS[RCN]);
  const s5c = add('shipments', { deal_id: d5.deal_id, shipment_reference: `${d5.deal_reference}-C`, supplier_id: S2.company_id, customer_id: C1.company_id, commodity: 'Raw cashew nuts', expected_quantity: 250, quantity_unit: 'MT', expected_loading_date: T(28), estimated_departure: T(30), shipment_status: 'awaiting_supplier_preparation', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN' });
  requirements(d5, s5c, DEFAULT_DOCS[RCN]);
  payment(d5, { payment_direction: 'outgoing', payment_type: 'partial', counterparty_id: S2.company_id, amount_due: 464232, amount_paid: 464232, due_date: T(-28), payment_date: T(-28), payment_method: 'bank_transfer', payment_status: 'paid', notes: 'Lot A' });
  payment(d5, { payment_direction: 'incoming', payment_type: 'partial', counterparty_id: C1.company_id, amount_due: 532266, amount_paid: 532266, due_date: T(-6), payment_date: T(-5), payment_method: 'cad', payment_status: 'paid', notes: 'Lot A', payment_reference: 'SC-DEMO-0037/A' });
  payment(d5, { payment_direction: 'outgoing', payment_type: 'partial', counterparty_id: S2.company_id, amount_due: 406000, due_date: T(2), payment_method: 'bank_transfer', payment_status: 'expected', notes: 'Lot B, before loading' });
  payment(d5, { payment_direction: 'incoming', payment_type: 'partial', counterparty_id: C1.company_id, amount_due: 465500, due_date: null, payment_method: 'cad', payment_status: 'expected', notes: 'Lot B, on documents' });
  cost(d5, { category: 'freight', amount: 39200, figure_status: 'confirmed', shipment_id: s5a.shipment_id, description: 'Lot A' });
  cost(d5, { category: 'freight', amount: 34300, figure_status: 'confirmed', shipment_id: s5b.shipment_id, description: 'Lot B' });
  cost(d5, { category: 'freight', amount: 24500, figure_status: 'estimated', shipment_id: s5c.shipment_id, description: 'Lot C, estimate' });
  cost(d5, { category: 'inspection', amount: 3000, figure_status: 'estimated', counterparty_id: I1.company_id });
  comm(d5, { communication_direction: 'internal', channel: 'call', timestamp: `${T(-1)}T16:00:00Z`, short_summary: 'Call with Yao: lot B bags ready at warehouse, trucks booked for loading.', company_id: S2.company_id, contact_id: kYao.contact_id, follow_up_date: T(1), identified_action: 'Rappeler Yao au sujet des camions du lot B' });

  // ================================================================ D6 — customer asked for B/L corrections (0038)
  at(-24);
  const d6 = deal({ deal_reference: ref(38), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S1.company_id, customer_id: C5.company_id, creation_date: T(-24), agreement_date: T(-22), currency: 'USD', contracted_purchase_quantity: 300, contracted_sales_quantity: 300, purchase_price_per_unit: 1185, selling_price_per_unit: 1355, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Cochin', country_of_origin: "Côte d'Ivoire", country_of_destination: 'India', port_of_loading: 'CIABJ', port_of_discharge: 'INCOK', expected_shipment_date: T(-9), actual_shipment_date: T(-9), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'high' });
  contract(d6, 'purchase', { contract_reference: 'PC-DEMO-0038', contract_date: T(-22), signed_date: T(-21) });
  contract(d6, 'sale', { contract_reference: 'SC-DEMO-0038', contract_date: T(-22), signed_date: T(-20), sent_date: T(-22) });
  const b6 = add('bookings', { deal_id: d6.deal_id, booking_reference: 'DMB-260038', freight_forwarder_id: F1.company_id, shipping_line: L1.company_name, booking_required: true, request_date: T(-19), confirmation_date: T(-17), booking_status: 'confirmed', vessel_name: 'DEMO COMOE', voyage_number: '038E', port_of_loading: 'CIABJ', port_of_discharge: 'INCOK', estimated_departure: T(-9), estimated_arrival: T(19), container_type: "40' HC", number_of_containers: 12, freight_cost: 22800, currency: 'USD' });
  const s6 = add('shipments', { deal_id: d6.deal_id, booking_id: b6.booking_id, shipment_reference: `${d6.deal_reference}-1`, supplier_id: S1.company_id, customer_id: C5.company_id, commodity: 'Raw cashew nuts', expected_quantity: 300, shipped_quantity: 300.12, quantity_unit: 'MT', expected_loading_date: T(-11), actual_loading_date: T(-11), estimated_departure: T(-9), actual_departure: T(-9), estimated_arrival: T(19), vessel_name: 'DEMO COMOE', voyage_number: '038E', bill_of_lading_reference: 'DEMOBL260038', container_count: 12, shipment_status: 'in_transit', shipping_line: L1.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'INCOK', transhipment_port: 'LKCMB', original_eta: T(19), free_time_days: 10 });
  upd('bookings', b6.booking_id, { shipment_id: s6.shipment_id });
  containers(s6.shipment_id, d6.deal_id, 12, "40' HC", 25010, 313, 'jute bags');
  requirements(d6, s6, DEFAULT_DOCS[RCN]);
  const otherTypes6 = DEFAULT_DOCS[RCN].filter((t) => t !== 'bill_of_lading');
  draftSet(d6, s6, otherTypes6, { received: T(-6), sent: T(-5), approved: T(-3) });
  at(-6);
  const bl6 = doc({ deal: d6, shipment: s6, type: 'bill_of_lading', stage: 'draft', status: 'sent_to_customer', reference: 'DEMOBL260038', received: T(-6), sent_to_customer: T(-5) });
  at(-2);
  upd('documents', bl6.document_id, { document_status: 'corrections_requested', corrections_requested_date: T(-2), correction_details: 'Destinataire : Malabar Nut Exports (Demo), Kochi, Inde ; ajouter la banque du client en « notify party ».' }, 'user');
  tracking(s6, { event_type: 'departure', event_date: T(-9), location: 'CIABJ', source: 'email' });
  tracking(s6, { event_type: 'eta_update', event_date: T(-9), value: T(19), location: 'INCOK', source: 'document' });
  payment(d6, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S1.company_id, amount_due: 355500, amount_paid: 355500, due_date: T(-12), payment_date: T(-12), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d6, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C5.company_id, amount_due: 406662.6, due_date: null, payment_method: 'cad', payment_status: 'expected' });
  cost(d6, { category: 'freight', amount: 22800, figure_status: 'confirmed', counterparty_id: F1.company_id });
  comm(d6, { communication_direction: 'incoming', channel: 'email', timestamp: `${T(-2)}T08:20:00Z`, sender: 'suresh@malabar-nut.example', subject: 'DEMOBL260038 draft — corrections required', short_summary: 'Customer requests consignee and notify party corrections on the draft B/L.', company_id: C5.company_id, contact_id: kSuresh.contact_id, identified_action: 'Request corrected B/L from supplier', associated_document_ids: [bl6.document_id] });

  // ================================================================ D7 — arrived, customer balance overdue (0039)
  at(-50);
  const d7 = deal({ deal_reference: ref(39), deal_type: 'back_to_back', commodity_id: CNSL, product_description: 'Cashew Nut Shell Liquid, technical grade', supplier_id: S3.company_id, customer_id: C4.company_id, creation_date: T(-50), agreement_date: T(-48), currency: 'USD', contracted_purchase_quantity: 60, contracted_sales_quantity: 60, purchase_price_per_unit: 530, selling_price_per_unit: 720, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Rotterdam', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Netherlands', port_of_loading: 'CIABJ', port_of_discharge: 'NLRTM', expected_shipment_date: T(-22), actual_shipment_date: T(-22), payment_terms: '30% advance, 70% within 10 days of arrival', payment_method: 'bank_transfer', commercial_status: 'agreement_reached', priority: 'urgent' });
  contract(d7, 'purchase', { contract_reference: 'PC-DEMO-0039', contract_date: T(-48), signed_date: T(-47) });
  const sc7 = contract(d7, 'sale', { contract_reference: 'SC-DEMO-0039', contract_date: T(-48), signed_date: T(-46), payment_terms: '30% advance, 70% within 10 days of arrival' });
  const b7 = add('bookings', { deal_id: d7.deal_id, booking_reference: 'DMB-260039', freight_forwarder_id: F2.company_id, shipping_line: L1.company_name, booking_required: true, request_date: T(-35), confirmation_date: T(-33), booking_status: 'confirmed', vessel_name: 'DEMO TIASSALE', voyage_number: '039N', port_of_loading: 'CIABJ', port_of_discharge: 'NLRTM', estimated_departure: T(-22), estimated_arrival: T(-5), container_type: "20' with flexitank", number_of_containers: 3, freight_cost: 5700, currency: 'USD' });
  const s7 = add('shipments', { deal_id: d7.deal_id, booking_id: b7.booking_id, shipment_reference: `${d7.deal_reference}-1`, supplier_id: S3.company_id, customer_id: C4.company_id, commodity: 'CNSL', expected_quantity: 60, shipped_quantity: 60.06, quantity_unit: 'MT', expected_loading_date: T(-24), actual_loading_date: T(-24), estimated_departure: T(-22), actual_departure: T(-22), estimated_arrival: T(-5), actual_arrival: T(-4), vessel_name: 'DEMO TIASSALE', voyage_number: '039N', bill_of_lading_reference: 'DEMOBL260039', container_count: 3, shipment_status: 'arrived', shipping_line: L1.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'NLRTM', original_eta: T(-5), free_time_days: 7 });
  upd('bookings', b7.booking_id, { shipment_id: s7.shipment_id });
  containers(s7.shipment_id, d7.deal_id, 3, "20' flexitank", 20020, 1, 'flexitank');
  requirements(d7, s7, DEFAULT_DOCS[CNSL]);
  const dr7 = draftSet(d7, s7, DEFAULT_DOCS[CNSL], { received: T(-19), sent: T(-18), approved: T(-16), blRef: 'DEMOBL260039' });
  finalSet(d7, s7, DEFAULT_DOCS[CNSL], dr7, { received: T(-12), bank: T(-11), bankReceipt: T(-8), released: T(-3), blRef: 'DEMOBL260039' });
  tracking(s7, { event_type: 'departure', event_date: T(-22), location: 'CIABJ', source: 'email' });
  tracking(s7, { event_type: 'arrival', event_date: T(-4), location: 'NLRTM', source: 'email' });
  payment(d7, { payment_direction: 'incoming', payment_type: 'advance', counterparty_id: C4.company_id, contract_id: sc7.contract_id, amount_due: 12960, amount_paid: 12960, due_date: T(-44), payment_date: T(-43), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d7, { payment_direction: 'incoming', payment_type: 'balance', counterparty_id: C4.company_id, contract_id: sc7.contract_id, amount_due: 30283.2, amount_paid: null, due_date: T(-6), payment_method: 'bank_transfer', payment_status: 'expected', payment_reference: 'SC-DEMO-0039', notes: '70% balance on shipped quantity 60.06 MT' });
  payment(d7, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S3.company_id, amount_due: 31831.8, amount_paid: 31831.8, due_date: T(-25), payment_date: T(-25), payment_method: 'bank_transfer', payment_status: 'paid' });
  cost(d7, { category: 'freight', amount: 5700, figure_status: 'confirmed', counterparty_id: F2.company_id });
  cost(d7, { category: 'handling', amount: 1350, figure_status: 'confirmed', description: 'Flexitank supply and fitting' });

  // ================================================================ D8 — negotiation (0040)
  at(-6);
  const d8 = deal({ deal_reference: ref(40), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S2.company_id, customer_id: C2.company_id, creation_date: T(-6), currency: 'USD', contracted_purchase_quantity: 250, contracted_sales_quantity: 250, purchase_price_per_unit: 1170, selling_price_per_unit: 1320, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Tuticorin', country_of_origin: "Côte d'Ivoire", country_of_destination: 'India', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', expected_shipment_date: T(35), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'offer_sent', priority: 'normal', notes: 'Offer USD 1,350/MT CFR Tuticorin sent; buyer countered at USD 1,320/MT.' });
  at(-2);
  upd('deals', d8.deal_id, { commercial_status: 'counteroffer_received' });
  comm(d8, { communication_direction: 'incoming', channel: 'whatsapp', timestamp: `${T(-2)}T07:45:00Z`, short_summary: 'Ravi counters at USD 1,320/MT CFR Tuticorin for 250 MT, shipment next month.', company_id: C2.company_id, contact_id: kRavi.contact_id, follow_up_date: T(0), identified_action: 'Répondre à la contre-offre' });

  // ================================================================ D9 — intermediary, commission (0041)
  at(-12);
  const d9 = deal({ deal_reference: ref(41), deal_type: 'intermediary', commodity_id: RCN, product_description: 'Raw cashew nuts — brokerage between supplier and buyer', supplier_id: S2.company_id, customer_id: C5.company_id, creation_date: T(-12), agreement_date: T(-10), currency: 'USD', contracted_purchase_quantity: null, contracted_sales_quantity: 500, selling_price_per_unit: null, sales_incoterm: 'FOB', sales_named_place: 'San Pédro', country_of_origin: "Côte d'Ivoire", country_of_destination: 'India', port_of_loading: 'CISPY', port_of_discharge: 'INCOK', expected_shipment_date: T(14), payment_terms: 'Commission USD 8/MT on B/L quantity, payable by the seller', commercial_status: 'agreement_reached', priority: 'low', booking_required: false, notes: 'We act as broker. Buyer arranges freight.' });
  contract(d9, 'sale', { contract_reference: 'BRK-DEMO-0041', contract_type: 'contract', supplier_id: S2.company_id, quantity: 500, unit_price: null, total_value: null, originating_party: 'counterparty', contract_date: T(-10), signed_date: T(-9), payment_terms: 'Commission agreement: USD 8/MT on B/L quantity', notes: 'Commission agreement with the seller' });
  const s9 = add('shipments', { deal_id: d9.deal_id, shipment_reference: `${d9.deal_reference}-1`, supplier_id: S2.company_id, customer_id: C5.company_id, commodity: 'Raw cashew nuts', expected_quantity: 500, quantity_unit: 'MT', expected_loading_date: T(12), estimated_departure: T(14), shipment_status: 'goods_being_prepared', port_of_loading: 'CISPY', port_of_discharge: 'INCOK' });
  void s9;
  payment(d9, { payment_direction: 'incoming', payment_type: 'commission', counterparty_id: S2.company_id, amount_due: 4000, due_date: null, payment_method: 'bank_transfer', payment_status: 'expected', notes: 'USD 8/MT × 500 MT, final amount on B/L quantity' });

  // ================================================================ D11 — contracts being prepared (0042)
  at(-4);
  const d11 = deal({ deal_reference: ref(42), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S1.company_id, customer_id: C1.company_id, creation_date: T(-4), agreement_date: T(-3), currency: 'USD', contracted_purchase_quantity: 200, contracted_sales_quantity: 200, purchase_price_per_unit: 1190, selling_price_per_unit: 1370, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Ho Chi Minh City', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Vietnam', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', expected_shipment_date: T(40), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'normal' });
  at(-3);
  contract(d11, 'sale', { contract_reference: 'SC-DEMO-0042', contract_date: null, contract_status: 'being_prepared', internal_signature_status: 'pending', counterparty_signature_status: 'pending', signed_date: null, originating_party: 'us' });
  at(-1);
  contract(d11, 'purchase', { contract_reference: 'PC-DEMO-0042', contract_date: T(-1), contract_status: 'awaiting_internal_approval', internal_signature_status: 'pending', counterparty_signature_status: 'signed', signed_date: null, originating_party: 'counterparty', notes: 'Received from supplier, signed on their side.' });
  comm(d11, { communication_direction: 'incoming', channel: 'email', timestamp: `${T(-1)}T15:10:00Z`, sender: 'awa.kone@savane-agro.example', subject: 'Contrat PC-DEMO-0042 signé', short_summary: 'Supplier sent the purchase contract signed on their side.', company_id: S1.company_id, contact_id: kAwa.contact_id, identified_action: 'Countersign purchase contract' });

  // ================================================================ D12 — drafts partly received, weight mismatch (0043)
  at(-16);
  const d12 = deal({ deal_reference: ref(43), deal_type: 'back_to_back', commodity_id: KER, product_description: 'Cashew kernels W320, vacuum packed', supplier_id: S3.company_id, customer_id: C3.company_id, creation_date: T(-16), agreement_date: T(-15), currency: 'EUR', contracted_purchase_quantity: 15.876, contracted_sales_quantity: 15.876, purchase_price_per_unit: 5950, selling_price_per_unit: 6480, purchase_incoterm: 'FCA', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Hamburg', country_of_origin: "Côte d'Ivoire", country_of_destination: 'Germany', port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', expected_shipment_date: T(-5), actual_shipment_date: T(-5), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'normal' });
  contract(d12, 'purchase', { contract_reference: 'PC-DEMO-0043', contract_date: T(-15), signed_date: T(-14) });
  contract(d12, 'sale', { contract_reference: 'SC-DEMO-0043', contract_date: T(-15), signed_date: T(-14), sent_date: T(-15) });
  const b12 = add('bookings', { deal_id: d12.deal_id, booking_reference: 'DMB-260043', freight_forwarder_id: F2.company_id, shipping_line: L2.company_name, booking_required: true, request_date: T(-13), confirmation_date: T(-12), booking_status: 'confirmed', vessel_name: 'DEMO LAGUNA', voyage_number: '043N', port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', estimated_departure: T(-5), estimated_arrival: T(12), container_type: "40' HC", number_of_containers: 1, freight_cost: 2150, currency: 'EUR' });
  const s12 = add('shipments', { deal_id: d12.deal_id, booking_id: b12.booking_id, shipment_reference: `${d12.deal_reference}-1`, supplier_id: S3.company_id, customer_id: C3.company_id, commodity: 'Cashew kernels W320', expected_quantity: 15.876, shipped_quantity: 15.876, quantity_unit: 'MT', expected_loading_date: T(-7), actual_loading_date: T(-7), estimated_departure: T(-5), actual_departure: T(-5), estimated_arrival: T(12), vessel_name: 'DEMO LAGUNA', voyage_number: '043N', bill_of_lading_reference: 'DEMOBL260043', container_count: 1, shipment_status: 'in_transit', shipping_line: L2.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'DEHAM', original_eta: T(12), free_time_days: 7 });
  upd('bookings', b12.booking_id, { shipment_id: s12.shipment_id });
  containers(s12.shipment_id, d12.deal_id, 1, "40' HC", 15876, 700, 'cartons');
  requirements(d12, s12, DEFAULT_DOCS[KER]);
  at(-3);
  const inv12 = doc({ deal: d12, shipment: s12, type: 'commercial_invoice', stage: 'draft', status: 'received', reference: 'INV-DEMO-0043', received: T(-3) });
  const pl12 = doc({ deal: d12, shipment: s12, type: 'packing_list', stage: 'draft', status: 'received', reference: 'PL-DEMO-0043', received: T(-3) });
  tracking(s12, { event_type: 'departure', event_date: T(-5), location: 'CIABJ', source: 'email' });
  tracking(s12, { event_type: 'eta_update', event_date: T(-5), value: T(12), location: 'DEHAM', source: 'document' });
  payment(d12, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S3.company_id, amount_due: 94462.2, amount_paid: 94462.2, due_date: T(-8), payment_date: T(-8), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d12, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C3.company_id, amount_due: 102876.48, due_date: null, payment_method: 'cad', payment_status: 'expected' });
  cost(d12, { category: 'freight', amount: 2150, figure_status: 'confirmed', counterparty_id: F2.company_id });
  const factsReview = (document: RowOf<'documents'>, type: DocumentType, facts: [string, string | number][]) =>
    add('extractionReviews', {
      document_id: document.document_id,
      source_kind: 'document',
      proposed_deal_id: d12.deal_id,
      match_level: 'strong',
      candidate_deal_ids: [d12.deal_id],
      match_reasons: ['Exact deal reference DEMO-2026-0043'],
      document_type: type,
      commercial_event: 'draft_documents_received',
      proposed_fields: facts.map(([field, value]) => ({ target: 'document' as const, field, value, evidence: `${field}: ${value}`, page: 1, certainty: 'explicit' as const, confidence: 'high' as const, alternatives: [], existing_value: null, conflict: false })),
      ambiguities: [],
      injection_warnings: [],
      extraction_date: `${T(-3)}T10:00:00Z`,
      model_version: 'deterministic',
      schema_version: '1',
      review_status: 'approved',
      reviewed_at: `${T(-3)}T10:30:00Z`,
      reviewer_decision: JSON.stringify({ accepted: facts.map(([f]) => f) }),
    });
  factsReview(inv12, 'commercial_invoice', [['net_weight_kg', 15876], ['gross_weight_kg', 16520], ['container_numbers', store.list('containers').filter((c) => c.shipment_id === s12.shipment_id).map((c) => c.container_number).join('; ')], ['vessel_name', 'DEMO LAGUNA'], ['quantity', 15.876], ['unit_price', 6480], ['total_amount', 102876.48], ['currency', 'EUR']]);
  factsReview(pl12, 'packing_list', [['net_weight_kg', 15867], ['gross_weight_kg', 16520], ['container_numbers', store.list('containers').filter((c) => c.shipment_id === s12.shipment_id).map((c) => c.container_number).join('; ')], ['packages', 700]]);

  // ================================================================ D13 — drafts approved, finals missing (0044)
  at(-30);
  const d13 = deal({ deal_reference: ref(44), deal_type: 'back_to_back', commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", supplier_id: S1.company_id, customer_id: C2.company_id, creation_date: T(-30), agreement_date: T(-28), currency: 'USD', contracted_purchase_quantity: 300, contracted_sales_quantity: 300, purchase_price_per_unit: 1170, selling_price_per_unit: 1345, purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Tuticorin', country_of_origin: "Côte d'Ivoire", country_of_destination: 'India', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', expected_shipment_date: T(-14), actual_shipment_date: T(-14), payment_terms: 'CAD', payment_method: 'cad', commercial_status: 'agreement_reached', priority: 'high' });
  contract(d13, 'purchase', { contract_reference: 'PC-DEMO-0044', contract_date: T(-28), signed_date: T(-27) });
  contract(d13, 'sale', { contract_reference: 'SC-DEMO-0044', contract_date: T(-28), signed_date: T(-26), sent_date: T(-28) });
  const b13 = add('bookings', { deal_id: d13.deal_id, booking_reference: 'DMB-260044', freight_forwarder_id: F1.company_id, shipping_line: L1.company_name, booking_required: true, request_date: T(-24), confirmation_date: T(-22), booking_status: 'confirmed', vessel_name: 'DEMO SASSANDRA', voyage_number: '044E', port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', estimated_departure: T(-14), estimated_arrival: T(14), container_type: "40' HC", number_of_containers: 12, freight_cost: 21600, currency: 'USD' });
  const s13 = add('shipments', { deal_id: d13.deal_id, booking_id: b13.booking_id, shipment_reference: `${d13.deal_reference}-1`, supplier_id: S1.company_id, customer_id: C2.company_id, commodity: 'Raw cashew nuts', expected_quantity: 300, shipped_quantity: 299.88, quantity_unit: 'MT', expected_loading_date: T(-16), actual_loading_date: T(-16), estimated_departure: T(-14), actual_departure: T(-14), estimated_arrival: T(14), vessel_name: 'DEMO SASSANDRA', voyage_number: '044E', bill_of_lading_reference: 'DEMOBL260044', container_count: 12, shipment_status: 'in_transit', shipping_line: L1.company_name, port_of_loading: 'CIABJ', port_of_discharge: 'INTUT', original_eta: T(14), free_time_days: 10 });
  upd('bookings', b13.booking_id, { shipment_id: s13.shipment_id });
  containers(s13.shipment_id, d13.deal_id, 12, "40' HC", 24990, 312, 'jute bags');
  requirements(d13, s13, DEFAULT_DOCS[RCN]);
  draftSet(d13, s13, DEFAULT_DOCS[RCN], { received: T(-10), sent: T(-9), approved: T(-5), blRef: 'DEMOBL260044' });
  tracking(s13, { event_type: 'departure', event_date: T(-14), location: 'CIABJ', source: 'email' });
  tracking(s13, { event_type: 'eta_update', event_date: T(-14), value: T(14), location: 'INTUT', source: 'document' });
  payment(d13, { payment_direction: 'outgoing', payment_type: 'full', counterparty_id: S1.company_id, amount_due: 351000, amount_paid: 351000, due_date: T(-17), payment_date: T(-17), payment_method: 'bank_transfer', payment_status: 'paid' });
  payment(d13, { payment_direction: 'incoming', payment_type: 'full', counterparty_id: C2.company_id, amount_due: 403338.6, due_date: null, payment_method: 'cad', payment_status: 'expected' });
  cost(d13, { category: 'freight', amount: 21600, figure_status: 'confirmed', counterparty_id: F1.company_id });
  cost(d13, { category: 'inspection', amount: 1200, figure_status: 'confirmed', counterparty_id: I1.company_id });

  // ================================================================ Exchange rates
  at(-30);
  add('fxRates', { rate_date: T(-30), from_currency: 'XOF', to_currency: 'EUR', rate: 1 / 655.957, source: 'Parité fixe BCEAO : 1 EUR = 655,957 XOF', notes: 'Taux officiel fixe' });
  add('fxRates', { rate_date: T(-1), from_currency: 'EUR', to_currency: 'USD', rate: 1.08, source: 'Taux de démonstration, à titre d’exemple (pas un taux de marché)', notes: 'Remplacez-le par le taux appliqué par votre banque' });

  // ================================================================ Inbox: documents waiting for review
  at(0);
  const inboxDoc = (values: Partial<RowOf<'documents'>>) =>
    add('documents', {
      document_type: 'unknown',
      document_stage: 'unknown',
      document_status: 'received',
      document_version: 1,
      received_date: T(0),
      extraction_status: 'extracted',
      review_status: 'pending',
      mime_type: 'application/pdf',
      drive_path: 'TradeDesk/99 - Documents Awaiting Classification',
      ...values,
    });
  const bookingDoc = inboxDoc({ original_filename: 'booking-confirmation-DMB-260034.pdf', drive_file_url: 'demo-docs/inbox/booking-confirmation-DMB-260034.pdf', document_type: 'booking_confirmation', document_reference: 'DMB-260034', notes: 'Received from Ebrié Logistics (Demo) this morning.' });
  add('extractionReviews', {
    document_id: bookingDoc.document_id,
    source_kind: 'document',
    proposed_deal_id: d2.deal_id,
    match_level: 'strong',
    candidate_deal_ids: [d2.deal_id],
    match_reasons: [`Exact deal reference ${d2.deal_reference}`, 'Forwarder Ebrié Logistics (Demo) has an open booking request on this deal'],
    document_type: 'booking_confirmation',
    commercial_event: 'booking_confirmed',
    proposed_fields: [
      { target: 'booking', field: 'booking_reference', value: 'DMB-260034', evidence: 'Booking No: DMB-260034', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'booking_status', value: 'confirmed', evidence: 'We confirm the following booking', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: 'requested', conflict: false },
      { target: 'booking', field: 'confirmation_date', value: T(0), evidence: `Date: ${T(0)}`, page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'vessel_name', value: 'DEMO KAPOK', evidence: 'Vessel / Voyage: DEMO KAPOK / 034E', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'voyage_number', value: '034E', evidence: 'Vessel / Voyage: DEMO KAPOK / 034E', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'estimated_departure', value: T(12), evidence: `ETD Abidjan: ${T(12)}`, page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'estimated_arrival', value: T(41), evidence: `ETA Tuticorin: ${T(41)}`, page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'cargo_cutoff_date', value: T(9), evidence: `Cargo cut-off: ${T(9)}`, page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'documentation_cutoff_date', value: T(8), evidence: `VGM / documentation cut-off: ${T(8)}`, page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'booking', field: 'number_of_containers', value: 10, evidence: "Equipment: 10 x 40' HC", page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: 10, conflict: false },
      { target: 'booking', field: 'freight_cost', value: 18500, evidence: "Ocean freight: USD 1,850 per 40' HC", page: 1, certainty: 'inferred', confidence: 'medium', alternatives: [], existing_value: null, conflict: false },
    ],
    ambiguities: ['Freight total computed from the per-container rate (10 × USD 1,850); the document does not state a total.'],
    injection_warnings: [],
    extraction_date: `${T(0)}T08:05:00Z`,
    model_version: 'deterministic',
    schema_version: '1',
    review_status: 'pending',
  });

  const ambiguousDoc = inboxDoc({ original_filename: 'packing-list-coromandel-250mt.pdf', drive_file_url: 'demo-docs/inbox/packing-list-coromandel-250mt.pdf', document_type: 'packing_list', document_stage: 'draft' });
  add('extractionReviews', {
    document_id: ambiguousDoc.document_id,
    source_kind: 'document',
    proposed_deal_id: null,
    match_level: 'multiple',
    candidate_deal_ids: [d2.deal_id, d8.deal_id],
    match_reasons: ['Customer Coromandel Kernels Pvt Ltd (Demo) appears on 2 open deals', 'Quantity 250 MT matches both deals', 'No contract, booking, B/L or container reference in the document'],
    document_type: 'packing_list',
    commercial_event: 'draft_documents_received',
    proposed_fields: [
      { target: 'document', field: 'net_weight_kg', value: 250000, evidence: 'Total net weight: 250,000 kg', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
      { target: 'document', field: 'packages', value: 3125, evidence: 'Packages: 3,125 jute bags', page: 1, certainty: 'explicit', confidence: 'high', alternatives: [], existing_value: null, conflict: false },
    ],
    ambiguities: ['The document could belong to DEMO deals 0034 or 0040. Choose the deal before anything is updated.'],
    injection_warnings: [],
    extraction_date: `${T(0)}T09:12:00Z`,
    model_version: 'deterministic',
    schema_version: '1',
    review_status: 'pending',
  });

  const scanDoc = inboxDoc({ original_filename: 'scan-unclassified-001.pdf', drive_file_url: 'demo-docs/inbox/scan-unclassified-001.pdf', notes: 'Scanned page without readable text.' });
  add('extractionReviews', {
    document_id: scanDoc.document_id,
    source_kind: 'document',
    proposed_deal_id: null,
    match_level: 'none',
    candidate_deal_ids: [],
    match_reasons: [],
    document_type: 'unknown',
    commercial_event: null,
    proposed_fields: [],
    ambiguities: ['No machine-readable text. Run AI extraction (scanned documents need it) or classify by hand.'],
    injection_warnings: [],
    extraction_date: `${T(0)}T09:40:00Z`,
    model_version: 'deterministic',
    schema_version: '1',
    review_status: 'pending',
  });

  // ================================================================ Price quotes (fictional)
  // Purchase offers from suppliers, bids from customers and freight rates over the last weeks.
  const quote = (n: number, values: Partial<RowOf<'quotes'>>) => {
    at(n);
    return add('quotes', { direction: 'received', status: 'open', quote_date: T(n), channel: 'whatsapp', ...values });
  };
  const rcnBuy = { side: 'buy' as const, commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", origin: "Côte d'Ivoire", currency: 'USD', price_unit: 'MT', incoterm: 'FOB', place: 'Abidjan' };
  const rcnSell = { side: 'sell' as const, commodity_id: RCN, product_description: "Raw cashew nuts, Côte d'Ivoire origin", origin: "Côte d'Ivoire", currency: 'USD', price_unit: 'MT', incoterm: 'CFR' };
  quote(-41, { ...rcnBuy, company_id: S1.company_id, contact_id: kAwa.contact_id, price: 1150, quality: 'KOR 47; nut count 190', quantity: 300, quantity_unit: 'MT', valid_until: T(-38), status: 'accepted', deal_id: d1.deal_id });
  quote(-34, { ...rcnBuy, company_id: S2.company_id, contact_id: kYao.contact_id, price: 1165, quality: 'KOR 46.5', quantity: 500, quantity_unit: 'MT', valid_until: T(-31), status: 'declined' });
  quote(-27, { ...rcnBuy, company_id: S1.company_id, contact_id: kAwa.contact_id, price: 1185, quality: 'KOR 47; nut count 188', quantity: 400, quantity_unit: 'MT', valid_until: T(-24) });
  quote(-19, { ...rcnBuy, company_id: S2.company_id, contact_id: kYao.contact_id, price: 1190, quality: 'KOR 47', quantity: 300, quantity_unit: 'MT', valid_until: T(-15) });
  quote(-12, { ...rcnBuy, company_id: S1.company_id, contact_id: kAwa.contact_id, price: 1215, quality: 'KOR 47.5; nut count 185', quantity: 400, quantity_unit: 'MT', valid_until: T(-8) });
  quote(-4, { ...rcnBuy, company_id: S2.company_id, contact_id: kYao.contact_id, price: 1225, quality: 'KOR 47', quantity: 250, quantity_unit: 'MT', valid_until: T(3), shipment_period: 'January' });
  quote(-1, { ...rcnBuy, company_id: S1.company_id, contact_id: kAwa.contact_id, price: 1240, quality: 'KOR 48; nut count 182', quantity: 300, quantity_unit: 'MT', valid_until: T(1), shipment_period: 'January', source_text: "Bonjour Gaetan, on peut faire 300 MT RCN KOR 48, NC 182, à 1 240 USD/MT FOB Abidjan, embarquement janvier. Offre valable jusqu'à demain. Awa" });
  quote(-38, { ...rcnSell, company_id: C1.company_id, contact_id: kLinh.contact_id, place: 'Ho Chi Minh City', destination: 'Ho Chi Minh City', price: 1330, quantity: 1000, quantity_unit: 'MT', valid_until: T(-35), status: 'accepted', deal_id: d5.deal_id, channel: 'email' });
  quote(-30, { ...rcnSell, company_id: C2.company_id, contact_id: kRavi.contact_id, place: 'Tuticorin', destination: 'Tuticorin', price: 1335, quantity: 250, quantity_unit: 'MT', valid_until: T(-28) });
  quote(-21, { ...rcnSell, company_id: C1.company_id, contact_id: kLinh.contact_id, place: 'Ho Chi Minh City', destination: 'Ho Chi Minh City', price: 1360, quantity: 500, quantity_unit: 'MT', valid_until: T(-18), channel: 'email' });
  quote(-9, { ...rcnSell, company_id: C5.company_id, contact_id: kSuresh.contact_id, place: 'Cochin', destination: 'Cochin', price: 1375, quantity: 300, quantity_unit: 'MT', valid_until: T(-5) });
  quote(-3, { ...rcnSell, company_id: C1.company_id, contact_id: kLinh.contact_id, place: 'Ho Chi Minh City', destination: 'Ho Chi Minh City', price: 1395, quantity: 500, quantity_unit: 'MT', valid_until: T(4), shipment_period: 'January', channel: 'email' });
  quote(-2, { ...rcnSell, company_id: C2.company_id, contact_id: kRavi.contact_id, place: 'Tuticorin', destination: 'Tuticorin', price: 1380, quantity: 250, quantity_unit: 'MT', valid_until: T(5) });
  quote(-16, { side: 'buy', commodity_id: KER, product_description: 'Cashew kernels W320', origin: "Côte d'Ivoire", company_id: S3.company_id, price: 6.9, currency: 'EUR', price_unit: 'kg', incoterm: 'FCA', place: 'Abidjan', quality: 'W320', quantity: 16, quantity_unit: 'MT', valid_until: T(-9) });
  quote(-5, { side: 'buy', commodity_id: KER, product_description: 'Cashew kernels W320', origin: "Côte d'Ivoire", company_id: S3.company_id, contact_id: kMariam.contact_id, price: 7.05, currency: 'EUR', price_unit: 'kg', incoterm: 'FCA', place: 'Abidjan', quality: 'W320', quantity: 16, quantity_unit: 'MT', valid_until: T(9) });
  quote(-6, { side: 'sell', commodity_id: KER, product_description: 'Cashew kernels W320', company_id: C3.company_id, contact_id: kAnna.contact_id, price: 3.55, currency: 'USD', price_unit: 'lb', incoterm: 'CIF', place: 'Hamburg', destination: 'Hamburg', quality: 'W320', quantity: 16, quantity_unit: 'MT', valid_until: T(8), channel: 'email' });
  quote(-8, { side: 'sell', commodity_id: CNSL, product_description: 'Cashew nut shell liquid', company_id: C4.company_id, contact_id: kPieter.contact_id, price: 560, currency: 'USD', price_unit: 'MT', incoterm: 'CIF', place: 'Rotterdam', destination: 'Rotterdam', quantity: 60, quantity_unit: 'MT', valid_until: T(6), channel: 'email' });
  const freight = { side: 'freight' as const, currency: 'USD', place: 'Abidjan', channel: 'email' as const };
  quote(-24, { ...freight, company_id: F1.company_id, contact_id: kJean.contact_id, destination: 'Ho Chi Minh City', price: 1800, price_unit: '40ft', valid_until: T(-1) });
  quote(-6, { ...freight, company_id: F1.company_id, contact_id: kJean.contact_id, destination: 'Ho Chi Minh City', price: 1850, price_unit: '40ft', valid_until: T(24) });
  quote(-5, { ...freight, company_id: F2.company_id, destination: 'Ho Chi Minh City', price: 1920, price_unit: '40ft', valid_until: T(25) });
  quote(-5, { ...freight, company_id: F1.company_id, contact_id: kJean.contact_id, destination: 'Tuticorin', price: 1700, price_unit: '40ft', valid_until: T(25) });

  // ================================================================ Business expenses (fictional)
  const expense = (n: number, values: Partial<RowOf<'expenses'>>) => {
    at(n);
    return add('expenses', { expense_date: T(n), status: 'to_claim', filled_by: 'manual', ...values });
  };
  // A request sent three weeks ago, not reimbursed yet: TradeDesk asks about it.
  at(-22);
  const nf1 = add('expenseClaims', { claim_reference: `NF-${year}-001`, recipient_name: 'Manager (Demo)', recipient_email: 'manager@example.com', currency: 'EUR', total_amount: null, prepared_date: T(-22), sent_date: T(-22), status: 'sent' });
  expense(-35, { vendor: 'Hôtel Les Palmiers San Pedro (Demo)', description: 'Visite des entrepôts, 2 nuits', category: 'lodging', amount: 140000, currency: 'XOF', vat_amount: 21356, paid_with: 'personal_card', place: 'San Pedro', status: 'claimed', claim_id: nf1.claim_id, receipt_filename: 'hotel-san-pedro.pdf' });
  expense(-35, { vendor: 'Station Petroci Yamoussoukro (Demo)', description: 'Carburant Abidjan – San Pedro', category: 'fuel', amount: 65000, currency: 'XOF', paid_with: 'cash', place: 'Yamoussoukro', status: 'claimed', claim_id: nf1.claim_id });
  expense(-34, { vendor: 'Maquis Le Débarcadère (Demo)', description: 'Déjeuner avec le magasinier', category: 'meals', amount: 18500, currency: 'XOF', paid_with: 'cash', place: 'San Pedro', status: 'claimed', claim_id: nf1.claim_id });
  expense(-28, { vendor: 'Air Côte Demo', description: 'Vol Abidjan – Korhogo aller-retour', category: 'travel', amount: 415000, currency: 'XOF', paid_with: 'personal_card', status: 'claimed', claim_id: nf1.claim_id, deal_id: d1.deal_id, receipt_filename: 'billet-korhogo.pdf' });
  expense(-27, { vendor: 'Laboratoire Lagune Analyses (Demo)', description: 'Test KOR sur échantillons Savane Agro', category: 'samples', amount: 45000, currency: 'XOF', paid_with: 'mobile_money', place: 'Abidjan', status: 'claimed', claim_id: nf1.claim_id, deal_id: d1.deal_id });
  // Reimbursed earlier.
  at(-60);
  const nf0 = add('expenseClaims', { claim_reference: `NF-${year}-000`, recipient_name: 'Manager (Demo)', recipient_email: 'manager@example.com', currency: 'EUR', total_amount: null, prepared_date: T(-60), sent_date: T(-60), status: 'reimbursed', reimbursed_amount: null, reimbursed_date: T(-49) });
  expense(-66, { vendor: 'Restaurant La Terrasse (Demo)', description: 'Dîner avec Mekong Cashew (Linh Nguyen)', category: 'entertainment', amount: 85000, currency: 'XOF', paid_with: 'personal_card', place: 'Abidjan', status: 'reimbursed', claim_id: nf0.claim_id, reimbursed_date: T(-49) });
  expense(-63, { vendor: 'Taxi Yango (Demo)', description: 'Courses Plateau – port', category: 'local_transport', amount: 54400, currency: 'XOF', paid_with: 'mobile_money', place: 'Abidjan', status: 'reimbursed', claim_id: nf0.claim_id, reimbursed_date: T(-49) });
  // Not claimed yet (the oldest is over two weeks old: TradeDesk reminds you to send them).
  expense(-17, { vendor: 'Hôtel du Nord Korhogo (Demo)', description: 'Visite Savane Agro, 1 nuit', category: 'lodging', amount: 55000, currency: 'XOF', paid_with: 'cash', place: 'Korhogo', receipt_filename: 'hotel-korhogo.jpg' });
  expense(-9, { vendor: 'Orange CI (Demo)', description: 'Forfait internet mobile décembre', category: 'telecom', amount: 20000, currency: 'XOF', paid_with: 'mobile_money' });
  expense(-6, { vendor: 'Café du Port (Demo)', description: 'Réunion transitaire Ebrié Logistics', category: 'meals', amount: 12000, currency: 'XOF', paid_with: 'cash', place: 'Abidjan', deal_id: d2.deal_id });
  expense(-3, { vendor: 'Visa Demo Services', description: 'Visa pour la visite client à Hô Chi Minh-Ville', category: 'fees', amount: 95, currency: 'EUR', paid_with: 'personal_card' });
  // Request totals computed the same way as the app does (XOF → EUR at the fixed BCEAO parity).
  for (const c of [nf0, nf1]) {
    const total = claimTotals(store.list('expenses').filter((x) => x.claim_id === c.claim_id), 'EUR', store.list('fxRates')).total;
    upd('expenseClaims', c.claim_id, c.status === 'reimbursed' ? { total_amount: total, reimbursed_amount: total } : { total_amount: total }, 'system');
  }

  // ================================================================ Tasks you created yourself
  at(-1);
  add('tasks', { task_type: 'other', description: 'Ask Savane Agro Collect for new-crop quality samples (KOR and nut count)', creation_date: T(-1), due_date: T(2), priority: 'normal', status: 'open', source: 'user', related_company_id: S1.company_id, contact_id: kAwa.contact_id });
  add('tasks', { task_type: 'internal', description: 'Renew cargo insurance open cover with the broker', creation_date: T(-10), due_date: T(9), priority: 'low', status: 'open', source: 'user' });

  // A recent spreadsheet edit, to show provenance in the activity log.
  at(0);
  store.update('shipments', s1.shipment_id, { last_update: T(0) }, { actor: 'sheet_edit', source: 'Google Sheets (demo)' });

  const db = store.getDb();
  // Warehouse lots (seedStock.ts): written straight into the tables, without activity-log entries.
  addDemoStock(db, today, (prefix) => store.newId(prefix));
  // Bank lines, drawings and market reference prices (seedFinance.ts), same way.
  addDemoFinance(db, today, (prefix) => store.newId(prefix));
  return db;
}

function shortName(commodityId: string | null): string | null {
  if (commodityId === 'CY-RCN') return 'RCN';
  if (commodityId === 'CY-KERNEL') return 'Kernels';
  if (commodityId === 'CY-CNSL') return 'CNSL';
  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
