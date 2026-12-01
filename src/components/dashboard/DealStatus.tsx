'use client';
/**
 * Compact deal status: the seven track dots and the active-transactions list of the overview.
 */
import Link from 'next/link';
import { ExecutionStage, label } from '@/lib/domain/enums';
import { needsAttention } from '@/lib/engine/briefing';
import { companyName } from '@/lib/engine/dbIndex';
import { taskText } from '@/lib/engine/developments';
import { isOverdue } from '@/lib/engine/reminders';
import { TRACK_LABELS, TRACK_ORDER, type DealView } from '@/lib/engine/workflow';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, cx, Dot, EmptyState, trackTone } from '../ui/ui';

export function TrackDots({ view, className }: { view: DealView; className?: string }) {
  const { l } = useT();
  const summary = TRACK_ORDER.map((k) => `${l(TRACK_LABELS[k])}: ${l(view.tracks[k].label)}`).join('\n');
  return (
    <span className={cx('inline-flex items-center gap-1', className)} title={summary} aria-label={summary.replace(/\n/g, '; ')} role="img">
      {TRACK_ORDER.map((k) => (
        <Dot key={k} tone={trackTone(view.tracks[k].state)} className="size-2.5" />
      ))}
    </span>
  );
}

export function TrackLegend() {
  const { t } = useT();
  const items: [Parameters<typeof Dot>[0]['tone'], string][] = [
    ['ok', t('done', 'fait')],
    ['info', t('in progress', 'en cours')],
    ['wait', t('waiting', 'en attente')],
    ['alert', t('needs attention', 'à traiter')],
    ['na', t('not started / n.a.', 'non commencé / s.o.')],
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
      <span>{t('Dots: contract · booking · shipment · drafts · approval · finals · payment', 'Points : contrat · réservation · expédition · provisoires · approbation · définitifs · paiement')}</span>
      {items.map(([tone, txt]) => (
        <span key={txt} className="inline-flex items-center gap-1">
          <Dot tone={tone} /> {txt}
        </span>
      ))}
    </div>
  );
}

export function ActiveDeals({ views }: { views: DealView[] }) {
  const { index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  if (!views.length) return <EmptyState title={t('No active deal', 'Aucune affaire active')}>{t('Deals you create appear here with their status.', 'Les affaires que vous créez apparaissent ici avec leur état.')}</EmptyState>;
  const sorted = [...views].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || b.overdueTasks - a.overdueTasks || b.deal.deal_reference.localeCompare(a.deal.deal_reference));
  return (
    <ul className="-my-1 divide-y divide-line">
      {sorted.map((v) => {
        const next = v.nextTask;
        const attention = needsAttention(v);
        return (
          <li key={v.deal.deal_id}>
            <Link href={routes.deal(v.deal.deal_id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 hover:bg-[#f8faf7] md:grid-cols-[150px_minmax(0,1fr)_130px_110px_minmax(0,1.3fr)]">
              <span className="flex min-w-0 items-center gap-1.5">
                {attention ? <Dot tone="alert" /> : <Dot tone="na" className="opacity-0" />}
                <span className="truncate font-mono text-[12.5px] font-medium text-ink">{v.deal.deal_reference}</span>
              </span>
              <span className="truncate text-[12.5px] text-ink-2 md:order-none">
                {[companyName(index, v.deal.supplier_id), companyName(index, v.deal.customer_id)].filter(Boolean).join(' → ') || '—'}
              </span>
              <span className="hidden md:block">
                <Badge tone={v.stage === 'completed' ? 'ok' : v.stage === 'negotiation' ? 'neutral' : 'info'}>{label(ExecutionStage, v.stage, lang)}</Badge>
              </span>
              <TrackDots view={v} className="hidden md:inline-flex" />
              <span className="col-span-2 flex min-w-0 items-center gap-2 text-[12.5px] md:col-span-1">
                <span className="md:hidden">
                  <Badge tone={v.stage === 'completed' ? 'ok' : v.stage === 'negotiation' ? 'neutral' : 'info'}>{label(ExecutionStage, v.stage, lang)}</Badge>
                </span>
                <TrackDots view={v} className="md:hidden" />
                {next ? (
                  <span className={cx('truncate', isOverdue(next, today) ? 'text-alert' : 'text-muted')} title={l(taskText(next, index, settings))}>
                    {l(taskText(next, index, settings))}
                    {next.due_date ? ` · ${fmtDate(next.due_date, lang, { withYear: false })}` : ''}
                  </span>
                ) : (
                  <span className="truncate text-faint">{t('No open task', 'Aucune tâche ouverte')}</span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
