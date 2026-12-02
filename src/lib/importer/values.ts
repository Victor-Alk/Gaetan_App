/**
 * Readers for single spreadsheet cells: numbers (with currency, unit and tolerance written in the
 * cell), dates, Incoterms and container lists.
 *
 * Numbers go through parseNumber (engine/identifiers). Its one blind spot, a single group of three
 * digits after one separator ("1,500" or "1.500"), is treated as ambiguous unless the column (or
 * the sheet) shows which decimal separator the file uses — e.g. another cell reads "1 234,56".
 *
 * Dates are accepted only when they cannot be misread: ISO dates, Excel date cells, dates with a
 * month name, and numeric dates whose day is above 12. "04/03/2026" stays ambiguous (null and a
 * warning) unless the user explicitly says how the file writes dates (dayMonthOrder).
 */
import { INCOTERMS } from '../domain/enums';
import { findContainerNumbers, parseNumber } from '../engine/identifiers';
import { readDate } from '../pipeline/text';
import { currencyOf, unitOf, type QuantityUnit } from './matching';
import type { Cell } from './types';
import { excelSerialToIso } from './xlsx';

export type DecimalSeparator = ',' | '.';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export type NumberReading = {
  value: number | null;
  currency: string | null;
  unit: QuantityUnit | null;
  perUnit: QuantityUnit | null;
  tolerancePct: number | null;
  ambiguous: boolean;
  approximate: boolean;
  /** Why the value is null, or how it was read. */
  note: string | null;
};

const TOLERANCE = /(?:\+\s*\/\s*-|\+\s*-|±|plus\s+ou\s+moins|more\s+or\s+less|\bmolco\b)\s*(\d{1,2}(?:[.,]\d+)?)\s*%/i;
const PER_UNIT = /(?:\/|\bper\b|\bpar\b|\bla\b|\ble\b)\s*(m\/t|mts?|tm|t|tons?|tonnes?|kgs?|kilos?|lbs?|bags?|sacs?)\b\.?|\bPMT\b/i;
const UNIT = /(?:^|\s|\d)(m\/t|mts?|tm|t|tons?|tonnes?(?:\s+m[ée]triques?)?|metric\s+tons?|kgs?|kilos?|kilogrammes?|lbs?|pounds?|bags?|sacs?|cartons?|ctns?)\b\.?/i;
const CURRENCY = /(US\$|\$|€|£|\bF\.?\s?CFA\b|\bCFA\b|\bdollars?(?:\s+US)?\b|\beuros?\b|\b[A-Za-z]{3}\b)/i;
const APPROX = /\b(?:env\.?|environ|approx\.?|approximately|about|around|circa|ca\.)(?=\s|$)|~|≈/i;

const COMMA_EVIDENCE = [/^\d+,\d{1,2}$/, /^\d+,\d{4,}$/, /^\d{4,},\d+$/, /^0,\d+$/, /^\d{1,3}(\.\d{3})+,\d+$/, /^\d{1,3}(\.\d{3}){2,}$/];
const DOT_EVIDENCE = [/^\d+\.\d{1,2}$/, /^\d+\.\d{4,}$/, /^\d{4,}\.\d+$/, /^0\.\d+$/, /^\d{1,3}(,\d{3})+\.\d+$/, /^\d{1,3}(,\d{3}){2,}$/];

function splitNumber(s: string): { affixes: string; core: string } | null {
  const m = /^(.*?)([-−]?\d(?:[\d\s  .,]*\d)?)(.*)$/.exec(s);
  if (!m) return null;
  return { affixes: `${m[1]} ${m[3]}`, core: m[2] };
}

function bodyOf(core: string): string {
  return core.replace(/[\s  ]/g, '').replace(/^[-−]/, '');
}

/** Which decimal separator the written numbers of a column prove, if any. */
export function decimalEvidence(values: Cell[]): { comma: number; dot: number } {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const parts = splitNumber(v.replace(TOLERANCE, ''));
    if (!parts) continue;
    const body = bodyOf(parts.core);
    if (COMMA_EVIDENCE.some((re) => re.test(body))) comma++;
    else if (DOT_EVIDENCE.some((re) => re.test(body))) dot++;
  }
  return { comma, dot };
}

