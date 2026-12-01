'use client';
/**
 * One task with its actions. Used by the overview (compact) and the Tasks screen (full).
 * Automatic tasks carry a "Why?" toggle that explains the rule behind them in plain words.
 */
import { AlarmClock, Ban, Check, Info, Mail, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { cancelTask, completeTask, reopenTask, snoozeOptions, snoozeTask } from '@/lib/actions/tasks';
import { diffDays } from '@/lib/dates';
import { TaskSource, TaskType, label } from '@/lib/domain/enums';
import type { Task } from '@/lib/domain/schemas';
import { explainTask, taskContact, taskText } from '@/lib/engine/developments';
import { MESSAGE_KINDS } from '@/lib/engine/correspondence';
import type { MessageKind } from '@/lib/engine/reminders';
import { isOverdue } from '@/lib/engine/reminders';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { FollowUpComposer } from '../shared/FollowUpComposer';
import { TextArea } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button, cx, Dot, type Tone } from '../ui/ui';

export function taskTone(task: Task, today: string): Tone {
  if (task.status === 'done') return 'ok';
  if (task.status === 'cancelled') return 'na';
  if (task.status === 'snoozed') return 'na';
  if (isOverdue(task, today)) return 'alert';
  if (task.due_date === today || task.priority === 'urgent') return 'wait';
  return 'info';
}

export function DueLabel({ task }: { task: Task }) {
  const { today } = useWorkspace();
  const { t, lang } = useT();
  const d = (iso: string | null | undefined) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  if (task.status === 'done') return <Badge tone="ok">{t('Done', 'Terminée')}{task.completion_date ? ` ${d(task.completion_date)}` : ''}</Badge>;
  if (task.status === 'cancelled') return <Badge tone="na">{t('Cancelled', 'Annulée')}</Badge>;
  if (task.status === 'snoozed') return <Badge tone="na">{t(`Snoozed until ${d(task.next_reminder_date)}`, `Reportée au ${d(task.next_reminder_date)}`)}</Badge>;
  if (!task.due_date) return <Badge>{t('No due date', 'Sans échéance')}</Badge>;
  if (task.due_date < today) {
    const n = diffDays(task.due_date, today);
    return (
      <Badge tone="alert" title={d(task.due_date)}>
        {t(`Overdue · ${n} d`, `En retard · ${n} j`)}
      </Badge>
    );
  }
  if (task.due_date === today) return <Badge tone="wait">{t('Due today', "Aujourd'hui")}</Badge>;
  return <Badge tone={task.priority === 'urgent' ? 'wait' : 'neutral'}>{t(`Due ${d(task.due_date)}`, `Échéance ${d(task.due_date)}`)}</Badge>;
}

export function closedReasonText(task: Task, t: (en: string, fr: string) => string): string | null {
  if (task.status !== 'done' && task.status !== 'cancelled') return null;
  switch (task.closed_reason) {
    case 'resolved_by_event':
      return t('Closed automatically: the condition no longer applies', "Clôturée automatiquement : la condition ne s'applique plus");
    case 'waived':
      return t('Waived', 'Dispensée');
    case 'cancelled':
      return t(`Cancelled${task.notes ? `: ${task.notes}` : ''}`, `Annulée${task.notes ? ` : ${task.notes}` : ''}`);
    case 'completed':
      return t('Marked done by you', 'Marquée faite par vous');
    default:
      return task.status === 'cancelled' ? t('Cancelled', 'Annulée') : null;
  }
}

