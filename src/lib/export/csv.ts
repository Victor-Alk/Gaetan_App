/**
 * CSV writer (RFC 4180): comma separator, CRLF line ends, fields quoted when they contain a comma,
 * a double quote, CR or LF, with inner quotes doubled. UTF-8 with a byte-order mark so Excel reads
 * accents correctly.
 *
 * Formula injection: text beginning with = + - @ tab or CR is prefixed with a single quote, so a
 * spreadsheet never runs it as a formula (OWASP "CSV injection"). Numbers are written as numbers.
 */
import type { CellValue } from '../sheets/codec';

export const UTF8_BOM = '﻿';

const FORMULA_START = /^[=+\-@\t\r]/;

export function neutraliseFormula(s: string): string {
  return FORMULA_START.test(s) ? `'${s}` : s;
}

export function csvField(v: CellValue | undefined): string {
  if (v === null || v === undefined) return '';
  let s: string;
  if (typeof v === 'boolean') s = v ? 'TRUE' : 'FALSE';
  else if (typeof v === 'number') s = Number.isFinite(v) ? String(v) : '';
  else s = neutraliseFormula(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: CellValue[][], opts: { bom?: boolean } = {}): string {
  const lines = [headers.map(csvField).join(','), ...rows.map((r) => r.map(csvField).join(','))];
  return (opts.bom === false ? '' : UTF8_BOM) + lines.join('\r\n') + '\r\n';
}
