'use client';
/**
 * Money: profitability (expected against invoiced and paid), then payments in and out, costs and
 * the exchange rates used. Conversions only use rates you recorded; missing figures are never
 * counted as zero.
 */
import { AlertTriangle } from 'lucide-react';
import { CostCategory, label } from '@/lib/domain/enums';
import { dealFinance } from '@/lib/engine/finance';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Figure, Notice, Section } from '../../ui/ui';
import { PaymentsTab } from './PaymentsTab';
import type { TabProps } from './types';

const SURFACE = 'overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]';

export function MoneyTab(props: TabProps) {
  const { view } = props;
  const { index } = useWorkspace();
  const { t, l, lang } = useT();
  const deal = view.deal;
  const fin = dealFinance(index, deal);
  const cur = fin.currency;
  const money = (n: number | null | undefined) => (n === null || n === undefined ? <span className="text-faint">{t('not known', 'inconnu')}</span> : fmtMoney(n, cur, lang));
  const noAmount = fin.costLines.filter((c) => c.cost.amount === null);
  const hasEstimated = fin.costLines.some((c) => c.cost.figure_status === 'estimated');
  const hasConfirmed = fin.costLines.some((c) => c.cost.figure_status === 'confirmed');

  return (
    <div className="flex flex-col gap-12">
      <Section title={t('Profitability', 'Rentabilité')} description={cur ? t(`In ${cur}, the deal currency.`, `En ${cur}, la devise de l'affaire.`) : undefined}>
        {!cur ? (
          <Notice tone="wait">{t('No deal currency is set, so figures cannot be put together. Set it in Edit.', "Aucune devise n'est définie pour l'affaire : les montants ne peuvent pas être rapprochés. Définissez-la dans Modifier.")}</Notice>
        ) : (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
              <Figure
                value={fin.expectedGrossProfit !== null ? fmtMoney(fin.expectedGrossProfit, cur, lang) : '—'}
                label={t('Expected gross profit', 'Marge brute prévue')}
                tone={fin.expectedGrossProfit !== null && fin.expectedGrossProfit < 0 ? 'alert' : 'neutral'}
                hint={!fin.complete && fin.expectedGrossProfit !== null ? <span className="text-wait">{t('Incomplete: some figures are missing', 'Incomplète : certains montants manquent')}</span> : undefined}
              />
              <Figure value={fin.actualGrossProfit !== null ? fmtMoney(fin.actualGrossProfit, cur, lang) : '—'} label={t('Gross profit on invoices', 'Marge brute sur factures')} hint={fin.actualReason ? l(fin.actualReason) : undefined} />
              <Figure
                value={fin.marginPct !== null ? `${fmtNumber(fin.marginPct, lang, 1)}${lang === 'fr' ? ' %' : '%'}` : '—'}
                label={t('Margin', 'Marge')}
                hint={fin.profitPerUnit !== null ? t(`${fmtMoney(fin.profitPerUnit, cur, 'en')} per ${fin.unit ?? 'unit'}`, `${fmtMoney(fin.profitPerUnit, cur, 'fr')} par ${fin.unit ?? 'unité'}`) : undefined}
              />
            </div>
            <div className={SURFACE}>
              <div className="scroll-thin overflow-x-auto">
                <table className="w-full min-w-[480px] text-[13.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[12.5px] text-muted">
                      <th className="px-4 py-2.5 font-normal" />
                      <th className="px-4 py-2.5 text-right font-normal">{t('Expected', 'Prévu')}</th>
                      <th className="px-4 py-2.5 text-right font-normal">{t('Invoiced', 'Facturé')}</th>
                      <th className="px-4 py-2.5 text-right font-normal">{t('Paid', 'Payé')}</th>
                    </tr>
                  </thead>
                  <tbody className="font-tabular">
                    <tr className="border-b border-line">
                      <td className="px-4 py-3 text-ink-2">{deal.deal_type === 'intermediary' ? t('Commission', 'Commission') : t('Sales', 'Ventes')}</td>
                      <td className="px-4 py-3 text-right">{money(fin.revenueExpected)}</td>
                      <td className="px-4 py-3 text-right">{money(fin.revenueInvoiced)}</td>
                      <td className="px-4 py-3 text-right">{fmtMoney(fin.revenueReceived, cur, lang)}</td>
                    </tr>
                    {deal.deal_type !== 'intermediary' ? (
                      <tr className="border-b border-line">
                        <td className="px-4 py-3 text-ink-2">{t('Purchase', 'Achat')}</td>
                        <td className="px-4 py-3 text-right">{money(fin.purchaseExpected)}</td>
                        <td className="px-4 py-3 text-right">{money(fin.purchaseInvoiced)}</td>
                        <td className="px-4 py-3 text-right">{fmtMoney(fin.purchasePaid, cur, lang)}</td>
                      </tr>
                    ) : null}
                    <tr>
                      <td className="px-4 py-3 text-ink-2">{t('Costs', 'Coûts')}</td>
                      <td className="px-4 py-3 text-right" title={t('Estimated cost lines', 'Coûts estimés')}>
                        {hasEstimated ? fmtMoney(fin.costsEstimated, cur, lang) : <span className="text-faint">{t('none', 'aucun')}</span>}
                      </td>
                      <td className="px-4 py-3 text-right" title={t('Confirmed cost lines', 'Coûts confirmés')}>
                        {hasConfirmed ? fmtMoney(fin.costsConfirmed, cur, lang) : <span className="text-faint">{t('none', 'aucun')}</span>}
                      </td>
                      <td className="px-4 py-3 text-right text-faint">—</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            {fin.warnings.length || noAmount.length ? (
              <ul className="flex flex-col gap-1.5">
                {fin.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] text-wait">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    {l(w)}
                  </li>
                ))}
                {noAmount.map((c) => (
                  <li key={c.cost.cost_id} className="flex items-start gap-2 text-[13px] text-wait">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    {t(`${label(CostCategory, c.cost.category, 'en')}: amount not recorded (not counted)`, `${label(CostCategory, c.cost.category, 'fr')} : montant non saisi (non compté)`)}
                  </li>
                ))}
              </ul>
            ) : null}
            {fin.conversions.length ? (
              <div className="text-[13px] text-muted">
                <div className="mb-1 font-medium text-ink-2">{t('Exchange rates used', 'Taux de change utilisés')}</div>
                {fin.conversions.map((c, i) => (
                  <div key={i} className="font-tabular">
                    1 {c.from} = {fmtNumber(c.rate, lang, 6)} {c.to}, {c.source}
                    {c.date ? ` (${fmtDate(c.date, lang)})` : ''}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Section>
      <PaymentsTab {...props} />
    </div>
  );
}