function SnoozeMenu({ task }: { task: Task }) {
  const { store, today, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Button size="sm" variant="ghost" icon={<AlarmClock size={14} />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={t('Snooze', 'Reporter')}>
        {t('Snooze', 'Reporter')}
      </Button>
      {open ? (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden />
          <div role="menu" className="absolute right-0 z-40 mt-1 w-60 rounded-lg border border-line bg-surface p-1 shadow-lg">
            {snoozeOptions(today, settings).map((o) => (
              <button
                key={o.date}
                role="menuitem"
                type="button"
                className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-sunken"
                onClick={() => {
                  snoozeTask(store, task, o.date);
                  setOpen(false);
                  toast(t(`Snoozed until ${fmtDate(o.date, lang)}`, `Reportée au ${fmtDate(o.date, lang)}`));
                }}
              >
                <span>{l(o.label)}</span>
                <span className="font-tabular text-[12px] text-muted">{fmtDate(o.date, lang, { withYear: false })}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function TaskActions({ task, mode = 'compact' }: { task: Task; mode?: 'compact' | 'full' }) {
  const { store, today, index } = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const [compose, setCompose] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const open = task.status === 'open' || task.status === 'snoozed';
  const deal = task.deal_id ? (index.deals.get(task.deal_id) ?? null) : null;
  const knownKind = MESSAGE_KINDS.some((m) => m.kind === task.message_kind);
  const canMessage = open && (!!task.related_company_id || knownKind);

  return (
    <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {open ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            icon={<Check size={14} />}
            title={t('Mark as done', 'Marquer comme faite')}
            onClick={() => {
              completeTask(store, task, today);
              toast(t('Task marked as done', 'Tâche marquée comme faite'));
            }}
          >
            {t('Done', 'Fait')}
          </Button>
          <SnoozeMenu task={task} />
          {canMessage ? (
            <Button size="sm" variant="ghost" icon={<Mail size={14} />} title={t('Prepare a message', 'Préparer un message')} onClick={() => setCompose(true)}>
              <span className="hidden md:inline">{t('Message', 'Message')}</span>
            </Button>
          ) : null}
          {mode === 'full' ? <Button size="sm" variant="ghost" icon={<Ban size={14} />} title={t('Cancel this task', 'Annuler cette tâche')} aria-label={t('Cancel this task', 'Annuler cette tâche')} onClick={() => setCancelOpen(true)} /> : null}
        </>
      ) : mode === 'full' ? (
        <Button
          size="sm"
          variant="ghost"
          icon={<RotateCcw size={14} />}
          onClick={() => {
            reopenTask(store, task);
            toast(t('Task reopened', 'Tâche rouverte'));
          }}
        >
          <span className="hidden sm:inline">{t('Reopen', 'Rouvrir')}</span>
        </Button>
      ) : null}
      {compose ? <FollowUpComposer open={compose} onClose={() => setCompose(false)} deal={deal} task={task} kind={(task.message_kind as MessageKind | null) ?? null} companyId={task.related_company_id} /> : null}
      <Modal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        width="sm"
        title={t('Cancel this task', 'Annuler cette tâche')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>
              {t('Keep it', 'La garder')}
            </Button>
            <Button
              variant="danger"
              disabled={!reason?.trim()}
              onClick={() => {
                cancelTask(store, task, reason!.trim());
                setCancelOpen(false);
                setReason(null);
                toast(t('Task cancelled', 'Tâche annulée'));
              }}
            >
              {t('Cancel the task', 'Annuler la tâche')}
            </Button>
          </>
        }
      >
        <TextArea label={t('Why is this task no longer needed?', "Pourquoi cette tâche n'est-elle plus nécessaire ?")} value={reason} onChange={setReason} hint={t('The reason is kept in the history.', "La raison est conservée dans l'historique.")} />
      </Modal>
    </div>
  );
}

export function TaskItem({ task, showDeal = true, mode = 'compact', highlight = false }: { task: Task; showDeal?: boolean; mode?: 'compact' | 'full'; highlight?: boolean }) {
  const { index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [why, setWhy] = useState(highlight);
  const text = taskText(task, index, settings);
  const explanation = explainTask(task, index, settings, today);
  const { company, contact } = taskContact(task, index);
  const deal = task.deal_id ? index.deals.get(task.deal_id) : undefined;
  const tone = taskTone(task, today);
  const closed = closedReasonText(task, t);
  return (
    <li id={`task-${task.task_id}`} className={cx('@container py-2.5', highlight && '-mx-2 rounded-lg bg-accent-soft/60 px-2')}>
     <div className="flex flex-col gap-2 @[36rem]:flex-row @[36rem]:items-start @[36rem]:gap-3">
      <div className="flex min-w-0 flex-1 gap-2.5">
        <Dot tone={tone} className="mt-[7px]" />
        <div className="min-w-0 flex-1">
          <div className={cx('text-[13.5px] leading-snug', task.status === 'done' || task.status === 'cancelled' ? 'text-muted' : 'text-ink')}>
            {l(text)}
            {explanation ? (
              <button type="button" onClick={() => setWhy((w) => !w)} title={l(explanation)} aria-expanded={why} className="ml-1.5 inline-flex translate-y-[2px] items-center text-faint hover:text-accent" aria-label={t('Why this task?', 'Pourquoi cette tâche ?')}>
                <Info size={14} />
              </button>
            ) : null}
          </div>
          {why && explanation ? <div className="mt-1 rounded-md bg-sunken px-2 py-1 text-[12px] text-ink-2">{l(explanation)}</div> : null}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
            <DueLabel task={task} />
            {showDeal && deal ? (
              <Link href={routes.deal(deal.deal_id)} className="font-mono text-[12px] text-ink-2 hover:text-accent hover:underline">
                {deal.deal_reference}
              </Link>
            ) : null}
            {company ? (
              <Link href={routes.company(company.company_id)} className="truncate hover:text-accent hover:underline">
                {company.company_name}
              </Link>
            ) : null}
            {contact ? <span className="truncate">{contact.full_name}</span> : null}
            {mode === 'full' ? (
              <>
                <span className="text-faint">·</span>
                <span>{label(TaskType, task.task_type, lang)}</span>
                <span className="text-faint">·</span>
                <span>{label(TaskSource, task.source, lang)}</span>
              </>
            ) : null}
          </div>
          {closed ? <div className={cx('mt-1 text-[12px]', task.closed_reason === 'resolved_by_event' ? 'text-ok' : 'text-muted')}>{closed}</div> : null}
        </div>
      </div>
      <div className="pl-[18px] @[36rem]:pl-0">
        <TaskActions task={task} mode={mode} />
      </div>
     </div>
    </li>
  );
}
