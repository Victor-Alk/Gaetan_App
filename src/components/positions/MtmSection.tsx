'use client';
/**
 * Indicative mark-to-market of open contracts, per commodity: the market reference used (source,
 * date, basis), each contract with its result, the contracts that could not be valued and why, and
 * the totals. Basis and Incoterm differences are not adjusted; the screen says so, and flags them.
 */
import Link from 'next/link';
import type { MarketReference, MtmLine, MtmTotal } from '@/lib/engine/positions';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { relativeDays } from '@/lib/dates';
import { DealRef } from '../lists/ListBits';
import { Badge, ButtonLink, Notice, cx } from '../ui/ui';

const TH = 'whitespace-nowrap px-3 py-2.5 text-left text-[13.5px] font-medium text-muted';
const TD = 'px-3 py-2.5 align-middle';

function signed(n: number | null, base: string, lang: 'en' | 'fr'): string {
  if (n === null) return '—';
  const s = fmtMoney(Math.abs(n), base, lang);
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
}

function Signed({ n, base, strong }: { n: number | null; base: string; strong?: boolean }) {
  const { lang } = useT();
  if (n === null) return <span className="text-faint">—</span>;
  return <span className={cx('whitespace-nowrap font-tabular', n > 0 ? 'text-ok' : n < 0 ? 'text-alert' : 'text-ink-2', strong && 'font-medium')}>{signed(n, base, lang)}</span>;
}

/** "USD 1 240 per MT, FOB Abidjan, from …, 28 Nov (4 days ago)". */
function ReferenceBox({ reference: r, base, commodity }: { reference: MarketReference | null; base: string; commodity: string }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  if (!r)
    return (
      <Notice
        tone="wait"
        title={t('No market reference', 'Aucun prix de référence')}
        action={
          <ButtonLink size="sm" href={routes.market()}>
            {t('Add a reference price', 'Ajouter un prix de référence')}
          </ButtonLink>
        }
      >
        {t(`No market price is recorded for ${commodity}: its contracts cannot be valued.`, `Aucun prix de marché n'est enregistré pour ${commodity} : ses contrats ne peuvent pas être valorisés.`)}
      </Notice>
    );
  const date = fmtDate(r.date, lang, { withYear: r.date.slice(0, 4) !== today.slice(0, 4) });
  const raw = r.price.price !== null ? `${fmtMoney(r.price.price, r.price.currency ?? '', lang)}${r.price.price_unit ? ` / ${r.price.price_unit}` : ''}` : '—';
  const problem =
    r.problem === 'unknown_unit'
      ? t(`Its unit "${r.price.price_unit ?? '—'}" cannot be converted to tonnes.`, `Son unité « ${r.price.price_unit ?? '—'} » n'est pas convertible en tonnes.`)
      : r.problem === 'no_currency'
        ? t('It has no currency.', "Il n'a pas de devise.")
        : r.problem === 'no_rate'
          ? t(`No ${r.price.currency}→${base} rate is recorded.`, `Aucun taux ${r.price.currency}→${base} n'est enregistré.`)
          : null;
  return (
    <div className="rounded-[var(--radius-control)] bg-sunken px-4 py-3 ring-1 ring-inset ring-line">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="text-[13.5px] text-muted">{t('Market reference used', 'Référence de marché utilisée')}</div>
        <Link href={routes.market()} className="text-[13.5px] font-medium text-accent hover:underline">
          {t('Reference prices', 'Prix de référence')}
        </Link>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-[20px] font-medium tracking-[-0.02em] text-ink font-tabular">{r.perTonne !== null ? `${fmtMoney(r.perTonne, base, lang)} / ${t('MT', 't')}` : raw}</span>
        {r.perTonne !== null && (r.price.currency !== base || (r.price.price_unit ?? '').toUpperCase() !== 'MT') ? <span className="text-[13.5px] text-muted">{t(`from ${raw}`, `soit ${raw}`)}</span> : null}
      </div>
      <div className="mt-1 text-[14px] text-ink-2">
        {[r.basis ?? t('basis not recorded', 'base non renseignée'), r.source, date].join(', ')}
        {r.ageDays !== null ? <span className="text-muted"> ({relativeDays(r.date, today, lang)})</span> : null}
      </div>
      {r.ageDays !== null && r.ageDays > 14 ? <p className="mt-1 text-[13.5px] text-wait">{t(`This price is ${r.ageDays} days old.`, `Ce prix date de ${r.ageDays} jours.`)}</p> : null}
      {problem ? <p className="mt-1 text-[13.5px] text-wait">{t('This latest price cannot be used, and an older one is not used in its place. ', "Ce dernier prix ne peut pas être utilisé, et un plus ancien n'est pas pris à sa place. ")}{problem}</p> : null}
    </div>
  );
}

