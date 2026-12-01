'use client';
/**
 * Tasks of this deal: open ones with Done / Snooze / Prepare message, and the closed ones with
 * why they were closed.
 */
import { Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { reopenTask } from '@/lib/actions/tasks';
import { TaskSource, TaskStatus, label } from '@/lib/domain/enums';
import { describeTask } from '@/lib/engine/developments';
import { isOpen } from '@/lib/engine/reminders';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, Button, Card, EmptyState } from '../../ui/ui';
import { TaskRow, useQuickAction } from '../common';
import { TaskForm } from '../forms';
import type { TabProps } from './types';

const CLOSED_REASON = {
  completed: { en: 'Done', fr: 'Faite' },
  resolved_by_event: { en: 'Resolved automatically', fr: 'Résolue automatiquement' },
  waived: { en: 'Waived', fr: 'Dispensée' },
  cancelled: { en: 'Cancelled', fr: 'Annulée' },
} as const;

export function TasksTab({ view, openComposer }: TabProps) {
  const { index, store, settings } = useWorkspace();
  const { t, lang } = useT();
  const quick = useQuickAction();
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const closed = (index.tasksByDeal.get(view.deal.deal_id) ?? [])
    .filter((x) => !x.archived && !isOpen(x))
    .sort((a, b) => (b.completion_date ?? b.updated_at).localeCompare(a.completion_date ?? a.updated_at));
  const shownClosed = showAll ? closed : closed.slice(0, 12);

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={t(`Open tasks (${view.openTasks.length})`, `Tâches ouvertes (${view.openTasks.length})`)}
        action={
          <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
            {t('Add task', 'Ajouter une tâche')}
          </Button>
        }
        padded={false}
      >
        <div className="px-4">
          {view.openTasks.length ? (
            view.openTasks.map((task) => <TaskRow key={task.task_id} task={task} onPrepare={(tk) => openComposer({ task: tk, kind: (tk.message_kind as never) ?? null, companyId: tk.related_company_id })} />)
          ) : (
            <EmptyState title={t('No open task', 'Aucune tâche ouverte')}>{t('Reminders appear here automatically when something needs a follow-up.', 'Les rappels apparaissent ici automatiquement quand une relance est nécessaire.')}</EmptyState>
          )}
        </div>
      </Card>
      <Card title={t(`Closed tasks (${closed.length})`, `Tâches fermées (${closed.length})`)} padded={false}>
        {closed.length ? (
          <ul className="divide-y divide-line">
            {shownClosed.map((task) => (
              <li key={task.task_id} className="flex flex-col gap-1 px-4 py-2 sm:flex-row sm:items-center sm:gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] text-ink-2 line-through decoration-faint">{describeTask(task, index, settings, lang)}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                    <Badge tone={task.closed_reason === 'completed' ? 'ok' : 'na'}>{task.closed_reason ? CLOSED_REASON[task.closed_reason][lang] : label(TaskStatus, task.status, lang)}</Badge>
                    {task.completion_date ? <span>{fmtDate(task.completion_date, lang)}</span> : null}
                    <span>· {label(TaskSource, task.source, lang)}</span>
                    {task.notes ? <span className="truncate">· {task.notes}</span> : null}
                  </div>
                </div>
                {task.source !== 'rule' ? (
                  <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => quick(() => reopenTask(store, task), t('Task reopened', 'Tâche rouverte'))}>
                    {t('Reopen', 'Rouvrir')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-4 py-4 text-[13px] text-muted">{t('No closed task yet.', 'Aucune tâche fermée.')}</div>
        )}
        {closed.length > shownClosed.length ? (
          <button type="button" className="px-4 pb-3 text-[12.5px] font-medium text-accent hover:underline" onClick={() => setShowAll(true)}>
            {t(`Show all ${closed.length}`, `Afficher les ${closed.length}`)}
          </button>
        ) : null}
      </Card>
      {adding ? <TaskForm deal={view.deal} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
