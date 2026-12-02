'use client';
/**
 * Profitability per deal from the finance engine. Totals are kept per currency; a total in the
 * base currency is shown only on request and only with recorded exchange rates, listing anything
 * that could not be converted.
 */
import Link from 'next/link';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Checkbox } from '@/components/ui/fields';
import { Card, Dot, EmptyState, Figure, Notice, Section, cx } from '@/components/ui/ui';
import type { Deal } from '@/lib/domain/schemas';
import { isActiveDeal } from '@/lib/engine/analytics';
import { dealFinance, totalInBase, type DealFinance } from '@/lib/engine/finance';
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export type ProfitRow = { deal: Deal; f: DealFinance };

export type CurrencyTotal = {
  currency: string;
  deals: number;
  withGp: number;
  revenue: number;
  purchase: number;
  costsEstimated: number;
  costsConfirmed: number;
  gp: number;
  actual: number;
  withActual: number;
};

/** Chart colours: lagoon for what is expected, kelp (a pale lagoon) for what is invoiced. */
const LAGOON = 'var(--color-accent)';
const KELP = 'var(--color-accent-2)';
const ALERT = 'var(--color-alert)';

export const TH = 'px-4 py-2.5 text-[13.5px] font-medium text-muted whitespace-nowrap';
export const TD = 'px-4 py-3 align-top';

export function useProfitRows(includeClosed: boolean): ProfitRow[] {
  const { index, allViews } = useWorkspace();
  return useMemo(
    () =>
      allViews
        .filter((v) => v.deal.commercial_status !== 'cancelled' && (includeClosed || isActiveDeal(v.deal, v)))
        .map((v) => ({ deal: v.deal, f: dealFinance(index, v.deal) }))
        .sort((a, b) => a.deal.deal_reference.localeCompare(b.deal.deal_reference)),
    [index, allViews, includeClosed],
  );
}

export function currencyTotals(rows: ProfitRow[]): CurrencyTotal[] {
  const m = new Map<string, CurrencyTotal>();
  for (const { f } of rows) {
    const cur = f.currency ?? '?';
    const tot = m.get(cur) ?? {
      currency: cur,
      deals: 0,
      withGp: 0,
      revenue: 0,
      purchase: 0,
      costsEstimated: 0,
      costsConfirmed: 0,
      gp: 0,
      actual: 0,
      withActual: 0,
    };
    tot.deals++;
    tot.revenue += f.revenueExpected ?? 0;
    tot.purchase += f.purchaseExpected ?? 0;
    tot.costsEstimated += f.costsEstimated;
    tot.costsConfirmed += f.costsConfirmed;
    if (f.expectedGrossProfit !== null) {
      tot.gp += f.expectedGrossProfit;
      tot.withGp++;
    }
    if (f.actualGrossProfit !== null) {
      tot.actual += f.actualGrossProfit;
      tot.withActual++;
    }
    m.set(cur, tot);
  }
  return [...m.values()].sort((a, b) => b.deals - a.deals || a.currency.localeCompare(b.currency));
}

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(true);
  useEffect(() => setReduce(window.matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  return reduce;
}

/** Full amount on wider screens, compact on phones, so a headline never overflows. */
function MoneyValue({ v, currency }: { v: number; currency: string }) {
  const { lang } = useT();
  return (
    <span title={fmtMoney(v, currency, lang)}>
      <span className="sm:hidden">{fmtMoney(v, currency, lang, { compact: true })}</span>
      <span className="hidden sm:inline">{fmtMoney(v, currency, lang)}</span>
    </span>
  );
}

function GpChart({ currency, rows }: { currency: string; rows: ProfitRow[] }) {
  const { t, lang } = useT();
  const reduce = useReducedMotion();
  const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  const data = rows
    .filter((r) => r.f.currency === currency && (r.f.expectedGrossProfit !== null || r.f.actualGrossProfit !== null))
    .map((r) => ({
      code: r.deal.deal_reference.replace(/^.*-(\d{4})$/, '$1'),
      full: r.deal.deal_reference,
      gp: round(r.f.expectedGrossProfit),
      actual: round(r.f.actualGrossProfit),
    }));
  if (!data.length) return null;
  const nGp = data.filter((d) => d.gp !== null).length;
  const nActual = data.filter((d) => d.actual !== null).length;
  const compact = (v: number) =>
    new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(v);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-[15px] font-semibold text-ink">{t(`Deals in ${currency}`, `Affaires en ${currency}`)}</h3>
        <div className="flex items-center gap-4 text-[13.5px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: LAGOON }} />
            {t('Expected', 'Prévue')}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px]" style={{ background: KELP }} />
            {t('Actual, invoiced', 'Réelle, facturée')}
          </span>
        </div>
      </div>
      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 6, right: 2, bottom: 0, left: 0 }} barGap={2} barCategoryGap="24%">
            <XAxis dataKey="code" tick={{ fontSize: 12.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis tick={{ fontSize: 12.5, fill: 'var(--color-faint)' }} tickLine={false} axisLine={false} width={44} tickCount={3} tickFormatter={compact} />
            <ReferenceLine y={0} stroke="var(--color-line-strong)" />
            <Tooltip
              cursor={{ fill: 'var(--color-accent-soft)' }}
              contentStyle={{
                borderRadius: 10,
                boxShadow: '0 12px 32px rgba(0,0,0,0.35)', background: 'var(--color-raised)', border: '1px solid var(--color-line-strong)',
                fontSize: 13.5,
                padding: '8px 12px',
              }}
              labelStyle={{
                fontWeight: 600,
                color: 'var(--color-ink)',
                marginBottom: 2,
              }}
              formatter={(v, name) => [fmtMoney(Number(v), currency, lang), name === 'gp' ? t('Expected gross profit', 'Marge brute prévue') : t('Actual gross profit', 'Marge brute réelle')]}
              labelFormatter={(_l, p) => (p?.[0]?.payload as { full?: string } | undefined)?.full ?? ''}
            />
            <Bar dataKey="gp" fill={LAGOON} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={!reduce} animationDuration={700}>
              {data.map((d) => (
                <Cell key={d.full} fill={d.gp !== null && d.gp < 0 ? ALERT : LAGOON} />
              ))}
            </Bar>
            <Bar dataKey="actual" fill={KELP} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={!reduce} animationDuration={700} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-3 text-[13px] text-muted">
        {t(
          `${nGp} deal(s) with an expected gross profit, ${nActual} fully invoiced. Each currency has its own chart: amounts in different currencies are never put on one scale.`,
          `${nGp} affaire(s) avec une marge prévue, ${nActual} entièrement facturée(s). Chaque devise a son propre graphique : des devises différentes ne partagent jamais une échelle.`,
        )}
      </p>
    </Card>
  );
}

