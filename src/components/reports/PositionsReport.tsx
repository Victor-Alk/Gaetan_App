'use client';
/**
 * Position book: what has been bought against what has been sold, per commodity and unit
 * (units are never mixed), from the current version of each contract; and customer credit
 * exposure against credit limits.
 */
import Link from 'next/link';
import { useMemo } from 'react';
import { Badge, Card, cx } from '@/components/ui/ui';
import { customerExposure, positionBook } from '@/lib/engine/finance';
import { fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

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
    <div className="flex flex-col gap-4">
      <Card title={t('Bought against sold', 'Acheté contre vendu')} padded={false}>
        {rows.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Commodity', 'Marchandise')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Bought (signed)', 'Acheté (signé)')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Bought (not yet signed)', 'Acheté (non signé)')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Sold (signed)', 'Vendu (signé)')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Sold (not yet signed)', 'Vendu (non signé)')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Open position (signed)', 'Position ouverte (signée)')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Including unsigned', 'Y compris non signé')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Average buy price', 'Prix moyen d’achat')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Average sell price', 'Prix moyen de vente')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Deals', 'Affaires')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.commodity_id}|${r.unit}`} className="border-b border-line align-top last:border-0">
                    <td className="px-3 py-1.5 font-medium">
                      {name(r.commodity_id)} <span className="text-muted">({r.unit})</span>
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular">{fmtQty(r.boughtSigned, r.unit, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular text-muted">{fmtQty(r.boughtPending, r.unit, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular">{fmtQty(r.soldSigned, r.unit, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular text-muted">{fmtQty(r.soldPending, r.unit, lang)}</td>
                    <td className="px-3 py-1.5 text-right">
                      <span className="font-tabular font-semibold">{fmtQty(Math.abs(r.openSigned), r.unit, lang)}</span>{' '}
                      {r.openSigned > 0 ? <Badge tone="info">{t('Long', 'Long')}</Badge> : r.openSigned < 0 ? <Badge tone="wait">{t('Short', 'Court')}</Badge> : <Badge tone="ok">{t('Flat', 'Équilibré')}</Badge>}
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular text-muted">
                      {r.openIncludingPending > 0 ? '+' : r.openIncludingPending < 0 ? '−' : ''}
                      {fmtQty(Math.abs(r.openIncludingPending), r.unit, lang)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular">
                      <Prices m={r.avgBuyPrice} unit={r.unit} />
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular">
                      <Prices m={r.avgSellPrice} unit={r.unit} />
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="flex max-w-[16rem] flex-wrap gap-x-2">
                        {r.dealIds.map((id) => (
                          <Link key={id} href={routes.deal(id, 'contracts')} className="text-accent hover:underline">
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
        ) : (
          <div className="px-4 py-6 text-[13px] text-muted">{t('No contract with a quantity yet.', 'Aucun contrat avec une quantité pour l’instant.')}</div>
        )}
        <p className="border-t border-line px-4 py-2 text-[12px] text-muted">
          {t('Long = bought but not yet sold; short = sold but not yet bought. Built from the latest version of each contract (archived, cancelled and brokerage deals excluded). Average prices are weighted by quantity and kept per currency.', 'Long = acheté mais pas encore vendu ; court = vendu mais pas encore acheté. Calculé à partir de la dernière version de chaque contrat (affaires archivées, annulées et de courtage exclues). Les prix moyens sont pondérés par la quantité et restent par devise.')}
        </p>
      </Card>

      <Card title={t('Customer exposure and credit limits', 'Exposition client et limites de crédit')} padded={false}>
        {exposure.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Customer', 'Client')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Unpaid invoices', 'Factures impayées')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Contracted, not invoiced', 'Contracté, non facturé')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Total exposure', 'Exposition totale')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Credit limit', 'Limite de crédit')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Limit used', 'Limite utilisée')}</th>
                </tr>
              </thead>
              <tbody>
                {exposure.map((e) => (
                  <tr key={`${e.company_id}|${e.currency}`} className="border-b border-line last:border-0">
                    <td className="px-3 py-1.5">
                      <Link href={routes.company(e.company_id)} className="font-medium hover:text-accent hover:underline">
                        {index.companies.get(e.company_id)?.company_name ?? e.company_id}
                      </Link>
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(e.receivable, e.currency, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(e.unshippedSales, e.currency, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular font-semibold">{fmtMoney(e.total, e.currency, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular">{e.limit !== null ? fmtMoney(e.limit, e.limitCurrency, lang) : <span className="text-faint">{t('None', 'Aucune')}</span>}</td>
                    <td className="min-w-[10rem] px-3 py-1.5">
                      {e.usedPct !== null ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
                            <div className={cx('h-full rounded-full', e.usedPct > 100 ? 'bg-alert' : e.usedPct >= 80 ? 'bg-wait' : 'bg-ok')} style={{ width: `${Math.min(100, e.usedPct)}%` }} />
                          </div>
                          <span className={cx('w-12 text-right font-tabular text-[12px]', e.usedPct > 100 && 'font-semibold text-alert')}>{fmtNumber(e.usedPct, lang, 0)} %</span>
                        </div>
                      ) : e.limit !== null ? (
                        <span className="text-[12px] text-muted">{t(`Not compared (limit in ${e.limitCurrency ?? '?'})`, `Non comparé (limite en ${e.limitCurrency ?? '?'})`)}</span>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-6 text-[13px] text-muted">{t('No customer exposure.', 'Aucune exposition client.')}</div>
        )}
        <p className="border-t border-line px-4 py-2 text-[12px] text-muted">{t('The percentage is shown only when the exposure and the limit are in the same currency; no conversion is made.', 'Le pourcentage n’apparaît que si l’exposition et la limite sont dans la même devise ; aucune conversion n’est faite.')}</p>
      </Card>
    </div>
  );
}
