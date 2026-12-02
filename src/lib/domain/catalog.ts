/**
 * Default reference data: commodity catalogue, Drive folder structure and file naming.
 * Everything here is a starting configuration that the user can edit.
 */
import type { DocumentStage, DocumentType } from './enums';
import type { Commodity } from './schemas';

type CommoditySeed = Pick<
  Commodity,
  'commodity_id' | 'name_en' | 'name_fr' | 'default_quantity_unit' | 'allowed_units' | 'specification_fields' | 'default_required_documents' | 'notes'
>;

/**
 * Specification fields list the characteristics a contract usually states. Units are given only
 * where the trade convention is standard; null means "as written in each contract".
 * Required-document lists are editable defaults, not universal rules.
 */
export const DEFAULT_COMMODITIES: CommoditySeed[] = [
  {
    commodity_id: 'CY-RCN',
    name_en: 'Raw cashew nuts (in shell)',
    name_fr: 'Noix de cajou brutes',
    default_quantity_unit: 'MT',
    allowed_units: ['MT', 'kg', 'bags'],
    specification_fields: [
      { key: 'origin', label_en: 'Origin', label_fr: 'Origine', unit: null },
      { key: 'kor', label_en: 'Kernel outturn ratio (KOR)', label_fr: 'Rendement en amandes (KOR)', unit: 'lbs / 80 kg bag' },
      { key: 'nut_count', label_en: 'Nut count', label_fr: 'Grainage', unit: 'nuts / kg' },
      { key: 'moisture', label_en: 'Moisture', label_fr: 'Humidité', unit: '%' },
      { key: 'defective', label_en: 'Defective nuts', label_fr: 'Noix défectueuses', unit: '%' },
    ],
    default_required_documents: [
      'commercial_invoice',
      'packing_list',
      'bill_of_lading',
      'certificate_of_origin',
      'phytosanitary_certificate',
      'fumigation_certificate',
      'weight_certificate',
      'quality_certificate',
    ],
    notes: 'Default checklist. Adjust per contract and destination.',
  },
  {
    commodity_id: 'CY-KERNEL',
    name_en: 'Cashew kernels',
    name_fr: 'Amandes de cajou',
    default_quantity_unit: 'MT',
    allowed_units: ['MT', 'kg', 'lb', 'cartons'],
    specification_fields: [
      { key: 'grade', label_en: 'Grade', label_fr: 'Grade', unit: null },
      { key: 'moisture', label_en: 'Moisture', label_fr: 'Humidité', unit: '%' },
      { key: 'packing', label_en: 'Packing', label_fr: 'Emballage', unit: null },
    ],
    default_required_documents: ['commercial_invoice', 'packing_list', 'bill_of_lading', 'certificate_of_origin', 'phytosanitary_certificate', 'quality_certificate'],
    notes: 'Default checklist. Adjust per contract and destination.',
  },
  {
    commodity_id: 'CY-CNSL',
    name_en: 'Cashew Nut Shell Liquid (CNSL)',
    name_fr: 'Baume de cajou (CNSL)',
    default_quantity_unit: 'MT',
    allowed_units: ['MT', 'kg'],
    specification_fields: [
      { key: 'acidity', label_en: 'Acidity', label_fr: 'Acidité', unit: null },
      { key: 'moisture', label_en: 'Moisture', label_fr: 'Humidité', unit: '%' },
      { key: 'viscosity', label_en: 'Viscosity', label_fr: 'Viscosité', unit: null },
    ],
    default_required_documents: ['commercial_invoice', 'packing_list', 'bill_of_lading', 'certificate_of_origin', 'certificate_of_analysis', 'safety_data_sheet'],
    notes: 'Units for acidity and viscosity are taken from each contract. Default checklist, editable.',
  },
];

/** Drive folder structure created for TradeDesk and for each deal. */
export const DRIVE_ROOT_FOLDERS = [
  '00 - Master Database',
  '01 - Active Deals',
  '02 - Completed Deals',
  '03 - Companies',
  '04 - Contract Templates',
  '05 - Reports',
  '06 - Backups',
  '07 - Expense Receipts',
  '99 - Documents Awaiting Classification',
] as const;

