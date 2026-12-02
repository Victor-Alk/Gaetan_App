'use client';
/** Dated calendar events (agenda rows). */
import Link from 'next/link';
import type { CalendarEvent } from '@/lib/engine/calendar';
import { EVENT_TYPES } from '@/lib/engine/calendar';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { cx, Dot, type Tone } from '../ui/ui';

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

/** One dated event: what, which kind and which deal; red when overdue. */
export function EventRow({ e, showDate = true }: { e: CalendarEvent; showDate?: boolean }) {
  const { t, l, lang } = useT();
  const { today } = useWorkspace();
  const tone = eventTone(e);
  const kind = TYPE_LABEL.get(e.type);
  const body = (
    <div className={cx('flex items-start gap-3 py-2.5', e.nonWorking && e.type !== 'holiday' && 'opacity-80')}>
      {showDate ? (
        <div className="w-[52px] shrink-0 text-right leading-tight">
          <div className={cx('font-tabular text-[14px] font-semibold', tone === 'alert' ? 'text-alert' : e.date === today ? 'text-accent' : 'text-ink')}>{fmtDate(e.date, lang, { withYear: false })}</div>
          <div className="text-[12.5px] text-muted">{new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${e.date}T00:00:00Z`))}</div>
        </div>
      ) : null}
      <Dot tone={tone} className="mt-[7px]" />
      <div className="min-w-0 flex-1">
        <div className={cx('text-[15px] leading-snug', e.status === 'done' ? 'text-muted' : 'text-ink')}>
          {l(e.title)}
          {e.status === 'overdue' ? <span className="ml-2 text-[14px] font-medium text-alert">{t('overdue', 'en retard')}</span> : null}
          {e.actual ? <span className="ml-2 text-[14px] text-ok">{t('recorded', 'enregistré')}</span> : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[14px] text-muted">
          {kind ? <span>{l(kind)}</span> : null}
          {e.dealRef && !e.title.en.includes(e.dealRef) ? <span className="text-ink-2">{e.dealRef}</span> : null}
          {e.detail && l(e.detail) ? <span className="min-w-0 truncate">{l(e.detail)}</span> : null}
        </div>
      </div>
    </div>
  );
  return e.href ? (
    <Link href={e.href} className="-mx-2 block rounded-[var(--radius-control)] px-2 hover:bg-canvas">
      {body}
    </Link>
  ) : (
    body
  );
}