export function ProfitabilityReport() {
  const { t, l, lang } = useT();
  const { db, settings } = useWorkspace();
  const [includeClosed, setIncludeClosed] = useState(false);
  const [showBase, setShowBase] = useState(false);
  const rows = useProfitRows(includeClosed);
  const totals = useMemo(() => currencyTotals(rows), [rows]);
  const base = settings.base_currency;
  const inBase = useMemo(
    () =>
      showBase
        ? totalInBase(
            rows.map((r) => ({
              amount: r.f.expectedGrossProfit,
              currency: r.f.currency,
            })),
            base,
            db.fxRates,
          )
        : null,
    [showBase, rows, base, db.fxRates],
  );
  const missingGp = rows.filter((r) => r.f.expectedGrossProfit === null);
  const withActualFigure = totals.length <= 2;

  return (
    <div className="flex flex-col gap-12">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Checkbox label={t('Include completed and archived deals', 'Inclure les affaires terminées et archivées')} checked={includeClosed} onChange={setIncludeClosed} />
          <Checkbox label={t(`Show a total in ${base} using recorded exchange rates`, `Afficher un total en ${base} avec les taux de change enregistrés`)} checked={showBase} onChange={setShowBase} />
        </div>
        {totals.length ? (
          <div className="grid grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
            {totals
              .slice(0, withActualFigure ? 2 : 4)
              .flatMap((c) => [
                <Figure
                  key={`gp-${c.currency}`}
                  value={<MoneyValue v={c.gp} currency={c.currency} />}
                  tone={c.gp < 0 ? 'alert' : 'neutral'}
                  label={t(`Expected gross profit in ${c.currency}`, `Marge brute prévue en ${c.currency}`)}
                  hint={c.withGp < c.deals ? t(`${c.withGp} of ${c.deals} deals`, `${c.withGp} affaires sur ${c.deals}`) : t(`${c.deals} deal(s)`, `${c.deals} affaire(s)`)}
                />,
                ...(withActualFigure
                  ? [
                      <Figure
                        key={`act-${c.currency}`}
                        value={c.withActual ? <MoneyValue v={c.actual} currency={c.currency} /> : <span className="text-faint">—</span>}
                        label={t(`Actual gross profit in ${c.currency}`, `Marge réelle en ${c.currency}`)}
                        hint={t(`${c.withActual} of ${c.deals} deals invoiced`, `${c.withActual} affaires sur ${c.deals} facturées`)}
                      />,
                    ]
                  : []),
              ])}
          </div>
        ) : null}
        {inBase ? (
          <Notice tone={inBase.unconverted.size ? 'wait' : 'info'} title={t(`Expected gross profit converted to ${base}: ${fmtMoney(inBase.total, base, lang)}`, `Marge brute prévue convertie en ${base} : ${fmtMoney(inBase.total, base, lang)}`)}>
            {inBase.conversions.length ? (
              <ul className="mt-0.5">
                {inBase.conversions.map((c, i) => (
                  <li key={i}>
                    1 {c.from} = {fmtNumber(c.rate, lang, 6)} {c.to}
                    <span className="text-muted">
                      {' '}
                      ({c.source}
                      {c.date ? `, ${fmtDate(c.date, lang)}` : ''})
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div>{t('No conversion was needed.', 'Aucune conversion nécessaire.')}</div>
            )}
            {inBase.unconverted.size ? (
              <div className="mt-1 font-medium text-ink">
                {t('Not included (no recorded rate):', 'Non inclus (aucun taux enregistré) :')} {[...inBase.unconverted.entries()].map(([c, v]) => fmtMoney(v, c, lang)).join(', ')}
              </div>
            ) : null}
          </Notice>
        ) : null}
      </div>

      {!rows.length ? (
        <Card>
          <EmptyState title={t('No deal to show', 'Aucune affaire à afficher')}>
            {includeClosed
              ? t('Deals appear here once they are recorded.', 'Les affaires apparaissent ici dès qu’elles sont enregistrées.')
              : t('No open deal. Tick “Include completed and archived deals” to see past ones.', 'Aucune affaire en cours. Cochez « Inclure les affaires terminées et archivées » pour voir les précédentes.')}
          </EmptyState>
        </Card>
      ) : (
        <>
          <Section title={t('Expected gross profit by deal', 'Marge brute prévue par affaire')}>
            <div className={cx('grid grid-cols-1 gap-4', totals.length > 1 && 'xl:grid-cols-2')}>
              {totals.map((c) => (
                <GpChart key={c.currency} currency={c.currency} rows={rows} />
              ))}
            </div>
          </Section>

          <Section title={t('By deal', 'Par affaire')} description={t('Amounts in each deal’s currency. Anything still missing is written under the deal.', 'Montants dans la devise de chaque affaire. Ce qui manque encore est écrit sous l’affaire.')}>
            <Card padded={false}>
              <div className="scroll-thin overflow-x-auto">
                <table className="w-full text-[14.5px]">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th className={cx(TH, 'sticky left-0 z-10 bg-surface')}>{t('Deal', 'Affaire')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Expected revenue', 'CA prévu')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Purchase', 'Achat')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Costs estimated', 'Coûts estimés')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Costs confirmed', 'Coûts confirmés')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Expected gross profit', 'Marge prévue')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Actual gross profit', 'Marge réelle')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ deal, f }) => {
                      const notes = [...f.warnings.map((w) => l(w)), ...(f.actualGrossProfit === null && f.actualReason ? [t(`Actual: ${l(f.actualReason)}`, `Marge réelle : ${l(f.actualReason)}`)] : [])];
                      const money = (v: number | null) => <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(v, f.currency, lang)}</td>;
                      return (
                        <Fragment key={deal.deal_id}>
                          <tr className={cx('border-line', notes.length ? '' : 'border-b last:border-0')}>
                            <td className={cx(TD, 'sticky left-0 z-[1] bg-surface')}>
                              <Link href={routes.deal(deal.deal_id)} className="whitespace-nowrap font-medium text-ink hover:text-accent hover:underline">
                                {deal.deal_reference}
                              </Link>
                              <div className="flex items-center gap-1.5 whitespace-nowrap text-[13.5px] text-muted">
                                <span className="mr-1.5">{fmtQty(f.quantity, f.unit, lang)}</span>
                                <Dot tone={f.complete ? 'ok' : 'wait'} />
                                {f.complete ? t('complete', 'complète') : t('incomplete', 'incomplète')}
                              </div>
                            </td>
                            {money(f.revenueExpected)}
                            {money(f.purchaseExpected)}
                            {money(f.costsEstimated)}
                            {money(f.costsConfirmed)}
                            <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                              <span className={cx('font-semibold', f.expectedGrossProfit !== null && f.expectedGrossProfit < 0 ? 'text-alert' : 'text-ink')}>{fmtMoney(f.expectedGrossProfit, f.currency, lang)}</span>
                              {f.marginPct !== null || f.profitPerUnit !== null ? (
                                <span className="block text-[13.5px] text-muted">
                                  {[f.marginPct !== null ? `${fmtNumber(f.marginPct, lang, 1)} %` : null, f.profitPerUnit !== null ? `${fmtMoney(f.profitPerUnit, f.currency, lang)}/${f.unit ?? ''}` : null].filter(Boolean).join(', ')}
                                </span>
                              ) : null}
                            </td>
                            <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{f.actualGrossProfit !== null ? fmtMoney(f.actualGrossProfit, f.currency, lang) : <span className="text-faint">—</span>}</td>
                          </tr>
                          {notes.length ? (
                            <tr className="border-b border-line last:border-0">
                              <td className="sticky left-0 z-[1] bg-surface" />
                              <td colSpan={6} className="px-4 pb-3 pt-0">
                                <ul className="flex flex-col gap-0.5 text-[13.5px] leading-snug text-muted">
                                  {notes.map((n, i) => (
                                    <li key={i} className="flex items-start gap-2">
                                      <span aria-hidden className="mt-[6px] inline-block size-1.5 shrink-0 rounded-full bg-wait" />
                                      <span>{n}</span>
                                    </li>
                                  ))}
                                </ul>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </Section>

          <Section title={t('Totals per currency', 'Totaux par devise')} description={t('Never added across currencies.', 'Jamais additionnés entre devises.')}>
            <Card padded={false}>
              <div className="scroll-thin overflow-x-auto">
                <table className="w-full text-[14.5px]">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th className={TH}>{t('Currency', 'Devise')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Deals', 'Affaires')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Expected revenue', 'CA prévu')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Purchase', 'Achat')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Costs estimated', 'Coûts estimés')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Costs confirmed', 'Coûts confirmés')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Expected gross profit', 'Marge prévue')}</th>
                      <th className={cx(TH, 'text-right')}>{t('Actual gross profit', 'Marge réelle')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.map((c) => (
                      <tr key={c.currency} className="border-b border-line last:border-0">
                        <td className={cx(TD, 'font-medium text-ink')}>{c.currency}</td>
                        <td className={cx(TD, 'text-right font-tabular')}>{c.deals}</td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(c.revenue, c.currency, lang)}</td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(c.purchase, c.currency, lang)}</td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(c.costsEstimated, c.currency, lang)}</td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(c.costsConfirmed, c.currency, lang)}</td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                          <span className="font-semibold text-ink">{fmtMoney(c.gp, c.currency, lang)}</span>
                          {c.withGp < c.deals ? <span className="block text-[13.5px] text-muted">{t(`${c.withGp} of ${c.deals} deals`, `${c.withGp} affaires sur ${c.deals}`)}</span> : null}
                        </td>
                        <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                          {c.withActual ? fmtMoney(c.actual, c.currency, lang) : <span className="text-faint">—</span>}
                          <span className="block text-[13.5px] text-muted">{t(`${c.withActual} of ${c.deals} invoiced`, `${c.withActual} sur ${c.deals} facturées`)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {missingGp.length ? (
                <p className="border-t border-line px-4 py-2.5 text-[13.5px] text-muted">
                  {t('Not in the gross profit totals (sale or purchase value missing):', 'Hors totaux de marge (valeur de vente ou d’achat manquante) :')} {missingGp.map((r) => r.deal.deal_reference).join(', ')}
                </p>
              ) : null}
            </Card>
          </Section>

          <p className="max-w-[75ch] text-[13.5px] leading-relaxed text-muted">
            {t(
              'Expected gross profit = expected revenue − purchase − all recorded costs (estimated and confirmed) − other payments to providers, in the deal currency. Actual gross profit uses invoices and confirmed costs only. A missing cost is never counted as zero: the deal is marked incomplete.',
              'Marge brute prévue = CA prévu − achat − tous les coûts enregistrés (estimés et confirmés) − autres paiements aux prestataires, dans la devise de l’affaire. La marge réelle n’utilise que les factures et les coûts confirmés. Un coût manquant n’est jamais compté comme zéro : l’affaire est marquée incomplète.',
            )}
          </p>
        </>
      )}
    </div>
  );
}
