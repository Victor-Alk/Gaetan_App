'use client';
/**
 * Position book: what has been bought against what has been sold, per commodity and unit
 * (units are never mixed), from the current version of each contract; and customer credit
 * exposure against credit limits.
 */
import Link from 'next/link';
import { useMemo } from 'react';
import { Card, EmptyState, Section, cx } from '@/components/ui/ui';
import { customerExposure, positionBook } from '@/lib/engine/finance';
import { fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TD, TH } from './ProfitabilityReport';

function Prices({ m, unit }: { m: Map<string, number>; unit: string }) {
  const { lang } = useT();
  if (!m.size) return <span className="text-faint">—</span>;
  return (
    <>
      {[...m.entries()].map(([c, v]) => (
        <div key={c} className="whitespace-nowrap">
          {fmtMoney(v, c, lang)}/{unit}
        </div>
      ))}
    </>
  );
}

/** Signed quantity with what is not yet signed underneath. */
function Qty({ signed, pending, unit }: { signed: number; pending: number; unit: string }) {
  const { t, lang } = useT();
  return (
    <>
      <span className="text-ink">{fmtQty(signed, unit, lang)}</span>
      {pending ? <span className="block text-[13.5px] text-muted">{t(`+ ${fmtQty(pending, unit, lang)} not signed`, `+ ${fmtQty(pending, unit, lang)} non signé`)}</span> : null}
    </>
  );
}

/** The open position said plainly: long means bought and still to sell, short the reverse. */
function Position({ open, withPending, unit }: { open: number; withPending: number; unit: string }) {
  const { t, lang } = useT();
  const q = (n: number) => fmtQty(Math.abs(n), unit, lang);
  const words = (n: number) => (n > 0 ? t(`long ${q(n)}`, `long de ${q(n)}`) : n < 0 ? t(`short ${q(n)}`, `court de ${q(n)}`) : t('flat', 'équilibré'));
  return (
    <>
      {open > 0 ? (
        <span className="text-ink">
          <span className="font-semibold">{t(`Long ${q(open)}`, `Long de ${q(open)}`)}</span>
          <span className="block text-[13.5px] text-muted">{t('bought, still to sell', 'acheté, encore à vendre')}</span>
        </span>
      ) : open < 0 ? (
        <span className="text-ink">
          <span className="font-semibold">{t(`Short ${q(open)}`, `Court de ${q(open)}`)}</span>
          <span className="block text-[13.5px] text-muted">{t('sold, still to buy', 'vendu, encore à acheter')}</span>
        </span>
      ) : (
        <span className="font-semibold text-ink">{t('Flat', 'Équilibré')}</span>
      )}
      {withPending !== open ? <span className="block text-[13.5px] text-muted">{t(`with unsigned: ${words(withPending)}`, `avec le non signé : ${words(withPending)}`)}</span> : null}
    </>
  );
}