export function decimalSeparatorOf(e: { comma: number; dot: number }): DecimalSeparator | null {
  if (e.comma && !e.dot) return ',';
  if (e.dot && !e.comma) return '.';
  return null;
}

function resolveCore(core: string, decimal: DecimalSeparator | null): { value: number | null; ambiguous: boolean; note: string | null } {
  const negative = /^[-−]/.test(core.trim());
  const body = bodyOf(core);
  const sign = (n: number) => (negative ? -n : n);
  const asDecimalComma = (b: string) => Number(b.replace(/\./g, '').replace(',', '.'));
  const asDecimalDot = (b: string) => Number(b.replace(/,/g, ''));
  if (/^0[.,]\d+$/.test(body)) return { value: sign(Number(body.replace(',', '.'))), ambiguous: false, note: null }; // a leading 0 is never a thousands group
  if (/^\d{1,3}[.,]\d{3}$/.test(body)) {
    const sep = body.includes(',') ? ',' : '.';
    const thousands = Number(body.replace(sep, ''));
    const fraction = Number(body.replace(sep, '.'));
    if (decimal === null) return { value: null, ambiguous: true, note: `“${core.trim()}” could be ${thousands} or ${fraction}: the file does not show which decimal separator it uses` };
    return decimal === sep ? { value: sign(fraction), ambiguous: false, note: `read as ${fraction} (the file writes decimals with “${decimal}”)` } : { value: sign(thousands), ambiguous: false, note: `read as ${thousands} (the file writes decimals with “${decimal}”)` };
  }
  if (/^0,\d+$/.test(body) || /^\d+,\d{4,}$/.test(body) || /^\d{4,},\d+$/.test(body)) return { value: sign(asDecimalComma(body)), ambiguous: false, note: null };
  if (/^0\.\d+$/.test(body)) return { value: sign(asDecimalDot(body)), ambiguous: false, note: null };
  const v = parseNumber(body);
  if (v === null) return { value: null, ambiguous: false, note: `“${core.trim()}” is not a number TradeDesk can read` };
  return { value: sign(v), ambiguous: false, note: null };
}

/**
 * Reads a number cell. Typed numbers are taken as they are. Text may carry a currency
 * ("1 190,50 USD", "$1,190"), a unit ("300 MT"), a price unit ("/MT") and a tolerance ("+/- 5%").
 * Anything else in the cell (a second number, a word) makes the value null with a note.
 */
