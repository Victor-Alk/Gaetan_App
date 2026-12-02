'use client';
/**
 * Market at a glance on "Aujourd'hui", from the trader's own quotes (no outside feed): the best
 * live purchase offer and the best live selling price of his main commodity, each with the trend of
 * the prices received and the change from that company's previous quote. Only quotes that can be
 * compared per tonne in the base currency are used (see engine/quotes.ts).
 */
import { useMemo } from 'react';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import type { Quote } from '@/lib/domain/schemas';
import { bestLive, changeFromPrevious, comparable, type Comparable } from '@/lib/engine/quotes';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Delta, Figure } from '../ui/ui';

export type Glance = { commodityId: string; name: { en: string; fr: string }; buy: Comparable | null; sell: Comparable | null; buySpark: number[]; sellSpark: number[]; base: string };

/** The commodity with the most quotes in the last 60 days, then its best live prices. */
export function useMarketGlance(): Glance | null {
  const { db, settings, today } = useWorkspace();
  return useMemo(() => {
    const base = settings.base_currency || 'USD';
    const recent = db.quotes.filter((q) => !q.archived && q.side !== 'freight' && q.commodity_id && (q.quote_date ?? '') >= shift(today, -60));
    if (!recent.length) return null;
    const counts = new Map<string, number>();
    for (const q of recent) counts.set(q.commodity_id!, (counts.get(q.commodity_id!) ?? 0) + 1);
    const commodityId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const c = db.commodities.find((x) => x.commodity_id === commodityId) ?? DEFAULT_COMMODITIES.find((x) => x.commodity_id === commodityId);
    const spark = (side: Quote['side']) =>
      recent
        .filter((q) => q.commodity_id === commodityId && q.side === side)
        .sort((a, b) => (a.quote_date ?? '').localeCompare(b.quote_date ?? ''))
        .map((q) => comparable(q, base, db.fxRates).inBase)
        .filter((v): v is number => v !== null)
        .slice(-10);
    return {
      commodityId,
      name: { en: c?.name_en ?? commodityId, fr: c?.name_fr ?? commodityId },
      buy: bestLive(db.quotes, 'buy', { base, fx: db.fxRates, today, commodity_id: commodityId }),
      sell: bestLive(db.quotes, 'sell', { base, fx: db.fxRates, today, commodity_id: commodityId }),
      buySpark: spark('buy'),
      sellSpark: spark('sell'),
      base,
    };
  }, [db, settings.base_currency, today]);
}

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function MarketFigures({ glance }: { glance: Glance }) {
  const { t, l, lang } = useT();
  const { db, index } = useWorkspace();
  const fmt = (v: number) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 0 }).format(v);
  const who = (c: Comparable | null) => (c?.quote.company_id ? (index.companies.get(c.quote.company_id)?.company_name ?? '') : '');
  const delta = (c: Comparable | null) => (c ? (changeFromPrevious(c.quote, db.quotes)?.pct ?? null) : null);
  const name = l(glance.name);
  return (
    <>
      <Figure
        label={t(`Best ${name} offer`, `Meilleure offre ${name}`)}
        value={glance.buy ? `${fmt(glance.buy.inBase!)}` : '—'}
        hint={
          glance.buy ? (
            <span className="flex flex-col">
              <span>
                {glance.base}/t, {who(glance.buy)}
              </span>
              <Delta pct={delta(glance.buy)} lowerIsBetter />
            </span>
          ) : (
            t('No live purchase offer', "Aucune offre d'achat en cours")
          )
        }
        spark={glance.buySpark}
        href="/quotes/"
      />
      <Figure
        label={t(`Best ${name} bid`, `Meilleur prix de vente ${name}`)}
        value={glance.sell ? `${fmt(glance.sell.inBase!)}` : '—'}
        highlight={!!glance.sell}
        hint={
          glance.sell ? (
            <span className="flex flex-col">
              <span>
                {glance.base}/t, {who(glance.sell)}
              </span>
              <Delta pct={delta(glance.sell)} />
            </span>
          ) : (
            t('No live customer bid', 'Aucun prix client en cours')
          )
        }
        spark={glance.sellSpark}
        href="/quotes/?side=sell"
      />
    </>
  );
}
