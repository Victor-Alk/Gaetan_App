'use client';
/**
 * Read-only feeds: "Ce qui a changé" (recent developments from the activity log, as a short
 * timeline) and dated calendar events (agenda rows).
 */
import Link from 'next/link';
import { Actor, label } from '@/lib/domain/enums';
import type { CalendarEvent } from '@/lib/engine/calendar';
import { EVENT_TYPES } from '@/lib/engine/calendar';
import type { Development } from '@/lib/engine/developments';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { cx, Dot, TONE_DOT, type Tone } from '../ui/ui';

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

const DEV_TONE: Record<Development['tone'], Tone> = { ok: 'ok', wait: 'wait', alert: 'alert', info: 'info', neutral: 'na' };

/** "Ce qui a changé": newest first, one line each, the time on the left. */
export function ChangeTimeline({ devs, max = 6 }: { devs: Development[]; max?: number }) {
  const { index, today } = useWorkspace();
  const { t, l, lang } = useT();
  if (!devs.length) return <p className="text-[14.5px] text-muted">{t('Nothing new since the previous working day.', 'Rien de nouveau depuis le dernier jour ouvré.')}</p>;
  const when = (iso: string) =>
    iso.slice(0, 10) === today ? new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(iso)) : fmtDate(iso, lang, { withYear: false });
  return (
    <ol className="relative">
      {devs.slice(0, max).map((d, i, all) => {
        const ref = d.dealId ? index.deals.get(d.dealId)?.deal_reference : null;
        const text = l(d.text);
        return (
          <li key={d.key} className="relative grid grid-cols-[52px_16px_minmax(0,1fr)] gap-x-2.5">
            <time dateTime={d.at} title={`${fmtDateTime(d.at, lang)}, ${label(Actor, d.actor, lang).toLowerCase()}`} className="pt-[9px] text-right font-tabular text-[13.5px] text-muted">
              {when(d.at)}
            </time>
            <span className="relative flex justify-center" aria-hidden>
              {i < all.length - 1 ? <span className="absolute bottom-0 top-[22px] w-px bg-line-strong" /> : null}
              {i > 0 ? <span className="absolute top-0 h-[12px] w-px bg-line-strong" /> : null}
              <span className={cx('relative mt-[13px] size-[9px] rounded-full ring-[3px] ring-canvas', TONE_DOT[DEV_TONE[d.tone]])} />
            </span>
            <div className="min-w-0 py-2">
              {d.href ? (
                <Link href={d.href} className="line-clamp-2 text-[15px] leading-snug text-ink hover:text-accent">
                  {text}
                </Link>
              ) : (
                <span className="line-clamp-2 text-[15px] leading-snug text-ink">{text}</span>
              )}
              {ref && !text.includes(ref) ? <span className="text-[14px] text-muted">{ref}</span> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
