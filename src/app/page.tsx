'use client';
/**
 * Aujourd'hui: what to do now. A greeting and one sentence written from the records; the partners
 * to contact (photos, a red ring when something is overdue); four headline figures, two of them the
 * market from his own quotes; a treasury alert when a bank line nears its limit; the follow-ups
 * grouped by counterparty (the focal point); vessels at sea, quotes about to expire and what
 * changed since the previous working day. See docs/DESIGN.md.
 */
import { CandlestickChart, FileSearch, Landmark } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { AtSea, useAtSea } from '@/components/dashboard/AtSea';
import { ContactStrip } from '@/components/dashboard/ContactStrip';
import { ChangeTimeline } from '@/components/dashboard/Feed';
import { FollowUpGroups } from '@/components/dashboard/FollowUps';
import { MarketFigures, useMarketGlance } from '@/components/dashboard/MarketGlance';
import { daySentence, dayFacts, expenseSentence } from '@/components/dashboard/summary';
import { shipmentMatches } from '@/components/lists/data';
import { Avatar } from '@/components/ui/Avatar';
import { Figure, Section, cx } from '@/components/ui/ui';
import { actionableTasks, isActiveView, longDate, needsAttention } from '@/lib/engine/briefing';
import { previousWorkingDay, recentDevelopments } from '@/lib/engine/developments';
import { expiringQuotes, quoteLine } from '@/lib/engine/quotes';
import { facilitiesOverview } from '@/lib/engine/treasury';
import { relativeDays } from '@/lib/dates';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export default function TodayPage() {
  const { db, index, views, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const atSea = useAtSea();
  const glance = useMarketGlance();

  const data = useMemo(() => {
    const active = views.filter(isActiveView);
    const tasks = actionableTasks(index, today);
    const facts = dayFacts(index, settings, today, tasks, active.length);
    const lines = facilitiesOverview(db, today);
    return {
      active: active.length,
      attention: active.filter(needsAttention).length,
      tasks,
      facts,
      reviews: db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length,
      developments: recentDevelopments(index, settings, today),
      since: previousWorkingDay(today, settings),
      line: lines.find((f) => f.level === 'over' || f.level === 'near') ?? null,
      expiring: expiringQuotes(db.quotes, today).slice(0, 4),
    };
  }, [db, index, views, settings, today]);

  const delayedAtSea = atSea.filter((v) => shipmentMatches(v.shipment, 'delayed', index, today, settings)).length;
  const name = settings.user_name?.trim();
  const date = longDate(today, lang);
  const expense = expenseSentence(data.facts);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';

  return (
    <div>
      <header className="animate-rise mb-7 max-w-[72ch]">
        <p className="text-[14.5px] text-muted">{date.charAt(0).toUpperCase() + date.slice(1)}</p>
        <h1 className="mt-1 text-display font-medium tracking-[-0.035em] text-ink">{name ? t(`Hello ${name}`, `Bonjour ${name}`) : t('Hello', 'Bonjour')}</h1>
        <p className="mt-2.5 text-[17px] leading-relaxed text-ink-2">
          {l(daySentence(data.facts))}{' '}
          {expense ? (
            <Link href="/expenses/" className="text-muted underline decoration-line-strong underline-offset-4 hover:text-accent">
              {l(expense)}
            </Link>
          ) : null}
        </p>
      </header>

      {data.tasks.length ? (
        <div className="mb-8">
          <p className="mb-1 text-[14px] text-muted">{t('To contact today', "À contacter aujourd'hui")}</p>
          <ContactStrip tasks={data.tasks} />
        </div>
      ) : null}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Figure value={data.facts.overdueTasks} tone={data.facts.overdueTasks ? 'alert' : 'neutral'} label={t('Overdue follow-ups', 'Relances en retard')} hint={data.facts.todayTasks ? t(`${data.facts.todayTasks} more for today`, `et ${data.facts.todayTasks} pour aujourd'hui`) : t(`${data.active} active deals`, `${data.active} affaires en cours`)} href={routes.tasks('overdue')} />
        <Figure value={atSea.length} label={t('Vessels at sea', 'Navires en mer')} hint={delayedAtSea ? t(`${delayedAtSea} delayed`, `dont ${delayedAtSea} en retard`) : t('all on schedule', "tous à l'heure")} tone={delayedAtSea ? 'neutral' : 'neutral'} href={routes.tracking()} />
        {glance ? (
          <MarketFigures glance={glance} />
        ) : (
          <>
            <Figure value={data.active} label={t('Active deals', 'Affaires actives')} hint={data.attention ? t(`${data.attention} need attention`, `dont ${data.attention} à traiter`) : undefined} href={routes.deals()} />
            <Figure value={data.reviews} label={t('Documents to check', 'Documents à vérifier')} href={routes.inbox()} />
          </>
        )}
      </div>

      {data.line ? (
        <Link
          href="/finance/?tab=lines"
          className={cx('mb-8 flex items-center gap-3 rounded-[var(--radius-card)] px-4 py-3 text-[14.5px] ring-1 ring-inset transition-colors', data.line.level === 'over' ? 'bg-alert-soft text-alert ring-alert/25 hover:bg-alert/20' : 'bg-wait-soft text-wait ring-wait/25 hover:bg-wait/20')}
        >
          <Landmark size={17} className="shrink-0" />
          <span className="min-w-0 flex-1 text-ink-2">
            <span className="font-medium text-ink">{data.line.facility.bank_name}</span> {l(data.line.reason)}
          </span>
          <span className="shrink-0 font-medium">{t('See the lines', 'Voir les lignes')}</span>
        </Link>
      ) : (
        <div className="mb-8" />
      )}

      <div className="grid gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="flex min-w-0 flex-col gap-10">
          <Section id="todo" title={t('To do now', 'À faire maintenant')} description={data.tasks.length ? t(`${data.tasks.length} follow-up${data.tasks.length > 1 ? 's' : ''}, grouped by whom to contact`, `${data.tasks.length} relance${data.tasks.length > 1 ? 's' : ''}, par interlocuteur`) : undefined}>
            <FollowUpGroups tasks={data.tasks} />
          </Section>
          <Section
            title={t('What changed', 'Ce qui a changé')}
            description={t(`Since ${longDate(data.since, lang)}`, `Depuis le ${longDate(data.since, lang)}`)}
            action={
              <Link href={routes.briefing()} className="text-[14px] font-medium text-accent hover:underline">
                {t('Read the briefing', 'Lire le briefing')}
              </Link>
            }
          >
            <ChangeTimeline devs={data.developments} />
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-8">
          <AtSea voyages={atSea} />

          {data.expiring.length ? (
            <Section
              title={t('Quotes about to expire', 'Cotations qui expirent')}
              action={
                <Link href="/quotes/" className="text-[14px] font-medium text-accent hover:underline">
                  {t('All quotes', 'Toutes les cotations')}
                </Link>
              }
            >
              <ul className="panel divide-y divide-line rounded-[var(--radius-card)]">
                {data.expiring.map((q) => {
                  const c = q.company_id ? index.companies.get(q.company_id) : undefined;
                  return (
                    <li key={q.quote_id}>
                      <Link href={`/quotes/?q=${q.quote_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-raised/40">
                        {c ? <Avatar name={c.company_name} id={c.company_id} photoId={c.photo_id} driveId={c.photo_drive_id} size={32} square /> : <CandlestickChart size={18} className="text-muted" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14.5px] text-ink">{c?.company_name ?? t('Quote', 'Cotation')}</span>
                          <span className="block truncate text-[13.5px] text-muted">
                            {q.side === 'buy' ? t('Offer', 'Offre') : q.side === 'sell' ? t('Bid', 'Prix client') : t('Freight', 'Fret')} {quoteLine(q, locale)}
                          </span>
                        </span>
                        <span className="shrink-0 text-[13.5px] font-medium text-wait">{relativeDays(q.valid_until, today, lang)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          {data.reviews ? (
            <Link href={routes.inbox()} className="group flex items-center gap-3 rounded-[var(--radius-card)] bg-wait-soft px-4 py-3 text-[14.5px] text-ink-2 ring-1 ring-inset ring-wait/20 hover:bg-wait/20">
              <FileSearch size={17} className="shrink-0 text-wait" />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-ink">{t('To check', 'À vérifier')}</span>{' '}
                {t(`${data.reviews} received document${data.reviews > 1 ? 's' : ''} to classify`, `${data.reviews} document${data.reviews > 1 ? 's' : ''} reçu${data.reviews > 1 ? 's' : ''} à classer`)}
              </span>
              <span className="shrink-0 font-medium text-accent group-hover:underline">{t('Open', 'Ouvrir')}</span>
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
