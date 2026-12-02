/**
 * Daily reference exchange rates from Frankfurter (https://frankfurter.dev, no key, CORS open):
 * rates published by central banks (ECB, BCEAO and others), blended per currency. Read on
 * 2026-12-02: GET https://api.frankfurter.dev/v2/rates?base=USD&quotes=EUR,XOF returns
 * [{ date, base, quote, rate }, …].
 *
 * Only currency codes are sent: no business data leaves the app. Each rate is recorded in the
 * Exchange Rates table with its source and date, like a rate typed by hand, so every conversion
 * in TradeDesk can still say which rate it used. A rate already recorded for the same pair and
 * date is not added twice. The fixed parity 1 EUR = 655.957 XOF (BCEAO) is kept as such.
 */
import { blankRow } from '../domain/fields';
import type { Db, FxRate } from '../domain/schemas';
import type { NewRow, TradeStore, WriteContext } from '../store/store';

export const FRANKFURTER_API = 'https://api.frankfurter.dev/v2/rates';
export const FRANKFURTER_SOURCE = 'Frankfurter, taux de référence des banques centrales (api.frankfurter.dev)';
export const XOF_PARITY = 655.957;

export type ReferenceRate = { date: string; base: string; quote: string; rate: number };
export type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const CODE = /^[A-Z]{3}$/;

/** Parses Frankfurter's answer; rows that are not a positive rate between two ISO codes are skipped. */
export function parseRates(json: unknown): ReferenceRate[] {
  if (!Array.isArray(json)) return [];
  const out: ReferenceRate[] = [];
  for (const r of json) {
    if (!r || typeof r !== 'object') continue;
    const { date, base, quote, rate } = r as Record<string, unknown>;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (typeof base !== 'string' || typeof quote !== 'string' || !CODE.test(base) || !CODE.test(quote)) continue;
    if (typeof rate !== 'number' || !(rate > 0) || !Number.isFinite(rate)) continue;
    out.push({ date, base, quote, rate });
  }
  return out;
}

export async function fetchReferenceRates(base: string, quotes: string[], fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<ReferenceRate[]> {
  const q = [...new Set(quotes.map((c) => c.toUpperCase()).filter((c) => CODE.test(c) && c !== base.toUpperCase()))];
  if (!q.length) return [];
  const url = `${FRANKFURTER_API}?base=${encodeURIComponent(base.toUpperCase())}&quotes=${q.join(',')}`;
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`The exchange-rate service answered ${res.status}.`);
  return parseRates(await res.json());
}

/** The currencies worth updating: the base currency's partners seen in the data, plus the usual ones. */
export function currenciesInUse(db: Db, base: string): string[] {
  const seen = new Set<string>(['EUR', 'USD', 'XOF']);
  const add = (c: string | null | undefined) => c && CODE.test(c) && seen.add(c);
  db.quotes.forEach((q) => add(q.currency));
  db.expenses.forEach((x) => add(x.currency));
  db.payments.forEach((p) => add(p.currency));
  db.costs.forEach((c) => add(c.currency));
  db.deals.forEach((d) => add(d.currency));
  db.facilities.forEach((f) => add(f.currency));
  seen.delete(base);
  // EUR ↔ XOF is the fixed BCEAO parity: never replaced by a market rate.
  if (base === 'EUR') seen.delete('XOF');
  if (base === 'XOF') seen.delete('EUR');
  return [...seen].sort();
}

/** Adds the rates not recorded yet (same pair and date). Returns how many were added. */
export function recordRates(store: TradeStore, rates: ReferenceRate[], ctx: WriteContext = { actor: 'system', source: 'fx:frankfurter' }): number {
  rates = rates.filter((r) => !((r.base === 'EUR' && r.quote === 'XOF') || (r.base === 'XOF' && r.quote === 'EUR')));
  const have = new Set(store.getDb().fxRates.filter((r) => !r.archived).map((r) => `${r.from_currency}>${r.to_currency}@${r.rate_date}`));
  let added = 0;
  store.transaction((s) => {
    for (const r of rates) {
      const key = `${r.base}>${r.quote}@${r.date}`;
      if (have.has(key)) continue;
      s.insert('fxRates', blankRow('fxRates', { rate_date: r.date, from_currency: r.base, to_currency: r.quote, rate: r.rate, source: FRANKFURTER_SOURCE, notes: 'Mise à jour automatique' }) as unknown as NewRow<'fxRates'>, ctx);
      have.add(key);
      added++;
    }
  });
  return added;
}

/** Makes sure the fixed BCEAO parity is recorded (it never changes). */
export function ensureXofParity(store: TradeStore, today: string): boolean {
  const has = store.getDb().fxRates.some((r) => !r.archived && ((r.from_currency === 'EUR' && r.to_currency === 'XOF') || (r.from_currency === 'XOF' && r.to_currency === 'EUR')) && /BCEAO|parit/i.test(r.source));
  if (has) return false;
  store.insert('fxRates', blankRow('fxRates', { rate_date: today, from_currency: 'EUR', to_currency: 'XOF', rate: XOF_PARITY, source: 'Parité fixe BCEAO : 1 EUR = 655,957 XOF', notes: 'Taux fixe' }) as unknown as NewRow<'fxRates'>, { actor: 'system', source: 'fx:parity' });
  return true;
}

/** The latest recorded rate of each pair, newest first. */
export function latestRates(fx: FxRate[]): FxRate[] {
  const m = new Map<string, FxRate>();
  for (const r of [...fx].filter((x) => !x.archived).sort((a, b) => (b.rate_date ?? '').localeCompare(a.rate_date ?? ''))) {
    const k = `${r.from_currency}>${r.to_currency}`;
    if (!m.has(k)) m.set(k, r);
  }
  return [...m.values()];
}

/** Date of the latest automatic update, or null. */
export function lastAutomaticUpdate(fx: FxRate[]): string | null {
  return fx.filter((r) => !r.archived && r.source === FRANKFURTER_SOURCE).reduce<string | null>((m, r) => (r.rate_date && (!m || r.rate_date > m) ? r.rate_date : m), null);
}
