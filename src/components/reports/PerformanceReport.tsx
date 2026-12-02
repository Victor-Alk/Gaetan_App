'use client';
/**
 * Supplier, customer and freight-forwarder performance side by side. Every average shows its
 * sample size; the "?" next to a column title explains how it is calculated.
 */
import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { InfoTip, MetricValue, useSampleText } from '@/components/companies/MetricCard';
import { Card, Section, cx } from '@/components/ui/ui';
import { customerAnalytics, forwarderAnalytics, supplierAnalytics, type Metric } from '@/lib/engine/analytics';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TD, TH } from './ProfitabilityReport';

function Cell({ m }: { m: Metric }) {
  const { l } = useT();
  const sample = useSampleText();
  return (
    <td className={cx(TD, 'text-right')} title={l(m.formula)}>
      <MetricValue metric={m} className={m.value === null ? 'text-[13.5px]' : 'text-ink'} />
      {m.n ? <div className="text-[13px] text-muted">{sample(m)}</div> : null}
    </td>
  );
}

function Th({ children, m, left }: { children: ReactNode; m?: Metric; left?: boolean }) {
  const { t, l } = useT();
  return (
    <th className={cx(TH, !left && 'text-right')}>
      <span className="inline-flex items-center gap-1.5">
        {children}
        {m ? (
          <InfoTip label={t('How this is calculated', 'Mode de calcul')} title={l(m.formula)}>
            {l(m.formula)}
          </InfoTip>
        ) : null}
      </span>
    </th>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[14.5px] text-muted">{children}</p>;
}

export function PerformanceReport() {
  const { t, lang } = useT();
  const { index, db, today, settings } = useWorkspace();
  const suppliers = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('supplier')).map((c) => ({ c, a: supplierAnalytics(index, c.company_id, today, settings) })), [db.companies, index, today, settings]);
  const customers = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('customer')).map((c) => ({ c, a: customerAnalytics(index, c.company_id) })), [db.companies, index]);
  const forwarders = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('freight_forwarder')).map((c) => ({ c, a: forwarderAnalytics(index, c.company_id, settings) })), [db.companies, index, settings]);
  const name = (id: string, n: string) => (
    <Link href={routes.company(id, 'performance')} className="font-medium text-ink hover:text-accent hover:underline">
      {n}
    </Link>
  );
  const s0 = suppliers[0]?.a;
  const c0 = customers[0]?.a;
  const f0 = forwarders[0]?.a;
  const first = cx(TD, 'sticky left-0 z-[1] min-w-[10.5rem] bg-surface');
  const firstTh = cx(TH, 'sticky left-0 z-10 bg-surface');

  return (
    <div className="flex flex-col gap-12">
      <p className="-mb-4 max-w-[75ch] text-[14.5px] text-muted">
        {t('Averages come only from recorded dates, with the number of cases behind each one. No overall score is computed. Open a company to see every case.', 'Les moyennes viennent uniquement des dates enregistrées, avec le nombre de cas derrière chacune. Aucune note globale n’est calculée. Ouvrez une société pour voir chaque cas.')}
      </p>

      <Section title={t('Suppliers', 'Fournisseurs')}>
        {suppliers.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={firstTh}>{t('Supplier', 'Fournisseur')}</th>
                    <Th>{t('Shipments', 'Expéditions')}</Th>
                    <Th m={s0?.loadingDelay}>{t('Loading delay', 'Retard au chargement')}</Th>
                    <Th m={s0?.onTime}>{t('Loaded on time', 'Chargées à temps')}</Th>
                    <Th m={s0?.draftDocs}>{t('Draft documents', 'Documents provisoires')}</Th>
                    <Th m={s0?.corrections}>{t('Corrections', 'Corrections')}</Th>
                    <Th>{t('Open points', 'Points ouverts')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map(({ c, a }) => (
                    <tr key={c.company_id} className="border-b border-line last:border-0">
                      <td className={first}>{name(c.company_id, c.company_name)}</td>
                      <td className={cx(TD, 'text-right font-tabular')}>{a.shipments}</td>
                      <Cell m={a.loadingDelay} />
                      <Cell m={a.onTime} />
                      <Cell m={a.draftDocs} />
                      <Cell m={a.corrections} />
                      <td className={cx(TD, 'text-right font-tabular', a.issues.length ? 'font-semibold text-wait' : 'text-faint')}>{a.issues.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : (
          <Empty>{t('No supplier recorded.', 'Aucun fournisseur enregistré.')}</Empty>
        )}
      </Section>

      <Section title={t('Freight forwarders', 'Transitaires')} description={t('Delays are listed without being counted against the forwarder: their cause is not recorded.', 'Les retards sont listés sans être imputés au transitaire : leur cause n’est pas enregistrée.')}>
        {forwarders.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={firstTh}>{t('Freight forwarder', 'Transitaire')}</th>
                    <Th>{t('Bookings', 'Réservations')}</Th>
                    <Th m={f0?.confirmation}>{t('Confirmation time', 'Délai de confirmation')}</Th>
                    <Th>{t('Amended, cancelled, replaced', 'Modifiées, annulées, remplacées')}</Th>
                    <Th>{t('Freight per container', 'Fret par conteneur')}</Th>
                    <Th>{t('Under way', 'En cours')}</Th>
                    <Th>{t('Delayed', 'Retardées')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {forwarders.map(({ c, a }) => (
                    <tr key={c.company_id} className="border-b border-line last:border-0">
                      <td className={first}>{name(c.company_id, c.company_name)}</td>
                      <td className={cx(TD, 'text-right font-tabular')}>{a.bookings}</td>
                      <Cell m={a.confirmation} />
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                        {a.amended}, {a.cancelled}, {a.replaced}
                      </td>
                      <td className={cx(TD, 'text-right font-tabular')}>
                        {a.freight.length ? (
                          a.freight.map((f) => (
                            <div key={`${f.containerType}|${f.currency}`} className="whitespace-nowrap">
                              {fmtMoney(f.avgPerContainer, f.currency, lang)}
                              <span className="block text-[13px] text-muted">
                                {f.containerType || '?'}, {t(`on ${f.n} booking(s)`, `sur ${f.n} réservation(s)`)}
                              </span>
                            </div>
                          ))
                        ) : (
                          <span className="text-[13.5px] text-faint">{t('Not enough data', 'Pas assez de données')}</span>
                        )}
                      </td>
                      <td className={cx(TD, 'text-right font-tabular')}>{a.ongoing.length}</td>
                      <td className={cx(TD, 'text-right font-tabular', a.delayed.length ? 'text-wait' : 'text-faint')}>{a.delayed.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : (
          <Empty>{t('No freight forwarder recorded.', 'Aucun transitaire enregistré.')}</Empty>
        )}
      </Section>

      <Section title={t('Customers', 'Clients')}>
        {customers.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={firstTh}>{t('Customer', 'Client')}</th>
                    <Th m={c0?.approval}>{t('Document approval time', 'Délai d’approbation des documents')}</Th>
                    <Th m={c0?.paymentDelay}>{t('Payment delay', 'Retard de paiement')}</Th>
                    <Th>{t('Still to receive', 'Reste à recevoir')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map(({ c, a }) => (
                    <tr key={c.company_id} className="border-b border-line last:border-0">
                      <td className={first}>{name(c.company_id, c.company_name)}</td>
                      <Cell m={a.approval} />
                      <Cell m={a.paymentDelay} />
                      <td className={cx(TD, 'text-right font-tabular')}>
                        {a.receivable.size ? (
                          [...a.receivable.entries()].map(([cur, v]) => (
                            <div key={cur} className="whitespace-nowrap">
                              {fmtMoney(v, cur, lang)}
                            </div>
                          ))
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : (
          <Empty>{t('No customer recorded.', 'Aucun client enregistré.')}</Empty>
        )}
      </Section>
    </div>
  );
}
