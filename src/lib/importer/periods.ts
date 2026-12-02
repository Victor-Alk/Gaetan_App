/**
 * Month-based periods ("décembre", "Dec/Jan 2027", "fin novembre 2026", "shipment Nov-Dec 2026").
 * A period becomes start/end dates only when the months and the year are written and nothing
 * makes it approximate ("fin", "early", "mid"). Two-digit years ("Dec'26") are kept as text.
 */
export const MONTH_NUMBERS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, january: 1,
  fevrier: 2, fevr: 2, fev: 2, february: 2, feb: 2,
  mars: 3, mar: 3, march: 3,
  avril: 4, avr: 4, april: 4, apr: 4,
  mai: 5, may: 5,
  juin: 6, june: 6, jun: 6,
  juillet: 7, juil: 7, july: 7, jul: 7,
  aout: 8, august: 8, aug: 8,
  septembre: 9, sept: 9, sep: 9, september: 9,
  octobre: 10, oct: 10, october: 10,
  novembre: 11, nov: 11, november: 11,
  decembre: 12, dec: 12, december: 12,
};

const MONTH_ALT = Object.keys(MONTH_NUMBERS).sort((a, b) => b.length - a.length).join('|');
const MODIFIER = String.raw`(?:d[ée]but|mi|fin|courant|early|mid|end\s+of|end|late|first\s+half(?:\s+of)?|second\s+half(?:\s+of)?|1st\s+half(?:\s+of)?|2nd\s+half(?:\s+of)?|1[eè]re\s+quinzaine(?:\s+de)?|2[eè]me\s+quinzaine(?:\s+de)?|premi[eè]re\s+quinzaine(?:\s+de)?|deuxi[eè]me\s+quinzaine(?:\s+de)?)`;
const SEP = String.raw`\s*(?:\/|-|–|—|\bà\b|\ba\b|\bto\b|\bou\b|\bor\b|\bet\b|\band\b)\s*`;
const YEAR = String.raw`(\d{4}|['’]\d{2}\b)`;

export const PERIOD_RE = new RegExp(
  String.raw`(?:\b(${MODIFIER})[\s-]*)?\b(${MONTH_ALT})\b\.?(?:[\s\-/]*${YEAR})?(?:${SEP}(?:\b(${MODIFIER})[\s-]*)?\b(${MONTH_ALT})\b\.?(?:[\s\-/]*${YEAR})?)?`,
  'gi',
);

export type MonthPeriod = {
  /** The period as written. */
  description: string;
  index: number;
  /** First day of the first month and last day of the last month, when determinable. */
  start: string | null;
  end: string | null;
  approximate: boolean;
  note: string | null;
};

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.$/, '');

function lastDay(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
const pad = (n: number) => String(n).padStart(2, '0');

/** Removes accents character by character, keeping every index of the original text. */
export function foldAccents(text: string): string {
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    out += base.length === ch.length ? base : base.padEnd(ch.length, ' ').slice(0, ch.length);
  }
  return out;
}

/** Every month period written in a text, in order. */
export function findMonthPeriods(text: string): MonthPeriod[] {
  const out: MonthPeriod[] = [];
  for (const m of foldAccents(text).matchAll(PERIOD_RE)) {
    const [folded, mod1, mon1, y1, mod2, mon2, y2] = m;
    const raw = text.slice(m.index ?? 0, (m.index ?? 0) + folded.length);
    const m1 = MONTH_NUMBERS[strip(mon1)];
    const m2 = mon2 ? MONTH_NUMBERS[strip(mon2)] : m1;
    if (!m1 || !m2) continue;
    const approximate = !!(mod1 || mod2);
    const yearOf = (y: string | undefined) => (y && /^\d{4}$/.test(y) ? Number(y) : null);
    const shortYear = [y1, y2].some((y) => y && !/^\d{4}$/.test(y));
    let start: string | null = null;
    let end: string | null = null;
    let note: string | null = null;
    const ya = yearOf(y1);
    const yb = yearOf(y2);
    if (approximate) note = 'approximate period: no dates set';
    else if (shortYear) note = 'year written with two digits: no dates set';
    else if (!mon2) {
      if (ya) {
        start = `${ya}-${pad(m1)}-01`;
        end = `${ya}-${pad(m1)}-${pad(lastDay(ya, m1))}`;
      } else note = 'no year written: no dates set';
    } else {
      const startYear = ya ?? (yb !== null && m1 <= m2 ? yb : null);
      const endYear = yb ?? (ya !== null && m1 <= m2 ? ya : null);
      if (startYear !== null && endYear !== null && (startYear < endYear || (startYear === endYear && m1 <= m2))) {
        start = `${startYear}-${pad(m1)}-01`;
        end = `${endYear}-${pad(m2)}-${pad(lastDay(endYear, m2))}`;
      } else note = ya === null && yb === null ? 'no year written: no dates set' : 'the year of each month is not clear: no dates set';
    }
    out.push({ description: raw.trim(), index: m.index ?? 0, start, end, approximate, note });
  }
  return out;
}
