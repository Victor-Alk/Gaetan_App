/**
 * Price quotes, computed by ordinary code (never by the AI).
 *
 * A quote is kept as written ("15 EUR/kg", "1,420 USD/MT FOB Abidjan"). To compare quotes they are
 * brought to a price per metric tonne, then to one currency with a recorded exchange rate (the
 * same rule as the rest of the app: no rate, no conversion, and the quote is listed as not
 * converted rather than guessed).
 *
 * Status: open / accepted / declined / withdrawn are stored; "expiring" (valid until today or the
 * next two days) and "expired" (valid date passed while still open) are derived from the dates.
 */
import type { FxRate, Quote } from '../domain/schemas';
import { unitOf } from '../importer/matching';
import { addDays } from '../dates';
import { convert, type Conversion } from './finance';

export type PriceUnit = 'MT' | 'kg' | 'lb';

const KG_PER: Record<PriceUnit, number> = { MT: 1000, kg: 1, lb: 0.45359237 };

/** "t", "tonne", "M/T", "kgs", "kilo", "lbs"… → MT / kg / lb; anything else → null. */
export function priceUnitOf(raw: string | null | undefined): PriceUnit | null {
  if (!raw) return null;
  if (/^pmt$/i.test(raw.trim())) return 'MT';
  const u = unitOf(raw);
  return u === 'MT' || u === 'kg' || u === 'lb' ? u : null;
}

/** Price per metric tonne in the quote's own currency, or null when the price or unit is unknown. */
export function pricePerTonne(q: Pick<Quote, 'price' | 'price_unit'>): number | null {
  const unit = priceUnitOf(q.price_unit);
  if (q.price === null || !unit) return null;
  return q.price * (1000 / KG_PER[unit]);
}

/** A price per tonne expressed per `unit` (for display: 15,000 EUR/t → 15 EUR/kg). */
export function perTonneTo(valuePerTonne: number, unit: PriceUnit): number {
  return valuePerTonne / (1000 / KG_PER[unit]);
}

export type QuoteState = 'open' | 'expiring' | 'expired' | 'accepted' | 'declined' | 'withdrawn';

/** Derived state: an open quote is "expiring" from two days before its validity ends, "expired" after. */
export function quoteState(q: Pick<Quote, 'status' | 'valid_until'>, today: string, expiringDays = 2): QuoteState {
  if (q.status !== 'open') return q.status;
  if (!q.valid_until) return 'open';
  if (q.valid_until < today) return 'expired';
  if (q.valid_until <= addDays(today, expiringDays)) return 'expiring';
  return 'open';
}

export const isLive = (s: QuoteState) => s === 'open' || s === 'expiring';

export type Comparable = {
  quote: Quote;
  /** Price per tonne in the quote's currency. */
  perTonne: number | null;
  /** Price per tonne in the comparison currency, when a rate is recorded (or same currency). */
  inBase: number | null;
  conversion: Conversion | null;
  /** Why the quote cannot be compared, when it cannot. */
  problem: 'no_price' | 'unknown_unit' | 'no_rate' | null;
};

export function comparable(q: Quote, base: string, fx: FxRate[]): Comparable {
  if (q.price === null) return { quote: q, perTonne: null, inBase: null, conversion: null, problem: 'no_price' };
  const perTonne = pricePerTonne(q);
  if (perTonne === null) return { quote: q, perTonne: null, inBase: null, conversion: null, problem: 'unknown_unit' };
  const c = convert(perTonne, q.currency ?? base, base, fx);
  if (c.value === null) return { quote: q, perTonne, inBase: null, conversion: null, problem: 'no_rate' };
  return { quote: q, perTonne, inBase: c.value, conversion: c.conversion, problem: null };
}

export type QuoteFilter = { commodity_id?: string | null; side?: Quote['side'] | null; company_id?: string | null; includeArchived?: boolean };

export function filterQuotes(quotes: Quote[], f: QuoteFilter = {}): Quote[] {
  return quotes.filter(
    (q) =>
      (f.includeArchived || !q.archived) &&
      (!f.commodity_id || q.commodity_id === f.commodity_id) &&
      (!f.side || q.side === f.side) &&
      (!f.company_id || q.company_id === f.company_id),
  );
}

/** Newest first: by quote date, then by creation time. */
export function byNewest(a: Quote, b: Quote): number {
  return (b.quote_date ?? '').localeCompare(a.quote_date ?? '') || b.created_at.localeCompare(a.created_at);
}

export type SeriesPoint = { date: string; value: number; quote: Quote };
export type Series = { company_id: string | null; side: Quote['side']; points: SeriesPoint[] };

/**
 * Price history for a chart: one series per (company, side), oldest first, values per `unit` in
 * `base`. Quotes without a date, a price, a known unit or a recorded rate are returned in `excluded`
 * with the reason, never plotted at a guessed value.
 */
