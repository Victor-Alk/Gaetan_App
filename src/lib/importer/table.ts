/**
 * readTable: turns the bytes of an .xlsx or .csv/.tsv/.txt file into sheets of cells.
 * The bytes are only read, never modified.
 */
import { readCsv } from './csv';
import { ImportError, type Cell, type ImportTable } from './types';
import { readXlsx } from './xlsx';

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

function startsWith(bytes: Uint8Array, ...sig: number[]): boolean {
  return sig.every((b, i) => bytes[i] === b);
}

/** Pads every row to the same width (the last column holding a value) and drops trailing empty rows. */
function squareUp(rows: Cell[][]): Cell[][] {
  let width = 0;
  for (const r of rows) {
    for (let i = r.length - 1; i >= 0; i--) {
      if (r[i] !== null && r[i] !== undefined) {
        width = Math.max(width, i + 1);
        break;
      }
    }
  }
  const out = rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
  while (out.length && out[out.length - 1].every((c) => c === null)) out.pop();
  return out;
}

export function readTable(bytes: Uint8Array, filename: string): ImportTable {
  if (bytes.length === 0) throw new ImportError(`“${filename}” is empty.`, 'empty');
  if (bytes.length > MAX_IMPORT_BYTES) throw new ImportError(`“${filename}” is ${(bytes.length / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`, 'too_large');
  const ext = filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    throw new ImportError(`“${filename}” is an old Excel file (.xls). Open it in Excel and save it as .xlsx or CSV, then import it again.`, 'unsupported');
  }
  if (startsWith(bytes, 0x50, 0x4b)) {
    if (ext === 'ods' || ext === 'numbers') throw new ImportError(`“${filename}” is not an Excel file. Export it as .xlsx or CSV, then import it again.`, 'unsupported');
    const { sheets, date1904, warnings } = readXlsx(bytes);
    const squared = sheets.map((s) => ({ ...s, rows: squareUp(s.rows) }));
    if (!squared.some((s) => s.rows.length)) throw new ImportError(`“${filename}” has no data.`, 'empty');
    return { filename, format: 'xlsx', sheets: squared, date1904, delimiter: null, encoding: null, warnings };
  }
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) throw new ImportError(`“${filename}” is a PDF, not a spreadsheet. Add it from the inbox instead.`, 'unsupported');
  if (ext && !['csv', 'tsv', 'txt', 'tab'].includes(ext)) {
    throw new ImportError(`“${filename}” has a format the importer does not read. Accepted: .xlsx, .csv, .tsv.`, 'unsupported');
  }
  const { rows, delimiter, encoding, warnings } = readCsv(bytes);
  const squared = squareUp(rows);
  if (!squared.length) throw new ImportError(`“${filename}” has no data.`, 'empty');
  const base = filename.replace(/\.[^.]+$/, '') || 'Sheet1';
  return { filename, format: 'csv', sheets: [{ name: base, rows: squared, merges: [], hidden: false }], date1904: false, delimiter, encoding, warnings };
}

/** Index of the first visible sheet that holds at least two non-empty rows (else the first sheet with data). */
export function pickSheet(table: ImportTable): number {
  const filled = (rows: Cell[][]) => rows.filter((r) => r.some((c) => c !== null)).length;
  const i = table.sheets.findIndex((s) => !s.hidden && filled(s.rows) >= 2);
  if (i >= 0) return i;
  const j = table.sheets.findIndex((s) => filled(s.rows) > 0);
  return j >= 0 ? j : 0;
}
