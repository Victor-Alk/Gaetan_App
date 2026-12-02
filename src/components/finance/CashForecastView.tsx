'use client';
/**
 * Trésorerie: money expected in and out, week by week, in the base currency. Amounts that cannot be
 * converted (no recorded rate), items without a date and items without an amount are listed apart
 * and named as such: they are never counted as 0.
 */
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { PaymentType, label } from '@/lib/domain/enums';
import type { ExpenseClaim, FacilityDrawing, Payment } from '@/lib/domain/schemas';
import { companyName } from '@/lib/engine/dbIndex';
import { cashForecast, type CashBucket, type CashItem, type CurrencyFlow } from '@/lib/engine/treasury';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DealRef } from '../lists/ListBits';
import { Badge, ButtonLink, Figure, PageHeader, Section, cx } from '../ui/ui';
import { CashChart } from './CashChart';
import { fmtSignedMoney } from './bits';

const WEEKS = 12;

function useItemText() {
  const { index, db } = useWorkspace();
  const { t, lang } = useT();
  return (it: CashItem): { title: string; detail: string | null } => {
    if (it.source === 'payment') {
      const p = it.record as Payment;
      const who = companyName(index, p.counterparty_id);
      const incoming = it.direction === 'in';
      const title = who ? (incoming ? t(`From ${who}`, `De ${who}`) : t(`To ${who}`, `À ${who}`)) : incoming ? t('Incoming payment', 'Paiement entrant') : t('Outgoing payment', 'Paiement sortant');
      return { title, detail: [p.payment_type ? label(PaymentType, p.payment_type, lang) : null, p.payment_reference].filter(Boolean).join(', ') || null };
    }
    if (it.source === 'drawing' || it.source === 'repayment') {
      const d = it.record as FacilityDrawing;
      const bank = db.facilities.find((f) => f.facility_id === d.facility_id)?.bank_name ?? d.facility_id;
      return { title: it.source === 'drawing' ? t(`Drawing on ${bank}`, `Tirage sur ${bank}`) : t(`Repayment to ${bank}`, `Remboursement à ${bank}`), detail: d.reference };
    }
    const c = it.record as ExpenseClaim;
    return { title: t('Expense reimbursement', 'Remboursement de frais'), detail: c.claim_reference };
  };
}

function ItemRow({ it, base, showDate = true }: { it: CashItem; base: string; showDate?: boolean }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const text = useItemText()(it);
  const incoming = it.direction === 'in';
  const dateLabel = it.date ? fmtDate(it.date, lang, { withYear: it.date.slice(0, 4) !== today.slice(0, 4) }) : null;
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <span className={cx('mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full', incoming ? 'bg-ok-soft text-ok' : 'bg-sunken text-muted')} aria-hidden>
        {incoming ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] text-ink">{text.title}</div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-muted">
          {showDate ? <span className={cx('font-tabular', it.date && it.date < today && 'font-medium text-alert')}>{dateLabel ?? t('no date', 'sans date')}</span> : null}
          {it.deal_id ? <DealRef id={it.deal_id} className="text-[12.5px] text-ink-2" /> : null}
          {text.detail ? <span className="truncate">{text.detail}</span> : null}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className={cx('whitespace-nowrap text-[13.5px] font-tabular', incoming ? 'text-ok' : 'text-ink')}>
          {it.amount === null ? <span className="text-wait">{t('amount not recorded', 'montant non enregistré')}</span> : `${incoming ? '+' : '−'}${fmtMoney(it.amount, it.currency ?? '', lang)}`}
        </div>
        {it.amount !== null && it.currency !== base ? (
          it.inBase !== null ? (
            <div className="whitespace-nowrap text-[12px] text-muted font-tabular">≈ {fmtMoney(it.inBase, base, lang)}</div>
          ) : (
            <Badge tone="wait" className="mt-0.5" title={it.currency ? t(`No ${it.currency}→${base} rate recorded`, `Aucun taux ${it.currency}→${base} enregistré`) : undefined}>
              {it.currency ? t('not converted', 'non converti') : t('no currency', 'sans devise')}
            </Badge>
          )
        ) : null}
      </div>
    </li>
  );
}

