/**
 * Shared types of the spreadsheet importer (src/lib/importer).
 *
 * Flow used by the UI:
 *   readTable(bytes, filename)            → ImportTable (never modifies the bytes)
 *   pickSheet(table)                      → index of the first sheet with data
 *   detectHeaderRow(sheet.rows)           → HeaderDetection
 *   suggestMapping(headers, sampleRows)   → ColumnMapping[] (the user can change every target)
 *   buildImportPlan(table, mapping, db, options) → ImportPlan (preview, nothing written)
 *   applyImportPlan(store, plan, ctx)     → ApplyResult (one store transaction)
 */

/** One cell as read from the file. Text is trimmed; empty cells are null. */
export type Cell = string | number | null;

export type ImportSheet = {
  name: string;
  /** Rows in file order. For XLSX, rows[i] is spreadsheet row i + 1 (gaps are kept as empty rows). */
  rows: Cell[][];
  /** Merged ranges as written in the file (XLSX only), e.g. "A1:H1". */
  merges: string[];
  hidden: boolean;
};

export type ImportTable = {
  filename: string;
  format: 'xlsx' | 'csv';
  sheets: ImportSheet[];
  /** XLSX workbooks using the 1904 date system (old Mac files). */
  date1904: boolean;
  /** CSV only: the delimiter that was detected. */
  delimiter: ',' | ';' | '\t' | null;
  /** CSV only: how the bytes were decoded. */
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252' | null;
  /** Non-blocking remarks about reading the file (truncation, unterminated quotes…). */
  warnings: string[];
};

export type ImportErrorCode = 'unsupported' | 'corrupted' | 'empty' | 'too_large';

export class ImportError extends Error {
  constructor(
    message: string,
    public readonly code: ImportErrorCode,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

export type HeaderDetection = {
  /** 0-based index into sheet.rows. */
  index: number;
  /** Header text per column ('' for an empty header cell). */
  headers: string[];
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  /** Rows above the header that were skipped (titles, blank lines). */
  skippedTitleRows: number[];
};

/** The curated list of TradeDesk import targets (see fields.ts for labels and synonyms). */
export type ImportFieldKey =
  | 'deal_reference'
  | 'deal_type'
  | 'agreement_date'
  | 'supplier'
  | 'customer'
  | 'commodity'
  | 'quality'
  | 'quantity'
  | 'quantity_unit'
  | 'purchase_price'
  | 'selling_price'
  | 'price_unspecified'
  | 'purchase_value'
  | 'sales_value'
  | 'currency'
  | 'purchase_incoterm'
  | 'purchase_named_place'
  | 'sales_incoterm'
  | 'sales_named_place'
  | 'incoterm_unspecified'
  | 'origin'
  | 'destination'
  | 'port_of_loading'
  | 'port_of_discharge'
  | 'shipment_period'
  | 'expected_shipment_date'
  | 'bl_date'
  | 'purchase_contract_ref'
  | 'sales_contract_ref'
  | 'contract_ref_unspecified'
  | 'booking_reference'
  | 'shipping_line'
  | 'vessel'
  | 'voyage'
  | 'bl_number'
  | 'container_numbers'
  | 'container_count'
  | 'etd'
  | 'eta'
  | 'payment_terms'
  | 'payment_status'
  | 'amount_paid'
  | 'amount_received'
  | 'status'
  | 'notes';

export type MappingTarget = ImportFieldKey | 'ignore';

export type ColumnMapping = {
  /** 0-based column index. */
  column: number;
  header: string;
  target: MappingTarget;
  confidence: 'high' | 'medium' | 'low';
  /** Plain-language reason for the suggestion (shown next to the column). */
  reason: string;
  /** Text in brackets in the header, e.g. "USD/MT" in "Prix achat (USD/MT)". */
  hint: string | null;
  /** Currency read from the header hint, used when a cell does not state one. */
  currencyHint: string | null;
  /** Unit read from the header hint (MT, kg…), used when a cell does not state one. */
  unitHint: string | null;
};

/** What buildImportPlan needs from a mapping: the UI may pass edited mappings. */
export type MappingInput = Pick<ColumnMapping, 'column' | 'target'> & Partial<Omit<ColumnMapping, 'column' | 'target'>>;