export const DEAL_SUBFOLDERS = [
  '01 - Purchase Contracts',
  '02 - Sales Contracts',
  '03 - Bookings',
  '04 - Shipment Information',
  '05 - Draft Shipping Documents',
  '06 - Documents Awaiting Approval',
  '07 - Final Shipping Documents',
  '08 - Banking and Payments',
  '09 - Commercial Correspondence',
  '10 - Other Documents',
] as const;
export type DealSubfolder = (typeof DEAL_SUBFOLDERS)[number];

const SHIPPING_DOCS = new Set<DocumentType>([
  'commercial_invoice',
  'packing_list',
  'bill_of_lading',
  'certificate_of_origin',
  'phytosanitary_certificate',
  'fumigation_certificate',
  'weight_certificate',
  'quality_certificate',
  'inspection_certificate',
  'certificate_of_analysis',
  'insurance_certificate',
  'export_declaration',
  'safety_data_sheet',
]);

export function isShippingDocument(t: DocumentType): boolean {
  return SHIPPING_DOCS.has(t);
}

/** Which deal sub-folder a document belongs in. */
export function subfolderFor(type: DocumentType, stage: DocumentStage, awaitingApproval = false): DealSubfolder {
  if (type === 'purchase_contract') return '01 - Purchase Contracts';
  if (type === 'sales_contract') return '02 - Sales Contracts';
  if (type === 'contract_amendment') return '02 - Sales Contracts';
  if (type === 'booking_request' || type === 'booking_confirmation') return '03 - Bookings';
  if (type === 'payment_proof' || type === 'bank_document' || type === 'proforma_invoice') return '08 - Banking and Payments';
  if (type === 'correspondence') return '09 - Commercial Correspondence';
  if (isShippingDocument(type)) {
    if (awaitingApproval) return '06 - Documents Awaiting Approval';
    return stage === 'final' ? '07 - Final Shipping Documents' : '05 - Draft Shipping Documents';
  }
  return '10 - Other Documents';
}

const TYPE_SLUG: Partial<Record<DocumentType, string>> = {
  purchase_contract: 'Purchase-Contract',
  sales_contract: 'Sales-Contract',
  contract_amendment: 'Contract-Amendment',
  booking_request: 'Booking-Request',
  booking_confirmation: 'Booking-Confirmation',
  proforma_invoice: 'Proforma-Invoice',
  commercial_invoice: 'Commercial-Invoice',
  packing_list: 'Packing-List',
  bill_of_lading: 'Bill-of-Lading',
  certificate_of_origin: 'Certificate-of-Origin',
  phytosanitary_certificate: 'Phytosanitary-Certificate',
  fumigation_certificate: 'Fumigation-Certificate',
  weight_certificate: 'Weight-Certificate',
  quality_certificate: 'Quality-Certificate',
  inspection_certificate: 'Inspection-Certificate',
  certificate_of_analysis: 'Certificate-of-Analysis',
  insurance_certificate: 'Insurance-Certificate',
  export_declaration: 'Export-Declaration',
  safety_data_sheet: 'Safety-Data-Sheet',
  payment_proof: 'Payment-Confirmation',
  bank_document: 'Bank-Document',
  correspondence: 'Correspondence',
  other: 'Document',
  unknown: 'Unclassified',
};

/** TD-2026-0042_Bill-of-Lading_DRAFT_v01_2026-12-01.pdf */
export function storedFilename(args: {
  dealReference: string | null;
  type: DocumentType;
  stage: DocumentStage;
  version: number;
  date: string;
  originalFilename: string | null;
}): string {
  const ext = (args.originalFilename?.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? 'pdf').toLowerCase();
  const stage = args.stage === 'unknown' ? 'UNSTATED' : args.stage.toUpperCase();
  const prefix = args.dealReference ?? 'UNCLASSIFIED';
  return `${prefix}_${TYPE_SLUG[args.type] ?? 'Document'}_${stage}_v${String(args.version).padStart(2, '0')}_${args.date}.${ext}`;
}

/** "TD-2026-0042 - CNSL - Customer Name" */
export function dealFolderName(dealReference: string, commodityShort: string | null, counterpartyName: string | null): string {
  const clean = (s: string) => s.replace(/[\\/:*?"<>|]/g, '').trim();
  return [dealReference, commodityShort, counterpartyName].filter(Boolean).map((s) => clean(s as string)).join(' - ');
}

export function commodityShortName(commodityId: string | null): string | null {
  if (commodityId === 'CY-RCN') return 'RCN';
  if (commodityId === 'CY-KERNEL') return 'Kernels';
  if (commodityId === 'CY-CNSL') return 'CNSL';
  return null;
}
