'use client';
/**
 * "Ce qui manque" for one deal in the lists, next to the voyage rail: the same words as its line on
 * the opening screen, never cut. Also the readable wording of tracks and task dates.
 */
import { diffDays } from '@/lib/dates';
import type { Task } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { cachedOverview, dealInProgress, HOLDER_LABELS, waitText } from '@/lib/engine/missing';
import { effectiveDue, isOverdue } from '@/lib/engine/reminders';
import { TRACK_LABELS, type DealView, type TrackCell } from '@/lib/engine/workflow';
import { fmtDate, fmtRelative } from '@/lib/format';
import type { AppSettings } from '@/lib/settings';
import { Dot, cx, type Tone } from '../ui/ui';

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

export type NowInfo = { kind: 'missing' | 'clear'; tone: Tone; text: string; sub: string | null; subTone: Tone };

/** The first line of the contract on the opening screen, word for word. */
export function whatMattersNow(v: DealView, index: DbIndex, settings: AppSettings, today: string, lang: Lang): NowInfo {
  const line = cachedOverview(index, today, settings).lines.find((l) => l.deal.deal_id === v.deal.deal_id);
  if (!line) {
    const closed = !dealInProgress(v.deal);
    return { kind: 'clear', tone: closed ? 'na' : 'ok', text: closed ? (lang === 'fr' ? 'Clos' : 'Closed') : lang === 'fr' ? 'On n’attend rien' : 'Nothing awaited', sub: null, subTone: 'neutral' };
  }
  const i = line.items[0];
  const red = i.late && !i.chaseFresh;
  const more = line.items.length - 1;
  return {
    kind: 'missing',
    tone: red ? 'alert' : i.soon || i.kind === 'received' ? 'wait' : 'info',
    text: `${i.what[lang]}${line.lot ? `, ${line.lot[lang]}` : ''}`,
    sub: [HOLDER_LABELS[i.holder][lang], waitText(i, today, lang), more ? (lang === 'fr' ? `et ${more} autre${more > 1 ? 's' : ''}` : `and ${more} more`) : null].filter(Boolean).join(', '),
    subTone: red ? 'alert' : i.soon ? 'wait' : 'neutral',
  };
}

/** The "what matters now" cell: a dot in the state colour, one line of text, one line of timing. */
export function NowCell({ info, className }: { info: NowInfo; className?: string }) {
  return (
    <div className={cx('flex min-w-0 items-start gap-2.5', className)}>
      <Dot tone={info.tone} className="mt-[7px]" />
      <div className="min-w-0 flex-1">
        <div className={cx('text-[14.5px] leading-snug', info.kind === 'clear' ? 'text-muted' : 'font-medium text-ink')}>
          {info.text}
        </div>
        {info.sub ? <div className={cx('mt-0.5 text-[13.5px]', info.subTone === 'alert' ? 'font-medium text-alert' : info.subTone === 'wait' ? 'text-wait' : 'text-muted')}>{info.sub}</div> : null}
      </div>
    </div>
  );
}
