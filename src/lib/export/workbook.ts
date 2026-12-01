/**
 * The whole database as one Excel workbook, laid out exactly like the Google Sheets template
 * "TradeDesk — Commercial Operations": one worksheet per table (TABLES order and sheet names),
 * columns from the entity schemas, row 1 = column names.
 *
 * Cell rules are shared with the Sheets codec: lists "a; b", JSON fields as JSON text, booleans
 * TRUE/FALSE, empty = unknown. Engine-computed system columns are filled in at export time.
 */
import { columnsOf, fieldKinds } from '../domain/fields';
import { TABLES, type Db, type TableName } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { toCellValue, type CellValue } from '../sheets/codec';
import { SPREADSHEET_TITLE } from '../sheets/schema';
import { derivedDealColumns } from './derived';
import { buildXlsx, type XlsxSheet } from './xlsx';

export { SPREADSHEET_TITLE };

type Row = Record<string, unknown>;

/** Rows of one table as cells, in column order, with engine values for system columns. */
export function tableCells(table: TableName, rows: Row[], derived?: Map<string, Row>): CellValue[][] {
  const cols = columnsOf(table);
  const kinds = fieldKinds(table);
  const idField = TABLES[table].idField;
  return rows.map((r) => {
    const over = derived?.get(String(r[idField]));
    return cols.map((c) => toCellValue(kinds[c], over && c in over ? over[c] : r[c]));
  });
}

export function databaseSheets(db: Db, today: string, settings: AppSettings): XlsxSheet[] {
  const derived: Partial<Record<TableName, Map<string, Row>>> = { deals: derivedDealColumns(db, today, settings) };
  return (Object.keys(TABLES) as TableName[]).map((t) => ({
    name: TABLES[t].sheet,
    headers: columnsOf(t),
    rows: tableCells(t, db[t] as unknown as Row[], derived[t]),
  }));
}

export function databaseWorkbook(db: Db, today: string, settings: AppSettings): Uint8Array {
  return buildXlsx(databaseSheets(db, today, settings));
}

export function workbookFilename(workspace: string, today: string): string {
  return `${SPREADSHEET_TITLE.replace(/\s+—\s+/g, ' - ')}${workspace === 'demo' ? ' (demo)' : ''} ${today}.xlsx`;
}