export function readNumberCell(cell: Cell, decimal: DecimalSeparator | null = null): NumberReading {
  const empty: NumberReading = { value: null, currency: null, unit: null, perUnit: null, tolerancePct: null, ambiguous: false, approximate: false, note: null };
  if (cell === null) return empty;
  if (typeof cell === 'number') return { ...empty, value: Number.isFinite(cell) ? cell : null };
  let s = cell.trim();
  let tolerancePct: number | null = null;
  const tol = TOLERANCE.exec(s);
  if (tol) {
    tolerancePct = Number(tol[1].replace(',', '.'));
    s = s.replace(tol[0], ' ');
  }
  const parts = splitNumber(s);
  if (!parts) return { ...empty, tolerancePct, note: `“${cell}” is not a number` };
  let rest = parts.affixes;
  let perUnit: QuantityUnit | null = null;
  const per = PER_UNIT.exec(rest);
  if (per) {
    perUnit = per[1] ? unitOf(per[1].replace(/^m\/t$/i, 'mt')) : 'MT';
    rest = rest.replace(per[0], ' ');
  }
  let approximate = false;
  if (APPROX.test(rest)) {
    approximate = true;
    rest = rest.replace(APPROX, ' ');
  }
  let unit: QuantityUnit | null = null;
  const u = UNIT.exec(rest);
  if (u) {
    unit = unitOf(u[1].replace(/^m\/t$/i, 'mt'));
    rest = rest.replace(u[1], ' ');
  }
  let currency: string | null = null;
  for (let guard = 0; guard < 2; guard++) {
    const c = CURRENCY.exec(rest);
    if (!c) break;
    const code = currencyOf(c[1]);
    if (!code) break;
    if (currency && currency !== code) return { ...empty, tolerancePct, note: `two currencies in “${cell}”` };
    currency = code;
    rest = rest.replace(c[1], ' ');
  }
  const leftover = rest.replace(/[\s:=.,;()[\]'"-]+/g, '');
  if (leftover) return { ...empty, currency, unit, perUnit, tolerancePct, note: `“${cell}” contains text that is not part of a number (“${rest.trim()}”)` };
  const r = resolveCore(parts.core, decimal);
  if (approximate && r.value !== null) return { ...empty, currency, unit, perUnit, tolerancePct, approximate: true, note: `“${cell}” is approximate: not imported as an exact figure` };
  return { value: r.value, currency, unit, perUnit, tolerancePct, ambiguous: r.ambiguous, approximate, note: r.note };
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

export type DayMonthOrder = 'dmy' | 'mdy';

export type DateCellReading = {
  iso: string | null;
  kind: 'exact' | 'ambiguous' | 'month' | 'approximate' | 'invalid';
  note: string | null;
  /** Evidence about the file's date order: 'dmy' when the day is above 12 in first position, 'mdy' in second. */
  orderEvidence: DayMonthOrder | null;
};

function ymd(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? iso : null;
}

export function readDateCell(cell: Cell, opts: { dayMonthOrder?: DayMonthOrder | null; date1904?: boolean } = {}): DateCellReading {
  const invalid = (note: string): DateCellReading => ({ iso: null, kind: 'invalid', note, orderEvidence: null });
  if (cell === null) return { iso: null, kind: 'invalid', note: null, orderEvidence: null };
  if (typeof cell === 'number') {
    if (Number.isFinite(cell) && cell >= 20_000 && cell <= 80_000) {
      const iso = excelSerialToIso(cell, opts.date1904 ?? false);
      if (iso) return { iso, kind: 'exact', note: `Excel date number ${cell} read as ${iso}`, orderEvidence: null };
    }
    return invalid(`${cell} is a number, not a date`);
  }
  const s = cell.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s) ?? /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) {
    const iso = ymd(+m[1], +m[2], +m[3]);
    return iso ? { iso, kind: 'exact', note: null, orderEvidence: null } : invalid(`“${s}” is not a valid date`);
  }
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?:\s+\d{1,2}[:h]\d{2}(?::\d{2})?)?$/.exec(s);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    if (a > 12 && b <= 12) {
      const iso = ymd(y, b, a);
      return iso ? { iso, kind: 'exact', note: null, orderEvidence: 'dmy' } : invalid(`“${s}” is not a valid date`);
    }
    if (b > 12 && a <= 12) {
      const iso = ymd(y, a, b);
      return iso ? { iso, kind: 'exact', note: 'written month/day/year', orderEvidence: 'mdy' } : invalid(`“${s}” is not a valid date`);
    }
    if (a > 12 && b > 12) return invalid(`“${s}” is not a valid date`);
    if (a === b) {
      const iso = ymd(y, a, b);
      return iso ? { iso, kind: 'exact', note: null, orderEvidence: null } : invalid(`“${s}” is not a valid date`);
    }
    if (opts.dayMonthOrder) {
      const iso = opts.dayMonthOrder === 'dmy' ? ymd(y, b, a) : ymd(y, a, b);
      return iso
        ? { iso, kind: 'exact', note: `read as ${opts.dayMonthOrder === 'dmy' ? 'day/month/year' : 'month/day/year'}, as chosen for this file`, orderEvidence: null }
        : invalid(`“${s}” is not a valid date`);
    }
    return { iso: null, kind: 'ambiguous', note: `“${s}”: day and month order cannot be determined (${a} ${monthName(b)} or ${b} ${monthName(a)})`, orderEvidence: null };
  }
  if (/^\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2}$/.test(s)) return invalid(`“${s}”: the year is written with two digits; enter the full date`);
  const r = readDate(s);
  if (r.iso) return { iso: r.iso, kind: 'exact', note: r.note, orderEvidence: null };
  if (r.ambiguous) return { iso: null, kind: 'ambiguous', note: `“${r.raw}”: day and month order cannot be determined`, orderEvidence: null };
  if (r.approximate) return { iso: null, kind: r.note === 'month only' ? 'month' : 'approximate', note: r.note === 'month only' ? `“${s}” gives a month, not a date` : `“${s}” is an approximate date`, orderEvidence: null };
  return invalid(`“${s}” is not a date TradeDesk can read`);
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthName(m: number): string {
  return MONTHS_EN[m - 1] ?? String(m);
}

