'use client';
/**
 * Aujourd'hui: what to do now. A greeting and one sentence written from the records, four
 * headline figures, the follow-ups grouped by counterparty (the focal point), the vessels at sea,
 * and what changed since the previous working day. See docs/DESIGN.md.
 */
import { FileSearch } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { AtSea, useAtSea } from '@/components/dashboard/AtSea';
import { ChangeTimeline } from '@/components/dashboard/Feed';
import { FollowUpGroups } from '@/components/dashboard/FollowUps';
import { daySentence, dayFacts } from '@/components/dashboard/summary';
import { documentMatches, shipmentMatches } from '@/components/lists/data';
import { Figure, Section } from '@/components/ui/ui';
import { actionableTasks, isActiveView, longDate, needsAttention } from '@/lib/engine/briefing';
import { previousWorkingDay, recentDevelopments } from '@/lib/engine/developments';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export default function TodayPage() {
  const { db, index, views, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const atSea = useAtSea();

  const data = useMemo(() => {
    const active = views.filter(isActiveView);
    const tasks = actionableTasks(index, today);
    const facts = dayFacts(index, settings, today, tasks, active.length);
    return {
      active: active.length,
      attention: active.filter(needsAttention).length,
      tasks,
      facts,
      awaitingApproval: db.documents.filter((d) => documentMatches(d, 'awaiting_approval', index)).length,
      reviews: db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length,
      developments: recentDevelopments(index, settings, today),
      since: previousWorkingDay(today, settings),
    };
  }, [db, index, views, settings, today]);

  const delayedAtSea = atSea.filter((v) => shipmentMatches(v.shipment, 'delayed', index, today, settings)).length;
  const name = settings.user_name?.trim();
  const date = longDate(today, lang);

  return (
    <div>
      <header className="mb-8 max-w-[68ch] sm:mb-10">
        <p className="text-[13.5px] text-muted">{date.charAt(0).toUpperCase() + date.slice(1)}</p>
        <h1 className="mt-1 text-display font-semibold tracking-[-0.02em] text-ink">{name ? t(`Hello ${name}`, `Bonjour ${name}`) : t('Hello', 'Bonjour')}</h1>
        <p className="mt-2 text-[16px] leading-relaxed text-ink-2">{l(daySentence(data.facts))}</p>
      </header>

      <div className="mb-10 grid max-w-[920px] grid-cols-2 gap-x-6 gap-y-6 sm:mb-12 sm:grid-cols-4 sm:gap-x-10">
        <Figure value={data.active} label={t('Active deals', 'Affaires actives')} hint={data.attention ? t(`${data.attention} need attention`, `dont ${data.attention} à traiter`) : undefined} href={routes.deals()} />
        <Figure value={data.facts.overdueTasks} tone={data.facts.overdueTasks ? 'alert' : 'neutral'} label={t('Overdue follow-ups', 'Relances en retard')} hint={data.facts.todayTasks ? t(`${data.facts.todayTasks} more for today`, `et ${data.facts.todayTasks} pour aujourd'hui`) : undefined} href={routes.tasks('overdue')} />
        <Figure value={atSea.length} label={t('At sea', 'En mer')} hint={delayedAtSea ? t(`${delayedAtSea} delayed`, `dont ${delayedAtSea} en retard`) : undefined} href={routes.shipments('at_sea')} />
        <Figure value={data.awaitingApproval} label={t('Drafts with customers', 'Documents chez les clients')} hint={t('awaiting approval', "en attente d'approbation")} href={routes.documents('awaiting_approval')} />
      </div>

      <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:items-start">
        <Section className="lg:col-start-1 lg:row-start-1" title={t('To do now', 'À faire maintenant')} description={data.tasks.length ? t(`${data.tasks.length} follow-up${data.tasks.length > 1 ? 's' : ''}, grouped by whom to contact`, `${data.tasks.length} relance${data.tasks.length > 1 ? 's' : ''}, par interlocuteur`) : undefined}>
          <FollowUpGroups tasks={data.tasks} />
        </Section>

        <div className="flex flex-col gap-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <AtSea voyages={atSea} />
          {data.reviews ? (
            <Link href={routes.inbox()} className="group flex items-center gap-3 rounded-[var(--radius-card)] bg-wait-soft/60 px-4 py-3 text-[13.5px] text-ink-2 hover:bg-wait-soft">
              <FileSearch size={17} className="shrink-0 text-wait" />
              <span className="min-w-0 flex-1">
                <span className="font-semibold text-ink">{t('To check', 'À vérifier')}</span>{' '}
                {t(`${data.reviews} received document${data.reviews > 1 ? 's' : ''} to classify`, `${data.reviews} document${data.reviews > 1 ? 's' : ''} reçu${data.reviews > 1 ? 's' : ''} à classer`)}
              </span>
              <span className="shrink-0 font-medium text-accent group-hover:underline">{t('Open', 'Ouvrir')}</span>
            </Link>
          ) : null}
        </div>

        <Section
          className="lg:col-start-1 lg:row-start-2"
          title={t('What changed', 'Ce qui a changé')}
          description={t(`Since ${longDate(data.since, lang)}`, `Depuis le ${longDate(data.since, lang)}`)}
          action={
            <Link href={routes.briefing()} className="text-[13px] font-medium text-accent hover:underline">
              {t('Read the briefing', 'Lire le briefing')}
            </Link>
          }
        >
          <ChangeTimeline devs={data.developments} />
        </Section>
      </div>
    </div>
  );
}
