'use client';
/**
 * Deal overview: what needs doing, the money (expected against confirmed), key facts and the
 * latest activity.
 */
import { AlertTriangle, Plus } from 'lucide-react';
import { useState } from 'react';
import { CostCategory, DealType, PaymentMethod, label } from '@/lib/domain/enums';
import { dealFinance } from '@/lib/engine/finance';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';
import { Badge, Button, Card, DetailList, EmptyState, Notice } from '../../ui/ui';
import { TaskRow } from '../common';
import { TaskForm } from '../forms';
import { activityLines } from './activity';
import type { TabProps } from './types';

export function OverviewTab({ view, openComposer, goTo }: TabProps) {
  const { index, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const [adding, setAdding] = useState(false);
  const deal = view.deal;
  const fin = dealFinance(index, deal);
  const cur = fin.currency;
  const money = (n: number | null | undefined) => (n === null || n === undefined ? <span className="text-faint">{t('not known', 'inconnu')}</span> : fmtMoney(n, cur, lang));
  const costLines = fin.costLines;
  const hasEstimated = costLines.some((c) => c.cost.figure_status === 'estimated');
  const hasConfirmed = costLines.some((c) => c.cost.figure_status === 'confirmed');
  const noAmount = costLines.filter((c) => c.cost.amount === null);
  const recent = activityLines(index, deal.deal_id, lang, settings).slice(0, 8);
  const commodity = index.commodities.get(deal.commodity_id ?? '');

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
        <Card
          title={t('What needs doing', 'À faire')}
          action={
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
              {t('Add task', 'Ajouter une tâche')}
            </Button>
          }
          padded={false}
        >
          <div className="px-4">
            {view.openTasks.length ? (
              view.openTasks.slice(0, 8).map((task) => <TaskRow key={task.task_id} task={task} onPrepare={(tk) => openComposer({ task: tk, kind: (tk.message_kind as never) ?? null, companyId: tk.related_company_id })} />)
            ) : (
              <EmptyState title={t('Nothing outstanding', 'Rien en attente')}>{t('No open task on this deal.', 'Aucune tâche ouverte sur cette affaire.')}</EmptyState>
            )}
            {view.openTasks.length > 8 ? (
              <button type="button" className="py-2 text-[12.5px] font-medium text-accent hover:underline" onClick={() => goTo('tasks')}>
                {t(`See all ${view.openTasks.length} tasks`, `Voir les ${view.openTasks.length} tâches`)}
              </button>
            ) : null}
          </div>
        </Card>

        <Card title={t('Key facts', 'Informations clés')}>
          <DetailList
            columns={2}
            items={[
              { label: t('Type of deal', "Type d'affaire"), value: label(DealType, deal.deal_type, lang) },
              { label: t('Commodity', 'Marchandise'), value: commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : null },
              { label: t('Product', 'Produit'), value: deal.product_description, wide: true },
              { label: t('Quantity bought', 'Quantité achetée'), value: deal.contracted_purchase_quantity !== null ? fmtQty(deal.contracted_purchase_quantity, deal.quantity_unit, lang) : null },
              { label: t('Quantity sold', 'Quantité vendue'), value: deal.contracted_sales_quantity !== null ? fmtQty(deal.contracted_sales_quantity, deal.quantity_unit, lang) : null },
              { label: t('Purchase price', "Prix d'achat"), value: deal.purchase_price_per_unit !== null ? `${fmtMoney(deal.purchase_price_per_unit, deal.currency, lang)} / ${deal.quantity_unit ?? '?'}` : null },
              { label: t('Selling price', 'Prix de vente'), value: deal.selling_price_per_unit !== null ? `${fmtMoney(deal.selling_price_per_unit, deal.currency, lang)} / ${deal.quantity_unit ?? '?'}` : null },
              { label: t('Quantity tolerance', 'Tolérance de quantité'), value: deal.quantity_tolerance_pct !== null ? `± ${fmtNumber(deal.quantity_tolerance_pct, lang)} %` : null },
              { label: t('Freight', 'Fret'), value: deal.booking_required ? t('Arranged by us (booking needed)', 'Organisé par nous (réservation nécessaire)') : t('Arranged by the counterparty', 'Organisé par la contrepartie') },
              { label: t('Purchase terms', "Conditions d'achat"), value: deal.purchase_incoterm ? `${deal.purchase_incoterm} ${deal.purchase_named_place ?? ''}` : null },
              { label: t('Sales terms', 'Conditions de vente'), value: deal.sales_incoterm ? `${deal.sales_incoterm} ${deal.sales_named_place ?? ''}` : null },
              { label: t('Port of loading', 'Port de chargement'), value: deal.port_of_loading ? `${portLabel(deal.port_of_loading)} (${deal.port_of_loading})` : null },
              { label: t('Port of discharge', 'Port de déchargement'), value: deal.port_of_discharge ? `${portLabel(deal.port_of_discharge)} (${deal.port_of_discharge})` : null },
              { label: t('Origin', 'Origine'), value: deal.country_of_origin },
              { label: t('Destination', 'Destination'), value: deal.country_of_destination },
              { label: t('Payment terms', 'Conditions de paiement'), value: deal.payment_terms },
              { label: t('Payment method', 'Mode de paiement'), value: deal.payment_method ? label(PaymentMethod, deal.payment_method, lang) : null },
              { label: t('Responsible', 'Responsable'), value: deal.responsible_person },
              { label: t('Created', 'Créée le'), value: deal.creation_date ? fmtDate(deal.creation_date, lang) : null },
              { label: t('Notes', 'Notes'), value: deal.notes, wide: true },
            ]}
          />
        </Card>
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
        <Card title={t('Money', 'Argent')} action={<Button size="sm" variant="ghost" onClick={() => goTo('payments')}>{t('Payments and costs', 'Paiements et coûts')}</Button>} padded={false}>
          {!cur ? (
            <div className="p-4">
              <Notice tone="wait">{t('No deal currency is set, so figures cannot be put together. Set it in Edit deal.', "Aucune devise n'est définie pour l'affaire : les montants ne peuvent pas être rapprochés. Définissez-la dans Modifier l'affaire.")}</Notice>
            </div>
          ) : (
            <>
              <div className="scroll-thin overflow-x-auto">
                <table className="w-full min-w-[340px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[11.5px] text-muted">
                      <th className="px-3 py-1.5 font-medium" />
                      <th className="px-3 py-1.5 text-right font-medium">{t('Expected', 'Prévu')}</th>
                      <th className="px-3 py-1.5 text-right font-medium">{t('Invoiced', 'Facturé')}</th>
                      <th className="px-3 py-1.5 text-right font-medium">{t('Paid', 'Payé')}</th>
                    </tr>
                  </thead>
                  <tbody className="font-tabular">
                    <tr className="border-b border-line">
                      <td className="px-3 py-1.5 text-muted">{deal.deal_type === 'intermediary' ? t('Commission', 'Commission') : t('Sales', 'Ventes')}</td>
                      <td className="px-3 py-1.5 text-right">{money(fin.revenueExpected)}</td>
                      <td className="px-3 py-1.5 text-right">{money(fin.revenueInvoiced)}</td>
                      <td className="px-3 py-1.5 text-right">{fmtMoney(fin.revenueReceived, cur, lang)}</td>
                    </tr>
                    {deal.deal_type !== 'intermediary' ? (
                      <tr className="border-b border-line">
                        <td className="px-3 py-1.5 text-muted">{t('Purchase', 'Achat')}</td>
                        <td className="px-3 py-1.5 text-right">{money(fin.purchaseExpected)}</td>
                        <td className="px-3 py-1.5 text-right">{money(fin.purchaseInvoiced)}</td>
                        <td className="px-3 py-1.5 text-right">{fmtMoney(fin.purchasePaid, cur, lang)}</td>
                      </tr>
                    ) : null}
                    <tr className="border-b border-line">
                      <td className="px-3 py-1.5 text-muted">{t('Costs', 'Coûts')}</td>
                      <td className="px-3 py-1.5 text-right" title={t('Estimated cost lines', 'Coûts estimés')}>
                        {hasEstimated ? fmtMoney(fin.costsEstimated, cur, lang) : <span className="text-faint">{t('none', 'aucun')}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right" title={t('Confirmed cost lines', 'Coûts confirmés')}>
                        {hasConfirmed ? fmtMoney(fin.costsConfirmed, cur, lang) : <span className="text-faint">{t('none', 'aucun')}</span>}
                      </td>
                      <td className="px-3 py-1.5 text-right text-faint">—</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line px-4 py-3">
                <div>
                  <div className="text-[11.5px] text-muted">{t('Expected gross profit', 'Marge brute prévue')}</div>
                  <div className="text-[16px] font-semibold font-tabular text-ink">{money(fin.expectedGrossProfit)}</div>
                  {!fin.complete && fin.expectedGrossProfit !== null ? <Badge tone="wait">{t('incomplete', 'incomplète')}</Badge> : null}
                </div>
                <div>
                  <div className="text-[11.5px] text-muted">{t('Gross profit on invoices', 'Marge brute sur factures')}</div>
                  <div className="text-[16px] font-semibold font-tabular text-ink">{money(fin.actualGrossProfit)}</div>
                  {fin.actualReason ? <div className="text-[11.5px] text-muted">{l(fin.actualReason)}</div> : null}
                </div>
                <div>
                  <div className="text-[11.5px] text-muted">{t('Profit per unit', 'Marge par unité')}</div>
                  <div className="text-[13.5px] font-tabular">{fin.profitPerUnit !== null ? `${fmtMoney(fin.profitPerUnit, cur, lang)} / ${fin.unit ?? '?'}` : <span className="text-faint">—</span>}</div>
                </div>
                <div>
                  <div className="text-[11.5px] text-muted">{t('Margin', 'Marge')}</div>
                  <div className="text-[13.5px] font-tabular">{fin.marginPct !== null ? `${fmtNumber(fin.marginPct, lang, 1)} %` : <span className="text-faint">—</span>}</div>
                </div>
                <div>
                  <div className="text-[11.5px] text-muted">{t('Still to receive', 'Reste à encaisser')}</div>
                  <div className="text-[13.5px] font-tabular">{fmtMoney(fin.receivableOutstanding, cur, lang)}</div>
                </div>
                <div>
                  <div className="text-[11.5px] text-muted">{t('Still to pay', 'Reste à payer')}</div>
                  <div className="text-[13.5px] font-tabular">{fmtMoney(fin.payableOutstanding, cur, lang)}</div>
                </div>
              </div>
              {fin.warnings.length || noAmount.length ? (
                <div className="flex flex-col gap-1 border-t border-line px-4 py-3">
                  {fin.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5 text-[12.5px] text-wait">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      {l(w)}
                    </div>
                  ))}
                  {noAmount.map((c) => (
                    <div key={c.cost.cost_id} className="flex items-start gap-1.5 text-[12.5px] text-wait">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      {t(`${label(CostCategory, c.cost.category, 'en')}: amount not recorded (not counted)`, `${label(CostCategory, c.cost.category, 'fr')} : montant non saisi (non compté)`)}
                    </div>
                  ))}
                </div>
              ) : null}
              {fin.conversions.length ? (
                <div className="border-t border-line px-4 py-3 text-[12px] text-muted">
                  <div className="mb-1 font-medium text-ink-2">{t('Exchange rates used', 'Taux de change utilisés')}</div>
                  {fin.conversions.map((c, i) => (
                    <div key={i} className="font-tabular">
                      1 {c.from} = {fmtNumber(c.rate, lang, 6)} {c.to} — {c.source}
                      {c.date ? ` (${fmtDate(c.date, lang)})` : ''}
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </Card>

        <Card title={t('Recent activity', 'Activité récente')} action={<Button size="sm" variant="ghost" onClick={() => goTo('activity')}>{t('All activity', 'Tout l’historique')}</Button>}>
          {recent.length ? (
            <ul className="flex flex-col gap-2">
              {recent.map((a) => (
                <li key={a.key} className="text-[12.5px]">
                  <div className="text-ink">
                    <span className="font-medium">{a.entityLabel}</span>
                    {a.actionLabel ? ` — ${a.actionLabel}` : ''}
                    {a.changes.slice(0, 2).map((c) => ` — ${c.fieldLabel}: ${c.from} → ${c.to}`).join('')}
                    {a.changes.length > 2 ? ` (+${a.changes.length - 2})` : ''}
                  </div>
                  <div className="text-[11.5px] text-muted">
                    {a.actorLabel} · {fmtDateTime(a.timestamp, lang)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-[13px] text-muted">{t('No activity yet.', 'Aucune activité pour le moment.')}</div>
          )}
        </Card>
      </div>
      {adding ? <TaskForm deal={deal} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
