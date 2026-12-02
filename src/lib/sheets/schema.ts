/**
 * Worksheet definitions of the Google Sheets database "TradeDesk — Commercial Operations".
 *
 * Everything is derived from the entity schemas (domain/schemas.ts): one worksheet per entry of
 * TABLES, in that order, with the column order of the Zod schema. Row 1 is the header row and is
 * protected; records are identified by their id column, never by their row number.
 */
import type { z } from 'zod';
import { SYSTEM_COLUMNS, columnsOf, fieldKinds, type FieldKind } from '../domain/fields';
import { TABLES, type TableName } from '../domain/schemas';

export const SPREADSHEET_TITLE = 'TradeDesk — Commercial Operations';

export type DateMode = 'day' | 'datetime' | null;

export type ColumnDef = {
  name: string;
  kind: FieldKind;
  /** 'day' for YYYY-MM-DD columns, 'datetime' for timestamp-like text columns, else null. */
  date: DateMode;
  /**
   * Maintained by TradeDesk: not read back from the sheet for records that exist locally, always
   * rewritten (records new to this device keep their facts: see sheets/sync.ts FACT_COLUMNS).
   */
  system: boolean;
  /** The column that identifies the record. */
  id: boolean;
};

export type WorksheetDef = {
  table: TableName;
  sheet: string;
  idColumn: string;
  columns: ColumnDef[];
  /** Rows carry record_version (optimistic locking). */
  versioned: boolean;
  /** The Activity Log is append-only: rows are added, never edited from the sheet. */
  appendOnly: boolean;
};

const DATETIME_NAME = /(^timestamp$|_at$|^event_date$|^extraction_date$)/;

function shapeOf(table: TableName): Record<string, z.ZodType> {
  return (TABLES[table].schema as unknown as { shape: Record<string, z.ZodType> }).shape;
}

function dateModeOf(name: string, schema: z.ZodType, kind: FieldKind): DateMode {
  if (kind.kind !== 'string') return null;
  // A column is a calendar date when its schema accepts an ISO date and rejects free text.
  if (schema.safeParse('2026-01-31').success && !schema.safeParse('not a date').success) return 'day';
  if (DATETIME_NAME.test(name)) return 'datetime';
  return null;
}

const cache = new Map<TableName, WorksheetDef>();

export function worksheetDef(table: TableName): WorksheetDef {
  const hit = cache.get(table);
  if (hit) return hit;
  const shape = shapeOf(table);
  const kinds = fieldKinds(table);
  const idColumn = TABLES[table].idField;
  const appendOnly = table === 'activityLog';
  const columns: ColumnDef[] = columnsOf(table).map((name) => ({
    name,
    kind: kinds[name],
    date: dateModeOf(name, shape[name], kinds[name]),
    system: appendOnly ? name !== idColumn : SYSTEM_COLUMNS.has(name),
    id: name === idColumn,
  }));
  const def: WorksheetDef = {
    table,
    sheet: TABLES[table].sheet,
    idColumn,
    columns,
    versioned: columns.some((c) => c.name === 'record_version'),
    appendOnly,
  };
  cache.set(table, def);
  return def;
}

/** All worksheets, in workbook tab order. */
export function worksheetDefs(): WorksheetDef[] {
  return (Object.keys(TABLES) as TableName[]).map(worksheetDef);
}

export function headerRow(table: TableName): string[] {
  return worksheetDef(table).columns.map((c) => c.name);
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Sheet name quoted for A1 notation: 'Tracking Events'!A1 (inner apostrophes doubled). */
export function quoteSheet(sheet: string): string {
  return `'${sheet.replace(/'/g, "''")}'`;
}

/** A1 range of one whole row, e.g. 'Deals'!A5:BA5 (rowNumber is 1-based). */
export function rowRange(sheet: string, rowNumber: number, columnCount: number): string {
  return `${quoteSheet(sheet)}!A${rowNumber}:${columnLetter(Math.max(0, columnCount - 1))}${rowNumber}`;
}

/** The whole used area of a sheet (header + data). */
export function sheetRange(sheet: string): string {
  return quoteSheet(sheet);
}

/**
 * Body of spreadsheets.create for a new, empty database: one tab per table, header row filled
 * and frozen. Used by google/spreadsheet.ts createWorkbook.
 * Not live-tested: no Google credentials in this build.
 */
export function newSpreadsheetBody(): unknown {
  return {
    properties: { title: SPREADSHEET_TITLE, locale: 'fr_FR', timeZone: 'Africa/Abidjan' },
    sheets: worksheetDefs().map((def, i) => ({
      properties: { sheetId: i + 1, title: def.sheet, index: i, gridProperties: { frozenRowCount: 1, columnCount: Math.max(def.columns.length, 1) } },
      data: [{ startRow: 0, startColumn: 0, rowData: [{ values: def.columns.map((c) => ({ userEnteredValue: { stringValue: c.name }, userEnteredFormat: { textFormat: { bold: true } } })) }] }],
    })),
  };
}

/**
 * spreadsheets.batchUpdate requests that protect each header row, so column names cannot be
 * renamed by accident. `sheetIds` maps sheet titles to their numeric ids.
 *
 * Default: a hard protection that only `editors` may bypass. `warningOnly: true`: everyone may
 * still edit, after confirming a warning (ProtectedRange.warningOnly); no editor list is sent,
 * because "Editors are not supported with warning_only protection". The workbook created by the
 * browser (google/spreadsheet.ts) uses the warning form, so its owner is never locked out.
 */
export function headerProtectionRequests(sheetIds: Record<string, number>, editors: string[] = [], opts: { warningOnly?: boolean } = {}): unknown[] {
  const warningOnly = opts.warningOnly === true;
  return worksheetDefs()
    .filter((def) => sheetIds[def.sheet] !== undefined)
    .map((def) => ({
      addProtectedRange: {
        protectedRange: {
          range: { sheetId: sheetIds[def.sheet], startRowIndex: 0, endRowIndex: 1 },
          description: 'TradeDesk column names — do not rename or move',
          warningOnly,
          ...(warningOnly ? {} : { editors: editors.length ? { users: editors } : undefined }),
        },
      },
    }));
}
