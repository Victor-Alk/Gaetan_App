'use client';
/**
 * One warehouse: what is in it (net tonnes, bags, weighted quality "based on N lots") and its lots
 * as a table that scrolls inside the panel on a phone, the reference column staying in view.
 */
import { Fragment } from 'react';
import { diffDays } from '@/lib/dates';
import type { Lot } from '@/lib/domain/schemas';
import { QUALITY_FIELDS, hasQualityTest, isInStock, type QualityField, type StockSummaryRow } from '@/lib/engine/stock';
import { fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, cx } from '../ui/ui';
import { LotStatusText, Num, TD, TH, WeightGapCell, commodityName, fmtFixed, fmtKg, fmtMt, pctSuffix } from './bits';

const Q: Record<QualityField, { en: string; fr: string; suffix: string; digits: number }> = {
  kor_lbs: { en: 'KOR', fr: 'KOR', suffix: ' lbs', digits: 1 },
  nut_count: { en: 'nut count', fr: 'grainage', suffix: '/kg', digits: 0 },
  moisture_pct: { en: 'moisture', fr: 'humidité', suffix: '%', digits: 1 },
  defective_pct: { en: 'defectives', fr: 'défauts', suffix: '%', digits: 1 },
};

/** "KOR 47.6 lbs, nut count 192/kg … based on 4 lots" for one commodity of the warehouse. */
function QualityLine({ row, showCommodity }: { row: StockSummaryRow; showCommodity: boolean }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const known = QUALITY_FIELDS.filter((f) => row.quality[f].value !== null);
  const counts = new Set(known.map((f) => row.quality[f].lots));
  const same = counts.size <= 1;
  const n = known.length ? row.quality[known[0]].lots : 0;
  return (
    <p className="text-[14px] leading-relaxed text-ink-2">
      {showCommodity ? <span className="font-medium text-ink">{commodityName(index, row.commodity_id, lang) || t('No commodity', 'Sans produit')} </span> : null}
      {known.length === 0 ? (
        <span className="text-muted">{t('No quality test yet: no average to show.', 'Aucun test qualité : pas de moyenne à montrer.')}</span>
      ) : (
        <>
          <span className="text-muted">{t('Weighted average', 'Moyenne pondérée')} </span>
          {known.map((f, i) => (
            <Fragment key={f}>
              {i ? ', ' : ''}
              <span className="whitespace-nowrap">
                {t(Q[f].en, Q[f].fr)} <span className="font-tabular text-ink">{fmtFixed(row.quality[f].value, lang, Q[f].digits)}</span>
                {Q[f].suffix === '%' ? pctSuffix(lang) : Q[f].suffix}
                {same ? '' : <span className="text-muted"> ({row.quality[f].lots})</span>}
              </span>
            </Fragment>
          ))}
          {same ? <span className="text-muted">{t(`, based on ${n} lot${n > 1 ? 's' : ''}`, `, sur ${n} lot${n > 1 ? 's' : ''}`)}</span> : <span className="text-muted">{t(' (lots each figure rests on)', ' (nombre de lots par chiffre)')}</span>}
        </>
      )}
    </p>
  );
}

