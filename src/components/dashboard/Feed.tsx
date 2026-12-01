'use client';
/**
 * Read-only feeds of the overview: recent developments grouped per deal, and dated events
 * (deadlines, calendar agenda rows).
 */
import Link from 'next/link';
import { Actor, label } from '@/lib/domain/enums';
import type { CalendarEvent } from '@/lib/engine/calendar';
import { EVENT_TYPES } from '@/lib/engine/calendar';
import { groupByDeal, type Development } from '@/lib/engine/developments';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, cx, Dot, EmptyState, type Tone } from '../ui/ui';

const TYPE_LABEL = new Map(EVENT_TYPES.map((e) => [e.type, e.label]));

export function eventTone(e: CalendarEvent): Tone {
  switch (e.status) {
    case 'done':
      return 'ok';
    case 'overdue':
      return 'alert';
    case 'today':
      return 'wait';
    case 'info':
      return 'na';
    default:
      return e.type === 'cargo_cutoff' || e.type === 'doc_cutoff' ? 'wait' : 'info';
  }
}

export function EventTypeBadge({ e }: { e: CalendarEvent }) {
  const { l } = useT();
  const lab = TYPE_LABEL.get(e.type);
  return <Badge tone={e.type === 'holiday' ? 'na' : 'neutral'}>{lab ? l(lab) : e.type}</Badge>;
}

/** One dated event: date, what, which deal; red when overdue. */
export function EventRow({ e, showDate = true }: { e: CalendarEvent; showDate?: boolean }) {
  const { t, l, lang } = useT();
  const { today } = useWorkspace();
  const tone = eventTone(e);
  const body = (
    <div className={cx('flex items-start gap-2.5 py-2', e.nonWorking && 'opacity-80')}>
      {showDate ? (
        <div className="w-[52px] shrink-0 text-right leading-tight">
          <div className={cx('font-tabular text-[12.5px] font-semibold', tone === 'alert' ? 'text-alert' : e.date === today ? 'text-wait' : 'text-ink')}>{fmtDate(e.date, lang, { withYear: false })}</div>
          <div className="text-[11px] capitalize text-muted">{new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${e.date}T00:00:00Z`))}</div>
        </div>
      ) : null}
      <Dot tone={tone} className="mt-[6px]" />
      <div className="min-w-0 flex-1">
        <div className={cx('text-[13px] leading-snug', e.status === 'done' ? 'text-muted' : 'text-ink')}>
          {l(e.title)}
          {e.status === 'overdue' ? <span className="ml-1.5 text-[12px] font-medium text-alert">{t('overdue', 'en retard')}</span> : null}
          {e.actual ? <span className="ml-1.5 text-[12px] text-ok">{t('recorded', 'enregistré')}</span> : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
          <EventTypeBadge e={e} />
          {e.dealRef && !e.title.en.includes(e.dealRef) ? <span className="font-mono">{e.dealRef}</span> : null}
          {e.detail && l(e.detail) ? <span className="truncate">{l(e.detail)}</span> : null}
        </div>
      </div>
    </div>
  );
  return e.href ? (
    <Link href={e.href} className="block rounded-md hover:bg-[#f8faf7]">
      {body}
    </Link>
  ) : (
    body
  );
}

export function EventList({ events, empty }: { events: CalendarEvent[]; empty: string }) {
  if (!events.length) return <EmptyState title={empty} />;
  return (
    <div className="-my-1 divide-y divide-line">
      {events.map((e) => (
        <EventRow key={e.id} e={e} />
      ))}
    </div>
  );
}

/** Recent developments grouped per deal, newest first. */
export function DevelopmentFeed({ devs, sinceLabel }: { devs: Development[]; sinceLabel: string }) {
  const { index } = useWorkspace();
  const { t, l, lang } = useT();
  if (!devs.length) return <EmptyState title={t('Nothing new since the previous working day', 'Rien de nouveau depuis le dernier jour ouvré')}>{sinceLabel}</EmptyState>;
  const groups = groupByDeal(devs, index);
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.dealId ?? 'none'}>
          <div className="mb-1 flex items-center gap-2">
            {g.dealId ? (
              <Link href={routes.deal(g.dealId)} className="font-mono text-[12.5px] font-semibold text-ink hover:text-accent hover:underline">
                {g.dealReference}
              </Link>
            ) : (
              <span className="text-[12.5px] font-semibold text-ink-2">{t('Not linked to a deal yet', 'Pas encore rattaché à une affaire')}</span>
            )}
            <span className="text-[11.5px] text-muted">{g.items.length}</span>
          </div>
          <ul className="flex flex-col gap-1 border-l border-line pl-3">
            {g.items.map((d) => {
              const inner = (
                <>
                  <Dot tone={d.tone === 'neutral' ? 'na' : d.tone} className="mt-[6px]" />
                  <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">{l(d.text)}</span>
                  <span className="shrink-0 whitespace-nowrap text-[11px] text-faint" title={`${label(Actor, d.actor, lang)} · ${fmtDateTime(d.at, lang)}`}>
                    {label(Actor, d.actor, lang)} · {fmtDate(d.at, lang, { withYear: false })}
                  </span>
                </>
              );
              return (
                <li key={d.key}>
                  {d.href ? (
                    <Link href={d.href} className="flex items-start gap-2 rounded hover:bg-[#f8faf7]">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex items-start gap-2">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