export function PositionsReport() {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const rows = useMemo(() => positionBook(index).sort((a, b) => a.commodity_id.localeCompare(b.commodity_id) || a.unit.localeCompare(b.unit)), [index]);
  const exposure = useMemo(() => customerExposure(index).sort((a, b) => (b.usedPct ?? -1) - (a.usedPct ?? -1) || b.total - a.total), [index]);
  const name = (id: string) => {
    const c = index.commodities.get(id);
    return c ? (lang === 'fr' ? c.name_fr : c.name_en) : id;
  };

  return (
    <div className="flex flex-col gap-12">
      <Section
        title={t('Bought against sold', 'Acheté contre vendu')}
        description={t(
          'Long means bought but not yet sold; short means sold but not yet bought. From the latest version of each contract, archived, cancelled and brokerage deals left out. Average prices are weighted by quantity and kept per currency.',
          'Long : acheté mais pas encore vendu. Court : vendu mais pas encore acheté. Calculé sur la dernière version de chaque contrat, sans les affaires archivées, annulées ou de courtage. Les prix moyens sont pondérés par la quantité et restent par devise.',
        )}
      >
        {rows.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={cx(TH, 'sticky left-0 z-10 bg-surface')}>{t('Commodity', 'Marchandise')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Bought', 'Acheté')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Sold', 'Vendu')}</th>
                    <th className={TH}>{t('Open position', 'Position ouverte')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Average buy price', 'Prix moyen d’achat')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Average sell price', 'Prix moyen de vente')}</th>
                    <th className={TH}>{t('Deals', 'Affaires')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.commodity_id}|${r.unit}`} className="border-b border-line last:border-0">
                      <td className={cx(TD, 'sticky left-0 z-[1] min-w-[11rem] bg-surface')}>
                        <span className="font-medium text-ink">{name(r.commodity_id)}</span>
                        <span className="block text-[13.5px] text-muted">{t(`in ${r.unit}`, `en ${r.unit}`)}</span>
                      </td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                        <Qty signed={r.boughtSigned} pending={r.boughtPending} unit={r.unit} />
                      </td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>
                        <Qty signed={r.soldSigned} pending={r.soldPending} unit={r.unit} />
                      </td>
                      <td className={cx(TD, 'whitespace-nowrap font-tabular')}>
                        <Position open={r.openSigned} withPending={r.openIncludingPending} unit={r.unit} />
                      </td>
                      <td className={cx(TD, 'text-right font-tabular')}>
                        <Prices m={r.avgBuyPrice} unit={r.unit} />
                      </td>
                      <td className={cx(TD, 'text-right font-tabular')}>
                        <Prices m={r.avgSellPrice} unit={r.unit} />
                      </td>
                      <td className={TD}>
                        <div className="flex min-w-[8rem] max-w-[16rem] flex-wrap gap-x-2.5 gap-y-0.5">
                          {r.dealIds.map((id) => (
                            <Link key={id} href={routes.deal(id, 'contracts')} className="font-tabular text-accent hover:underline" title={index.deals.get(id)?.deal_reference}>
                              {index.deals.get(id)?.deal_reference.replace(/^.*-(\d{4})$/, '$1') ?? id}
                            </Link>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : (
          <Card>
            <EmptyState title={t('No position yet', 'Aucune position pour l’instant')}>{t('Positions appear once a purchase or sales contract has a quantity.', 'Les positions apparaissent dès qu’un contrat d’achat ou de vente a une quantité.')}</EmptyState>
          </Card>
        )}
      </Section>

      <Section
        title={t('Customer exposure and credit limits', 'Exposition client et limites de crédit')}
        description={t('Exposure = unpaid invoices + contracted sales not yet invoiced. The share of the limit is shown only when both are in the same currency; nothing is converted.', 'Exposition = factures impayées + ventes contractées non encore facturées. La part de la limite n’apparaît que si les deux sont dans la même devise ; rien n’est converti.')}
      >
        {exposure.length ? (
          <Card padded={false}>
            <div className="scroll-thin overflow-x-auto">
              <table className="w-full text-[14.5px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className={cx(TH, 'sticky left-0 z-10 bg-surface')}>{t('Customer', 'Client')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Unpaid invoices', 'Factures impayées')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Contracted, not invoiced', 'Contracté, non facturé')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Total exposure', 'Exposition totale')}</th>
                    <th className={cx(TH, 'text-right')}>{t('Credit limit', 'Limite de crédit')}</th>
                    <th className={TH}>{t('Limit used', 'Limite utilisée')}</th>
                  </tr>
                </thead>
                <tbody>
                  {exposure.map((e) => (
                    <tr key={`${e.company_id}|${e.currency}`} className="border-b border-line last:border-0">
                      <td className={cx(TD, 'sticky left-0 z-[1] min-w-[11rem] bg-surface')}>
                        <Link href={routes.company(e.company_id)} className="font-medium text-ink hover:text-accent hover:underline">
                          {index.companies.get(e.company_id)?.company_name ?? e.company_id}
                        </Link>
                      </td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(e.receivable, e.currency, lang)}</td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{fmtMoney(e.unshippedSales, e.currency, lang)}</td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular font-semibold text-ink')}>{fmtMoney(e.total, e.currency, lang)}</td>
                      <td className={cx(TD, 'whitespace-nowrap text-right font-tabular')}>{e.limit !== null ? fmtMoney(e.limit, e.limitCurrency, lang) : <span className="text-faint">{t('None', 'Aucune')}</span>}</td>
                      <td className={cx(TD, 'min-w-[11rem]')}>
                        {e.usedPct !== null ? (
                          <div className="flex items-center gap-2.5 pt-1">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuenow={Math.round(e.usedPct)} aria-valuemin={0} aria-valuemax={100}>
                              <div className={cx('h-full rounded-full', e.usedPct > 100 ? 'bg-alert' : e.usedPct >= 80 ? 'bg-wait' : 'bg-ok')} style={{ width: `${Math.min(100, e.usedPct)}%` }} />
                            </div>
                            <span className={cx('w-12 text-right font-tabular text-[13.5px]', e.usedPct > 100 ? 'font-semibold text-alert' : 'text-ink-2')}>{fmtNumber(e.usedPct, lang, 0)} %</span>
                          </div>
                        ) : e.limit !== null ? (
                          <span className="text-[13.5px] text-muted">{t(`Not compared (limit in ${e.limitCurrency ?? '?'})`, `Non comparé (limite en ${e.limitCurrency ?? '?'})`)}</span>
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
          <p className="text-[14.5px] text-muted">{t('No customer exposure.', 'Aucune exposition client.')}</p>
        )}
      </Section>
    </div>
  );
}