export function WarehousePanel({
  name,
  place,
  lots,
  summaries,
  selected,
  onToggle,
  onOpen,
}: {
  name: string | null;
  place: string | null;
  lots: Lot[];
  summaries: StockSummaryRow[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onOpen: (lot: Lot) => void;
}) {
  const { t, lang } = useT();
  const { index, today } = useWorkspace();
  const sumKnown = (vals: (number | null)[]) => {
    const k = vals.filter((v): v is number => v !== null);
    return k.length ? k.reduce((s, v) => s + v, 0) : null;
  };
  const netKg = sumKnown(summaries.map((s) => s.netKg));
  const bags = sumKnown(summaries.map((s) => s.bags));
  const inStock = summaries.reduce((s, r) => s + r.lotCount, 0);
  const noWeight = summaries.reduce((s, r) => s + r.lotsWithoutNetWeight, 0);
  const noBags = summaries.reduce((s, r) => s + r.lotsWithoutBags, 0);
  const untested = summaries.reduce((s, r) => s + r.lotsWithoutQualityTest, 0);
  const gaps = summaries.reduce((s, r) => s + r.flaggedWeightGaps, 0);
  const oldest = summaries.map((s) => s.daysInWarehouse).filter((d): d is number => d !== null);
  const multiCommodity = summaries.length > 1;

  return (
    <section className="panel min-w-0 overflow-hidden rounded-[var(--radius-card)]" aria-label={name ?? t('No warehouse', 'Sans entrepôt')}>
      <header className="flex flex-col gap-3 px-5 pb-4 pt-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{name ?? t('No warehouse recorded', 'Entrepôt non renseigné')}</h2>
          {place ? <p className="text-[14px] text-muted">{place}</p> : null}
        </div>
        <div className="shrink-0 sm:text-right">
          <div className="text-[22px] font-medium leading-tight tracking-[-0.02em] text-ink font-tabular">{inStock ? fmtMt(netKg, lang) : '—'}</div>
          <div className="text-[13.5px] text-muted">
            {inStock
              ? t(`${inStock} lot${inStock > 1 ? 's' : ''} in stock${bags !== null ? `, ${fmtNumber(bags, lang, 0)} bags` : ''}`, `${inStock} lot${inStock > 1 ? 's' : ''} en stock${bags !== null ? `, ${fmtNumber(bags, lang, 0)} sacs` : ''}`)
              : t('Nothing in stock here', 'Rien en stock ici')}
          </div>
        </div>
      </header>

      {inStock ? (
        <div className="flex flex-col gap-1 px-5 pb-4">
          {summaries.map((s) => (
            <QualityLine key={s.commodity_id ?? '-'} row={s} showCommodity={multiCommodity} />
          ))}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-muted">
            {oldest.length ? <span>{t(`Oldest lot received ${Math.max(...oldest)} days ago`, `Plus ancien lot reçu il y a ${Math.max(...oldest)} j`)}</span> : null}
            {gaps ? <span className="font-medium text-alert">{t(`${gaps} keeper weight gap${gaps > 1 ? 's' : ''} to check`, `${gaps} écart${gaps > 1 ? 's' : ''} de poids à vérifier`)}</span> : null}
            {untested ? <span className="font-medium text-wait">{t(`${untested} lot${untested > 1 ? 's' : ''} without a quality test`, `${untested} lot${untested > 1 ? 's' : ''} sans test qualité`)}</span> : null}
            {noBags && bags !== null ? <span>{t(`${noBags} lot${noBags > 1 ? 's' : ''} without a bag count, not in the bags total`, `${noBags} lot${noBags > 1 ? 's' : ''} sans nombre de sacs, hors du total des sacs`)}</span> : null}
            {noWeight ? <span className="font-medium text-wait">{t(`${noWeight} lot${noWeight > 1 ? 's' : ''} without a net weight, not counted`, `${noWeight} lot${noWeight > 1 ? 's' : ''} sans poids net, non compté${noWeight > 1 ? 's' : ''}`)}</span> : null}
          </p>
        </div>
      ) : null}

      <div className="scroll-thin overflow-x-auto border-t border-line">
        <table className="w-full min-w-[940px] table-fixed border-collapse text-[14.5px]">
          <caption className="sr-only">{t(`Lots in ${name ?? 'no warehouse'}`, `Lots de ${name ?? 'sans entrepôt'}`)}</caption>
          <colgroup>
            <col className="w-[210px]" />
            <col className="w-[80px]" />
            <col className="w-[110px]" />
            <col className="w-[70px]" />
            <col className="w-[90px]" />
            <col className="w-[90px]" />
            <col className="w-[100px]" />
            <col className="w-[170px]" />
            <col />
          </colgroup>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={cx(TH, 'sticky left-0 z-10 bg-surface pl-5')}>
                {t('Lot', 'Lot')}
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                {t('Bags', 'Sacs')}
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                {t('Net weight', 'Poids net')}
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                <abbr title={t('Kernel outturn, lbs per 80 kg bag', 'Rendement en amandes, lbs par sac de 80 kg')} className="no-underline">
                  KOR
                </abbr>
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                {t('Nuts/kg', 'Grainage')}
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                {t('Moisture', 'Humidité')}
              </th>
              <th scope="col" className={cx(TH, 'text-right')}>
                {t('In store', 'En magasin')}
              </th>
              <th scope="col" className={TH}>
                {t('Keeper', 'Magasinier')}
              </th>
              <th scope="col" className={cx(TH, 'pr-5')}>
                {t('Status', 'Statut')}
              </th>
            </tr>
          </thead>
          <tbody>
            {lots.map((lot) => {
              const stock = isInStock(lot);
              const days = stock && lot.received_date ? diffDays(lot.received_date, today) : null;
              const deal = lot.deal_id ? index.deals.get(lot.deal_id) : undefined;
              const shipment = lot.shipment_id ? index.shipments.get(lot.shipment_id) : undefined;
              const checked = selected.has(lot.lot_id);
              return (
                <tr key={lot.lot_id} className={cx('group border-b border-line last:border-0', checked ? 'bg-accent-soft' : 'hover:bg-canvas/50')}>
                  <td className={cx(TD, 'sticky left-0 z-[1] bg-surface pl-5', checked && 'bg-[image:linear-gradient(var(--color-accent-soft),var(--color-accent-soft))]')}>
                    <div className="flex items-center gap-3">
                      {stock ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggle(lot.lot_id)}
                          aria-label={t(`Select ${lot.lot_reference}`, `Sélectionner ${lot.lot_reference}`)}
                          className="size-4 shrink-0 rounded border-line-strong accent-[var(--color-accent)]"
                        />
                      ) : (
                        <span className="size-4 shrink-0" aria-hidden />
                      )}
                      <span className="flex min-w-0 flex-col leading-tight">
                        <button type="button" onClick={() => onOpen(lot)} className="text-left font-medium whitespace-nowrap text-ink hover:text-accent hover:underline">
                          {lot.lot_reference}
                        </button>
                        <span className="whitespace-nowrap text-[13px] text-muted">{deal?.deal_reference ?? t('No deal', 'Sans affaire')}</span>
                      </span>
                    </div>
                  </td>
                  <td className={cx(TD, 'text-right')}>
                    <Num value={lot.bags} digits={0} />
                  </td>
                  <td className={cx(TD, 'text-right')}>
                    {lot.net_weight_kg === null ? (
                      <span className="text-[13.5px] text-wait">{t('not weighed', 'non pesé')}</span>
                    ) : (
                      <span className="flex flex-col leading-tight">
                        <span className="whitespace-nowrap font-tabular text-ink">{fmtMt(lot.net_weight_kg, lang)}</span>
                        <span className="whitespace-nowrap text-[13px] text-muted font-tabular">{fmtKg(lot.net_weight_kg, lang)}</span>
                      </span>
                    )}
                  </td>
                  {hasQualityTest(lot) ? (
                    <>
                      <td className={cx(TD, 'text-right')}>
                        <Num value={lot.kor_lbs} />
                      </td>
                      <td className={cx(TD, 'text-right')}>
                        <Num value={lot.nut_count} digits={0} />
                      </td>
                      <td className={cx(TD, 'text-right')}>
                        <Num value={lot.moisture_pct} suffix={pctSuffix(lang)} />
                      </td>
                    </>
                  ) : (
                    <td colSpan={3} className={cx(TD, 'text-right')}>
                      <Badge tone="wait">{t('Not tested yet', 'Pas encore testé')}</Badge>
                    </td>
                  )}
                  <td className={cx(TD, 'text-right whitespace-nowrap font-tabular', days !== null && days > 60 ? 'text-wait' : 'text-ink-2')}>{days === null ? <span className="text-faint">—</span> : t(`${days} d`, `${days} j`)}</td>
                  <td className={TD}>{stock ? <WeightGapCell lot={lot} /> : <span className="text-faint">—</span>}</td>
                  <td className={cx(TD, 'pr-5')}>
                    <span className="flex flex-col leading-tight">
                      <LotStatusText lot={lot} />
                      {shipment ? <span className="whitespace-nowrap pl-3.5 text-[13px] text-muted">{shipment.shipment_reference ?? shipment.vessel_name}</span> : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
