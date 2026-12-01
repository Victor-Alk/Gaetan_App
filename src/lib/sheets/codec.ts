/**
 * Row ↔ cell conversion for the Google Sheets database (and the value rules shared by the
 * CSV/XLSX exports).
 *
 *  - lists are written as "a; b; c" (as a JSON array when an item itself contains ";"),
 *  - JSON fields as JSON text,
 *  - booleans as TRUE/FALSE,
 *  - numbers as numbers, dates as ISO text (YYYY-MM-DD),
 *  - empty cell = unknown (null), never zero.
 *
 * Formula injection: text that begins with = + - @ (or a tab / carriage return, or an apostrophe)
 * is written with a leading apostrophe, so neither Google Sheets nor a later CSV export can turn it
 * into a formula. Reading strips exactly one leading apostrophe, so the round trip is exact.
 */
import type { FieldKind } from '../domain/fields';
import type { TableName } from '../domain/schemas';
import { worksheetDef, type ColumnDef, type DateMode } from './schema';

export type CellValue = string | number | boolean | null;

const NEEDS_GUARD = /^[=+\-@\t\r']/;

/** Adds the leading apostrophe when the text could be read as a formula. */
export function guardText(s: string): string {
  return NEEDS_GUARD.test(s) ? `'${s}` : s;
}

/** Removes one leading apostrophe written by guardText. */
export function unguardText(s: string): string {
  return s.startsWith("'") ? s.slice(1) : s;
}

/**
 * The plain value of a field for a spreadsheet cell, without the formula guard.
 * Used by the XLSX writer, where text is stored as an inline string and can never become a formula.
 */
export function toCellValue(kind: FieldKind, value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  switch (kind.kind) {
    case 'list': {
      const items = Array.isArray(value) ? value.map((v) => String(v)) : [String(value)];
      if (!items.length) return null;
      // "a; b" when that reads back identically; otherwise (an item containing ";", empty or
      // padded items, a first item starting with "[") the list is written as a JSON array.
      const plain = items.every((x) => x !== '' && x === x.trim() && !x.includes(';')) && !items[0].startsWith('[');
      return plain ? items.join('; ') : JSON.stringify(items);
    }
    case 'json':
      return JSON.stringify(value);
    case 'boolean':
      return typeof value === 'boolean' ? value : null;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

/** The value written to Google Sheets (valueInputOption RAW): plain value + formula guard on text. */
export function encodeCell(kind: FieldKind, value: unknown): CellValue {
  const v = toCellValue(kind, value);
  return typeof v === 'string' ? guardText(v) : v;
}

export type Decoded = { ok: true; value: unknown } | { ok: false; error: string };

const SHEETS_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** Google Sheets / Excel serial date → ISO. Whole numbers give a date, fractions a date-time. */
export function serialToIso(serial: number, mode: Exclude<DateMode, null>): string {
  const ms = SHEETS_EPOCH_MS + Math.round(serial * DAY_MS);
  const iso = new Date(ms).toISOString();
  if (mode === 'day' || Number.isInteger(serial)) return iso.slice(0, 10);
  return iso;
}

function isEmpty(cell: CellValue | undefined): boolean {
  return cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');
}

function emptyValue(kind: FieldKind): unknown {
  if (kind.kind === 'list') return [];
  if (kind.kind === 'json') return kind.nullable ? null : [];
  if (kind.kind === 'boolean') return kind.nullable ? null : false;
  if (kind.kind === 'string' && !kind.nullable) return '';
  return null;
}

const TRUE_WORDS = new Set(['true', 'vrai', 'yes', 'oui', '1']);
const FALSE_WORDS = new Set(['false', 'faux', 'no', 'non', '0']);

/** Reads one cell into the value of a field. Errors are returned, never thrown or swallowed. */
export function decodeCell(col: Pick<ColumnDef, 'kind' | 'date'>, cell: CellValue | undefined): Decoded {
  const { kind, date } = col;
  if (isEmpty(cell)) return { ok: true, value: emptyValue(kind) };
  const raw = cell as string | number | boolean;
  switch (kind.kind) {
    case 'string':
    case 'enum': {
      if (typeof raw === 'number') {
        if (date) return { ok: true, value: serialToIso(raw, date) };
        return { ok: true, value: String(raw) };
      }
      if (typeof raw === 'boolean') return { ok: true, value: raw ? 'TRUE' : 'FALSE' };
      const s = unguardText(raw);
      if (date === 'day' && /^\d{4}-\d{2}-\d{2}T/.test(s)) return { ok: true, value: s.slice(0, 10) };
      return { ok: true, value: kind.kind === 'enum' ? s.trim() : s };
    }
    case 'number': {
      if (typeof raw === 'number') return Number.isFinite(raw) ? { ok: true, value: raw } : { ok: false, error: 'not a finite number' };
      if (typeof raw === 'boolean') return { ok: false, error: `expected a number, found ${raw ? 'TRUE' : 'FALSE'}` };
      const s = unguardText(raw).replace(/[\s  ]/g, '');
      if (/^-?\d+(\.\d+)?$/.test(s)) return { ok: true, value: Number(s) };
      if (/^-?\d+,\d+$/.test(s)) return { ok: true, value: Number(s.replace(',', '.')) };
      return { ok: false, error: `expected a number, found "${raw}"` };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      const s = String(raw).trim().toLowerCase();
      if (TRUE_WORDS.has(s)) return { ok: true, value: true };
      if (FALSE_WORDS.has(s)) return { ok: true, value: false };
      return { ok: false, error: `expected TRUE or FALSE, found "${raw}"` };
    }
    case 'list': {
      const s = typeof raw === 'string' ? unguardText(raw) : String(raw);
      if (s.trimStart().startsWith('[')) {
        try {
          const arr = JSON.parse(s);
          if (Array.isArray(arr) && arr.every((x) => typeof x === 'string')) return { ok: true, value: arr };
        } catch {
          /* not JSON: read as "a; b" below */
        }
      }
      return {
        ok: true,
        value: s
          .split(';')
          .map((x) => x.trim())
          .filter(Boolean),
      };
    }
    case 'json': {
      if (typeof raw !== 'string') return { ok: false, error: 'expected JSON text' };
      try {
        return { ok: true, value: JSON.parse(unguardText(raw)) };
      } catch {
        return { ok: false, error: 'invalid JSON text' };
      }
    }
  }
}

/** A record as a row of cells in worksheet column order (or in the order of `header`). */
export function rowToCells(table: TableName, row: Record<string, unknown>, header?: string[]): CellValue[] {
  const def = worksheetDef(table);
  const byName = new Map(def.columns.map((c) => [c.name, c]));
  const names = header ?? def.columns.map((c) => c.name);
  return names.map((name) => {
    const col = byName.get(name);
    return col ? encodeCell(col.kind, row[name]) : null;
  });
}

export type DecodedRow = {
  /** Values of the columns present in the sheet, keyed by column name. */
  values: Record<string, unknown>;
  /** Columns found in the sheet header. */
  present: Set<string>;
  errors: { column: string; message: string }[];
};

/** Reads one sheet row using the sheet's own header (columns are matched by name, not position). */
export function cellsToRow(table: TableName, header: string[], cells: CellValue[]): DecodedRow {
  const def = worksheetDef(table);
  const byName = new Map(def.columns.map((c) => [c.name, c]));
  const values: Record<string, unknown> = {};
  const present = new Set<string>();
  const errors: { column: string; message: string }[] = [];
  header.forEach((name, i) => {
    const col = byName.get(name);
    if (!col) return; // extra column added by the user: ignored, left untouched
    present.add(name);
    const d = decodeCell(col, cells[i]);
    if (d.ok) values[name] = d.value;
    else errors.push({ column: name, message: d.error });
  });
  return { values, present, errors };
}
