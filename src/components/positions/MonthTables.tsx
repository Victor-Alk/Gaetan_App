'use client';
/**
 * Bought against sold by shipment month, one table per commodity and unit (units are never mixed).
 * A month row opens to show the contracts it is made of.
 */
import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { UNSCHEDULED, type MonthPosition } from '@/lib/engine/positions';
import { fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DealRef } from '../lists/ListBits';
import { cx } from '../ui/ui';

const TH = 'whitespace-nowrap px-3 py-2.5 text-[13.5px] font-medium text-muted';
const TD = 'px-3 py-2.5 text-right align-middle font-tabular whitespace-nowrap';

export function monthLabel(month: string, lang: 'en' | 'fr', t: (en: string, fr: string) => string): string {
  if (month === UNSCHEDULED) return t('No shipment date', "Sans date d'embarquement");
  const [y, m] = month.split('-').map(Number);
  const s = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function Qty({ v, muted }: { v: number; muted?: boolean }) {
  const { lang } = useT();
  if (v === 0) return <span className="text-faint">0</span>;
  return <span className={muted ? 'text-ink-2' : 'text-ink'}>{fmtNumber(v, lang, 3)}</span>;
}

function Net({ v, strong }: { v: number; strong?: boolean }) {
  const { lang } = useT();
  const n = fmtNumber(Math.abs(v), lang, 3);
  return <span className={cx(v < 0 ? 'text-wait' : v > 0 ? 'text-ink' : 'text-faint', strong && 'font-medium')}>{v > 0 ? `+${n}` : v < 0 ? `−${n}` : '0'}</span>;
}

export function MonthTable({ rows, title, unit }: { rows: MonthPosition[]; title: string; unit: string }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const sum = (k: keyof Pick<MonthPosition, 'boughtSigned' | 'boughtPending' | 'soldSigned' | 'soldPending' | 'netSigned' | 'net'>) => rows.reduce((s, r) => s + r[k], 0);
  const unitText = unit === '?' ? t('unit not recorded', 'unité non renseignée') : unit;
  const toggle = (m: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(m)) n.delete(m);
      else n.add(m);
      return n;
    });

  return (
    <section className="panel min-w-0 overflow-hidden rounded-[var(--radius-card)]" aria-label={title}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 px-5 pb-3 pt-4">
        <h3 className="text-heading font-medium tracking-[-0.01em] text-ink">{title}</h3>
        <span className="text-[13.5px] text-muted">{t(`Quantities in ${unitText}`, `Quantités en ${unitText}`)}</span>
      </header>
      <div className="scroll-thin overflow-x-auto border-t border-line">
        <table className="w-full min-w-[760px] border-collapse text-[14.5px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" rowSpan={2} className={cx(TH, 'sticky left-0 z-10 bg-surface pl-5 text-left align-bottom')}>
                {t('Shipment month', "Mois d'embarquement")}
              </th>
              <th scope="colgroup" colSpan={2} className={cx(TH, 'pb-0 text-center text-ink-2')}>
                {t('Bought', 'Acheté')}
              </th>
              <th scope="colgroup" colSpan={2} className={cx(TH, 'pb-0 text-center text-ink-2')}>
                {t('Sold', 'Vendu')}
              </th>
              <th scope="colgroup" colSpan={2} className={cx(TH, 'pb-0 pr-5 text-center text-ink-2')}>
                {t('Net position', 'Position nette')}
              </th>
            </tr>
            <tr className="border-b border-line">
              <th scope="col" className={cx(TH, 'text-right')}>{t('signed', 'signé')}</th>
              <th scope="col" className={cx(TH, 'text-right')}>{t('pending', 'en attente')}</th>
              <th scope="col" className={cx(TH, 'text-right')}>{t('signed', 'signé')}</th>
              <th scope="col" className={cx(TH, 'text-right')}>{t('pending', 'en attente')}</th>
              <th scope="col" className={cx(TH, 'text-right')}>{t('signed', 'signé')}</th>
              <th scope="col" className={cx(TH, 'pr-5 text-right')}>{t('with pending', 'avec attente')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isOpen = open.has(r.month);
              return (
                <Fragment key={r.month}>
                  <tr className="border-b border-line">
                    <th scope="row" className={cx('sticky left-0 z-[1] bg-surface px-3 py-2.5 pl-5 text-left font-normal')}>
                      <button type="button" onClick={() => toggle(r.month)} aria-expanded={isOpen} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink hover:text-accent">
                        <ChevronRight size={14} aria-hidden className={cx('text-muted transition-transform', isOpen && 'rotate-90')} />
                        <span className={r.month === UNSCHEDULED ? 'text-wait' : undefined}>{monthLabel(r.month, lang, t)}</span>
                        <span className="hidden text-[13px] text-muted sm:inline">{t(`${r.lines.length} contract${r.lines.length > 1 ? 's' : ''}`, `${r.lines.length} contrat${r.lines.length > 1 ? 's' : ''}`)}</span>
                      </button>
                    </th>
                    <td className={TD}><Qty v={r.boughtSigned} /></td>
                    <td className={TD}><Qty v={r.boughtPending} muted /></td>
                    <td className={TD}><Qty v={r.soldSigned} /></td>
                    <td className={TD}><Qty v={r.soldPending} muted /></td>
                    <td className={TD}><Net v={r.netSigned} /></td>
                    <td className={cx(TD, 'pr-5')}><Net v={r.net} strong /></td>
                  </tr>
                  {isOpen
                    ? r.lines.map((x) => (
                        <tr key={x.contract.contract_id} className="border-b border-line text-[13.5px]">
                          <td className="sticky left-0 z-[1] bg-surface px-3 py-2 pl-11">
                            <span className="flex flex-col leading-tight">
                              <DealRef id={x.deal.deal_id} />
                              <span className="whitespace-nowrap text-muted">
                                {x.contract.contract_reference ?? t('Contract without reference', 'Contrat sans référence')}
                                {x.monthSource === 'deal_expected_shipment' ? t(', month from the deal', ", mois tiré de l'affaire") : ''}
                              </span>
                            </span>
                          </td>
                          <td className={cx(TD, 'py-2')}>{x.direction === 'purchase' && x.signed ? fmtNumber(x.quantity, lang, 3) : ''}</td>
                          <td className={cx(TD, 'py-2 text-ink-2')}>{x.direction === 'purchase' && !x.signed ? fmtNumber(x.quantity, lang, 3) : ''}</td>
                          <td className={cx(TD, 'py-2')}>{x.direction === 'sale' && x.signed ? fmtNumber(x.quantity, lang, 3) : ''}</td>
                          <td className={cx(TD, 'py-2 text-ink-2')}>{x.direction === 'sale' && !x.signed ? fmtNumber(x.quantity, lang, 3) : ''}</td>
                          <td colSpan={2} className="px-3 py-2 pr-5 text-right text-muted">
                            {index.companies.get((x.direction === 'purchase' ? x.contract.supplier_id : x.contract.customer_id) ?? '')?.company_name ?? ''}
                          </td>
                        </tr>
                      ))
                    : null}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong">
              <th scope="row" className="sticky left-0 z-[1] bg-surface px-3 py-2.5 pl-5 text-left font-medium text-ink">
                {t('Total', 'Total')}
              </th>
              <td className={cx(TD, 'font-medium')}><Qty v={sum('boughtSigned')} /></td>
              <td className={TD}><Qty v={sum('boughtPending')} muted /></td>
              <td className={cx(TD, 'font-medium')}><Qty v={sum('soldSigned')} /></td>
              <td className={TD}><Qty v={sum('soldPending')} muted /></td>
              <td className={TD}><Net v={sum('netSigned')} strong /></td>
              <td className={cx(TD, 'pr-5')}><Net v={sum('net')} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