function BasisCell({ line }: { line: MtmLine }) {
  const { t } = useT();
  return (
    <span className="flex flex-col items-start gap-0.5 leading-tight">
      <span className="whitespace-nowrap text-ink-2">{line.contractBasis ?? <span className="text-faint">—</span>}</span>
      {line.basisDiffers === true ? (
        <Badge tone="wait" title={t('Not adjusted: freight, insurance or local costs are part of the figure', 'Non corrigé : fret, assurance ou frais locaux font partie du chiffre')}>
          {t('other basis', 'autre base')}
        </Badge>
      ) : line.basisDiffers === null ? (
        <span className="whitespace-nowrap text-[13px] text-muted">{t('basis not comparable', 'base non comparable')}</span>
      ) : null}
    </span>
  );
}

export function MtmCommodity({ total, lines, base, commodity }: { total: MtmTotal; lines: MtmLine[]; base: string; commodity: string }) {
  const { t, l, lang } = useT();
  const valued = lines.filter((x) => x.mtm !== null);
  const excluded = lines.filter((x) => x.excluded);
  const otherBases = [...new Set(valued.filter((x) => x.basisDiffers === true).map((x) => x.contractBasis).filter(Boolean))];

  return (
    <section className="panel min-w-0 overflow-hidden rounded-[var(--radius-card)]" aria-label={commodity}>
      <header className="flex flex-col gap-4 px-5 pb-4 pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-heading font-medium tracking-[-0.01em] text-ink">{commodity}</h3>
          <span className="text-[13.5px] text-muted">
            {t(`${total.valuedLines} contract${total.valuedLines > 1 ? 's' : ''} valued`, `${total.valuedLines} contrat${total.valuedLines > 1 ? 's' : ''} valorisé${total.valuedLines > 1 ? 's' : ''}`)}
            {total.excludedLines ? t(`, ${total.excludedLines} not valued`, `, ${total.excludedLines} non valorisé${total.excludedLines > 1 ? 's' : ''}`) : ''}
          </span>
        </div>
        <ReferenceBox reference={total.reference} base={base} commodity={commodity} />
        {total.valuedLines ? (
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
            {[
              { k: 'signed', label: t('Signed contracts', 'Contrats signés'), v: total.signed },
              { k: 'all', label: t('With pending contracts', 'Avec contrats en attente'), v: total.includingPending },
              { k: 'p', label: t('Purchases', 'Achats'), v: total.purchases },
              { k: 's', label: t('Sales', 'Ventes'), v: total.sales },
            ].map((x) => (
              <div key={x.k} className="min-w-0">
                <div className="text-[13.5px] text-muted">{x.label}</div>
                <div className="mt-0.5 text-[18px] font-medium tracking-[-0.02em] sm:text-[20px]">
                  <Signed n={x.v} base={base} />
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {total.basisDiffers ? (
          <Notice tone="wait" title={t('Different bases, not adjusted', 'Bases différentes, non corrigées')}>
            {t(
              `Some contracts are on ${otherBases.join(', ') || 'another basis'} while the reference is ${total.reference?.basis ?? 'on another basis'}: freight, insurance and local costs between the two are inside their figures.`,
              `Certains contrats sont en ${otherBases.join(', ') || 'une autre base'} alors que la référence est ${total.reference?.basis ?? 'sur une autre base'} : le fret, l'assurance et les frais locaux entre les deux sont inclus dans leurs chiffres.`,
            )}
          </Notice>
        ) : null}
        {total.basisUnknown ? <p className="text-[13.5px] text-muted">{t('The basis of some contracts could not be compared with the reference (no Incoterm or place recorded).', "La base de certains contrats n'a pas pu être comparée à la référence (Incoterm ou lieu non renseigné).")}</p> : null}
      </header>

      {valued.length ? (
        <div className="scroll-thin overflow-x-auto border-t border-line">
          <table className="w-full min-w-[980px] border-collapse text-[14.5px]">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={cx(TH, 'sticky left-0 z-10 bg-surface pl-5')}>{t('Contract', 'Contrat')}</th>
                <th scope="col" className={TH}>{t('Side', 'Sens')}</th>
                <th scope="col" className={cx(TH, 'text-right')}>{t('Quantity', 'Quantité')}</th>
                <th scope="col" className={cx(TH, 'text-right')}>{t(`Contract, ${base}/MT`, `Contrat, ${base}/t`)}</th>
                <th scope="col" className={cx(TH, 'text-right')}>{t(`Market, ${base}/MT`, `Marché, ${base}/t`)}</th>
                <th scope="col" className={cx(TH, 'text-right')}>{t('Per MT', 'Par t')}</th>
                <th scope="col" className={cx(TH, 'text-right')}>{t('Indicative result', 'Résultat indicatif')}</th>
                <th scope="col" className={cx(TH, 'pr-5')}>{t('Contract basis', 'Base du contrat')}</th>
              </tr>
            </thead>
            <tbody>
              {valued.map((x) => (
                <tr key={x.contract.contract_id} className="border-b border-line last:border-0 hover:bg-canvas/50">
                  <td className={cx(TD, 'sticky left-0 z-[1] bg-surface pl-5')}>
                    <span className="flex flex-col leading-tight">
                      <DealRef id={x.deal.deal_id} className="font-medium" />
                      <span className="whitespace-nowrap text-[13px] text-muted">{x.contract.contract_reference ?? t('no reference', 'sans référence')}</span>
                    </span>
                  </td>
                  <td className={TD}>
                    <span className="flex flex-col leading-tight">
                      <span className="whitespace-nowrap text-ink-2">{x.direction === 'purchase' ? t('Purchase', 'Achat') : t('Sale', 'Vente')}</span>
                      <span className={cx('whitespace-nowrap text-[13px]', x.signed ? 'text-muted' : 'text-wait')}>{x.signed ? t('signed', 'signé') : t('pending', 'en attente')}</span>
                    </span>
                  </td>
                  <td className={cx(TD, 'text-right font-tabular whitespace-nowrap')}>
                    {fmtNumber(x.tonnes, lang, 1)} {t('MT', 't')}
                  </td>
                  <td className={cx(TD, 'text-right font-tabular whitespace-nowrap')}>
                    {fmtMoney(x.contractPerTonneBase, '', lang)}
                    {x.conversion ? <span className="block text-[13px] text-muted">{t(`from ${fmtMoney(x.contractPerTonne, x.currency, lang)}`, `soit ${fmtMoney(x.contractPerTonne, x.currency, lang)}`)}</span> : null}
                  </td>
                  <td className={cx(TD, 'text-right font-tabular whitespace-nowrap text-ink-2')}>{fmtMoney(x.marketPerTonne, '', lang)}</td>
                  <td className={cx(TD, 'text-right')}>
                    <Signed n={x.differencePerTonne} base="" />
                  </td>
                  <td className={cx(TD, 'text-right')}>
                    <Signed n={x.mtm} base={base} strong />
                  </td>
                  <td className={cx(TD, 'pr-5')}>
                    <BasisCell line={x} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {excluded.length ? (
        <div className="border-t border-line px-5 py-4">
          <h4 className="mb-2 text-[14.5px] font-semibold text-ink-2">{t('Not valued', 'Non valorisés')}</h4>
          <ul className="flex flex-col divide-y divide-line">
            {excluded.map((x) => (
              <li key={x.contract.contract_id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-center sm:gap-4">
                <span className="flex shrink-0 items-center gap-2 text-[14.5px]">
                  <DealRef id={x.deal.deal_id} />
                  <span className="text-muted">{x.contract.contract_reference ?? ''}</span>
                  <span className="text-[13.5px] text-muted">{x.direction === 'purchase' ? t('purchase', 'achat') : t('sale', 'vente')}</span>
                </span>
                <span className="text-[14px] text-wait">{l(x.excluded!.text)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
