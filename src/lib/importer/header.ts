/**
 * Finds the header row of a sheet: the first row made mostly of non-empty text cells, skipping
 * title rows ("SUIVI DES CONTRATS 2026", a lone cell over merged columns), blank lines and
 * sub-titles. Rows whose cells are recognised TradeDesk headings are preferred.
 */
import { normalizeHeader, scoreHeader } from './mapping';
import type { Cell, HeaderDetection } from './types';
import { cellText } from './values';

const MAX_SCAN = 30;

function isTextCell(c: Cell): boolean {
  if (typeof c !== 'string') return false;
  const s = c.trim();
  if (!s) return false;
  if (/^[-+]?[\d\s .,]+%?$/.test(s)) return false; // a number
  if (/^\d{4}-\d{2}-\d{2}/.test(s) || /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(s)) return false; // a date
  return /[A-Za-zÀ-ÿ]/.test(s);
}

export function detectHeaderRow(rows: Cell[][]): HeaderDetection {
  const scan = rows.slice(0, MAX_SCAN);
  const filled = (r: Cell[]) => r.filter((c) => c !== null).length;
  const width = Math.max(0, ...rows.slice(0, 100).map(filled));
  type Stat = { i: number; nonEmpty: number; text: number; known: number };
  const stats: Stat[] = scan.map((r, i) => ({
    i,
    nonEmpty: filled(r),
    text: r.filter(isTextCell).length,
    known: r.filter((c) => isTextCell(c) && scoreHeader(normalizeHeader(String(c)).base) !== null).length,
  }));
  const candidates = stats.filter((s) => s.text >= 2 && s.text / Math.max(1, s.nonEmpty) >= 0.7 && s.text >= Math.max(2, Math.ceil(0.5 * width)));
  let chosen: Stat | undefined = candidates[0];
  if (chosen) {
    const better = candidates.find((s) => s.known >= chosen!.known + 2);
    if (better) chosen = better;
  }
  let confidence: HeaderDetection['confidence'];
  let reason: string;
  if (chosen) {
    confidence = chosen.known >= 3 ? 'high' : 'medium';
    reason = chosen.known >= 3 ? `Row ${chosen.i + 1} holds ${chosen.known} recognised headings.` : `Row ${chosen.i + 1} is the first row made mostly of text.`;
  } else {
    chosen = [...stats].sort((a, b) => b.text - a.text || a.i - b.i)[0] ?? { i: 0, nonEmpty: 0, text: 0, known: 0 };
    confidence = 'low';
    reason = `No clear header row: row ${chosen.i + 1} was taken. Choose the header row if this is wrong.`;
  }
  const headerRow = rows[chosen.i] ?? [];
  const totalWidth = Math.max(headerRow.length, ...rows.map((r) => r.length), 0);
  const headers = Array.from({ length: totalWidth }, (_, k) => cellText(headerRow[k] ?? null) ?? '');
  const skippedTitleRows = stats.filter((s) => s.i < chosen!.i && s.nonEmpty > 0).map((s) => s.i);
  return { index: chosen.i, headers, confidence, reason, skippedTitleRows };
}
