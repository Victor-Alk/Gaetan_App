'use client';
/**
 * Overview: what needs doing today, what changed since the previous working day, and where every
 * active transaction stands. Every figure is computed from the records; empty states say so.
 */
import { Banknote, Briefcase, ClipboardList, FileSignature, FileStack, Inbox, ListTodo, Newspaper, Ship } from 'lucide-react';
import Link from 'next/link';
import { useMemo, type ReactNode } from 'react';
import { ContactsToday } from '@/components/dashboard/ContactsToday';
import { ActiveDeals, TrackLegend } from '@/components/dashboard/DealStatus';
import { DevelopmentFeed, EventList } from '@/components/dashboard/Feed';
import { OpenPoints } from '@/components/dashboard/OpenPoints';
import { TaskItem } from '@/components/dashboard/TaskItem';
import { bookingMatches, contractMatches, currentContractIds, dealIsOpen, documentMatches, paymentMatches, shipmentMatches, shipmentsWithoutBooking } from '@/components/lists/data';
import { Badge, ButtonLink, Card, cx, Dot, EmptyState, KpiTile, PageHeader } from '@/components/ui/ui';
import { addDays } from '@/lib/dates';
import { DocumentStage, DocumentStatus, DocumentType, label } from '@/lib/domain/enums';
import { actionableTasks, buildBriefing, isActiveView, longDate, needsAttention } from '@/lib/engine/briefing';
import { buildCalendar, upcomingDeadlines } from '@/lib/engine/calendar';
import { previousWorkingDay, recentDevelopments } from '@/lib/engine/developments';
import { isOverdue, outstanding } from '@/lib/engine/reminders';
import { fmtCurrencyMap, fmtRelative, sumByCurrency } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

function MoneyLines({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <span className="flex flex-col gap-0.5 text-[14px] leading-tight">
      {rows.map((r) => (
        <span key={r.label} className="break-words">
          <span className="mr-1 text-[11px] font-normal text-muted">{r.label}</span>
          {r.value}
        </span>
      ))}
    </span>
  );
}

function SeeAll({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-[12.5px] font-medium text-accent hover:underline">
      {children}
    </Link>
  );
}

