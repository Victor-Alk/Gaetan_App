'use client';
/**
 * Performance of one company in each role it plays, from recorded dates only.
 * Every figure shows its sample size and its formula; no score is invented.
 */
import Link from 'next/link';
import { useMemo } from 'react';
import type { ReactNode } from 'react';
import { Badge, Card, EmptyState, KpiTile, Notice, SectionTitle } from '@/components/ui/ui';
import { ShipmentStatus, label } from '@/lib/domain/enums';
import type { Company } from '@/lib/domain/schemas';
import { customerAnalytics, forwarderAnalytics, supplierAnalytics, type VolumeRow } from '@/lib/engine/analytics';
import { fmtCurrencyMap, fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { MetricCard } from './MetricCard';

function Sub({ children }: { children: ReactNode }) {
  return (
    <div className="mt-5">
      <SectionTitle>{children}</SectionTitle>
    </div>
  );
}

export function VolumesTable({ rows, empty }: { rows: VolumeRow[]; empty: string }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  if (!rows.length) return <div className="py-3 text-[13px] text-muted">{empty}</div>;
  const name = (r: VolumeRow) => {
    const c = r.commodityId ? index.commodities.get(r.commodityId) : undefined;
    return c ? (lang === 'fr' ? c.name_fr : c.name_en) : (r.commodityText ?? r.commodityId ?? '—');
  };
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-[12px] text-muted">
            <th className="py-1.5 pr-3 font-medium">{t('Commodity', 'Marchandise')}</th>
            <th className="py-1.5 pr-3 text-right font-medium">{t('Volume', 'Volume')}</th>
            <th className="py-1.5 pr-3 text-right font-medium">{t('Contracts', 'Contrats')}</th>
            <th className="py-1.5 pr-3 text-right font-medium">{t('Average price per unit (weighted by quantity)', 'Prix moyen unitaire (pondéré par la quantité)')}</th>
            <th className="py-1.5 text-right font-medium">{t('Period', 'Période')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.commodityId}|${r.commodityText}|${r.unit}`} className="border-b border-line last:border-0 align-top">
              <td className="py-1.5 pr-3">{name(r)}</td>
              <td className="py-1.5 pr-3 text-right font-tabular">{fmtQty(r.quantity, r.unit, lang)}</td>
              <td className="py-1.5 pr-3 text-right font-tabular">{r.contracts}</td>
              <td className="py-1.5 pr-3 text-right font-tabular">
                {r.prices.length ? (
                  r.prices.map((p) => (
                    <div key={p.currency} title={t(`${p.n} priced contract(s); lowest ${p.min}, highest ${p.max}`, `${p.n} contrat(s) avec prix ; min ${p.min}, max ${p.max}`)}>
                      {fmtMoney(p.avg, p.currency, lang)} / {r.unit} <span className="text-[11.5px] text-muted">(n = {p.n}{p.n > 1 ? ` · ${fmtNumber(p.min, lang)}–${fmtNumber(p.max, lang)}` : ''})</span>
                    </div>
                  ))
                ) : (
                  <span className="text-faint">{t('No price recorded', 'Aucun prix enregistré')}</span>
                )}
              </td>
              <td className="py-1.5 text-right text-[12px] text-muted">{r.firstDate ? `${fmtDate(r.firstDate, lang)}${r.lastDate && r.lastDate !== r.firstDate ? ` → ${fmtDate(r.lastDate, lang)}` : ''}` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SupplierSection({ company }: { company: Company }) {
  const { t, l } = useT();
  const { index, today, settings } = useWorkspace();
  const a = useMemo(() => supplierAnalytics(index, company.company_id, today, settings), [index, company.company_id, today, settings]);
  return (
    <Card title={t('As a supplier', 'En tant que fournisseur')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard metric={a.loadingDelay} />
        <MetricCard metric={a.onTime} />
        <MetricCard metric={a.draftDocs} />
        <MetricCard metric={a.corrections} />
      </div>
      <Sub>{t('Outstanding issues', 'Points en suspens')}</Sub>
      {a.issues.length ? (
        <ul className="mb-4 space-y-1 text-[13px]">
          {a.issues.map((i, n) => (
            <li key={n} className="flex items-start gap-2">
              <Badge tone={i.kind === 'task_overdue' || i.kind === 'loading_overdue' ? 'alert' : 'wait'}>{i.date ?? '—'}</Badge>
              {i.dealId ? (
                <Link href={routes.deal(i.dealId)} className="hover:text-accent hover:underline">
                  {l(i.label)}
                </Link>
              ) : (
                <span>{l(i.label)}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-[13px] text-muted">{t('Nothing outstanding.', 'Rien en suspens.')}</p>
      )}
      <Sub>{t('Purchases: volumes and prices', 'Achats : volumes et prix')}</Sub>
      <VolumesTable rows={a.purchases} empty={t('No purchase contract with this supplier yet.', "Aucun contrat d'achat avec ce fournisseur pour l'instant.")} />
    </Card>
  );
}

function CustomerSection({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const a = useMemo(() => customerAnalytics(index, company.company_id), [index, company.company_id]);
  return (
    <Card title={t('As a customer', 'En tant que client')}>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiTile label={t('Total contracted sales', 'Ventes contractées')} value={<span className="text-[17px]">{fmtCurrencyMap(a.contracted.byCurrency, lang)}</span>} hint={t(`${a.contracted.contracts} contract(s)`, `${a.contracted.contracts} contrat(s)`)} />
        <KpiTile label={t('Payments received', 'Paiements reçus')} value={<span className="text-[17px]">{fmtCurrencyMap(a.received, lang)}</span>} />
        <KpiTile label={t('Outstanding receivables', 'Créances en cours')} value={<span className="text-[17px]">{fmtCurrencyMap(a.receivable, lang)}</span>} tone={a.receivable.size ? 'wait' : 'neutral'} />
      </div>
      {a.contracted.withoutValue ? <p className="mb-3 text-[12px] text-muted">{t(`${a.contracted.withoutValue} contract(s) without a recorded value are not included.`, `${a.contracted.withoutValue} contrat(s) sans valeur enregistrée ne sont pas inclus.`)}</p> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MetricCard metric={a.approval} extra={a.approval.n ? t(`from ${a.approvalShipments} shipment(s)`, `sur ${a.approvalShipments} expédition(s)`) : null} />
        <MetricCard metric={a.paymentDelay} />
      </div>
      <Sub>{t('Sales: volumes and prices', 'Ventes : volumes et prix')}</Sub>
      <VolumesTable rows={a.sales} empty={t('No sales contract with this customer yet.', 'Aucun contrat de vente avec ce client pour l’instant.')} />
    </Card>
  );
}

function ForwarderSection({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index, settings } = useWorkspace();
  const a = useMemo(() => forwarderAnalytics(index, company.company_id, settings), [index, company.company_id, settings]);
  const dealRef = (id: string | null) => (id ? (index.deals.get(id)?.deal_reference ?? id) : '—');
  return (
    <Card title={t('As a freight forwarder', 'En tant que transitaire')}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="col-span-2">
          <MetricCard metric={a.confirmation} />
        </div>
        <KpiTile label={t('Bookings', 'Réservations')} value={a.bookings} />
        <KpiTile label={t('Amended', 'Modifiées')} value={a.amended} />
        <KpiTile label={t('Cancelled or replaced', 'Annulées ou remplacées')} value={a.cancelled + a.replaced} hint={a.replaced ? t(`${a.replaced} replaced`, `${a.replaced} remplacée(s)`) : undefined} />
      </div>

      <Sub>{t('Freight cost per container', 'Coût du fret par conteneur')}</Sub>
      {a.freight.length ? (
        <div className="scroll-thin mb-4 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[12px] text-muted">
                <th className="py-1.5 pr-3 font-medium">{t('Container type', 'Type de conteneur')}</th>
                <th className="py-1.5 pr-3 text-right font-medium">{t('Average per container', 'Moyenne par conteneur')}</th>
                <th className="py-1.5 pr-3 text-right font-medium">{t('Lowest – highest', 'Min – max')}</th>
                <th className="py-1.5 text-right font-medium">n</th>
              </tr>
            </thead>
            <tbody>
              {a.freight.map((f) => (
                <tr key={`${f.containerType}|${f.currency}`} className="border-b border-line last:border-0" title={t('Booking freight cost ÷ number of containers, averaged over bookings', 'Fret de la réservation ÷ nombre de conteneurs, moyenne sur les réservations')}>
                  <td className="py-1.5 pr-3">{f.containerType || t('Not stated', 'Non précisé')}</td>
                  <td className="py-1.5 pr-3 text-right font-tabular">{fmtMoney(f.avgPerContainer, f.currency, lang)}</td>
                  <td className="py-1.5 pr-3 text-right font-tabular text-muted">
                    {fmtMoney(f.min, f.currency, lang)} – {fmtMoney(f.max, f.currency, lang)}
                  </td>
                  <td className="py-1.5 text-right font-tabular">
                    {f.n} <span className="text-muted">({t(`${f.containers} containers`, `${f.containers} conteneurs`)})</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mb-4 text-[13px] text-muted">{t('Not enough data: no booking with both a freight cost and a number of containers.', 'Pas assez de données : aucune réservation avec un fret et un nombre de conteneurs.')}</p>
      )}

      <Sub>{t('Ongoing shipments', 'Expéditions en cours')}</Sub>
      {a.ongoing.length ? (
        <ul className="mb-4 space-y-1 text-[13px]">
          {a.ongoing.map((s) => (
            <li key={s.shipment_id} className="flex flex-wrap items-center gap-2">
              <Link href={s.deal_id ? routes.deal(s.deal_id, 'shipments') : routes.tracking(s.shipment_id)} className="font-medium hover:text-accent hover:underline">
                {s.shipment_reference ?? dealRef(s.deal_id)}
              </Link>
              <Badge tone="info">{label(ShipmentStatus, s.shipment_status, lang)}</Badge>
              <span className="text-muted">{[s.vessel_name, s.estimated_arrival ? `ETA ${fmtDate(s.estimated_arrival, lang)}` : null].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-[13px] text-muted">{t('None.', 'Aucune.')}</p>
      )}

      <Sub>{t('Delayed shipments', 'Expéditions retardées')}</Sub>
      {a.delayed.length ? (
        <>
          <ul className="space-y-1 text-[13px]">
            {a.delayed.map((d) => (
              <li key={d.shipment.shipment_id} className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.shipment.shipment_reference ?? dealRef(d.shipment.deal_id)}</span>
                {d.departureDelay && d.departureDelay > 0 ? <Badge tone="wait">{t(`Departed ${d.departureDelay} d after booked ETD`, `Parti ${d.departureDelay} j après l’ETD réservée`)}</Badge> : null}
                {d.etaSlip && d.etaSlip > 0 ? <Badge tone="wait">{t(`ETA moved +${d.etaSlip} d`, `ETA décalée de +${d.etaSlip} j`)}</Badge> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-muted">{t('The cause of a delay (forwarder, shipping line, port, supplier) is not recorded, so these delays are listed but not counted against the forwarder.', 'La cause d’un retard (transitaire, compagnie, port, fournisseur) n’est pas enregistrée : ces retards sont listés mais pas imputés au transitaire.')}</p>
        </>
      ) : (
        <p className="text-[13px] text-muted">{t('None recorded.', 'Aucun enregistré.')}</p>
      )}
    </Card>
  );
}

export function CompanyPerformance({ company }: { company: Company }) {
  const { t } = useT();
  const supplier = company.roles.includes('supplier');
  const customer = company.roles.includes('customer');
  const forwarder = company.roles.includes('freight_forwarder');
  if (!supplier && !customer && !forwarder)
    return <EmptyState title={t('No performance indicators for this kind of partner', 'Pas d’indicateurs pour ce type de partenaire')}>{t('Indicators are calculated for suppliers, customers and freight forwarders.', 'Les indicateurs sont calculés pour les fournisseurs, clients et transitaires.')}</EmptyState>;
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info">{t('Figures come only from dates recorded in TradeDesk. Tap ⓘ on a figure to see how it is calculated and each observation behind it. “Not enough data” means nothing has been recorded yet.', 'Les chiffres viennent uniquement des dates enregistrées dans TradeDesk. Touchez ⓘ pour voir le mode de calcul et chaque observation. « Pas assez de données » signifie que rien n’a encore été enregistré.')}</Notice>
      {customer ? <CustomerSection company={company} /> : null}
      {supplier ? <SupplierSection company={company} /> : null}
      {forwarder ? <ForwarderSection company={company} /> : null}
    </div>
  );
}
