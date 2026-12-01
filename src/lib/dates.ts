/**
 * Date helpers. All business dates are ISO strings (YYYY-MM-DD) handled in UTC,
 * which matches Abidjan time (GMT, no daylight saving).
 */

const DAY_MS = 86_400_000;

export function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function isISODate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = parseISODate(v);
  return toISODate(d) === v;
}

export function addDays(iso: string, n: number): string {
  return toISODate(new Date(parseISODate(iso).getTime() + n * DAY_MS));
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: string, b: string): number {
  return Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / DAY_MS);
}

export function minDate(...dates: (string | null | undefined)[]): string | null {
  const v = dates.filter((d): d is string => !!d).sort();
  return v[0] ?? null;
}

export function maxDate(...dates: (string | null | undefined)[]): string | null {
  const v = dates.filter((d): d is string => !!d).sort();
  return v[v.length - 1] ?? null;
}

export type WorkCalendar = {
  /** Days of week treated as non-working, 0 = Sunday … 6 = Saturday. */
  weekend: number[];
  /** Non-working dates (ISO). */
  holidays: string[];
};

export const DEFAULT_WEEKEND = [0, 6];

export function isWorkingDay(iso: string, cal: WorkCalendar): boolean {
  const dow = parseISODate(iso).getUTCDay();
  if (cal.weekend.includes(dow)) return false;
  return !cal.holidays.includes(iso);
}

/** Moves forward n working days. n = 0 returns the date itself if it is a working day, else the next one. */
export function addBusinessDays(iso: string, n: number, cal: WorkCalendar): string {
  let d = iso;
  if (n === 0) {
    while (!isWorkingDay(d, cal)) d = addDays(d, 1);
    return d;
  }
  const step = n > 0 ? 1 : -1;
  let remaining = Math.abs(n);
  while (remaining > 0) {
    d = addDays(d, step);
    if (isWorkingDay(d, cal)) remaining--;
  }
  return d;
}

/** Working days strictly after `from` up to and including `to`. Negative if `to` is before `from`. */
export function businessDaysBetween(from: string, to: string, cal: WorkCalendar): number {
  if (from === to) return 0;
  const sign = to > from ? 1 : -1;
  let count = 0;
  let d = from;
  while (d !== to) {
    d = addDays(d, sign);
    if (isWorkingDay(d, cal)) count += sign;
  }
  return count;
}

/** Gregorian Easter Sunday (anonymous Gregorian algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Côte d'Ivoire public holidays that follow fixed or Easter-based dates.
 * Islamic holidays (Eid al-Fitr, Eid al-Adha, Mawlid, Laylat al-Qadr) move with the lunar
 * calendar and are announced officially each year, so they are NOT computed here:
 * add them in Settings → Reminders once the official dates are published.
 */
export function ivorianHolidays(year: number): { date: string; name_en: string; name_fr: string }[] {
  const easter = easterSunday(year);
  return [
    { date: `${year}-01-01`, name_en: "New Year's Day", name_fr: "Jour de l'An" },
    { date: addDays(easter, 1), name_en: 'Easter Monday', name_fr: 'Lundi de Pâques' },
    { date: `${year}-05-01`, name_en: 'Labour Day', name_fr: 'Fête du Travail' },
    { date: addDays(easter, 39), name_en: 'Ascension Day', name_fr: 'Ascension' },
    { date: addDays(easter, 50), name_en: 'Whit Monday', name_fr: 'Lundi de Pentecôte' },
    { date: `${year}-08-07`, name_en: 'Independence Day', name_fr: "Fête de l'Indépendance" },
    { date: `${year}-08-15`, name_en: 'Assumption', name_fr: 'Assomption' },
    { date: `${year}-11-01`, name_en: "All Saints' Day", name_fr: 'Toussaint' },
    { date: `${year}-11-15`, name_en: 'National Peace Day', name_fr: 'Journée nationale de la Paix' },
    { date: `${year}-12-25`, name_en: 'Christmas Day', name_fr: 'Noël' },
  ];
}

export function formatDate(iso: string | null | undefined, lang: 'en' | 'fr', opts: { withYear?: boolean } = {}): string {
  if (!iso) return '';
  const d = parseISODate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: opts.withYear === false ? undefined : 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

/** "in 3 days", "2 days ago", "today". */
export function relativeDays(iso: string | null | undefined, today: string, lang: 'en' | 'fr'): string {
  if (!iso) return '';
  const n = diffDays(today, iso.slice(0, 10));
  if (n === 0) return lang === 'fr' ? "aujourd'hui" : 'today';
  if (n === 1) return lang === 'fr' ? 'demain' : 'tomorrow';
  if (n === -1) return lang === 'fr' ? 'hier' : 'yesterday';
  if (n > 0) return lang === 'fr' ? `dans ${n} j` : `in ${n} days`;
  return lang === 'fr' ? `il y a ${-n} j` : `${-n} days ago`;
}
