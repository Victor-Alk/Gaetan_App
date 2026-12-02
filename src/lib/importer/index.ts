/**
 * Spreadsheet importer: bring an existing tracking spreadsheet (.xlsx or .csv) into TradeDesk.
 *
 *   const table = readTable(bytes, file.name);
 *   const sheet = table.sheets[pickSheet(table)];
 *   const header = detectHeaderRow(sheet.rows);
 *   const mapping = suggestMapping(header.headers, sheet.rows.slice(header.index + 1));
 *   const plan = buildImportPlan(table, mapping, db, { today, headerRowIndex: header.index });
 *   // show plan.rows / plan.companies / plan.warnings; let the user adjust mapping and options
 *   const result = applyImportPlan(store, plan, { today });
 */
export { readTable, pickSheet, MAX_IMPORT_BYTES } from './table';
export { detectHeaderRow } from './header';
export { suggestMapping, normalizeHeader, headersOf } from './mapping';
export { IMPORT_FIELDS, IMPORT_FIELD_BY_KEY, IDENTITY_FIELDS, importFieldLabel, type ImportFieldDef, type ImportFieldGroup } from './fields';
export { buildImportPlan, importedFromNote, type CompanyDecision, type FieldValue, type ImportOptions, type ImportPlan, type Money, type PlannedCompany, type PlannedContract, type PlannedDeal, type PlannedPayment, type PlannedRow, type SkipReason } from './plan';
export { applyImportPlan, type ApplyContext, type ApplyResult } from './apply';
export { readNumberCell, readDateCell, readIncotermCell, readContainersCell, type DayMonthOrder, type DecimalSeparator } from './values';
export { matchCompany, weakSimilarity, detectCommodity, type CompanyMatch } from './matching';
export { ImportError, type Cell, type ColumnMapping, type HeaderDetection, type ImportFieldKey, type ImportSheet, type ImportTable, type MappingInput, type MappingTarget } from './types';
