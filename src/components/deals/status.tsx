'use client';
/**
 * "What matters now" for a deal: the one piece of state text that sits next to the voyage rail.
 * An overdue task wins, then a track that needs attention, then the next task, then the least
 * advanced track. Dates inside track labels are written the way people read them.
 */
import { diffDays } from '@/lib/dates';
import type { Task } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { describeTask } from '@/lib/engine/developments';
import { effectiveDue, isOverdue } from '@/lib/engine/reminders';
import { TRACK_LABELS, type DealView, type TrackCell } from '@/lib/engine/workflow';
import { fmtDate, fmtRelative } from '@/lib/format';
import type { AppSettings } from '@/lib/settings';
import { Dot, cx, trackTone, worstTrack, type Tone } from '../ui/ui';

type Lang = 'en' | 'fr';

/** Replaces ISO dates ("2026-12-04") in a label by a readable date ("4 déc."). */
export function readableDates(text: string, lang: Lang, today: string): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (iso, y: string) => fmtDate(iso, lang, { withYear: y !== today.slice(0, 4) }));
}

/** A track's state in words: "Docs provisoires : 2/6 reçus". */
export function trackSentence(cell: TrackCell, lang: Lang, today: string): { title: string; state: string; detail: string | null } {
  return {
    title: TRACK_LABELS[cell.key][lang],
    state: readableDates(cell.label[lang], lang, today),
    detail: cell.detail ? readableDates(cell.detail[lang], lang, today) : null,
  };
}

/** When a task is due, in words: "en retard de 4 j", "à faire aujourd'hui", "échéance 3 déc., dans 2 j". */
export function dueWords(task: Task, today: string, lang: Lang): { text: string; tone: Tone; late: boolean } | null {
  const T = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  if (task.status === 'snoozed' && task.next_reminder_date) return { text: T(`snoozed until ${fmtDate(task.next_reminder_date, lang, { withYear: false })}`, `reportée au ${fmtDate(task.next_reminder_date, lang, { withYear: false })}`), tone: 'na', late: false };
  const due = effectiveDue(task);
  if (!due) return null;
  if (isOverdue(task, today)) {
    const n = Math.max(1, diffDays(due, today));
    return { text: T(`${n} day${n > 1 ? 's' : ''} late`, `en retard de ${n} j`), tone: 'alert', late: true };
  }
  if (due === today) return { text: T('due today', "à faire aujourd'hui"), tone: 'wait', late: false };
  return { text: T(`due ${fmtDate(due, lang, { withYear: due.slice(0, 4) !== today.slice(0, 4) })}, ${fmtRelative(due, today, lang)}`, `échéance ${fmtDate(due, lang, { withYear: due.slice(0, 4) !== today.slice(0, 4) })}, ${fmtRelative(due, today, lang)}`), tone: 'neutral', late: false };
}

export type NowInfo = { kind: 'task' | 'track' | 'clear'; tone: Tone; text: string; sub: string | null; subTone: Tone; task: Task | null; cell: TrackCell | null };

export function whatMattersNow(v: DealView, index: DbIndex, settings: AppSettings, today: string, lang: Lang): NowInfo {
  const task = v.nextTask;
  const worst = worstTrack(v.tracks);
  const fromTask = (tk: Task): NowInfo => {
    const due = dueWords(tk, today, lang);
    return { kind: 'task', tone: due?.late ? 'alert' : due?.tone === 'wait' ? 'wait' : 'info', text: describeTask(tk, index, settings, lang), sub: due?.text ?? null, subTone: due?.late ? 'alert' : due?.tone === 'wait' ? 'wait' : 'neutral', task: tk, cell: null };
  };
  const fromTrack = (cell: TrackCell): NowInfo => {
    const s = trackSentence(cell, lang, today);
    const when = cell.date ? fmtRelative(cell.date, today, lang) : null;
    return { kind: 'track', tone: trackTone(cell.state), text: `${s.title}${lang === 'fr' ? ' : ' : ': '}${s.state}`, sub: s.detail ?? when, subTone: cell.state === 'attention' && !s.detail ? 'alert' : 'neutral', task: null, cell };
  };
  if (task && isOverdue(task, today)) return fromTask(task);
  if (worst.state === 'attention') return fromTrack(worst);
  if (task) return fromTask(task);
  if (worst.state !== 'done' && worst.state !== 'na') return fromTrack(worst);
  return { kind: 'clear', tone: 'ok', text: lang === 'fr' ? 'Rien en attente' : 'Nothing waiting', sub: null, subTone: 'neutral', task: null, cell: null };
}

/** The "what matters now" cell: a dot in the state colour, one line of text, one line of timing. */
export function NowCell({ info, className, wrap = false }: { info: NowInfo; className?: string; wrap?: boolean }) {
  return (
    <div className={cx('flex min-w-0 items-start gap-2.5', className)}>
      <Dot tone={info.tone} className="mt-[7px]" />
      <div className="min-w-0 flex-1">
        <div className={cx('text-[13.5px] leading-snug', info.kind === 'clear' ? 'text-muted' : 'text-ink', wrap ? 'line-clamp-2' : 'truncate')} title={info.text}>
          {info.text}
        </div>
        {info.sub ? <div className={cx('mt-0.5 truncate text-[12.5px]', info.subTone === 'alert' ? 'font-medium text-alert' : info.subTone === 'wait' ? 'text-wait' : 'text-muted')}>{info.sub}</div> : null}
      </div>
    </div>
  );
}
