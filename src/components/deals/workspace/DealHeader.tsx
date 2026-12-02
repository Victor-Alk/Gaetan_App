'use client';
/**
 * The top of a deal: the voyage rail with clickable stations (each opens the matching tab) and
 * the "Prochaine action" card, the focal point of the page.
 */
import { CheckCircle2, MessageSquare, Phone, Plus } from 'lucide-react';
import { useState } from 'react';
import type { Task } from '@/lib/domain/schemas';
import { describeTask, explainTask, taskContact } from '@/lib/engine/developments';
import type { TrackKey } from '@/lib/engine/reminders';
import { TRACK_ORDER, canComplete, type DealView } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Button, Card, Dot, JourneyRail, cx, trackTone, worstTrack } from '../../ui/ui';
import { ActionMenu, useTaskActions } from '../common';
import { TaskForm } from '../forms';
import { dueWords, trackSentence } from '../status';
import type { ComposerRequest } from './types';

// Geometry of JourneyRail (ui.tsx): station centres are at pad + gap * i.
const GEOMETRY = { lg: { pad: 9, gap: 64, height: 18 }, md: { pad: 7.5, gap: 26, height: 15 } } as const;

function Stations({ view, size, onOpen }: { view: DealView; size: 'lg' | 'md'; onOpen: (k: TrackKey) => void }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  const g = GEOMETRY[size];
  return (
    <div className={cx('relative w-fit', size === 'lg' ? 'px-5' : 'px-1')}>
      {/* The station buttons come first so their readable state precedes the drawing; z-10 keeps them on top. */}
      {TRACK_ORDER.map((k, i) => {
        const s = trackSentence(view.tracks[k], lang, today);
        const tone = trackTone(view.tracks[k].state);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onOpen(k)}
            className={cx('group absolute z-10 -translate-x-1/2 rounded-lg transition-colors hover:bg-ink/[0.05] focus-visible:bg-ink/[0.05]', size === 'lg' ? '-top-2 h-[52px] w-[60px]' : '-top-2 h-[31px] w-[26px]')}
            style={{ left: (size === 'lg' ? 20 : 4) + g.pad + g.gap * i }}
          >
            {size === 'lg' ? (
              // The station's state, shown on hover or focus (and read as the button's name).
              <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-3 py-2 text-left text-[12.5px] leading-snug text-canvas opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
                <span className="block font-medium">{s.title}</span>{' '}
                <span className="flex items-center gap-1.5 text-canvas/85">
                  <Dot tone={tone} className={tone === 'na' ? 'bg-canvas/40' : undefined} />
                  {s.state}
                  {s.detail ? `, ${s.detail}` : ''}
                </span>
              </span>
            ) : (
              <span className="sr-only">{`${s.title}${lang === 'fr' ? ' : ' : ': '}${s.state}${s.detail ? `, ${s.detail}` : ''}`}</span>
            )}
          </button>
        );
      })}
      <JourneyRail tracks={view.tracks} size={size} animate />
    </div>
  );
}

/** The voyage rail of the deal (each station opens its tab), and under it the one most urgent state. */
export function DealRoute({ view, onOpen }: { view: DealView; onOpen: (k: TrackKey) => void }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  const cell = worstTrack(view.tracks);
  const s = trackSentence(cell, lang, today);
  const allDone = cell.state === 'done' || cell.state === 'na';
  return (
    <div className="flex min-w-0 flex-col">
      <div className="-ml-[7px] hidden sm:block">
        <Stations view={view} size="lg" onOpen={onOpen} />
      </div>
      <div className="-ml-1 sm:hidden">
        <Stations view={view} size="md" onOpen={onOpen} />
      </div>
      <p className="mt-3 flex min-h-[21px] items-baseline gap-2 text-[13.5px]">
        <Dot tone={trackTone(cell.state)} className="translate-y-[-1px] self-center" />
        {allDone ? (
          <span className="text-ink-2">{lang === 'fr' ? 'Toutes les étapes sont terminées.' : 'Every station is done.'}</span>
        ) : (
          <span className="min-w-0">
            <span className="font-medium text-ink">{s.title}</span>
            <span className="text-ink-2">
              {lang === 'fr' ? ' : ' : ': '}
              {s.state}
            </span>
            {s.detail ? <span className="text-muted">, {s.detail}</span> : null}
          </span>
        )}
      </p>
    </div>
  );
}

