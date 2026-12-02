'use client';
/**
 * Deal overview: the other open tasks (the next one is in the header), key dates and facts, a
 * money summary and the latest changes.
 */
import { ChevronDown, Plus, RotateCcw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { reopenTask } from '@/lib/actions/tasks';
import { DealType, PaymentMethod, TaskStatus, label } from '@/lib/domain/enums';
import { describeTask } from '@/lib/engine/developments';
import { dealFinance } from '@/lib/engine/finance';
import { isOpen } from '@/lib/engine/reminders';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtQty, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { portLabel } from '@/lib/tracking/ports';
import { Button, Card, Figure, Notice, Section, cx } from '../../ui/ui';
import { TaskRow, useQuickAction } from '../common';
import { TaskForm } from '../forms';
import { activityLines } from './activity';
import type { TabProps } from './types';

const CLOSED_REASON = {
  completed: { en: 'done', fr: 'faite' },
  resolved_by_event: { en: 'closed automatically', fr: 'fermée automatiquement' },
  waived: { en: 'waived', fr: 'dispensée' },
  cancelled: { en: 'cancelled', fr: 'annulée' },
} as const;

/** Label and value pairs, two columns even on a phone (DetailList stacks them). */
function FactsGrid({ items }: { items: { label: ReactNode; value: ReactNode; wide?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-3">
      {items.map((it, i) => (
        <div key={i} className={cx('min-w-0', it.wide && 'col-span-full')}>
          <dt className="text-[12.5px] text-muted">{it.label}</dt>
          <dd className="mt-0.5 break-words text-[14px] text-ink">{it.value === null || it.value === undefined || it.value === '' ? <span className="text-faint">—</span> : it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function QuietLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-[13px] font-medium text-accent hover:underline">
      {children}
    </button>
  );
}

export function OverviewTab({ view, openComposer, goTo }: TabProps) {
  const { index, settings, today, store } = useWorkspace();
  const { t, lang } = useT();
  const quick = useQuickAction();
  const [adding, setAdding] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const deal = view.deal;
  const fin = dealFinance(index, deal);
  const cur = fin.currency;
  const recent = activityLines(index, deal.deal_id, lang, settings).slice(0, 6);
  const commodity = index.commodities.get(deal.commodity_id ?? '');
  const others = view.openTasks.slice(1);
  const closed = (index.tasksByDeal.get(deal.deal_id) ?? [])
    .filter((x) => !x.archived && !isOpen(x))
    .sort((a, b) => (b.completion_date ?? b.updated_at).localeCompare(a.completion_date ?? a.updated_at));
  const etd = view.shipments.map((s) => s.actual_departure ?? s.estimated_departure).filter(Boolean).sort()[0] ?? null;
  const eta = view.latestEta ?? view.shipments.map((s) => s.actual_arrival ?? s.estimated_arrival).filter(Boolean).sort()[0] ?? null;
  const nextDue = view.nextTask?.due_date ?? null;
  const when = (iso: string | null | undefined) => (iso ? `${fmtDate(iso, lang)}, ${fmtRelative(iso, today, lang)}` : null);
  const money = (n: number | null | undefined) => (n === null || n === undefined ? <span className="text-faint">{t('not known', 'inconnu')}</span> : fmtMoney(n, cur, lang));
  const terms = (inc: string | null, place: string | null) => (inc ? `${inc} ${place ?? ''}`.trim() : null);
  const prepare = (tk: (typeof view.openTasks)[number]) => openComposer({ task: tk, kind: (tk.message_kind as never) ?? null, companyId: tk.related_company_id });

  return (
    <div className="grid grid-cols-1 gap-x-14 gap-y-12 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-12">
        <Section
          id="deal-tasks"
          title={view.openTasks.length ? t('Other tasks', 'Autres tâches') : t('Tasks', 'Tâches')}
          action={
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
              {t('Add a task', 'Ajouter une tâche')}
            </Button>
          }
        >
          {others.length ? (
            <Card padded={false}>
              <div className="px-4">
                {others.map((task) => (
                  <TaskRow key={task.task_id} task={task} onPrepare={prepare} />
                ))}
              </div>
            </Card>
          ) : (
            <p className="text-[13.5px] text-muted">{view.openTasks.length ? t('No other open task.', 'Aucune autre tâche ouverte.') : t('No open task. Reminders appear here when something needs a follow-up.', 'Aucune tâche ouverte. Les rappels apparaissent ici quand une relance est nécessaire.')}</p>
          )}
          {closed.length ? (
            <div className="mt-3">
              <button type="button" onClick={() => setShowClosed((s) => !s)} aria-expanded={showClosed} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
                <ChevronDown size={14} className={cx('transition-transform', showClosed && 'rotate-180')} />
                {showClosed ? t('Hide closed tasks', 'Masquer les tâches fermées') : t(`Show ${closed.length} closed task(s)`, `Afficher ${closed.length} tâche(s) fermée(s)`)}
              </button>
              {showClosed ? (
                <ul className="mt-2 divide-y divide-line">
                  {closed.map((task) => (
                    <li key={task.task_id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] text-muted line-through decoration-line-strong">{describeTask(task, index, settings, lang)}</div>
                        <div className="mt-0.5 text-[12.5px] text-muted">
                          {task.closed_reason ? CLOSED_REASON[task.closed_reason][lang] : label(TaskStatus, task.status, lang).toLowerCase()}
                          {task.completion_date ? ` ${t('on', 'le')} ${fmtDate(task.completion_date, lang)}` : ''}
                          {task.notes ? `, ${task.notes}` : ''}
                        </div>
                      </div>
                      {task.source !== 'rule' ? (
                        <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => quick(() => reopenTask(store, task), t('Task reopened', 'Tâche rouverte'))}>
                          {t('Reopen', 'Rouvrir')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Section>

        <Section title={t('Key dates', 'Dates clés')}>
          <FactsGrid
            items={[
              { label: t('Agreement', 'Accord'), value: deal.agreement_date ? fmtDate(deal.agreement_date, lang) : null },
              { label: t('Expected shipment', 'Expédition prévue'), value: deal.expected_shipment_date ? fmtDate(deal.expected_shipment_date, lang) : null },
              { label: t('Departure (ETD)', 'Départ (ETD)'), value: etd ? fmtDate(etd, lang) : null },
              { label: t('Arrival (ETA)', 'Arrivée (ETA)'), value: when(eta) },
              { label: t('Next deadline', 'Prochaine échéance'), value: nextDue ? <span className={cx(view.overdueTasks ? 'font-medium text-alert' : '')}>{when(nextDue)}</span> : null },
              { label: t('Last activity', 'Dernière activité'), value: view.lastActivity ? fmtRelative(view.lastActivity, today, lang) : null },
            ]}
          />
        </Section>

        <Section title={t('Key facts', 'Informations clés')}>
          <FactsGrid
            items={[
              { label: t('Type of deal', "Type d'affaire"), value: label(DealType, deal.deal_type, lang) },
              { label: t('Commodity', 'Marchandise'), value: commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : null },
              { label: t('Responsible', 'Responsable'), value: deal.responsible_person },
              { label: t('Product', 'Produit'), value: deal.product_description, wide: true },
              { label: t('Quantity bought', 'Quantité achetée'), value: deal.contracted_purchase_quantity !== null ? fmtQty(deal.contracted_purchase_quantity, deal.quantity_unit, lang) : null },
              { label: t('Quantity sold', 'Quantité vendue'), value: deal.contracted_sales_quantity !== null ? fmtQty(deal.contracted_sales_quantity, deal.quantity_unit, lang) : null },
              { label: t('Quantity tolerance', 'Tolérance de quantité'), value: deal.quantity_tolerance_pct !== null ? `± ${fmtNumber(deal.quantity_tolerance_pct, lang)} %` : null },
              { label: t('Purchase price', "Prix d'achat"), value: deal.purchase_price_per_unit !== null ? `${fmtMoney(deal.purchase_price_per_unit, deal.currency, lang)} / ${deal.quantity_unit ?? '?'}` : null },
              { label: t('Selling price', 'Prix de vente'), value: deal.selling_price_per_unit !== null ? `${fmtMoney(deal.selling_price_per_unit, deal.currency, lang)} / ${deal.quantity_unit ?? '?'}` : null },
              { label: t('Freight', 'Fret'), value: deal.booking_required ? t('Arranged by us (booking needed)', 'Organisé par nous (réservation nécessaire)') : t('Arranged by the counterparty', 'Organisé par la contrepartie') },
              { label: t('Purchase terms', "Conditions d'achat"), value: terms(deal.purchase_incoterm, deal.purchase_named_place) },
              { label: t('Sales terms', 'Conditions de vente'), value: terms(deal.sales_incoterm, deal.sales_named_place) },
              { label: t('Payment method', 'Mode de paiement'), value: deal.payment_method ? label(PaymentMethod, deal.payment_method, lang) : null },
              { label: t('Port of loading', 'Port de chargement'), value: deal.port_of_loading ? `${portLabel(deal.port_of_loading)} (${deal.port_of_loading})` : null },
              { label: t('Port of discharge', 'Port de déchargement'), value: deal.port_of_discharge ? `${portLabel(deal.port_of_discharge)} (${deal.port_of_discharge})` : null },
              { label: t('Payment terms', 'Conditions de paiement'), value: deal.payment_terms },
              { label: t('Origin', 'Origine'), value: deal.country_of_origin },
              { label: t('Destination', 'Destination'), value: deal.country_of_destination },
              { label: t('Created', 'Créée le'), value: deal.creation_date ? fmtDate(deal.creation_date, lang) : null },
              ...(deal.notes ? [{ label: t('Notes', 'Notes'), value: deal.notes, wide: true }] : []),
            ]}
          />
        </Section>
      </div>

      <div className="flex min-w-0 flex-col gap-12">
        <Section title={t('Money', 'Argent')} action={<QuietLink onClick={() => goTo('money')}>{t('Payments and costs', 'Paiements et coûts')}</QuietLink>}>
          {!cur ? (
            <Notice tone="wait">{t('No deal currency is set, so figures cannot be put together. Set it in Edit.', "Aucune devise n'est définie pour l'affaire : les montants ne peuvent pas être rapprochés. Définissez-la dans Modifier.")}</Notice>
          ) : (
            <div className="flex flex-col gap-5">
              <Figure
                value={fin.expectedGrossProfit !== null ? fmtMoney(fin.expectedGrossProfit, cur, lang) : '—'}
                label={t('Expected gross profit', 'Marge brute prévue')}
                tone={fin.expectedGrossProfit !== null && fin.expectedGrossProfit < 0 ? 'alert' : 'neutral'}
                hint={
                  <>
                    {fin.marginPct !== null ? t(`${fmtNumber(fin.marginPct, 'en', 1)}% margin`, `marge de ${fmtNumber(fin.marginPct, 'fr', 1)} %`) : null}
                    {fin.marginPct !== null && fin.profitPerUnit !== null ? ', ' : null}
                    {fin.profitPerUnit !== null ? `${fmtMoney(fin.profitPerUnit, cur, lang)} / ${fin.unit ?? '?'}` : null}
                    {!fin.complete && fin.expectedGrossProfit !== null ? <span className="block text-wait">{t('Incomplete: some figures are missing.', 'Incomplète : certains montants manquent.')}</span> : null}
                  </>
                }
              />
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4">
                <div>
                  <dt className="text-[12.5px] text-muted">{deal.deal_type === 'intermediary' ? t('Commission to receive', 'Commission à encaisser') : t('Still to receive', 'Reste à encaisser')}</dt>
                  <dd className="mt-0.5 text-[15px] font-medium font-tabular text-ink">{fmtMoney(fin.receivableOutstanding, cur, lang)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] text-muted">{t('Still to pay', 'Reste à payer')}</dt>
                  <dd className="mt-0.5 text-[15px] font-medium font-tabular text-ink">{fmtMoney(fin.payableOutstanding, cur, lang)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] text-muted">{t('Gross profit on invoices', 'Marge sur factures')}</dt>
                  <dd className="mt-0.5 text-[14px] font-tabular text-ink-2">{money(fin.actualGrossProfit)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] text-muted">{t('Received so far', 'Déjà encaissé')}</dt>
                  <dd className="mt-0.5 text-[14px] font-tabular text-ink-2">{fmtMoney(fin.revenueReceived, cur, lang)}</dd>
                </div>
              </dl>
              {fin.warnings.length ? (
                <p className="text-[13px] text-wait">
                  {t(`${fin.warnings.length} point(s) to check on the figures.`, `${fin.warnings.length} point(s) à vérifier sur les montants.`)}{' '}
                  <QuietLink onClick={() => goTo('money')}>{t('See', 'Voir')}</QuietLink>
                </p>
              ) : null}
            </div>
          )}
        </Section>

        <Section title={t('Recent changes', 'Derniers changements')} action={<QuietLink onClick={() => goTo('history')}>{t('All history', "Tout l'historique")}</QuietLink>}>
          {recent.length ? (
            <ol className="relative flex flex-col gap-4 border-l border-line pl-5">
              {recent.map((a) => (
                <li key={a.key} className="relative text-[13.5px]">
                  <span aria-hidden className="absolute -left-[24.5px] top-[7px] size-[8px] rounded-full bg-line-strong ring-4 ring-canvas" />
                  <div className="text-ink">
                    <span className="font-medium">{a.entityLabel}</span>
                    {a.actionLabel ? <span className="text-ink-2"> {a.actionLabel}</span> : null}
                  </div>
                  {a.changes.length ? (
                    <div className="mt-0.5 text-[12.5px] text-ink-2">
                      {a.changes.slice(0, 2).map((c, i) => (
                        <span key={i} className="block truncate">
                          {c.fieldLabel}
                          {lang === 'fr' ? ' : ' : ': '}
                          {c.to}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-0.5 text-[12.5px] text-muted">
                    {a.actorLabel}, {fmtDateTime(a.timestamp, lang)}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[13.5px] text-muted">{t('No activity yet.', 'Aucune activité pour le moment.')}</p>
          )}
        </Section>
      </div>
      {adding ? <TaskForm deal={deal} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
