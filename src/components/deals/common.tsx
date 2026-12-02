'use client';
/**
 * Small building blocks shared by the Deals overview and the Deal workspace.
 */
import { AlarmClock, Ban, Check, ChevronDown, MessageSquare, MoreHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cancelTask, completeTask, snoozeOptions } from '@/lib/actions/tasks';
import { ExecutionStage, Priority, label, type ExecutionStage as Stage, type Priority as PriorityKey } from '@/lib/domain/enums';
import type { Task } from '@/lib/domain/schemas';
import { describeTask, explainTask } from '@/lib/engine/developments';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError, NotFoundError, ValidationError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DateField, TextArea } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Badge, Button, Dot, Notice, cx, type Tone } from '../ui/ui';
import { dueWords } from './status';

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
  const { t } = useT();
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
        aria-label={buttonLabel ? undefined : t('More actions', 'Plus d’actions')}
        className={cx(
          'inline-flex items-center justify-center gap-1 rounded-[var(--radius-control)] font-medium transition-colors',
          size === 'sm' ? 'h-8 min-w-8 px-2 text-[13px] max-sm:h-11 max-sm:min-w-11' : 'h-10 min-w-10 px-3 text-[14px]',
          variant === 'secondary' ? 'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-canvas' : 'text-ink-2 hover:bg-sunken',
        )}
      >
        {buttonLabel ?? <MoreHorizontal size={15} />}
        {buttonLabel ? <ChevronDown size={13} className="text-muted" /> : null}
      </button>
      {open ? (
        <div role="menu" className={cx('absolute z-40 mt-1.5 w-max min-w-[200px] max-w-[min(320px,85vw)] rounded-[var(--radius-card)] bg-surface p-1.5 shadow-[0_12px_32px_rgba(19,38,42,0.14),0_0_0_1px_rgba(19,38,42,0.08)]', align === 'right' ? 'right-0' : 'left-0')}>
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
              className={cx('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13.5px] hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-45 max-sm:py-2.5', it.tone === 'danger' ? 'text-alert' : 'text-ink')}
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
    <Badge tone={stageTone(stage)} title={override ? `${t('Set by hand', 'Défini à la main')}${reason ? ` : ${reason}` : ''}` : undefined}>
      {label(ExecutionStage, stage, lang)}
      {override ? <span className="font-normal opacity-75">{t('(set by hand)', '(à la main)')}</span> : null}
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

export function CompanyLink({ id, fallback = '—', className, quiet = false }: { id: string | null | undefined; fallback?: string; className?: string; quiet?: boolean }) {
  const { index } = useWorkspace();
  const c = id ? index.companies.get(id) : undefined;
  if (!c) return <span className="text-faint">{fallback}</span>;
  return (
    <Link href={routes.company(c.company_id)} className={cx(quiet ? 'text-muted' : 'text-ink', 'hover:text-accent hover:underline', className)} onClick={(e) => e.stopPropagation()}>
      {c.company_name}
    </Link>
  );
}

/** "Supplier → Customer", each a link (or plain text), saying each company once. */
export function DealParties({ supplierId, customerId, links = true, quiet = true, className }: { supplierId: string | null | undefined; customerId: string | null | undefined; links?: boolean; quiet?: boolean; className?: string }) {
  const { index } = useWorkspace();
  const { t } = useT();
  const name = (id: string | null | undefined) => (id ? index.companies.get(id)?.company_name : undefined);
  const part = (id: string | null | undefined, missing: string) =>
    !name(id) ? <span className="text-faint">{missing}</span> : links ? <CompanyLink id={id} quiet={quiet} className="relative z-[1]" /> : <span>{name(id)}</span>;
  return (
    <span className={cx(quiet ? 'text-muted' : 'text-ink', className)}>
      {part(supplierId, t('no supplier', 'sans fournisseur'))}
      <span aria-hidden className="px-1.5 text-faint">
        →
      </span>
      <span className="sr-only">{t(' to ', ' vers ')}</span>
      {part(customerId, t('no customer', 'sans client'))}
    </span>
  );
}

export function Dash({ children }: { children: ReactNode }) {
  return children === null || children === undefined || children === '' ? <span className="text-faint">—</span> : <>{children}</>;
}

// ---------------------------------------------------------------- tasks

/** Done, Snooze and Cancel for one task, shared by the task rows and the "Prochaine action" card. */
export function useTaskActions(task: Task) {
  const { store, today, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const quick = useQuickAction();
  const [leaving, setLeaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const done = () => {
    setLeaving(true);
    window.setTimeout(() => quick(() => completeTask(store, task, today), t('Marked as done', 'Marquée comme faite')), 380);
  };
  const menu: MenuItem[] = [
    ...snoozeOptions(today, settings).map((o) => ({
      label: t(`Snooze: ${l(o.label).toLowerCase()} (${fmtDate(o.date, lang, { withYear: false })})`, `Reporter : ${l(o.label).toLowerCase()} (${fmtDate(o.date, lang, { withYear: false })})`),
      icon: <AlarmClock size={14} />,
      onClick: () => quick(() => store.update('tasks', task.task_id, { status: 'snoozed', next_reminder_date: o.date }, { actor: 'user', source: 'deal-workspace', expectedVersion: task.record_version }), t('Snoozed', 'Reportée')),
    })),
    { label: t('Cancel this task…', 'Annuler cette tâche…'), icon: <Ban size={14} />, tone: 'danger' as const, onClick: () => setCancelling(true) },
  ];
  const dialog = cancelling ? (
    <ReasonDialog
      title={t('Cancel this task', 'Annuler cette tâche')}
      description={describeTaskShort(task)}
      confirmLabel={t('Cancel the task', 'Annuler la tâche')}
      danger
      onConfirm={(reason) => cancelTask(store, task, reason)}
      onClose={() => setCancelling(false)}
    />
  ) : null;
  return { leaving, done, menu, dialog };
}

function describeTaskShort(task: Task): string {
  return task.description.length > 140 ? `${task.description.slice(0, 140)}…` : task.description;
}

/**
 * One task: line 1 what to do, line 2 when (an overdue task gets a red dot and "en retard de 4 j",
 * nothing else red). On the right: Message, a quiet Fait, and a menu to snooze or cancel.
 */
export function TaskRow({ task, onPrepare, compact }: { task: Task; onPrepare?: (task: Task) => void; compact?: boolean }) {
  const { today, settings, index } = useWorkspace();
  const { t, l, lang } = useT();
  const why = explainTask(task, index, settings, today);
  const due = dueWords(task, today, lang);
  const { leaving, done, menu, dialog } = useTaskActions(task);
  const extra = [task.priority === 'urgent' || task.priority === 'high' ? t(`${label(Priority, task.priority, 'en').toLowerCase()} priority`, `priorité ${label(Priority, task.priority, 'fr').toLowerCase()}`) : null, task.source === 'user' ? t('added by you', 'ajoutée par vous') : null].filter(Boolean);
  return (
    <div className={cx('flex flex-col gap-2 border-b border-line last:border-0 sm:flex-row sm:items-center sm:gap-4', compact ? 'py-2.5' : 'py-3', leaving && 'animate-done')}>
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Dot tone={due?.late ? 'alert' : due?.tone === 'wait' ? 'wait' : 'na'} className="mt-[7px]" />
        <div className="min-w-0">
          <div className="text-[14px] leading-snug text-ink" title={why ? l(why) : undefined}>
            {describeTask(task, index, settings, lang)}
          </div>
          <div className="mt-0.5 text-[12.5px] text-muted">
            {due ? <span className={cx(due.late && 'font-medium text-alert', due.tone === 'wait' && 'text-wait')}>{due.text}</span> : <span>{t('no due date', "pas d'échéance")}</span>}
            {extra.length ? <span>, {extra.join(', ')}</span> : null}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 pl-[18px] sm:pl-0">
        {onPrepare ? (
          <Button size="sm" icon={<MessageSquare size={14} />} onClick={() => onPrepare(task)} className="max-sm:h-11">
            {t('Message', 'Message')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={<Check size={14} />} onClick={done} disabled={leaving} className="max-sm:h-11">
          {t('Done', 'Fait')}
        </Button>
        <ActionMenu variant="ghost" items={menu} />
      </div>
      {dialog}
    </div>
  );
}

/** A labelled value in a compact key-facts grid. */
export function Fact({ label: k, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="text-[12.5px] text-muted">{k}</div>
      <div className="mt-0.5 truncate text-[14px] text-ink">
        <Dash>{children}</Dash>
      </div>
    </div>
  );
}
