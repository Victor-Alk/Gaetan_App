'use client';
/**
 * Print layouts (A4 landscape) for the profitability report and the active-deals list.
 * Only the print area is printed: the rest of the app is hidden by the print stylesheet below.
 */
import { useMemo } from 'react';
import { CommercialStatus, ExecutionStage, label } from '@/lib/domain/enums';
import { isActiveDeal } from '@/lib/engine/analytics';
import { companyName } from '@/lib/engine/dbIndex';
import { describeTask } from '@/lib/engine/developments';
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { currencyTotals, useProfitRows } from './ProfitabilityReport';

export const PRINT_CSS = `
@media print {
  @page { size: A4 landscape; margin: 12mm; }
  html, body { background: #fff !important; }
  body * { visibility: hidden !important; }
  .td-print-area, .td-print-area * { visibility: visible !important; }
  .td-print-area { position: absolute; left: 0; top: 0; width: 100%; display: block !important; }
  .td-print-area table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  .td-print-area th, .td-print-area td { border-bottom: 0.5pt solid #bbb; padding: 3pt 5pt; vertical-align: top; text-align: left; }
  .td-print-area th { background: #eef0ec !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .td-print-area .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .td-print-area tr { break-inside: avoid; }
  .td-print-area thead { display: table-header-group; }
}
`;

function Header({ title }: { title: string }) {
  const { t, lang } = useT();
  const { settings, today, workspace } = useWorkspace();
  return (
    <div style={{ marginBottom: '8pt' }}>
      <div style={{ fontSize: '15pt', fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: '9.5pt', color: '#555' }}>
        {[settings.company.name || 'TradeDesk', settings.user_name].filter(Boolean).join(', ')}
        <br />
        {t(`Printed on ${fmtDate(today, lang)}`, `Imprimé le ${fmtDate(today, lang)}`)}
      </div>
      {workspace === 'demo' ? <div style={{ fontSize: '9.5pt', fontWeight: 600, color: '#8a5a0f', marginTop: '2pt' }}>{t('Demonstration data: every company and amount is fictional.', 'Données de démonstration : sociétés et montants fictifs.')}</div> : null}
    </div>
  );
}

