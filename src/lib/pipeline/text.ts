/**
 * Small text helpers shared by the deterministic extractors.
 */
import { findDates } from '../engine/identifiers';
import type { Line } from './types';

export function toLines(pages: string[]): Line[] {
  const out: Line[] = [];
  pages.forEach((p, pi) => {
    for (const raw of p.split(/\r?\n/)) {
      const text = raw.replace(/[\t ]+/g, ' ').replace(/\s+$/g, '');
      if (!text.trim()) continue;
      out.push({ text: text.trim(), page: pi + 1, index: out.length });
    }
  });
  return out;
}

/** Lower case, no accents, single spaces: used to compare names. */
export function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when `needle` appears in `hay` as whole words (both already normalised). */
export function containsWords(hay: string, needle: string): boolean {
  if (!needle) return false;
  return ` ${hay} `.includes(` ${needle} `);
}

/**
 * Finds the value written after one of the labels ("Label: value"). The label must start the
 * line, or follow a separator. Returns the first match.
 */
export function labelValue(lines: Line[], labels: string[], opts: { from?: number; anywhere?: boolean } = {}): { value: string; line: Line } | null {
  const alt = labels.join('|');
  const start = new RegExp(String.raw`^\s*(?:[-*•\d.)]+\s*)?(?:${alt})\s*(?:\([^)]{0,30}\))?\s*[:：]\s*(.+?)\s*$`, 'i');
  const inner = new RegExp(String.raw`(?:^|[;|,]\s+|\s{2,})(?:${alt})\s*[:：]\s*(.+?)\s*$`, 'i');
  for (const line of lines.slice(opts.from ?? 0)) {
    const m = start.exec(line.text) ?? (opts.anywhere ? inner.exec(line.text) : null);
    if (m && m[1].trim()) return { value: m[1].trim(), line };
  }
  return null;
}

export function allLabelValues(lines: Line[], labels: string[]): { value: string; line: Line }[] {
  const alt = labels.join('|');
  const re = new RegExp(String.raw`^\s*(?:[-*•\d.)]+\s*)?(?:${alt})\s*(?:\([^)]{0,30}\))?\s*[:：]\s*(.+?)\s*$`, 'i');
  const out: { value: string; line: Line }[] = [];
  for (const line of lines) {
    const m = re.exec(line.text);
    if (m && m[1].trim()) out.push({ value: m[1].trim(), line });
  }
  return out;
}

export type DateReading = { iso: string | null; ambiguous: boolean; approximate: boolean; raw: string; note: string | null };

const MONTH_ONLY = /\b(?:jan(?:uary|vier)?|feb(?:ruary)?|f[ée]v(?:rier)?|mar(?:ch|s)?|apr(?:il)?|avr(?:il)?|may|mai|june?|juin|july?|juil(?:let)?|aug(?:ust)?|ao[uû]t|sept?(?:ember|embre)?|oct(?:ober|obre)?|nov(?:ember|embre)?|dec(?:ember)?|d[ée]c(?:embre)?)\.?\s+(\d{4})\b/i;
const APPROX = /\b(?:about|approx(?:imately)?|around|circa|early|mid|late|end of|beginning of|first half|second half|environ|vers|d[ée]but|fin|mi-|courant)\b/i;

/** Reads one date from a value. Ambiguous day/month orders and month-only dates are never turned into exact dates. */
export function readDate(value: string): DateReading {
  const found = findDates(value);
  const exact = found.filter((f) => f.iso && !f.ambiguous);
  const ambiguous = found.filter((f) => f.ambiguous);
  if (exact.length && !APPROX.test(value)) return { iso: exact[0].iso, ambiguous: false, approximate: false, raw: exact[0].raw, note: exact[0].note };
  if (exact.length) return { iso: null, ambiguous: false, approximate: true, raw: value, note: 'approximate date' };
  if (ambiguous.length) return { iso: null, ambiguous: true, approximate: false, raw: ambiguous[0].raw, note: 'day and month order cannot be determined' };
  if (MONTH_ONLY.test(value)) return { iso: null, ambiguous: false, approximate: true, raw: value, note: 'month only' };
  return { iso: null, ambiguous: false, approximate: false, raw: value, note: null };
}

/** Every exact date in a value, in order of appearance. */
export function readDates(value: string): string[] {
  return findDates(value)
    .filter((f) => f.iso && !f.ambiguous)
    .map((f) => ({ iso: f.iso as string, pos: value.indexOf(f.raw) }))
    .sort((a, b) => a.pos - b.pos)
    .map((f) => f.iso);
}

/** Splits text into sentences (keeps line breaks as boundaries too). */
export function sentences(text: string): string[] {
  return text
    .split(/\r?\n+/)
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý0-9"'(])/))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function clip(s: string, n = 220): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

export function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