// ---------------------------------------------------------------------------
// Incoterms, containers, text
// ---------------------------------------------------------------------------

export type IncotermReading = { incoterm: string | null; place: string | null; note: string | null };

export function readIncotermCell(text: string): IncotermReading {
  const s = text.trim().replace(/\s+/g, ' ');
  const alias = /^(C\s?&\s?F|CNF|C\s?\+\s?F|C AND F)(?=\s|$|[-:,])\s*(.*)$/i.exec(s);
  if (alias) {
    const place = alias[2].replace(/^[-:,]\s*/, '').trim() || null;
    return { incoterm: 'CFR', place, note: `“${alias[1]}” read as CFR (same term, older name)` };
  }
  const m = new RegExp(String.raw`^(${INCOTERMS.join('|')})\b(?:\s*(?:incoterms?\s*(?:®\s*)?20\d\d)?\s*[-:,]?\s*(.*))?$`, 'i').exec(s);
  if (!m) return { incoterm: null, place: null, note: `“${s}” is not an Incoterm (FOB, CFR, CIF…)` };
  const place = (m[2] ?? '').replace(/\s*\(?incoterms?\s*(?:®\s*)?20\d\d\)?\s*$/i, '').trim() || null;
  return { incoterm: m[1].toUpperCase(), place, note: null };
}

export type ContainersReading = { numbers: { number: string; valid: boolean }[]; count: number | null; type: string | null; note: string | null };

export function readContainersCell(cell: Cell): ContainersReading {
  if (cell === null) return { numbers: [], count: null, type: null, note: null };
  if (typeof cell === 'number') return Number.isInteger(cell) && cell >= 0 && cell < 1000 ? { numbers: [], count: cell, type: null, note: 'a count of containers, not container numbers' } : { numbers: [], count: null, type: null, note: `${cell} is not a container number` };
  const found = findContainerNumbers(cell.toUpperCase());
  if (found.length) {
    const bad = found.filter((f) => !f.valid).map((f) => f.value);
    return { numbers: found.map((f) => ({ number: f.value, valid: f.valid })), count: null, type: null, note: bad.length ? `check digit does not match for ${bad.join(', ')} (imported as written)` : null };
  }
  const c = /^\s*(\d{1,3})\s*(?:x\s*)?(?:(20|40|45)\s*['’]?\s*(HC|HQ|GP|DV|RF|RH)?)?\s*(?:conteneurs?|containers?|TC|FCL|ctrs?|cntrs?)?\s*$/i.exec(cell);
  if (c) return { numbers: [], count: Number(c[1]), type: c[2] ? `${c[2]}'${c[3] ? ` ${c[3].toUpperCase()}` : ''}` : null, note: 'a count of containers, not container numbers' };
  return { numbers: [], count: null, type: null, note: `no container number recognised in “${cell}”` };
}

/** A text cell as written; numbers become their plain digits ("123456", not "1.23E+5"). */
export function cellText(cell: Cell): string | null {
  if (cell === null) return null;
  if (typeof cell === 'number') return Number.isInteger(cell) ? cell.toFixed(0) : String(cell);
  const t = cell.trim();
  return t ? t : null;
}

/** True when a cell holds a number (typed, or text that reads as one). */
export function isNumeric(cell: Cell): boolean {
  if (cell === null) return false;
  if (typeof cell === 'number') return true;
  const r = readNumberCell(cell, null);
  return r.value !== null || r.ambiguous;
}