function bucketTitle(b: CashBucket, i: number, t: (en: string, fr: string) => string, lang: 'en' | 'fr', today: string): { title: string; range: string | null } {
  if (b.kind === 'overdue') return { title: t('Overdue', 'En retard'), range: t('Dated before today and still outstanding', "Daté d'avant aujourd'hui et toujours dû") };
  const d = (iso: string | null) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  const range = t(`${d(b.start)} to ${d(b.end)}`, `du ${d(b.start)} au ${d(b.end)}`);
  if (i === 1) return { title: t('This week', 'Cette semaine'), range };
  if (i === 2) return { title: t('Next week', 'Semaine prochaine'), range };
  return { title: t(`Week of ${d(b.start)}`, `Semaine du ${d(b.start)}`), range: t(`to ${d(b.end)}`, `au ${d(b.end)}`) };
}

function flowText(m: Record<string, CurrencyFlow>, lang: 'en' | 'fr', t: (en: string, fr: string) => string): string {
  return Object.entries(m)
    .map(([c, f]) => [f.in ? t(`${fmtMoney(f.in, c === '?' ? '' : c, lang)} in`, `${fmtMoney(f.in, c === '?' ? '' : c, lang)} à recevoir`) : null, f.out ? t(`${fmtMoney(f.out, c === '?' ? '' : c, lang)} out`, `${fmtMoney(f.out, c === '?' ? '' : c, lang)} à payer`) : null].filter(Boolean).join(', '))
    .join(' ; ');
}

function ApartList({ title, description, items, base, showDate = true }: { title: ReactNode; description: ReactNode; items: CashItem[]; base: string; showDate?: boolean }) {
  if (!items.length) return null;
  return (
    <Section title={title} description={description}>
      <ul className="panel divide-y divide-line rounded-[var(--radius-card)]">
        {items.map((it) => (
          <ItemRow key={`${it.source}-${it.id}`} it={it} base={base} showDate={showDate} />
        ))}
      </ul>
    </Section>
  );
}

