'use client';
/**
 * Supplier, customer and freight-forwarder performance side by side. Every average shows its
 * sample size; hover (or open the company) to see the formula.
 */
import Link from 'next/link';
import { useMemo } from 'react';
import { MetricValue } from '@/components/companies/MetricCard';
import { Card, Notice } from '@/components/ui/ui';
import { customerAnalytics, forwarderAnalytics, supplierAnalytics, type Metric } from '@/lib/engine/analytics';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

function Cell({ m }: { m: Metric }) {
  const { l } = useT();
  return (
    <td className="px-3 py-1.5 text-right" title={l(m.formula)}>
      <MetricValue metric={m} />
      <div className="text-[11px] text-muted">n = {m.n}</div>
    </td>
  );
}

function Th({ children, m }: { children: string; m?: Metric }) {
  const { l } = useT();
  return (
    <th className="px-3 py-1.5 text-right font-medium" title={m ? l(m.formula) : undefined}>
      {children}
    </th>
  );
}

export function PerformanceReport() {
  const { t, lang } = useT();
  const { index, db, today, settings } = useWorkspace();
  const suppliers = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('supplier')).map((c) => ({ c, a: supplierAnalytics(index, c.company_id, today, settings) })), [db.companies, index, today, settings]);
  const customers = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('customer')).map((c) => ({ c, a: customerAnalytics(index, c.company_id) })), [db.companies, index]);
  const forwarders = useMemo(() => db.companies.filter((c) => !c.archived && c.roles.includes('freight_forwarder')).map((c) => ({ c, a: forwarderAnalytics(index, c.company_id, settings) })), [db.companies, index, settings]);
  const name = (id: string, n: string) => (
    <Link href={`${routes.company(id)}&tab=performance`} className="font-medium hover:text-accent hover:underline">
      {n}
    </Link>
  );
  const s0 = suppliers[0]?.a;
  const c0 = customers[0]?.a;
  const f0 = forwarders[0]?.a;

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info">{t('Averages are calculated only from recorded dates; n is the number of observations behind each figure. Hover a column title for its formula. No overall score is computed.', 'Les moyennes viennent uniquement des dates enregistrées ; n est le nombre d’observations derrière chaque chiffre. Survolez un titre de colonne pour sa formule. Aucune note globale n’est calculée.')}</Notice>

      <Card title={t('Suppliers', 'Fournisseurs')} padded={false}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                <th className="px-3 py-1.5 font-medium">{t('Supplier', 'Fournisseur')}</th>
                <Th>{t('Shipments', 'Expéditions')}</Th>
                <Th m={s0?.loadingDelay}>{t('Loading delay', 'Retard au chargement')}</Th>
                <Th m={s0?.onTime}>{t('Loaded on time', 'Chargées à temps')}</Th>
                <Th m={s0?.draftDocs}>{t('Draft documents after departure', 'Documents provisoires après départ')}</Th>
                <Th m={s0?.corrections}>{t('Time to correct documents', 'Délai de correction')}</Th>
                <Th>{t('Open issues', 'Points ouverts')}</Th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map(({ c, a }) => (
                <tr key={c.company_id} className="border-b border-line last:border-0">
                  <td className="px-3 py-1.5">{name(c.company_id, c.company_name)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{a.shipments}</td>
                  <Cell m={a.loadingDelay} />
                  <Cell m={a.onTime} />
                  <Cell m={a.draftDocs} />
                  <Cell m={a.corrections} />
                  <td className={`px-3 py-1.5 text-right font-tabular ${a.issues.length ? 'font-semibold text-wait' : ''}`}>{a.issues.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!suppliers.length ? <div className="px-4 py-5 text-[13px] text-muted">{t('No supplier recorded.', 'Aucun fournisseur enregistré.')}</div> : null}
      </Card>

      <Card title={t('Freight forwarders', 'Transitaires')} padded={false}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                <th className="px-3 py-1.5 font-medium">{t('Freight forwarder', 'Transitaire')}</th>
                <Th>{t('Bookings', 'Réservations')}</Th>
                <Th m={f0?.confirmation}>{t('Booking confirmation time', 'Délai de confirmation')}</Th>
                <Th>{t('Amended / cancelled / replaced', 'Modifiées / annulées / remplacées')}</Th>
                <Th>{t('Average freight per container', 'Fret moyen par conteneur')}</Th>
                <Th>{t('Ongoing', 'En cours')}</Th>
                <Th>{t('Delayed (cause not recorded)', 'Retardées (cause non enregistrée)')}</Th>
              </tr>
            </thead>
            <tbody>
              {forwarders.map(({ c, a }) => (
                <tr key={c.company_id} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-1.5">{name(c.company_id, c.company_name)}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{a.bookings}</td>
                  <Cell m={a.confirmation} />
                  <td className="px-3 py-1.5 text-right font-tabular">
                    {a.amended} / {a.cancelled} / {a.replaced}
                  </td>
                  <td className="px-3 py-1.5 text-right font-tabular">
                    {a.freight.length ? (
                      a.freight.map((f) => (
                        <div key={`${f.containerType}|${f.currency}`} className="whitespace-nowrap">
                          {fmtMoney(f.avgPerContainer, f.currency, lang)} <span className="text-[11.5px] text-muted">{f.containerType || '?'} · n = {f.n}</span>
                        </div>
                      ))
                    ) : (
                      <span className="text-faint">{t('Not enough data', 'Pas assez de données')}</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right font-tabular">{a.ongoing.length}</td>
                  <td className="px-3 py-1.5 text-right font-tabular">{a.delayed.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!forwarders.length ? <div className="px-4 py-5 text-[13px] text-muted">{t('No freight forwarder recorded.', 'Aucun transitaire enregistré.')}</div> : null}
      </Card>

      <Card title={t('Customers', 'Clients')} padded={false}>
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                <th className="px-3 py-1.5 font-medium">{t('Customer', 'Client')}</th>
                <Th m={c0?.approval}>{t('Document approval time', 'Délai d’approbation des documents')}</Th>
                <Th m={c0?.paymentDelay}>{t('Payment delay', 'Retard de paiement')}</Th>
                <Th>{t('Outstanding receivables', 'Créances en cours')}</Th>
              </tr>
            </thead>
            <tbody>
              {customers.map(({ c, a }) => (
                <tr key={c.company_id} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-1.5">{name(c.company_id, c.company_name)}</td>
                  <Cell m={a.approval} />
                  <Cell m={a.paymentDelay} />
                  <td className="px-3 py-1.5 text-right font-tabular">
                    {a.receivable.size ? [...a.receivable.entries()].map(([cur, v]) => <div key={cur}>{fmtMoney(v, cur, lang)}</div>) : <span className="text-faint">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!customers.length ? <div className="px-4 py-5 text-[13px] text-muted">{t('No customer recorded.', 'Aucun client enregistré.')}</div> : null}
      </Card>
    </div>
  );
}
