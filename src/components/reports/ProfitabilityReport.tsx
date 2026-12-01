'use client';
/**
 * Profitability per deal from the finance engine. Totals are kept per currency; a total in the
 * base currency is shown only on request and only with recorded exchange rates, listing anything
 * that could not be converted.
 */
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Checkbox } from '@/components/ui/fields';
import { Badge, Card, Notice } from '@/components/ui/ui';
import type { Deal } from '@/lib/domain/schemas';
import { isActiveDeal } from '@/lib/engine/analytics';
import { dealFinance, totalInBase, type DealFinance } from '@/lib/engine/finance';
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export type ProfitRow = { deal: Deal; f: DealFinance };

export type CurrencyTotal = { currency: string; deals: number; withGp: number; revenue: number; purchase: number; costsEstimated: number; costsConfirmed: number; gp: number; actual: number; withActual: number };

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
    const tot = m.get(cur) ?? { currency: cur, deals: 0, withGp: 0, revenue: 0, purchase: 0, costsEstimated: 0, costsConfirmed: 0, gp: 0, actual: 0, withActual: 0 };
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
  return [...m.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

function GpChart({ currency, rows }: { currency: string; rows: ProfitRow[] }) {
  const { t, lang } = useT();
  const data = rows.filter((r) => r.f.currency === currency && r.f.expectedGrossProfit !== null).map((r) => ({ code: r.deal.deal_reference.replace(/^.*-(\d{4})$/, '$1'), full: r.deal.deal_reference, gp: Math.round(r.f.expectedGrossProfit! * 100) / 100 }));
  if (!data.length) return null;
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
      <div className="mb-1 text-[12.5px] font-medium text-ink-2">{t(`Expected gross profit by deal — ${currency}`, `Marge brute prévue par affaire — ${currency}`)}</div>
      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 6 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e1e4de" />
            <XAxis dataKey="code" tick={{ fontSize: 11, fill: '#66716b' }} tickLine={false} axisLine={{ stroke: '#cdd2ca' }} />
            <YAxis tick={{ fontSize: 11, fill: '#66716b' }} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(v)} />
            <Tooltip
              cursor={{ fill: 'rgba(31,107,79,0.06)' }}
              formatter={(v) => [fmtMoney(Number(v), currency, lang), t('Expected gross profit', 'Marge brute prévue')]}
              labelFormatter={(_l, p) => (p?.[0]?.payload as { full?: string } | undefined)?.full ?? ''}
            />
            <Bar dataKey="gp" name={currency} radius={[3, 3, 0, 0]} isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.full} fill={d.gp < 0 ? '#b8352a' : '#1f6b4f'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 text-[11.5px] text-muted">{t(`n = ${data.length} deal(s) with an expected gross profit. Each currency has its own chart: amounts in different currencies are never put on the same scale.`, `n = ${data.length} affaire(s) avec une marge prévue. Chaque devise a son propre graphique : des montants en devises différentes ne sont jamais mis sur la même échelle.`)}</div>
    </div>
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
  const inBase = useMemo(() => (showBase ? totalInBase(rows.map((r) => ({ amount: r.f.expectedGrossProfit, currency: r.f.currency })), base, db.fxRates) : null), [showBase, rows, base, db.fxRates]);
  const missingGp = rows.filter((r) => r.f.expectedGrossProfit === null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Checkbox label={t('Include completed and archived deals', 'Inclure les affaires terminées et archivées')} checked={includeClosed} onChange={setIncludeClosed} />
        <Checkbox label={t(`Show a total in ${base} using recorded exchange rates`, `Afficher un total en ${base} avec les taux de change enregistrés`)} checked={showBase} onChange={setShowBase} />
      </div>

      <Card title={t('Totals per currency', 'Totaux par devise')} padded={false}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                <th className="px-3 py-1.5 font-medium">{t('Currency', 'Devise')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Deals', 'Affaires')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Expected revenue', 'CA prévu')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Purchase', 'Achat')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Costs est. / confirmed', 'Coûts estimés / confirmés')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Expected gross profit', 'Marge brute prévue')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Actual gross profit', 'Marge brute réelle')}</th>
              </tr>
            </thead>
            <tbody>
              {totals.map((c) => (
                <tr key={c.currency} className="border-b border-line last:border-0">
                  <td className="px-3 py-1.5 font-semibold">{c.currency}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{c.deals}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(c.revenue, c.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(c.purchase, c.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">
                    {fmtMoney(c.costsEstimated, c.currency, lang)} / {fmtMoney(c.costsConfirmed, c.currency, lang)}
                  </td>
                  <td className="px-3 py-1.5 text-right font-tabular font-semibold">
                    {fmtMoney(c.gp, c.currency, lang)}
                    {c.withGp < c.deals ? <div className="text-[11px] font-normal text-muted">{t(`${c.withGp} of ${c.deals} deals`, `${c.withGp} affaires sur ${c.deals}`)}</div> : null}
                  </td>
                  <td className="px-3 py-1.5 text-right font-tabular">
                    {c.withActual ? fmtMoney(c.actual, c.currency, lang) : <span className="text-faint">—</span>}
                    <div className="text-[11px] text-muted">{t(`${c.withActual} of ${c.deals} deals invoiced`, `${c.withActual} affaires sur ${c.deals} facturées`)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {missingGp.length ? (
          <div className="border-t border-line px-4 py-2 text-[12px] text-muted">
            {t('Not in the gross profit totals (sale or purchase value missing):', 'Hors totaux de marge (valeur de vente ou d’achat manquante) :')} {missingGp.map((r) => r.deal.deal_reference).join(', ')}
          </div>
        ) : null}
      </Card>

      {inBase ? (
        <Notice tone={inBase.unconverted.size ? 'wait' : 'info'} title={t(`Expected gross profit converted to ${base}: ${fmtMoney(inBase.total, base, lang)}`, `Marge brute prévue convertie en ${base} : ${fmtMoney(inBase.total, base, lang)}`)}>
          {inBase.conversions.length ? (
            <div>
              {t('Rates used:', 'Taux utilisés :')}{' '}
              {inBase.conversions.map((c) => `1 ${c.from} = ${fmtNumber(c.rate, lang, 6)} ${c.to} (${c.source}${c.date ? `, ${fmtDate(c.date, lang)}` : ''})`).join(' · ')}
            </div>
          ) : (
            <div>{t('No conversion was needed.', 'Aucune conversion nécessaire.')}</div>
          )}
          {inBase.unconverted.size ? (
            <div className="mt-1 font-medium text-ink">
              {t('Not included (no recorded rate):', 'Non inclus (aucun taux enregistré) :')} {[...inBase.unconverted.entries()].map(([c, v]) => fmtMoney(v, c, lang)).join(' · ')}
            </div>
          ) : null}
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {totals.map((c) => (
          <GpChart key={c.currency} currency={c.currency} rows={rows} />
        ))}
      </div>

      <Card title={t('By deal', 'Par affaire')} padded={false}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                <th className="sticky left-0 bg-[#f8f9f7] px-3 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Quantity', 'Quantité')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Expected revenue', 'CA prévu')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Purchase', 'Achat')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Costs estimated', 'Coûts estimés')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Costs confirmed', 'Coûts confirmés')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Expected gross profit', 'Marge brute prévue')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Per unit', 'Par unité')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Margin', 'Marge')}</th>
                <th className="px-3 py-1.5 text-right font-medium">{t('Actual gross profit', 'Marge brute réelle')}</th>
                <th className="px-3 py-1.5 font-medium">{t('Completeness', 'Complétude')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ deal, f }) => (
                <tr key={deal.deal_id} className="group border-b border-line align-top last:border-0">
                  <td className="sticky left-0 bg-surface px-3 py-1.5">
                    <Link href={routes.deal(deal.deal_id)} className="font-medium hover:text-accent hover:underline">
                      {deal.deal_reference}
                    </Link>
                    <div className="text-[11.5px] text-muted">{f.currency ?? '—'}</div>
                  </td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtQty(f.quantity, f.unit, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(f.revenueExpected, f.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(f.purchaseExpected, f.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(f.costsEstimated, f.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(f.costsConfirmed, f.currency, lang)}</td>
                  <td className={`px-3 py-1.5 text-right font-tabular font-semibold ${f.expectedGrossProfit !== null && f.expectedGrossProfit < 0 ? 'text-alert' : ''}`}>{fmtMoney(f.expectedGrossProfit, f.currency, lang)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{f.profitPerUnit !== null ? `${fmtMoney(f.profitPerUnit, f.currency, lang)}/${f.unit ?? ''}` : '—'}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{f.marginPct !== null ? `${fmtNumber(f.marginPct, lang, 1)} %` : '—'}</td>
                  <td className="px-3 py-1.5 text-right">
                    <span className="font-tabular">{fmtMoney(f.actualGrossProfit, f.currency, lang)}</span>
                    {f.actualReason ? <div className="max-w-[14rem] text-[11.5px] leading-snug text-muted">{l(f.actualReason)}</div> : null}
                  </td>
                  <td className="px-3 py-1.5">
                    {f.complete ? <Badge tone="ok">{t('Complete', 'Complet')}</Badge> : <Badge tone="wait">{t('Incomplete', 'Incomplet')}</Badge>}
                    {f.warnings.length ? (
                      <ul className="mt-1 max-w-[18rem] list-disc pl-4 text-[11.5px] leading-snug text-muted">
                        {f.warnings.map((w, i) => (
                          <li key={i}>{l(w)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length ? <div className="px-4 py-6 text-center text-[13px] text-muted">{t('No deal to show.', 'Aucune affaire à afficher.')}</div> : null}
      </Card>
      <p className="text-[12px] text-muted">
        {t('Expected gross profit = expected revenue − purchase − all recorded costs (estimated and confirmed) − other payments to providers, in the deal currency. Actual gross profit uses invoices and confirmed costs only. A missing cost is never counted as zero: the deal is marked incomplete.', 'Marge brute prévue = CA prévu − achat − tous les coûts enregistrés (estimés et confirmés) − autres paiements aux prestataires, dans la devise de l’affaire. La marge réelle n’utilise que les factures et les coûts confirmés. Un coût manquant n’est jamais compté comme zéro : l’affaire est marquée incomplète.')}
      </p>
    </div>
  );
}