function TaskAction({ task, others, openComposer, onOthers }: { task: Task; others: number; openComposer: (r: ComposerRequest) => void; onOthers: () => void }) {
  const { index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const due = dueWords(task, today, lang);
  const why = explainTask(task, index, settings, today);
  const { company, contact } = taskContact(task, index);
  const reach = contact ? [contact.full_name, contact.whatsapp ?? contact.phone ?? contact.email].filter(Boolean).join(', ') : company?.company_name;
  const { leaving, done, menu, dialog } = useTaskActions(task);
  return (
    <div className={cx('flex h-full flex-col', leaving && 'animate-done')}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[13px] font-medium text-muted">{t('Next action', 'Prochaine action')}</h2>
        {others ? (
          <button type="button" onClick={onOthers} className="text-[13px] text-accent hover:underline">
            {t(`${others} more task${others > 1 ? 's' : ''}`, `${others} autre${others > 1 ? 's' : ''} tâche${others > 1 ? 's' : ''}`)}
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-[16px] font-medium leading-snug text-ink" title={why ? l(why) : undefined}>
        {describeTask(task, index, settings, lang)}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
        {due ? (
          <span className={cx('inline-flex items-center gap-1.5', due.late ? 'font-medium text-alert' : due.tone === 'wait' ? 'text-wait' : 'text-muted')}>
            <Dot tone={due.late ? 'alert' : due.tone === 'wait' ? 'wait' : 'na'} />
            {due.text}
          </span>
        ) : null}
        {reach ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-muted">
            <Phone size={13} className="shrink-0" />
            <span className="truncate">{reach}</span>
          </span>
        ) : null}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
        <Button variant="secondary" icon={<MessageSquare size={15} />} onClick={() => openComposer({ task, kind: (task.message_kind as never) ?? null, companyId: task.related_company_id })}>
          {t('Message', 'Message')}
        </Button>
        <Button variant="ghost" icon={<CheckCircle2 size={15} />} onClick={done} disabled={leaving}>
          {t('Done', 'Fait')}
        </Button>
        <ActionMenu variant="ghost" size="md" items={menu} />
      </div>
      {dialog}
    </div>
  );
}

/** The focal point of the deal page: the one thing to do next. */
export function NextActionCard({ view, openComposer, onOthers, onComplete }: { view: DealView; openComposer: (r: ComposerRequest) => void; onOthers: () => void; onComplete: () => void }) {
  const { t, lang } = useT();
  const { today } = useWorkspace();
  const [adding, setAdding] = useState(false);
  const task = view.nextTask;
  const completion = canComplete(view);
  const worst = worstTrack(view.tracks);
  const s = trackSentence(worst, lang, today);
  return (
    <Card className="min-w-0" padded={false}>
      <div className="h-full p-5">
        {task ? (
          <TaskAction key={task.task_id} task={task} others={view.openTasks.length - 1} openComposer={openComposer} onOthers={onOthers} />
        ) : completion.ok && !view.deal.archived ? (
          <div className="flex h-full flex-col">
            <h2 className="text-[13px] font-medium text-muted">{t('Next action', 'Prochaine action')}</h2>
            <p className="mt-2 text-[16px] font-medium text-ink">{t('Everything is done. You can close the deal.', "Tout est fait. Vous pouvez clôturer l'affaire.")}</p>
            <p className="mt-1 text-[13px] text-muted">{t('It moves to the archived deals; nothing is deleted.', "Elle passe dans les affaires archivées ; rien n'est supprimé.")}</p>
            <div className="mt-auto pt-4">
              <Button variant="secondary" icon={<CheckCircle2 size={15} />} onClick={onComplete}>
                {t('Complete the deal', "Terminer l'affaire")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col">
            <h2 className="text-[13px] font-medium text-muted">{t('Next action', 'Prochaine action')}</h2>
            <p className="mt-2 text-[16px] font-medium text-ink">{t('Nothing to chase right now.', "Rien à relancer pour l'instant.")}</p>
            {worst.state !== 'done' && worst.state !== 'na' ? (
              <p className="mt-1 text-[13px] text-muted">
                {t('Still open:', 'Encore en cours :')} {s.title.toLowerCase()}, {s.state.toLowerCase()}.
              </p>
            ) : null}
            <div className="mt-auto pt-4">
              <Button variant="secondary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>
                {t('Add a task', 'Ajouter une tâche')}
              </Button>
            </div>
          </div>
        )}
      </div>
      {adding ? <TaskForm deal={view.deal} onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}