export default function OverviewPage() {
  const { db, index, views, settings, today } = useWorkspace();
  const { t, lang } = useT();

  const data = useMemo(() => {
    const active = views.filter(isActiveView);
    const tasks = actionableTasks(index, today);
    const events = buildCalendar(index, settings, today);
    const current = currentContractIds(index);
    const outstandingPays = db.payments.filter((p) => paymentMatches(p, 'outstanding', index, today) && p.amount_due !== null);
    return {
      active,
      attention: active.filter(needsAttention).length,
      tasks,
      overdueTasks: db.tasks.filter((x) => isOverdue(x, today) && dealIsOpen(index, x.deal_id)).length,
      deadlines: upcomingDeadlines(events, today, 14),
      developments: recentDevelopments(index, settings, today),
      since: previousWorkingDay(today, settings),
      briefing: buildBriefing(index, settings, today, views),
      unsigned: db.contracts.filter((c) => !c.archived && contractMatches(c, 'unsigned', current, index)).length,
      pendingBookings: db.bookings.filter((b) => !b.archived && bookingMatches(b, 'pending', index, today)).length,
      noBooking: shipmentsWithoutBooking(index).length,
      atSea: db.shipments.filter((s) => !s.archived && shipmentMatches(s, 'at_sea', index, today, settings)).length,
      delayed: db.shipments.filter((s) => !s.archived && shipmentMatches(s, 'delayed', index, today, settings)).length,
      awaitingApproval: db.documents.filter((d) => documentMatches(d, 'awaiting_approval', index)).length,
      receivable: sumByCurrency(outstandingPays.filter((p) => p.payment_direction === 'incoming').map((p) => ({ amount: outstanding(p), currency: p.currency }))),
      payable: sumByCurrency(outstandingPays.filter((p) => p.payment_direction === 'outgoing').map((p) => ({ amount: outstanding(p), currency: p.currency }))),
      overduePayments: db.payments.filter((p) => paymentMatches(p, 'overdue', index, today)).length,
      unclassified: db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length,
      recentDocs: db.documents
        .filter((d) => !d.archived && d.received_date && d.received_date >= addDays(today, -7) && d.document_status !== 'unrelated' && d.document_status !== 'rejected')
        .sort((a, b) => (b.received_date ?? '').localeCompare(a.received_date ?? '') || b.created_at.localeCompare(a.created_at))
        .slice(0, 8),
      reviews: db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).sort((a, b) => b.extraction_date.localeCompare(a.extraction_date)),
    };
  }, [db, index, views, settings, today]);

  const kpis = (
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
      <KpiTile label={t('Active deals', 'Affaires actives')} value={data.active.length} hint={data.attention ? t(`${data.attention} need attention`, `${data.attention} à traiter`) : undefined} href={routes.deals()} icon={<Briefcase size={15} />} tone={data.attention ? 'alert' : 'neutral'} />
      <KpiTile label={t('Awaiting signatures', 'Signatures en attente')} value={data.unsigned} hint={t('contracts', 'contrats')} href={routes.contracts('unsigned')} icon={<FileSignature size={15} />} tone={data.unsigned ? 'wait' : 'ok'} />
      <KpiTile label={t('Bookings pending', 'Réservations en attente')} value={data.pendingBookings} hint={data.noBooking ? t(`+${data.noBooking} to request`, `+${data.noBooking} à demander`) : undefined} href={routes.bookings('pending')} icon={<ClipboardList size={15} />} tone={data.pendingBookings ? 'wait' : 'ok'} />
      <KpiTile label={t('Shipments in transit', 'Expéditions en transit')} value={data.atSea} hint={data.delayed ? t(`${data.delayed} delayed`, `${data.delayed} en retard`) : undefined} href={routes.shipments('at_sea')} icon={<Ship size={15} />} tone={data.delayed ? 'wait' : 'info'} />
      <KpiTile label={t('Docs awaiting approval', 'Docs en attente client')} value={data.awaitingApproval} hint={t('drafts with customers', 'provisoires chez les clients')} href={routes.documents('awaiting_approval')} icon={<FileStack size={15} />} tone={data.awaitingApproval ? 'wait' : 'ok'} />
      <KpiTile
        label={t('Outstanding payments', 'Paiements en attente')}
        value={
          data.receivable.size || data.payable.size ? (
            <MoneyLines
              rows={[
                ...(data.receivable.size ? [{ label: t('in', 'à recevoir'), value: fmtCurrencyMap(data.receivable, lang, true) }] : []),
                ...(data.payable.size ? [{ label: t('out', 'à payer'), value: fmtCurrencyMap(data.payable, lang, true) }] : []),
              ]}
            />
          ) : (
            0
          )
        }
        hint={data.overduePayments ? t(`${data.overduePayments} overdue`, `${data.overduePayments} en retard`) : undefined}
        href={routes.payments('outstanding')}
        icon={<Banknote size={15} />}
        tone={data.overduePayments ? 'alert' : 'neutral'}
      />
      <KpiTile label={t('Overdue tasks', 'Tâches en retard')} value={data.overdueTasks} href={routes.tasks('overdue')} icon={<ListTodo size={15} />} tone={data.overdueTasks ? 'alert' : 'ok'} />
      <KpiTile label={t('Unclassified documents', 'Documents à classer')} value={data.unclassified} href={routes.inbox()} icon={<Inbox size={15} />} tone={data.unclassified ? 'wait' : 'ok'} />
    </div>
  );

  const priorities = (
    <Card
      title={
        <span className="flex items-center gap-2">
          {t("Today's priorities", 'Priorités du jour')}
          <span className="font-tabular text-[12px] font-normal text-muted">{data.tasks.length}</span>
        </span>
      }
      action={<SeeAll href={routes.tasks()}>{t('All tasks', 'Toutes les tâches')}</SeeAll>}
    >
      {data.tasks.length ? (
        <ul className="-my-2.5 divide-y divide-line">
          {data.tasks.slice(0, 15).map((task) => (
            <TaskItem key={task.task_id} task={task} />
          ))}
        </ul>
      ) : (
        <EmptyState title={t('Nothing to do today', "Rien à faire aujourd'hui")}>{t('No task is due or overdue.', "Aucune tâche n'est due ou en retard.")}</EmptyState>
      )}
      {data.tasks.length > 15 ? (
        <div className="mt-3 border-t border-line pt-2 text-center">
          <SeeAll href={routes.tasks('today')}>{t(`Show all ${data.tasks.length} tasks`, `Voir les ${data.tasks.length} tâches`)}</SeeAll>
        </div>
      ) : null}
    </Card>
  );

  const contacts = (
    <Card title={t('Who to contact today', 'Qui contacter aujourd’hui')}>
      <ContactsToday tasks={data.tasks} />
    </Card>
  );

  const sinceText = t(`Since ${longDate(data.since, lang)}`, `Depuis le ${longDate(data.since, lang)}`);

  return (
    <div>
      <PageHeader
        eyebrow={longDate(today, lang)}
        title={t('Overview', "Vue d'ensemble")}
        subtitle={
          data.active.length ? (
            <>
              {t(`${data.active.length} active deal${data.active.length > 1 ? 's' : ''}`, `${data.active.length} affaire${data.active.length > 1 ? 's' : ''} active${data.active.length > 1 ? 's' : ''}`)}
              {data.attention ? (
                <>
                  {' · '}
                  <Link href={routes.deals({ filter: 'attention' })} className="font-medium text-alert hover:underline">
                    {t(`${data.attention} need${data.attention === 1 ? 's' : ''} your attention`, `${data.attention} à traiter`)}
                  </Link>
                </>
              ) : null}
              {' · '}
              {t(`${data.tasks.length} task${data.tasks.length === 1 ? '' : 's'} for today`, `${data.tasks.length} tâche${data.tasks.length > 1 ? 's' : ''} pour aujourd'hui`)}
            </>
          ) : (
            t('No active deal yet.', 'Aucune affaire active pour le moment.')
          )
        }
        actions={
          <ButtonLink href={routes.briefing()} icon={<Newspaper size={15} />}>
            {t('Daily briefing', 'Briefing du jour')}
          </ButtonLink>
        }
      />

      <div className="mb-4 hidden lg:block">{kpis}</div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
        <div className="flex min-w-0 flex-col gap-4">
          {priorities}
          <div className="lg:hidden">{contacts}</div>
          <div className="lg:hidden">{kpis}</div>

          <Card title={t('Upcoming deadlines — next 14 days', 'Échéances — 14 prochains jours')} action={<SeeAll href={routes.calendar()}>{t('Calendar', 'Calendrier')}</SeeAll>}>
            <EventList events={data.deadlines.slice(0, 14)} empty={t('No cut-off, loading, departure, arrival, document deadline or payment in the next 14 days.', 'Aucune clôture, chargement, départ, arrivée, échéance documentaire ou paiement dans les 14 prochains jours.')} />
            {data.deadlines.length > 14 ? (
              <div className="mt-2 border-t border-line pt-2 text-center">
                <SeeAll href={routes.calendar()}>{t(`${data.deadlines.length - 14} more in the calendar`, `${data.deadlines.length - 14} de plus dans le calendrier`)}</SeeAll>
              </div>
            ) : null}
          </Card>

          <Card title={t('Recent commercial developments', 'Évolutions commerciales récentes')} action={<span className="text-[12px] text-muted">{sinceText}</span>}>
            <DevelopmentFeed devs={data.developments} sinceLabel={sinceText} />
          </Card>

          <Card title={t('Active transactions', 'Transactions en cours')} action={<SeeAll href={routes.deals()}>{t('All deals', 'Toutes les affaires')}</SeeAll>}>
            <ActiveDeals views={data.active} />
            {data.active.length ? (
              <div className="mt-3 border-t border-line pt-2">
                <TrackLegend />
              </div>
            ) : null}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="hidden lg:block">{contacts}</div>

          <Card title={t('Open points by step', 'Points en suspens par étape')}>
            <OpenPoints briefing={data.briefing} />
          </Card>

          <Card title={t('Recently received documents', 'Documents reçus récemment')} action={<SeeAll href={routes.documents()}>{t('All documents', 'Tous les documents')}</SeeAll>}>
            {data.recentDocs.length ? (
              <ul className="-my-1 divide-y divide-line">
                {data.recentDocs.map((d) => {
                  const review = index.reviewsByDocument.get(d.document_id)?.find((r) => r.review_status === 'pending');
                  const href = !d.deal_id ? (review ? routes.review(review.extraction_id) : routes.inbox()) : routes.deal(d.deal_id, 'documents');
                  return (
                    <li key={d.document_id}>
                      <Link href={href} className="flex items-start gap-2 py-2 hover:bg-[#f8faf7]">
                        <Dot tone={!d.deal_id ? 'wait' : d.document_status === 'corrections_requested' ? 'alert' : 'info'} className="mt-[6px]" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] text-ink">
                            {d.document_type === 'unknown' ? (d.original_filename ?? label(DocumentType, d.document_type, lang)) : label(DocumentType, d.document_type, lang)}
                            {d.document_stage !== 'unknown' ? <span className="text-muted"> · {label(DocumentStage, d.document_stage, lang)}</span> : null}
                          </span>
                          <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                            {d.deal_id ? <span className="font-mono">{index.deals.get(d.deal_id)?.deal_reference}</span> : <Badge tone="wait">{t('To classify', 'À classer')}</Badge>}
                            <span>{label(DocumentStatus, d.document_status, lang)}</span>
                          </span>
                        </span>
                        <span className="shrink-0 text-[11.5px] text-muted">{fmtRelative(d.received_date, today, lang)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title={t('No document received in the last 7 days', 'Aucun document reçu ces 7 derniers jours')} />
            )}
          </Card>

          <Card title={t('Waiting for your review', 'En attente de votre vérification')} action={data.reviews.length ? <SeeAll href={routes.inbox()}>{t('Inbox', 'Boîte de réception')}</SeeAll> : undefined}>
            {data.reviews.length ? (
              <ul className="-my-1 divide-y divide-line">
                {data.reviews.map((r) => {
                  const doc = r.document_id ? index.documents.get(r.document_id) : undefined;
                  const proposed = r.proposed_deal_id ? index.deals.get(r.proposed_deal_id)?.deal_reference : null;
                  const match =
                    r.match_level === 'strong'
                      ? { tone: 'ok' as const, text: t(`Matches ${proposed ?? ''}`, `Correspond à ${proposed ?? ''}`) }
                      : r.match_level === 'probable'
                        ? { tone: 'wait' as const, text: t(`Probably ${proposed ?? ''}`, `Probablement ${proposed ?? ''}`) }
                        : r.match_level === 'multiple'
                          ? { tone: 'alert' as const, text: t(`${r.candidate_deal_ids.length} possible deals`, `${r.candidate_deal_ids.length} affaires possibles`) }
                          : { tone: 'alert' as const, text: t('No deal found', 'Aucune affaire trouvée') };
                  return (
                    <li key={r.extraction_id}>
                      <Link href={routes.review(r.extraction_id)} className="block py-2 hover:bg-[#f8faf7]">
                        <span className="block truncate text-[13px] text-ink">{doc?.original_filename ?? label(DocumentType, r.document_type, lang)}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
                          <span>{label(DocumentType, r.document_type, lang)}</span>
                          <Badge tone={match.tone}>{match.text}</Badge>
                        </span>
                        {r.ambiguities[0] ? <span className={cx('mt-0.5 block text-[12px] text-muted')}>{r.ambiguities[0]}</span> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState title={t('Nothing waiting for review', 'Rien en attente de vérification')} />
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
