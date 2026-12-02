'use client';
/**
 * Performance of one company in each role it plays, from recorded dates only.
 * Every figure shows its sample size and, behind "?", its formula; no score is invented.
 */
import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { Card, Dot, cx } from '@/components/ui/ui';
import { ShipmentStatus, label } from '@/lib/domain/enums';
import type { Company } from '@/lib/domain/schemas';
import { customerAnalytics, forwarderAnalytics, supplierAnalytics, type VolumeRow } from '@/lib/engine/analytics';
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { MetricFigure, StatFigure } from './MetricCard';

const TH = 'px-4 py-2.5 text-[13.5px] font-medium text-muted';
const TD = 'px-4 py-2.5 align-top';

function RoleBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <h3 className="text-[15px] font-semibold text-ink-2">{title}</h3>
      {children}
    </div>
  );
}

function Figures({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return <div className={cx('grid grid-cols-2 gap-x-6 gap-y-5', cols === 3 ? 'sm:grid-cols-3' : cols === 4 ? 'sm:grid-cols-4' : '')}>{children}</div>;
}

function SubTitle({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-[14px] font-medium text-ink-2">{children}</div>;
}

/** Amounts per currency, one per line. */
function Amounts({ m }: { m: Map<string, number> }) {
  const { lang } = useT();
  if (!m.size) return <>—</>;
  return (
    <>
      {[...m.entries()].map(([c, v]) => (
        <span key={c} className="block whitespace-nowrap text-[18px] sm:text-[20px]">
          {fmtMoney(v, c, lang)}
        </span>
      ))}
    </>
  );
}

export function VolumesTable({ rows, empty }: { rows: VolumeRow[]; empty: string }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  if (!rows.length) return <p className="text-[14px] text-muted">{empty}</p>;
  const name = (r: VolumeRow) => {
    const c = r.commodityId ? index.commodities.get(r.commodityId) : undefined;
    return c ? (lang === 'fr' ? c.name_fr : c.name_en) : (r.commodityText ?? r.commodityId ?? '—');
  };
  return (
    <Card padded={false}>
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full text-[14.5px]">
          <thead>
            <tr className="border-b border-line text-left">
              <th className={TH}>{t('Commodity', 'Marchandise')}</th>
              <th className={cx(TH, 'text-right')}>{t('Volume', 'Volume')}</th>
              <th className={cx(TH, 'text-right')}>{t('Average price', 'Prix moyen')}</th>
              <th className={cx(TH, 'text-right')}>{t('Period', 'Période')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.commodityId}|${r.commodityText}|${r.unit}`} className="border-b border-line last:border-0">
                <td className={TD}>
                  <div className="text-ink">{name(r)}</div>
                  <div className="text-[13px] text-muted">{t(`${r.contracts} contract(s)`, `${r.contracts} contrat(s)`)}</div>
                </td>
                <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtQty(r.quantity, r.unit, lang)}</td>
                <td className={cx(TD, 'text-right font-tabular')}>
                  {r.prices.length ? (
                    r.prices.map((p) => (
                      <div key={p.currency} className="whitespace-nowrap" title={t(`Weighted by quantity; ${p.n} priced contract(s)`, `Pondéré par la quantité ; ${p.n} contrat(s) avec prix`)}>
                        {fmtMoney(p.avg, p.currency, lang)}/{r.unit}
                        {p.n > 1 ? (
                          <span className="block text-[13px] text-muted">
                            {t(`from ${fmtNumber(p.min, lang)} to ${fmtNumber(p.max, lang)}`, `de ${fmtNumber(p.min, lang)} à ${fmtNumber(p.max, lang)}`)}
                          </span>
                        ) : null}
                      </div>
                    ))
                  ) : (
                    <span className="text-faint">{t('No price recorded', 'Aucun prix enregistré')}</span>
                  )}
                </td>
                <td className={cx(TD, 'whitespace-nowrap text-right text-[13.5px] text-muted')}>
                  {r.firstDate ? (
                    <>
                      {fmtDate(r.firstDate, lang)}
                      {r.lastDate && r.lastDate !== r.firstDate ? <span className="block">{t(`to ${fmtDate(r.lastDate, lang)}`, `au ${fmtDate(r.lastDate, lang)}`)}</span> : null}
                    </>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function SupplierSection({ company }: { company: Company }) {
  const { t, l, lang } = useT();
  const { index, today, settings } = useWorkspace();
  const a = useMemo(() => supplierAnalytics(index, company.company_id, today, settings), [index, company.company_id, today, settings]);
  // Overdue follow-ups are already listed with the company's follow-ups; keep the other open points.
  const issues = a.issues.filter((i) => i.kind !== 'task_overdue');
  return (
    <RoleBlock title={t('As a supplier', 'En tant que fournisseur')}>
      <Figures>
        <MetricFigure metric={a.loadingDelay} />
        <MetricFigure metric={a.onTime} />
        <MetricFigure metric={a.draftDocs} />
        <MetricFigure metric={a.corrections} />
      </Figures>
      <div>
        <SubTitle>{t('Still open with them', 'Encore en suspens avec eux')}</SubTitle>
        {issues.length ? (
          <ul className="flex flex-col gap-1.5 text-[14.5px]">
            {issues.map((i, n) => {
              const late = i.kind === 'task_overdue' || i.kind === 'loading_overdue';
              return (
                <li key={n} className="flex items-start gap-2.5">
                  <Dot tone={late ? 'alert' : 'wait'} className="mt-[7px]" />
                  <span className="min-w-0">
                    {i.dealId ? (
                      <Link href={routes.deal(i.dealId)} className="text-ink hover:text-accent hover:underline">
                        {l(i.label)}
                      </Link>
                    ) : (
                      l(i.label)
                    )}
                    {i.date ? <span className={cx('ml-2 whitespace-nowrap text-[13.5px]', late ? 'text-alert' : 'text-muted')}>{fmtDate(i.date, lang)}</span> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">{t('Nothing outstanding.', 'Rien en suspens.')}</p>
        )}
      </div>
      <div>
        <SubTitle>{t('What we bought from them', 'Ce que nous leur avons acheté')}</SubTitle>
        <VolumesTable rows={a.purchases} empty={t('No purchase contract with this supplier yet.', "Aucun contrat d'achat avec ce fournisseur pour l'instant.")} />
      </div>
    </RoleBlock>
  );
}

function CustomerSection({ company }: { company: Company }) {
  const { t } = useT();
  const { index } = useWorkspace();
  const a = useMemo(() => customerAnalytics(index, company.company_id), [index, company.company_id]);
  return (
    <RoleBlock title={t('As a customer', 'En tant que client')}>
      <Figures>
        <StatFigure value={<Amounts m={a.contracted.byCurrency} />} label={t('Contracted sales', 'Ventes contractées')} hint={t(`${a.contracted.contracts} contract(s)`, `${a.contracted.contracts} contrat(s)`)} />
        <StatFigure value={<Amounts m={a.received} />} label={t('Payments received', 'Paiements reçus')} />
        <MetricFigure metric={a.approval} extra={a.approval.n ? t(`${a.approvalShipments} shipment(s)`, `${a.approvalShipments} expédition(s)`) : null} />
        <MetricFigure metric={a.paymentDelay} />
      </Figures>
      {a.contracted.withoutValue ? <p className="-mt-2 text-[13.5px] text-muted">{t(`${a.contracted.withoutValue} contract(s) without a recorded value are not included in contracted sales.`, `${a.contracted.withoutValue} contrat(s) sans valeur enregistrée ne sont pas comptés dans les ventes.`)}</p> : null}
      <div>
        <SubTitle>{t('What we sold them', 'Ce que nous leur avons vendu')}</SubTitle>
        <VolumesTable rows={a.sales} empty={t('No sales contract with this customer yet.', 'Aucun contrat de vente avec ce client pour l’instant.')} />
      </div>
    </RoleBlock>
  );
}

function ForwarderSection({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index, settings } = useWorkspace();
  const a = useMemo(() => forwarderAnalytics(index, company.company_id, settings), [index, company.company_id, settings]);
  const dealRef = (id: string | null) => (id ? (index.deals.get(id)?.deal_reference ?? id) : '—');
  return (
    <RoleBlock title={t('As a freight forwarder', 'En tant que transitaire')}>
      <Figures>
        <MetricFigure metric={a.confirmation} />
        <StatFigure value={a.bookings} label={t('Bookings', 'Réservations')} />
        <StatFigure value={a.amended} label={t('Amended', 'Modifiées')} />
        <StatFigure value={a.cancelled + a.replaced} label={t('Cancelled or replaced', 'Annulées ou remplacées')} hint={a.replaced ? t(`${a.replaced} replaced`, `dont ${a.replaced} remplacée(s)`) : undefined} />
      </Figures>

      <div>
        <SubTitle>{t('Freight cost per container', 'Coût du fret par conteneur')}</SubTitle>
        {a.freight.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={TH}>{t('Container type', 'Type de conteneur')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Average', 'Moyenne')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Lowest and highest', 'Plus bas et plus haut')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Bookings', 'Réservations')}</th>
                  </tr>
                </thead>
                <tbody>
                  {a.freight.map((f) => (
                    <tr key={`${f.containerType}|${f.currency}`} className="border-b border-line last:border-0" title={t('Booking freight cost ÷ number of containers, averaged over bookings', 'Fret de la réservation ÷ nombre de conteneurs, moyenne sur les réservations')}>
                      <td className={TD}>{f.containerType || t('Not stated', 'Non précisé')}</td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular font-medium')}>{fmtMoney(f.avgPerContainer, f.currency, lang)}</td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular text-muted')}>
                        {fmtMoney(f.min, f.currency, lang)} {t('to', 'à')} {fmtMoney(f.max, f.currency, lang)}
                      </td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                        {f.n}
                        <span className="block text-[13px] text-muted">{t(`${f.containers} containers`, `${f.containers} conteneurs`)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : (
          <p className="text-[14px] text-muted">{t('Not enough data: no booking with both a freight cost and a number of containers.', 'Pas assez de données : aucune réservation avec un fret et un nombre de conteneurs.')}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div>
          <SubTitle>{t('Shipments under way', 'Expéditions en cours')}</SubTitle>
          {a.ongoing.length ? (
            <ul className="flex flex-col gap-2 text-[14.5px]">
              {a.ongoing.map((s) => (
                <li key={s.shipment_id} className="flex items-start gap-2.5">
                  <Dot tone="info" className="mt-[7px]" />
                  <span className="min-w-0">
                    <Link href={s.deal_id ? routes.deal(s.deal_id, 'shipments') : routes.tracking(s.shipment_id)} className="font-medium text-ink hover:text-accent hover:underline">
                      {s.shipment_reference ?? dealRef(s.deal_id)}
                    </Link>{' '}
                    <span className="text-ink-2">{label(ShipmentStatus, s.shipment_status, lang).toLowerCase()}</span>
                    {s.vessel_name || s.estimated_arrival ? (
                      <span className="block text-[13.5px] text-muted">
                        {[s.vessel_name, s.estimated_arrival ? t(`arrival expected ${fmtDate(s.estimated_arrival, lang)}`, `arrivée prévue le ${fmtDate(s.estimated_arrival, lang)}`) : null].filter(Boolean).join(', ')}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">{t('None.', 'Aucune.')}</p>
          )}
        </div>
        <div>
          <SubTitle>{t('Delayed shipments', 'Expéditions retardées')}</SubTitle>
          {a.delayed.length ? (
            <>
              <ul className="flex flex-col gap-2 text-[14.5px]">
                {a.delayed.map((d) => (
                  <li key={d.shipment.shipment_id} className="flex items-start gap-2.5">
                    <Dot tone="wait" className="mt-[7px]" />
                    <span className="min-w-0">
                      <span className="font-medium text-ink">{d.shipment.shipment_reference ?? dealRef(d.shipment.deal_id)}</span>
                      {d.departureDelay && d.departureDelay > 0 ? <span className="block text-[13.5px] text-ink-2">{t(`Departed ${d.departureDelay} days after the booked departure`, `Parti ${d.departureDelay} j après le départ réservé`)}</span> : null}
                      {d.etaSlip && d.etaSlip > 0 ? <span className="block text-[13.5px] text-ink-2">{t(`Arrival moved back ${d.etaSlip} days`, `Arrivée repoussée de ${d.etaSlip} j`)}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[13.5px] text-muted">{t('The cause of a delay (forwarder, shipping line, port, supplier) is not recorded, so these delays are listed but not counted against the forwarder.', 'La cause d’un retard (transitaire, compagnie, port, fournisseur) n’est pas enregistrée : ces retards sont listés mais pas imputés au transitaire.')}</p>
            </>
          ) : (
            <p className="text-[14px] text-muted">{t('None recorded.', 'Aucun enregistré.')}</p>
          )}
        </div>
      </div>
    </RoleBlock>
  );
}

/** True when the company plays a role for which indicators exist. */
export function hasPerformance(company: Company): boolean {
  return company.roles.some((r) => r === 'supplier' || r === 'customer' || r === 'freight_forwarder');
}

export function CompanyPerformance({ company }: { company: Company }) {
  const { t } = useT();
  if (!hasPerformance(company)) return <p className="text-[14.5px] text-muted">{t('Indicators are calculated for suppliers, customers and freight forwarders.', 'Les indicateurs sont calculés pour les fournisseurs, clients et transitaires.')}</p>;
  return (
    <div className="flex flex-col gap-10">
      {company.roles.includes('customer') ? <CustomerSection company={company} /> : null}
      {company.roles.includes('supplier') ? <SupplierSection company={company} /> : null}
      {company.roles.includes('freight_forwarder') ? <ForwarderSection company={company} /> : null}
    </div>
  );
}
