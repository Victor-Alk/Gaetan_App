/**
 * Reads the warehouse keeper's stock report pasted as text or loaded from a CSV file: one line per
 * lot, "reference; net kg; date". Separators: tab, semicolon or comma. Weights may be written the
 * French way ("50 010,5") or the English way ("50,010.5"); dates YYYY-MM-DD or DD/MM/YYYY. A line
 * without a date takes `defaultDate` (the report date the trader chose). Nothing is guessed: a line
 * that cannot be read keeps its raw value and is reported as invalid by reconcileKeeperReport.
 */
import { isISODate } from '@/lib/dates';
import type { KeeperReportRow } from '@/lib/engine/stock';

export type ParsedReport = {
  rows: KeeperReportRow[];
  /** Original text of each row, for display. */
  raw: Map<KeeperReportRow, string>;
  headerSkipped: boolean;
};

const SPACES = /[\s  ]/g;

export function parseWeight(input: string | undefined): number {
  if (!input) return Number.NaN;
  let s = input.replace(SPACES, '').replace(/kgs?$/i, '');
  if (!s) return Number.NaN;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

export function parseReportDate(input: string | undefined): string | null {
  const s = (input ?? '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return isISODate(iso) ? iso : s;
  }
  return s;
}

function unquote(s: string): string {
  const v = s.trim();
  return v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).trim() : v;
}

export function parseKeeperReport(text: string, defaultDate: string | null): ParsedReport {
  const rows: KeeperReportRow[] = [];
  const raw = new Map<KeeperReportRow, string>();
  let headerSkipped = false;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  lines.forEach((line, i) => {
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    let parts = line.split(sep).map(unquote);
    // "LOT-2026-001, 50010,5, 2026-12-01": a comma separator with a French decimal comma.
    if (sep === ',' && parts.length === 4 && /^\d[\d\s]*$/.test(parts[1]) && /^\d{1,3}$/.test(parts[2])) parts = [parts[0], `${parts[1]},${parts[2]}`, parts[3]];
    const weight = parseWeight(parts[1]);
    if (i === 0 && Number.isNaN(weight) && /[a-z]/i.test(parts[1] ?? '')) {
      headerSkipped = true;
      return;
    }
    const date = parseReportDate(parts[2]) ?? defaultDate ?? '';
    const row: KeeperReportRow = { lot_reference: parts[0] ?? '', net_weight_kg: weight, report_date: date };
    rows.push(row);
    raw.set(row, line);
  });
  return { rows, raw, headerSkipped };
}
