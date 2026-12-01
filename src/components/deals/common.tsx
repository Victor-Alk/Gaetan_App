'use client';
/**
 * Small building blocks shared by the Deals overview and the Deal workspace.
 */
import { AlarmClock, Check, ChevronDown, MessageSquare, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { snoozeOptions, completeTask } from '@/lib/actions/tasks';
import { ExecutionStage, Priority, TaskSource, label, type ExecutionStage as Stage, type Priority as PriorityKey } from '@/lib/domain/enums';
import type { Task } from '@/lib/domain/schemas';
import { describeTask, explainTask } from '@/lib/engine/developments';
import { effectiveDue, isOverdue } from '@/lib/engine/reminders';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, TextArea } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button, Notice, cx, type Tone } from '../ui/ui';

type TFn = (en: string, fr: string) => string;

/** Readable message for a failed write. Conflicts keep the store's explanation. */
export function errorText(e: unknown, t: TFn): string {
  if (e instanceof ConflictError)
    return t(
      e.message,
      `Cet enregistrement a été modifié ailleurs (version ${e.actualVersion}, vous modifiiez la version ${e.expectedVersion}). Rechargez les valeurs puis refaites votre modification.`,
    );
  if (e instanceof ValidationError) return t(`Some values are not valid: ${e.issues.join('; ')}`, `Certaines valeurs ne sont pas valides : ${e.issues.join(' ; ')}`);
  if (e instanceof NotFoundError) return t('This record no longer exists.', "Cet enregistrement n'existe plus.");
  if (e instanceof Error) return e.message;
  return String(e);
}

export type SaveError = { message: string; conflict: boolean };

/** Runs a write, keeps the error for display and tells whether it was a version conflict. */
export function useSaver() {
  const { t } = useT();
  const toast = useToast();
  const [error, setError] = useState<SaveError | null>(null);
  const run = (fn: () => void, okMessage?: string): boolean => {
    try {
      fn();
      setError(null);
      if (okMessage) toast(okMessage);
      return true;
    } catch (e) {
      setError({ message: errorText(e, t), conflict: e instanceof ConflictError });
      return false;
    }
  };
  return { error, setError, run };
}

/** For one-click actions: shows failures in a toast. */
export function useQuickAction() {
  const { t } = useT();
  const toast = useToast();
  return (fn: () => void, okMessage?: string) => {
    try {
      fn();
      if (okMessage) toast(okMessage);
    } catch (e) {
      toast(errorText(e, t), 'alert');
    }
  };
}

export function ErrorNotice({ error, onReload }: { error: SaveError | null; onReload?: () => void }) {
  const { t } = useT();
  if (!error) return null;
  return (
    <Notice
      tone="alert"
      title={error.conflict ? t('Changed elsewhere', 'Modifié ailleurs') : t('Not saved', 'Non enregistré')}
      action={
        error.conflict && onReload ? (
          <Button size="sm" onClick={onReload}>
            {t('Reload values', 'Recharger les valeurs')}
          </Button>
        ) : undefined
      }
    >
      {error.message}
    </Notice>
  );
}

// ---------------------------------------------------------------- menus

export type MenuItem = { label: ReactNode; onClick: () => void; icon?: ReactNode; disabled?: boolean; title?: string; tone?: 'danger' };

