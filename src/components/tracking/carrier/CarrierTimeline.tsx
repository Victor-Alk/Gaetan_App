'use client';
/**
 * The container's journey as the carrier reports it: one line per step (gate in, loaded,
 * departed, arrived, discharged, …) with what is known: actual, estimated or planned. Times are
 * the local times the carrier wrote for each place.
 */
import { Badge, Mono, cx } from '@/components/ui/ui';
import { eventDay } from '@/lib/tracking/dcsa';
import { fmtDate, type Lang } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { kindLabel, placeName, type Milestone } from '@/lib/tracking/carrierApply';
import { CLASSIFIER_WORDS } from './text';

/** "4 Dec 16:00" (the carrier's local time; the time is left out when it is exactly midnight). */
export function carrierDateTime(time: string | null | undefined, lang: Lang, today: string): string {
  const day = eventDay(time);
  if (!time || !day) return '—';
  const hm = /T(\d{2}:\d{2})/.exec(time)?.[1];
  return `${fmtDate(day, lang, { withYear: day.slice(0, 4) !== today.slice(0, 4) })}${hm && hm !== '00:00' ? ` ${hm}` : ''}`;
}

const DOT: Record<Milestone['classifier'], string> = {
  ACT: 'bg-ok',
  EST: 'border-2 border-info bg-surface',
  PLN: 'border-2 border-line-strong bg-surface',
};

export function CarrierTimeline({ milestones, showSingleContainer }: { milestones: Milestone[]; showSingleContainer: boolean }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  if (!milestones.length) return <p className="text-[14px] text-muted">{t('The carrier sent no container or vessel event.', 'Le transporteur n’a envoyé aucun événement de conteneur ou de navire.')}</p>;
  return (
    <ol className="relative ml-1.5 border-l border-line pl-4" aria-label={t('Steps reported by the carrier', 'Étapes signalées par le transporteur')}>
      {milestones.map((m) => {
        const place = placeName(m.locode, m.locationName);
        const code = m.locode && place !== m.locode ? m.locode : null;
        const label = kindLabel(m.kind, lang);
        return (
          <li key={m.key} className="relative pb-3.5 last:pb-0">
            <span aria-hidden className={cx('absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-surface', m.latest ? 'bg-accent' : DOT[m.classifier])} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[14px]">
                <span className={cx('font-medium', m.classifier === 'ACT' ? 'text-ink' : 'text-ink-2')}>
                  {label}
                  {m.empty ? ` ${t('(empty)', '(vide)')}` : ''}
                </span>
                {m.latest ? <Badge tone="accent">{t('latest event', 'dernier événement')}</Badge> : null}
                {m.transhipment ? <Badge tone="neutral">{t('transhipment', 'transbordement')}</Badge> : null}
              </span>
              <span className={cx('whitespace-nowrap text-[13px]', m.classifier === 'ACT' ? 'text-ok' : m.classifier === 'EST' ? 'text-info' : 'text-muted')}>{CLASSIFIER_WORDS[m.classifier][lang]}</span>
            </div>
            <div className="text-[13.5px] text-ink-2">
              <span title={m.time}>{carrierDateTime(m.time, lang, today)}</span>
              {place ? `, ${place}` : ''}
              {code ? ` (${code})` : ''}
            </div>
            {m.vesselName ? (
              <div className="text-[13px] text-muted">
                {m.vesselName}
                {m.voyage ? `, ${t('voyage', 'voyage')} ${m.voyage}` : ''}
              </div>
            ) : null}
            {m.containers.length > 1 ? (
              <div className="text-[13px] text-muted" title={m.containers.join(', ')}>
                {t(`${m.containers.length} containers`, `${m.containers.length} conteneurs`)}
              </div>
            ) : m.containers.length === 1 && showSingleContainer ? (
              <Mono className="text-[13px] text-muted">{m.containers[0]}</Mono>
            ) : null}
            {m.plannedTime ? (
              <div className="text-[13px] text-faint">
                {t('planned', 'prévu')} {carrierDateTime(m.plannedTime, lang, today)}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
