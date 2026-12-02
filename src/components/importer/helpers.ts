/**
 * Small pure helpers for the import screens: how a cell is shown, sample values of a column,
 * field groups for the column picker, and the steps of the sequence.
 */
import type { Label } from '@/lib/domain/enums';
import { fmtDate, fmtNumber } from '@/lib/format';
import { IMPORT_FIELDS, type Cell, type ImportFieldDef, type ImportFieldGroup, type ImportPlan, type MappingTarget, type PlannedRow } from '@/lib/importer';

export type StepKey = 1 | 2 | 3 | 4 | 5 | 6;

export const STEPS: { key: StepKey; label: Label }[] = [
  { key: 1, label: { en: 'File', fr: 'Fichier' } },
  { key: 2, label: { en: 'Sheet and headings', fr: 'Feuille et en-têtes' } },
  { key: 3, label: { en: 'Columns', fr: 'Colonnes' } },
  { key: 4, label: { en: 'Options', fr: 'Options' } },
  { key: 5, label: { en: 'Preview', fr: 'Aperçu' } },
  { key: 6, label: { en: 'Result', fr: 'Résultat' } },
];

export const GROUP_LABELS: Record<ImportFieldGroup, Label> = {
  deal: { en: 'Deal', fr: 'Affaire' },
  parties: { en: 'Counterparties', fr: 'Contreparties' },
  product: { en: 'Product and quantity', fr: 'Produit et quantité' },
  prices: { en: 'Prices and amounts', fr: 'Prix et montants' },
  delivery: { en: 'Delivery', fr: 'Livraison' },
  references: { en: 'References', fr: 'Références' },
  logistics: { en: 'Shipping', fr: 'Transport' },
  payment: { en: 'Payment', fr: 'Paiement' },
  other: { en: 'Other', fr: 'Autres' },
};

/** IMPORT_FIELDS grouped in their catalogue order, for the column picker. */
export function fieldGroups(): { group: ImportFieldGroup; fields: ImportFieldDef[] }[] {
  const out: { group: ImportFieldGroup; fields: ImportFieldDef[] }[] = [];
  for (const f of IMPORT_FIELDS) {
    const g = out.find((x) => x.group === f.group);
    if (g) g.fields.push(f);
    else out.push({ group: f.group, fields: [f] });
  }
  return out;
}

/** A cell as the trader wrote it, made readable (ISO dates shown as dates, numbers localised). */
export function cellDisplay(c: Cell | undefined, lang: 'en' | 'fr'): string {
  if (c === null || c === undefined) return '';
  if (typeof c === 'number') return fmtNumber(c, lang, 4);
  if (/^\d{4}-\d{2}-\d{2}$/.test(c)) return fmtDate(c, lang, { withYear: true });
  return c;
}

/** Up to `n` different non-empty values of a column, below the header row. */
export function sampleValues(rows: Cell[][], headerRow: number, column: number, n = 3): Cell[] {
  const out: Cell[] = [];
  const seen = new Set<string>();
  for (let i = headerRow + 1; i < rows.length && out.length < n; i++) {
    const c = rows[i]?.[column] ?? null;
    if (c === null) continue;
    const k = String(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/** Rows holding at least one value. */
export function filledRows(rows: Cell[][]): number {
  return rows.filter((r) => r.some((c) => c !== null)).length;
}

/** For each column, the earlier column already giving the same single-valued field (or null). */
export function takenBy(mapping: { column: number; target: MappingTarget; header: string }[]): Map<number, string> {
  const first = new Map<MappingTarget, { column: number; header: string }>();
  const out = new Map<number, string>();
  const multiple = new Set(IMPORT_FIELDS.filter((f) => f.multiple).map((f) => f.key));
  for (const m of [...mapping].sort((a, b) => a.column - b.column)) {
    if (m.target === 'ignore' || multiple.has(m.target)) continue;
    const prev = first.get(m.target);
    if (prev) out.set(m.column, prev.header || `${prev.column + 1}`);
    else first.set(m.target, { column: m.column, header: m.header });
  }
  return out;
}

/** "A1", "B1"… style letter of a 0-based column index, as in Excel. */
export function columnLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** First date cell that could be read two ways, from a plan made without a chosen date order. */
export function ambiguousDateExample(plan: ImportPlan): string | null {
  for (const r of plan.rows) {
    for (const f of Object.values(r.fields)) {
      if (f?.note && /day and month order cannot be determined/.test(f.note) && typeof f.raw === 'string') return f.raw;
    }
  }
  return null;
}

/** The two readings of "04/03/2026": day/month first, month/day first (ISO), when both are valid. */
export function readingsOf(raw: string): { dmy: string | null; mdy: string | null } {
  const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(raw.trim());
  if (!m) return { dmy: null, mdy: null };
  const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const iso = (d: number, mo: number) => {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  };
  return { dmy: iso(a, b), mdy: iso(b, a) };
}

/** Text of a mapped cell of a planned row (as written in the sheet). */
export function rowText(row: PlannedRow, key: keyof PlannedRow['fields']): string | null {
  const f = row.fields[key];
  if (!f || f.raw === null) return null;
  return typeof f.raw === 'number' ? String(f.raw) : f.raw;
}
