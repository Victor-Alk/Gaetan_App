/**
 * Deterministic parsing of commercial identifiers from text. No AI involved.
 * Anything ambiguous is reported as ambiguous rather than guessed.
 */
import { INCOTERMS } from '../domain/enums';

// ---------------------------------------------------------------------------
// Container numbers (ISO 6346)
// ---------------------------------------------------------------------------

const ISO6346_LETTERS: Record<string, number> = (() => {
  const values: Record<string, number> = {};
  let v = 10;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++; // 11, 22, 33 are skipped
    values[ch] = v;
    v++;
  }
  return values;
})();

/** Check digit for the first 10 characters of a container number (owner code + category + serial). */
export function containerCheckDigit(first10: string): number | null {
  const s = first10.toUpperCase();
  if (!/^[A-Z]{3}[UJZR][0-9]{6}$/.test(s)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    const value = /[A-Z]/.test(ch) ? ISO6346_LETTERS[ch] : Number(ch);
    sum += value * 2 ** i;
  }
  return (sum % 11) % 10;
}

export function normaliseContainerNumber(raw: string): string {
  return raw.toUpperCase().replace(/[\s\-./]/g, '');
}

export function isValidContainerNumber(raw: string): boolean {
  const s = normaliseContainerNumber(raw);
  if (!/^[A-Z]{3}[UJZR][0-9]{7}$/.test(s)) return false;
  return containerCheckDigit(s.slice(0, 10)) === Number(s[10]);
}

export type FoundContainer = { value: string; valid: boolean; excerpt: string };