export function priceSeries(quotes: Quote[], opts: { base: string; fx: FxRate[]; unit?: PriceUnit; filter?: QuoteFilter }): { series: Series[]; excluded: Comparable[] } {
  const unit = opts.unit ?? 'MT';
  const groups = new Map<string, Series>();
  const excluded: Comparable[] = [];
  for (const q of filterQuotes(quotes, opts.filter)) {
    const c = comparable(q, opts.base, opts.fx);
    if (c.inBase === null || !q.quote_date) {
      excluded.push(c);
      continue;
    }
    const key = `${q.company_id ?? ''}|${q.side}`;
    const s = groups.get(key) ?? { company_id: q.company_id, side: q.side, points: [] };
    s.points.push({ date: q.quote_date, value: perTonneTo(c.inBase, unit), quote: q });
    groups.set(key, s);
  }
  const series = [...groups.values()];
  for (const s of series) s.points.sort((a, b) => a.date.localeCompare(b.date) || a.quote.created_at.localeCompare(b.quote.created_at));
  return { series, excluded };
}

/** The latest quote of each company (for one side and commodity when given). */
export function latestByCompany(quotes: Quote[], filter: QuoteFilter = {}): Quote[] {
  const seen = new Map<string, Quote>();
  for (const q of filterQuotes(quotes, filter).sort(byNewest)) {
    const key = `${q.company_id ?? q.quote_id}|${q.side}|${q.commodity_id ?? ''}`;
    if (!seen.has(key)) seen.set(key, q);
  }
  return [...seen.values()];
}

/** Change from the same company's previous quote (same side and commodity, same currency and unit). */
export function changeFromPrevious(q: Quote, quotes: Quote[]): { previous: Quote; delta: number; pct: number } | null {
  const prev = filterQuotes(quotes, { company_id: q.company_id, side: q.side, commodity_id: q.commodity_id })
    .filter((o) => o.quote_id !== q.quote_id && o.price !== null && o.currency === q.currency && priceUnitOf(o.price_unit) === priceUnitOf(q.price_unit) && byNewest(q, o) < 0)
    .sort(byNewest)[0];
  if (!prev || prev.price === null || q.price === null || prev.price === 0) return null;
  return { previous: prev, delta: q.price - prev.price, pct: ((q.price - prev.price) / prev.price) * 100 };
}

/** Best live quote: the lowest purchase price or the highest selling price, compared per tonne in `base`. */
export function bestLive(quotes: Quote[], side: Quote['side'], opts: { base: string; fx: FxRate[]; today: string; commodity_id?: string | null }): Comparable | null {
  const live = filterQuotes(quotes, { side, commodity_id: opts.commodity_id })
    .filter((q) => isLive(quoteState(q, opts.today)))
    .map((q) => comparable(q, opts.base, opts.fx))
    .filter((c) => c.inBase !== null);
  if (!live.length) return null;
  return live.sort((a, b) => (side === 'buy' ? a.inBase! - b.inBase! : b.inBase! - a.inBase!))[0];
}

/**
 * Indicative spread between the best live selling and purchase prices of one commodity, per tonne.
 * It is NOT a margin: freight, insurance, fees and financing are not deducted, and the two quotes may
 * be on different incoterms (both are returned so the screen can say so).
 */
export function indicativeSpread(quotes: Quote[], opts: { base: string; fx: FxRate[]; today: string; commodity_id: string }): { buy: Comparable; sell: Comparable; perTonne: number; sameIncoterm: boolean } | null {
  const buy = bestLive(quotes, 'buy', opts);
  const sell = bestLive(quotes, 'sell', opts);
  if (!buy || !sell) return null;
  return { buy, sell, perTonne: sell.inBase! - buy.inBase!, sameIncoterm: (buy.quote.incoterm ?? '') === (sell.quote.incoterm ?? '') };
}

/** Short text: "1 420 USD/MT FOB Abidjan". */
export function quoteLine(q: Pick<Quote, 'price' | 'currency' | 'price_unit' | 'incoterm' | 'place'>, locale: string): string {
  if (q.price === null) return '';
  const n = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(q.price);
  const unit = priceUnitOf(q.price_unit) ?? q.price_unit;
  const terms = [q.incoterm, q.place].filter(Boolean).join(' ');
  return `${n} ${q.currency ?? ''}${unit ? `/${unit}` : ''}${terms ? ` ${terms}` : ''}`.replace(/\s+/g, ' ').trim();
}

/** Live quotes whose validity ends today or within `days` (for the Today screen). */
export function expiringQuotes(quotes: Quote[], today: string, days = 2): Quote[] {
  return filterQuotes(quotes)
    .filter((q) => quoteState(q, today, days) === 'expiring')
    .sort((a, b) => (a.valid_until ?? '').localeCompare(b.valid_until ?? ''));
}
