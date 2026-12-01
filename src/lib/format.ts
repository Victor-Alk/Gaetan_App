/**
 * Display formatting. Amounts always carry their currency; figures in different currencies are
 * never added together here (see engine/finance.ts for explicit conversion).
 */
import { formatDate, relativeDays } from './dates';

export type Lang = 'en' | 'fr';

const loc = (lang: Lang) => (lang === 'fr' ? 'fr-FR' : 'en-GB');

export function fmtNumber(n: number | null | undefined, lang: Lang, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return new Intl.NumberFormat(loc(lang), { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

export function fmtMoney(n: number | null | undefined, currency: string | null | undefined, lang: Lang, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const cur = currency || '';
  const abs = Math.abs(n);
  if (opts.compact && abs >= 10_000) {
    const v = new Intl.NumberFormat(loc(lang), { notation: 'compact', maximumFractionDigits: 1 }).format(n);
    return `${cur} ${v}`.trim();
  }
  const digits = cur === 'XOF' ? 0 : 2;
  const v = new Intl.NumberFormat(loc(lang), { minimumFractionDigits: Number.isInteger(n) ? 0 : digits, maximumFractionDigits: digits }).format(n);
  return `${cur} ${v}`.trim();
}

export function fmtQty(n: number | null | undefined, unit: string | null | undefined, lang: Lang): string {
  if (n === null || n === undefined) return '—';
  return `${fmtNumber(n, lang, 3)} ${unit ?? ''}`.trim();
}

export function fmtDate(iso: string | null | undefined, lang: Lang, opts?: { withYear?: boolean }): string {
  if (!iso) return '—';
  return formatDate(iso.slice(0, 10), lang, opts);
}

export function fmtDateTime(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(loc(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(d) + ' GMT';
}

export function fmtRelative(iso: string | null | undefined, today: string, lang: Lang): string {
  return relativeDays(iso, today, lang);
}

export function fmtBytes(n: number | null | undefined): string {
  if (!n) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Sums amounts per currency, never across currencies. */
export function sumByCurrency(items: { amount: number | null | undefined; currency: string | null | undefined }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of items) {
    if (i.amount === null || i.amount === undefined) continue;
    const c = i.currency || '?';
    m.set(c, (m.get(c) ?? 0) + i.amount);
  }
  return m;
}

export function fmtCurrencyMap(m: Map<string, number>, lang: Lang, compact = false): string {
  if (!m.size) return '—';
  return [...m.entries()].map(([c, v]) => fmtMoney(v, c, lang, { compact })).join(' · ');
}