export function CashForecastView() {
  const { db, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const base = settings.base_currency || 'USD';
  const fc = useMemo(() => cashForecast(db, { base, today, weeks: WEEKS }), [db, base, today]);
  const overdue = fc.buckets[0];
  const lastCum = fc.buckets[fc.buckets.length - 1]?.cumulativeNetBase ?? 0;
  const unconvertedItems = fc.buckets.flatMap((b) => b.items.filter((i) => i.inBase === null));
  const notCounted = unconvertedItems.length + fc.undated.length + fc.unknownAmount.length;
  const withItems = fc.buckets.map((b, i) => ({ b, i })).filter(({ b }) => b.items.length);
  const quiet = fc.buckets.filter((b) => b.kind === 'week' && !b.items.length).length;
  const unconvTotals = Object.entries(fc.totals.unconverted);

  return (
    <div>
      <PageHeader
        title={t('Cash forecast', 'Trésorerie')}
        subtitle={t(
          `Money expected in and out over the next ${WEEKS} weeks, in ${base}. An amount is converted only with a rate you recorded; the rest is listed apart, never counted as zero.`,
          `L'argent attendu et à payer sur les ${WEEKS} prochaines semaines, en ${base}. Un montant n'est converti qu'avec un taux que vous avez saisi ; le reste est listé à part, jamais compté comme zéro.`,
        )}
      />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Figure label={t('Expected in', 'Entrées attendues')} value={<span className="max-sm:text-[22px] max-sm:leading-tight sm:whitespace-nowrap">{fmtMoney(fc.totals.inBase, base, lang, { compact: true })}</span>} hint={overdue.inBase ? t(`incl. ${fmtMoney(overdue.inBase, base, lang, { compact: true })} overdue`, `dont ${fmtMoney(overdue.inBase, base, lang, { compact: true })} en retard`) : t(`over ${WEEKS} weeks`, `sur ${WEEKS} semaines`)} />
        <Figure label={t('To pay out', 'Sorties prévues')} value={<span className="max-sm:text-[22px] max-sm:leading-tight sm:whitespace-nowrap">{fmtMoney(fc.totals.outBase, base, lang, { compact: true })}</span>} hint={overdue.outBase ? t(`incl. ${fmtMoney(overdue.outBase, base, lang, { compact: true })} overdue`, `dont ${fmtMoney(overdue.outBase, base, lang, { compact: true })} en retard`) : t(`over ${WEEKS} weeks`, `sur ${WEEKS} semaines`)} />
        <Figure
          highlight={lastCum >= 0}
          tone={lastCum < 0 ? 'alert' : 'neutral'}
          label={t(`Net after ${WEEKS} weeks`, `Solde à ${WEEKS} semaines`)}
          value={<span className="max-sm:text-[22px] max-sm:leading-tight sm:whitespace-nowrap">{fmtSignedMoney(lastCum, base, lang, true)}</span>}
          hint={notCounted ? t('converted amounts only', 'montants convertis seulement') : t('everything converted', 'tout est converti')}
        />
        <Figure
          label={t('Not in the totals', 'Hors des totaux')}
          value={notCounted}
          tone={notCounted ? 'wait' : 'neutral'}
          hint={
            notCounted
              ? [
                  unconvertedItems.length ? t(`${unconvertedItems.length} not converted`, `${unconvertedItems.length} non converti${unconvertedItems.length > 1 ? 's' : ''}`) : null,
                  fc.undated.length ? t(`${fc.undated.length} without a date`, `${fc.undated.length} sans date`) : null,
                  fc.unknownAmount.length ? t(`${fc.unknownAmount.length} without an amount`, `${fc.unknownAmount.length} sans montant`) : null,
                ]
                  .filter(Boolean)
                  .join(', ')
              : t('nothing left out', 'rien de laissé de côté')
          }
        />
      </div>

      <section className="panel mb-10 rounded-[var(--radius-card)] px-3 pb-4 pt-5 sm:px-5">
        <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-2 sm:px-0">
          <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{t('Week by week', 'Semaine par semaine')}</h2>
          <span className="text-[12.5px] text-muted">{t(`In ${base}, weeks from Monday to Sunday`, `En ${base}, semaines du lundi au dimanche`)}</span>
        </header>
        <CashChart fc={fc} />
      </section>

      <div className="grid gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <Section title={t('What is expected, week by week', 'Ce qui est attendu, semaine par semaine')} description={quiet ? t(`${quiet} week${quiet > 1 ? 's' : ''} without any movement ${quiet > 1 ? 'are' : 'is'} not shown.`, `${quiet} semaine${quiet > 1 ? 's' : ''} sans mouvement ${quiet > 1 ? 'ne sont pas affichées' : "n'est pas affichée"}.`) : undefined}>
          {withItems.length ? (
            <div className="flex flex-col gap-5">
              {withItems.map(({ b, i }) => {
                const head = bucketTitle(b, i, t, lang, today);
                const unconv = Object.keys(b.unconverted).length;
                return (
                  <section key={b.key} className="panel overflow-hidden rounded-[var(--radius-card)]" aria-label={head.title}>
                    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3 sm:px-5">
                      <div className="min-w-0">
                        <h3 className={cx('text-[14px] font-medium', b.kind === 'overdue' ? 'text-alert' : 'text-ink')}>{head.title}</h3>
                        {head.range ? <p className="text-[12.5px] text-muted">{head.range}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-[12.5px] font-tabular">
                        <span className="text-muted">
                          {t('In', 'Entrées')} <span className="text-ok">{fmtMoney(b.inBase, base, lang)}</span>
                        </span>
                        <span className="text-muted">
                          {t('Out', 'Sorties')} <span className="text-ink-2">{fmtMoney(b.outBase, base, lang)}</span>
                        </span>
                        <span className="text-muted">
                          {t('Net', 'Solde')} <span className={b.netBase < 0 ? 'text-alert' : 'text-ink'}>{fmtSignedMoney(b.netBase, base, lang)}</span>
                        </span>
                      </div>
                    </header>
                    <ul className="divide-y divide-line">
                      {b.items.map((it) => (
                        <ItemRow key={`${it.source}-${it.id}`} it={it} base={base} />
                      ))}
                    </ul>
                    {unconv ? (
                      <p className="border-t border-line bg-wait-soft px-4 py-2 text-[12.5px] text-wait sm:px-5">
                        {t(`Not in the ${base} totals above: ${flowText(b.unconverted, lang, t)}.`, `Hors des totaux en ${base} ci-dessus : ${flowText(b.unconverted, lang, t)}.`)}
                      </p>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : (
            <p className="panel rounded-[var(--radius-card)] px-5 py-8 text-center text-[13.5px] text-muted">{t('Nothing expected in or out over these weeks.', 'Rien d’attendu ni à payer sur ces semaines.')}</p>
          )}
        </Section>

        <div className="flex min-w-0 flex-col gap-8">
          {unconvTotals.length ? (
            <Section title={t('Not converted', 'Non converti')} description={t(`No recorded rate to ${base}: shown in their own currency, not added to the totals.`, `Aucun taux enregistré vers ${base} : montrés dans leur devise, non ajoutés aux totaux.`)}>
              <ul className="panel divide-y divide-line rounded-[var(--radius-card)]">
                {unconvTotals.map(([c, f]) => (
                  <li key={c} className="flex flex-col gap-1 px-4 py-3">
                    <span className="text-[13.5px] font-medium text-ink">{c === '?' ? t('Currency not recorded', 'Devise non renseignée') : c}</span>
                    <span className="text-[12.5px] text-ink-2 font-tabular">
                      {f.in ? t(`To receive ${fmtMoney(f.in, c === '?' ? '' : c, lang)}`, `À recevoir ${fmtMoney(f.in, c === '?' ? '' : c, lang)}`) : null}
                      {f.in && f.out ? ', ' : null}
                      {f.out ? t(`to pay ${fmtMoney(f.out, c === '?' ? '' : c, lang)}`, `à payer ${fmtMoney(f.out, c === '?' ? '' : c, lang)}`) : null}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-3">
                <ButtonLink size="sm" href={routes.settings('fx')}>
                  {t('Record an exchange rate', 'Saisir un taux de change')}
                </ButtonLink>
              </div>
            </Section>
          ) : null}
          <ApartList title={t('Without a date', 'Sans date')} description={t('Not placed in a week, not in the totals. Add a date to place them.', 'Placés dans aucune semaine, hors des totaux. Ajoutez une date pour les placer.')} items={fc.undated} base={base} showDate={false} />
          <ApartList title={t('Amount not recorded', 'Montant non enregistré')} description={t('Listed so they are not forgotten; never counted as zero.', 'Listés pour ne pas les oublier ; jamais comptés comme zéro.')} items={fc.unknownAmount} base={base} />
          <ApartList title={t(`After week ${WEEKS}`, `Après la semaine ${WEEKS}`)} description={t('Beyond the weeks shown.', 'Au-delà des semaines affichées.')} items={fc.beyond} base={base} />
          <Section title={t('How this is computed', 'Comment c’est calculé')}>
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12.5px] text-muted marker:text-faint">
              <li>
                {t(
                  `Weeks run Monday to Sunday; the first starts on Monday ${fmtDate(fc.firstMonday, lang, { withYear: false })}, and anything still outstanding and dated before today is under "Overdue".`,
                  `Les semaines vont du lundi au dimanche ; la première commence le lundi ${fmtDate(fc.firstMonday, lang, { withYear: false })}, et tout ce qui reste dû et daté d'avant aujourd'hui figure sous « En retard ».`,
                )}
              </li>
              {fc.notes.slice(1).map((n, i) => (
                <li key={i}>{l(n)}</li>
              ))}
              {fc.conversions.map((c) => (
                <li key={`${c.from}-${c.to}-${c.date}`}>
                  {t(`Rate used: 1 ${c.from} = ${c.rate} ${c.to}`, `Taux utilisé : 1 ${c.from} = ${String(c.rate).replace('.', ',')} ${c.to}`)}
                  {c.date ? t(` (${fmtDate(c.date, lang, { withYear: true })})`, ` (${fmtDate(c.date, lang, { withYear: true })})`) : ''}
                  {c.source ? `, ${c.source}` : ''}
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
}