function ProfitabilityPrint() {
  const { t, l, lang } = useT();
  const rows = useProfitRows(false);
  const totals = currencyTotals(rows);
  return (
    <>
      <Header title={t('Profitability of open deals', 'Rentabilité des affaires en cours')} />
      <table>
        <thead>
          <tr>
            <th>{t('Deal', 'Affaire')}</th>
            <th className="num">{t('Quantity', 'Quantité')}</th>
            <th className="num">{t('Expected revenue', 'CA prévu')}</th>
            <th className="num">{t('Purchase', 'Achat')}</th>
            <th className="num">{t('Costs est. / conf.', 'Coûts est. / conf.')}</th>
            <th className="num">{t('Expected gross profit', 'Marge brute prévue')}</th>
            <th className="num">{t('Margin', 'Marge')}</th>
            <th className="num">{t('Actual gross profit', 'Marge réelle')}</th>
            <th>{t('Completeness', 'Complétude')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ deal, f }) => (
            <tr key={deal.deal_id}>
              <td>
                {deal.deal_reference} <span style={{ color: '#666' }}>{f.currency}</span>
              </td>
              <td className="num">{fmtQty(f.quantity, f.unit, lang)}</td>
              <td className="num">{fmtMoney(f.revenueExpected, f.currency, lang)}</td>
              <td className="num">{fmtMoney(f.purchaseExpected, f.currency, lang)}</td>
              <td className="num">
                {fmtMoney(f.costsEstimated, f.currency, lang)} / {fmtMoney(f.costsConfirmed, f.currency, lang)}
              </td>
              <td className="num">
                <b>{fmtMoney(f.expectedGrossProfit, f.currency, lang)}</b>
              </td>
              <td className="num">{f.marginPct !== null ? `${fmtNumber(f.marginPct, lang, 1)} %` : '—'}</td>
              <td className="num">{f.actualGrossProfit !== null ? fmtMoney(f.actualGrossProfit, f.currency, lang) : f.actualReason ? l(f.actualReason) : '—'}</td>
              <td>{f.complete ? t('Complete', 'Complet') : `${t('Incomplete', 'Incomplet')}: ${f.warnings.map((w) => l(w)).join('; ')}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: '10pt', fontWeight: 600 }}>{t('Totals per currency (never added across currencies)', 'Totaux par devise (jamais additionnés entre devises)')}</div>
      <table>
        <thead>
          <tr>
            <th>{t('Currency', 'Devise')}</th>
            <th className="num">{t('Deals', 'Affaires')}</th>
            <th className="num">{t('Expected revenue', 'CA prévu')}</th>
            <th className="num">{t('Purchase', 'Achat')}</th>
            <th className="num">{t('Expected gross profit', 'Marge brute prévue')}</th>
          </tr>
        </thead>
        <tbody>
          {totals.map((c) => (
            <tr key={c.currency}>
              <td>{c.currency}</td>
              <td className="num">{c.deals}</td>
              <td className="num">{fmtMoney(c.revenue, c.currency, lang)}</td>
              <td className="num">{fmtMoney(c.purchase, c.currency, lang)}</td>
              <td className="num">
                <b>{fmtMoney(c.gp, c.currency, lang)}</b> {c.withGp < c.deals ? `(${c.withGp}/${c.deals})` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function ActiveDealsPrint() {
  const { t, lang } = useT();
  const { allViews, index, settings } = useWorkspace();
  const rows = useMemo(() => allViews.filter((v) => isActiveDeal(v.deal, v)).sort((a, b) => a.deal.deal_reference.localeCompare(b.deal.deal_reference)), [allViews]);
  return (
    <>
      <Header title={t(`Active deals (${rows.length})`, `Affaires en cours (${rows.length})`)} />
      <table>
        <thead>
          <tr>
            <th>{t('Deal', 'Affaire')}</th>
            <th>{t('Supplier and customer', 'Fournisseur et client')}</th>
            <th className="num">{t('Quantity', 'Quantité')}</th>
            <th className="num">{t('Buy / sell price', 'Prix achat / vente')}</th>
            <th>{t('Status', 'Statut')}</th>
            <th>{t('Next action', 'Prochaine action')}</th>
            <th>{t('Deadline', 'Échéance')}</th>
            <th>ETA</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => {
            const d = v.deal;
            const c = d.commodity_id ? index.commodities.get(d.commodity_id) : undefined;
            return (
              <tr key={d.deal_id}>
                <td>
                  <b>{d.deal_reference}</b>
                  <div style={{ color: '#666' }}>{c ? (lang === 'fr' ? c.name_fr : c.name_en) : d.product_description}</div>
                </td>
                <td>
                  {companyName(index, d.supplier_id) || '—'}
                  <div style={{ color: '#666' }}>{companyName(index, d.customer_id) || '—'}</div>
                </td>
                <td className="num">{fmtQty(d.contracted_sales_quantity ?? d.contracted_purchase_quantity, d.quantity_unit, lang)}</td>
                <td className="num">
                  {fmtMoney(d.purchase_price_per_unit, d.currency, lang)} / {fmtMoney(d.selling_price_per_unit, d.currency, lang)}
                </td>
                <td>
                  {label(ExecutionStage, v.stage, lang)}
                  <div style={{ color: '#666' }}>{label(CommercialStatus, d.commercial_status, lang)}</div>
                </td>
                <td>{v.nextTask ? describeTask(v.nextTask, index, settings, lang) : '—'}</td>
                <td>{v.nextTask?.due_date ? fmtDate(v.nextTask.due_date, lang) : '—'}</td>
                <td>{v.latestEta ? fmtDate(v.latestEta, lang) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

export function PrintArea({ kind }: { kind: 'profitability' | 'active' | null }) {
  return (
    <>
      <style>{PRINT_CSS}</style>
      {kind ? <div className="td-print-area hidden">{kind === 'profitability' ? <ProfitabilityPrint /> : <ActiveDealsPrint />}</div> : null}
    </>
  );
}