export function findContainerNumbers(text: string): FoundContainer[] {
  const re = /\b([A-Z]{3}[UJZR])[\s-]?(\d{6})[\s-]?(\d)\b/g;
  const out = new Map<string, FoundContainer>();
  for (const m of text.matchAll(re)) {
    const value = `${m[1]}${m[2]}${m[3]}`;
    if (!out.has(value)) out.set(value, { value, valid: isValidContainerNumber(value), excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// IMO and MMSI numbers
// ---------------------------------------------------------------------------

/** IMO ship numbers: 7 digits, the last is a check digit (weights 7..2 on the first six). */
export function isValidImo(raw: string): boolean {
  const s = raw.replace(/^IMO\s*/i, '').trim();
  if (!/^\d{7}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 6; i++) sum += Number(s[i]) * (7 - i);
  return sum % 10 === Number(s[6]);
}

/** MMSI: 9 digits. Only the format can be checked offline. */
export function isPlausibleMmsi(raw: string): boolean {
  return /^\d{9}$/.test(raw.trim());
}

export function findImoNumbers(text: string): { value: string; valid: boolean; excerpt: string }[] {
  const out: { value: string; valid: boolean; excerpt: string }[] = [];
  for (const m of text.matchAll(/\bIMO[\s:#.No]*?(\d{7})\b/gi)) {
    if (!out.some((o) => o.value === m[1])) out.push({ value: m[1], valid: isValidImo(m[1]), excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Labelled references (contract, booking, B/L, invoice)
// ---------------------------------------------------------------------------

export type LabelledRef = { kind: 'contract' | 'booking' | 'bill_of_lading' | 'invoice' | 'deal'; value: string; excerpt: string };

const REF_TOKEN = String.raw`([A-Z0-9][A-Z0-9\-/.]{3,30}[A-Z0-9])`;
const SEP = String.raw`\s*(?:No\.?|N[°o]\.?|Nr\.?|Number|Numéro|Ref\.?|Reference|Référence|#)?\s*[:.]?\s*`;

const LABELS: { kind: LabelledRef['kind']; re: RegExp }[] = [
  { kind: 'contract', re: new RegExp(String.raw`\b(?:sales\s+contract|purchase\s+contract|contract|contrat(?:\s+de\s+vente|\s+d'achat)?)` + SEP + REF_TOKEN, 'gi') },
  { kind: 'booking', re: new RegExp(String.raw`\b(?:booking(?:\s+confirmation)?|réservation|reservation)` + SEP + REF_TOKEN, 'gi') },
  { kind: 'bill_of_lading', re: new RegExp(String.raw`\b(?:B\/L|BL|bill\s+of\s+lading|connaissement)` + SEP + REF_TOKEN, 'gi') },
  { kind: 'invoice', re: new RegExp(String.raw`\b(?:commercial\s+invoice|proforma\s+invoice|invoice|facture(?:\s+commerciale)?)` + SEP + REF_TOKEN, 'gi') },
];

const NOT_A_REFERENCE = new Set(['DATE', 'NUMBER', 'NO', 'REF', 'REFERENCE', 'DRAFT', 'FINAL', 'COPY', 'ORIGINAL', 'CONFIRMATION', 'REQUEST', 'DETAILS', 'TERMS']);

export function findLabelledReferences(text: string, dealPrefixes: string[] = ['TD', 'DEMO']): LabelledRef[] {
  const out: LabelledRef[] = [];
  const push = (r: LabelledRef) => {
    if (!out.some((o) => o.kind === r.kind && o.value === r.value)) out.push(r);
  };
  for (const { kind, re } of LABELS) {
    for (const m of text.matchAll(re)) {
      const value = m[1].toUpperCase();
      if (NOT_A_REFERENCE.has(value) || !/\d/.test(value)) continue;
      push({ kind, value: m[1], excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
    }
  }
  const prefixes = dealPrefixes.map((p) => p.replace(/[^A-Z]/gi, '')).filter(Boolean).join('|');
  if (prefixes) {
    for (const m of text.matchAll(new RegExp(String.raw`\b((?:${prefixes})-\d{4}-\d{4})\b`, 'gi'))) {
      push({ kind: 'deal', value: m[1].toUpperCase(), excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
    }
  }
  return out;
}

/** Finds known references (from the database) verbatim in the text, case-insensitive. */
export function findKnownValues(text: string, known: string[]): { value: string; excerpt: string }[] {
  const upper = text.toUpperCase();
  const compact = upper.replace(/\s+/g, '');
  const out: { value: string; excerpt: string }[] = [];
  for (const k of known) {
    if (!k || k.trim().length < 4) continue;
    const needle = k.toUpperCase();
    const i = upper.indexOf(needle);
    if (i >= 0) {
      out.push({ value: k, excerpt: excerptAround(text, i, needle.length) });
    } else if (compact.includes(needle.replace(/\s+/g, '')) && needle.replace(/\s+/g, '').length >= 8) {
      out.push({ value: k, excerpt: k });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, janvier: 1, janv: 1,
  feb: 2, february: 2, fevrier: 2, février: 2, fev: 2, fév: 2,
  mar: 3, march: 3, mars: 3,
  apr: 4, april: 4, avril: 4, avr: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, juin: 6,
  jul: 7, july: 7, juillet: 7, juil: 7,
  aug: 8, august: 8, aout: 8, août: 8,
  sep: 9, sept: 9, september: 9, septembre: 9,
  oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11,
  dec: 12, december: 12, decembre: 12, décembre: 12,
};

export type FoundDate = { iso: string | null; raw: string; ambiguous: boolean; note: string | null; excerpt: string };

function validYmd(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? iso : null;
}

/**
 * Finds dates. Day/month order is only accepted when it cannot be misread:
 * ISO dates, dates with a month name, and numeric dates whose day is above 12.
 * "03/04/2026" is returned as ambiguous with iso = null.
 */
export function findDates(text: string): FoundDate[] {
  const out: FoundDate[] = [];
  const seen = new Set<string>();
  const add = (f: FoundDate, index: number, len: number) => {
    const key = `${f.raw}@${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...f, excerpt: excerptAround(text, index, len) });
  };
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const iso = validYmd(+m[1], +m[2], +m[3]);
    if (iso) add({ iso, raw: m[0], ambiguous: false, note: null, excerpt: '' }, m.index ?? 0, m[0].length);
  }
  const monthNames = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  for (const m of text.matchAll(new RegExp(String.raw`\b(\d{1,2})(?:er|st|nd|rd|th)?[\s\-./]+(${monthNames})\.?[\s\-./,]+(\d{4})\b`, 'gi'))) {
    const iso = validYmd(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
    if (iso) add({ iso, raw: m[0], ambiguous: false, note: null, excerpt: '' }, m.index ?? 0, m[0].length);
  }
  for (const m of text.matchAll(new RegExp(String.raw`\b(${monthNames})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, 'gi'))) {
    const iso = validYmd(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    if (iso) add({ iso, raw: m[0], ambiguous: false, note: null, excerpt: '' }, m.index ?? 0, m[0].length);
  }
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g)) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    if (a > 12 && b <= 12) {
      const iso = validYmd(y, b, a);
      if (iso) add({ iso, raw: m[0], ambiguous: false, note: 'read as day/month/year (day above 12)', excerpt: '' }, m.index ?? 0, m[0].length);
    } else if (b > 12 && a <= 12) {
      const iso = validYmd(y, a, b);
      if (iso) add({ iso, raw: m[0], ambiguous: false, note: 'read as month/day/year (day above 12)', excerpt: '' }, m.index ?? 0, m[0].length);
    } else if (a === b) {
      const iso = validYmd(y, a, b);
      if (iso) add({ iso, raw: m[0], ambiguous: false, note: null, excerpt: '' }, m.index ?? 0, m[0].length);
    } else {
      add({ iso: null, raw: m[0], ambiguous: true, note: 'day and month order cannot be determined', excerpt: '' }, m.index ?? 0, m[0].length);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Quantities, prices, currencies, Incoterms
// ---------------------------------------------------------------------------

export type FoundQuantity = { value: number; unit: 'MT' | 'kg' | 'bags' | 'cartons' | 'containers' | 'lb'; raw: string; excerpt: string };

/**
 * Parses "1,234.56", "1 234,56", "1.234,56" and "1234". A single comma group such as "1,500" is
 * read as thousands (1500), the convention of English trade documents; "1.500" is likewise 1500.
 * Spreadsheet imports apply a stricter rule that also looks at the file's decimal separator
 * (see src/lib/importer/values.ts). Returns null if the format is unclear.
 */
export function parseNumber(raw: string): number | null {
  const s = raw.replace(/[\s  ]/g, '');
  if (/^\d+$/.test(s)) return Number(s);
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^\d+\.\d+$/.test(s)) return Number(s);
  if (/^\d+,\d{1,2}$/.test(s)) return Number(s.replace(',', '.'));
  if (/^\d+,\d{3}$/.test(s)) return null; // "1,500" could be 1500 or 1.5
  return null;
}

const NUMBER = String.raw`(\d{1,3}(?:[,.\s  ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;

const UNIT_PATTERNS: { unit: FoundQuantity['unit']; re: string }[] = [
  { unit: 'MT', re: String.raw`(?:MT|M\/T|metric\s+tons?|metric\s+tonnes?|tonnes?|tons?|TM)` },
  { unit: 'kg', re: String.raw`(?:kgs?|kilos?|kilogrammes?|kilograms?)` },
  { unit: 'lb', re: String.raw`(?:lbs?|pounds?)` },
  { unit: 'bags', re: String.raw`(?:bags|sacs|jute\s+bags)` },
  { unit: 'cartons', re: String.raw`(?:cartons|ctns)` },
  { unit: 'containers', re: String.raw`(?:x\s*)?(?:containers|conteneurs|FCL|x\s*40'?\s*(?:HC|GP|DV)?|x\s*20'?\s*(?:GP|DV)?)` },
];

export function findQuantities(text: string): FoundQuantity[] {
  const out: FoundQuantity[] = [];
  for (const { unit, re } of UNIT_PATTERNS) {
    for (const m of text.matchAll(new RegExp(NUMBER + String.raw`\s*` + re + String.raw`\b`, 'gi'))) {
      const value = parseNumber(m[1]);
      if (value === null) continue;
      if (!out.some((o) => o.unit === unit && o.value === value)) out.push({ value, unit, raw: m[0].trim(), excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
    }
  }
  return out;
}

const CURRENCY_SYMBOLS: Record<string, string> = { $: 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP' };
const CURRENCY_CODES = ['USD', 'EUR', 'XOF', 'FCFA', 'GBP', 'CNY', 'RMB', 'INR', 'VND', 'AED', 'CHF', 'JPY'];

export type FoundAmount = { amount: number; currency: string; perUnit: string | null; raw: string; excerpt: string };

export function findAmounts(text: string): FoundAmount[] {
  const out: FoundAmount[] = [];
  const codes = CURRENCY_CODES.join('|');
  const per = String.raw`(?:\s*(?:\/|per|par)\s*(MT|ton|tonne|kg|lb))?`;
  const patterns = [
    new RegExp(String.raw`\b(${codes})\s*` + NUMBER + per, 'gi'),
    new RegExp(NUMBER + String.raw`\s*(${codes})\b` + per, 'gi'),
    new RegExp(String.raw`(US\$|\$|€|£)\s*` + NUMBER + per, 'g'),
  ];
  patterns.forEach((re, idx) => {
    for (const m of text.matchAll(re)) {
      const [cur, numRaw] = idx === 1 ? [m[2], m[1]] : [m[1], m[2]];
      const amount = parseNumber(numRaw);
      if (amount === null) continue;
      let currency = CURRENCY_SYMBOLS[cur] ?? cur.toUpperCase();
      if (currency === 'FCFA') currency = 'XOF';
      if (currency === 'RMB') currency = 'CNY';
      const perUnit = m[3] ? (m[3].toLowerCase().startsWith('t') || m[3].toUpperCase() === 'MT' ? 'MT' : m[3].toLowerCase()) : null;
      if (!out.some((o) => o.amount === amount && o.currency === currency && o.perUnit === perUnit)) {
        out.push({ amount, currency, perUnit, raw: m[0].trim(), excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
      }
    }
  });
  return out;
}

export function findIncoterms(text: string): { incoterm: string; place: string | null; excerpt: string }[] {
  const out: { incoterm: string; place: string | null; excerpt: string }[] = [];
  const re = new RegExp(String.raw`\b(${INCOTERMS.join('|')})\b(?:\s+(?:Incoterms?\s*2020\s*)?([A-Z][A-Za-zÀ-ÿ'\- ]{2,40}?))?(?=[,.;\n)]|\s+(?:Incoterms|port|$))`, 'g');
  for (const m of text.matchAll(re)) {
    const place = m[2]?.trim() || null;
    if (!out.some((o) => o.incoterm === m[1] && o.place === place)) out.push({ incoterm: m[1], place, excerpt: excerptAround(text, m.index ?? 0, m[0].length) });
  }
  return out;
}

export function excerptAround(text: string, index: number, length: number, pad = 60): string {
  const start = Math.max(0, index - pad);
  const end = Math.min(text.length, index + length + pad);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}