export function ActionMenu({ items, label: buttonLabel, align = 'right', size = 'sm', variant = 'secondary' }: { items: (MenuItem | null | false | undefined)[]; label?: ReactNode; align?: 'left' | 'right'; size?: 'sm' | 'md'; variant?: 'secondary' | 'ghost' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      document.removeEventListener('keydown', k);
    };
  }, [open]);
  const list = items.filter(Boolean) as MenuItem[];
  if (!list.length) return null;
  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'inline-flex items-center gap-1 rounded-lg font-medium transition-colors',
          size === 'sm' ? 'h-7 px-2 text-[12.5px]' : 'h-9 px-3 text-[13.5px]',
          variant === 'secondary' ? 'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-sunken' : 'text-ink-2 hover:bg-sunken',
        )}
      >
        {buttonLabel ?? <MoreHorizontal size={15} />}
        {buttonLabel ? <ChevronDown size={13} className="text-muted" /> : null}
      </button>
      {open ? (
        <div role="menu" className={cx('absolute z-40 mt-1 w-max min-w-[180px] max-w-[min(300px,85vw)] rounded-lg border border-line bg-surface p-1 shadow-lg', align === 'right' ? 'right-0' : 'left-0')}>
          {list.map((it, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              title={it.title}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
              className={cx('flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-45', it.tone === 'danger' ? 'text-alert' : 'text-ink')}
            >
              {it.icon ? <span className="shrink-0 text-muted">{it.icon}</span> : null}
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- dialogs

/** Asks for a written reason before a sensitive change. */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
  danger,
  placeholder,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  danger?: boolean;
  placeholder?: string;
  children?: ReactNode;
}) {
  const { t } = useT();
  const [reason, setReason] = useState<string | null>('');
  const { error, run } = useSaver();
  const ok = !!reason?.trim();
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} disabled={!ok} onClick={() => run(() => onConfirm(reason!.trim())) && onClose()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {description ? <div className="text-[13px] text-ink-2">{description}</div> : null}
        {children}
        <TextArea label={t('Reason (required)', 'Motif (obligatoire)')} value={reason} onChange={setReason} rows={3} placeholder={placeholder} hint={t('Kept in the activity history.', "Conservé dans l'historique.")} />
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

/** Asks for a date (today by default), optionally with details. */
export function DateDialog({
  title,
  description,
  confirmLabel,
  onConfirm,
  onClose,
  detailsLabel,
  detailsRequired,
  requireCheck,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  onConfirm: (date: string, details: string | null) => void;
  onClose: () => void;
  detailsLabel?: string;
  detailsRequired?: boolean;
  /** A statement the user must tick before confirming (e.g. explicit approval). */
  requireCheck?: string;
  children?: ReactNode;
}) {
  const { t } = useT();
  const { today } = useWorkspace();
  const [date, setDate] = useState<string | null>(today);
  const [details, setDetails] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const { error, run } = useSaver();
  const ok = !!date && (!detailsRequired || !!details?.trim()) && (!requireCheck || checked);
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" disabled={!ok} onClick={() => run(() => onConfirm(date!, details?.trim() || null)) && onClose()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {description ? <div className="text-[13px] text-ink-2">{description}</div> : null}
        {children}
        <DateField label={t('Date', 'Date')} value={date} onChange={setDate} />
        {detailsLabel ? <TextArea label={detailsLabel + (detailsRequired ? ` (${t('required', 'obligatoire')})` : '')} value={details} onChange={setDetails} rows={3} /> : null}
        {requireCheck ? (
          <label className="flex items-start gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-accent)]" />
            <span>{requireCheck}</span>
          </label>
        ) : null}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- stage, priority, companies

export function stageTone(stage: Stage): Tone {
  switch (stage) {
    case 'negotiation':
      return 'neutral';
    case 'completion':
      return 'wait';
    case 'completed':
      return 'ok';
    case 'cancelled':
      return 'na';
    case 'disputed':
      return 'alert';
    default:
      return 'info';
  }
}

export function StageBadge({ stage, override, reason }: { stage: Stage; override?: boolean; reason?: string | null }) {
  const { t, lang } = useT();
  return (
    <Badge tone={stageTone(stage)} title={override ? `${t('Set by hand', 'Défini à la main')}${reason ? ` — ${reason}` : ''}` : undefined}>
      {label(ExecutionStage, stage, lang)}
      {override ? <span className="opacity-70">· {t('manual', 'manuel')}</span> : null}
    </Badge>
  );
}

export function priorityTone(p: PriorityKey): Tone {
  return p === 'urgent' ? 'alert' : p === 'high' ? 'wait' : p === 'low' ? 'na' : 'neutral';
}

export function PriorityBadge({ priority }: { priority: PriorityKey }) {
  const { lang } = useT();
  if (priority === 'normal') return null;
  return <Badge tone={priorityTone(priority)}>{label(Priority, priority, lang)}</Badge>;
}

export function CompanyLink({ id, fallback = '—', className }: { id: string | null | undefined; fallback?: string; className?: string }) {
  const { index } = useWorkspace();
  const c = id ? index.companies.get(id) : undefined;
  if (!c) return <span className="text-faint">{fallback}</span>;
  return (
    <Link href={routes.company(c.company_id)} className={cx('text-ink hover:text-accent hover:underline', className)} onClick={(e) => e.stopPropagation()}>
      {c.company_name}
    </Link>
  );
}

export function Dash({ children }: { children: ReactNode }) {
  return children === null || children === undefined || children === '' ? <span className="text-faint">—</span> : <>{children}</>;
}

// ---------------------------------------------------------------- tasks

/** One task with its actions: Done, Snooze, Prepare message. */
export function TaskRow({ task, onPrepare, compact }: { task: Task; onPrepare?: (task: Task) => void; compact?: boolean }) {
  const { store, today, settings, index } = useWorkspace();
  const { t, l, lang } = useT();
  const quick = useQuickAction();
  const why = explainTask(task, index, settings, today);
  const overdue = isOverdue(task, today);
  const due = effectiveDue(task);
  const isToday = !overdue && due === today;
  return (
    <div className={cx('flex flex-col gap-2 border-b border-line last:border-0 sm:flex-row sm:items-center sm:gap-3', compact ? 'py-2' : 'py-2.5')}>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] text-ink" title={why ? l(why) : undefined}>
          {describeTask(task, index, settings, lang)}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
          {overdue ? <Badge tone="alert">{t('Overdue', 'En retard')}</Badge> : isToday ? <Badge tone="wait">{t('Today', "Aujourd'hui")}</Badge> : null}
          {task.status === 'snoozed' ? <Badge tone="na">{t('Snoozed', 'Reportée')}</Badge> : null}
          <span>
            {t('Due', 'Échéance')} {fmtDate(due, lang)}
            {due ? ` · ${fmtRelative(due, today, lang)}` : ''}
          </span>
          {task.priority !== 'normal' ? <Badge tone={priorityTone(task.priority)}>{label(Priority, task.priority, lang)}</Badge> : null}
          <span className="text-faint">· {label(TaskSource, task.source, lang)}</span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button size="sm" variant="subtle" icon={<Check size={14} />} onClick={() => quick(() => completeTask(store, task, today), t('Marked as done', 'Marquée comme faite'))}>
          {t('Done', 'Fait')}
        </Button>
        <ActionMenu
          label={
            <span className="inline-flex items-center gap-1">
              <AlarmClock size={13} /> {t('Snooze', 'Reporter')}
            </span>
          }
          items={snoozeOptions(today, settings).map((o) => ({
            label: `${l(o.label)} (${fmtDate(o.date, lang, { withYear: false })})`,
            onClick: () => quick(() => store.update('tasks', task.task_id, { status: 'snoozed', next_reminder_date: o.date }, { actor: 'user', source: 'deal-workspace', expectedVersion: task.record_version }), t('Snoozed', 'Reportée')),
          }))}
        />
        {onPrepare ? (
          <Button size="sm" icon={<MessageSquare size={14} />} onClick={() => onPrepare(task)}>
            {t('Prepare message', 'Préparer un message')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A labelled value in a compact key-facts grid. */
export function Fact({ label: k, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="text-[11.5px] text-muted">{k}</div>
      <div className="truncate text-[13px] text-ink">
        <Dash>{children}</Dash>
      </div>
    </div>
  );
}
