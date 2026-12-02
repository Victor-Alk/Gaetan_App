'use client';
/**
 * The task row (docs/DESIGN.md, "Task row pattern"), shared by "Aujourd'hui" and "Relances".
 *  line 1: verb + what;  line 2: deal reference and when (red "en retard de 4 j" when overdue);
 *  right:  one primary action (Message), a quiet "Fait", and a menu (Reporter, Pourquoi ?, Annuler).
 * On a phone the row becomes a card with 44 px buttons; on touch screens a swipe left marks it
 * done and a swipe right prepares the message (the buttons stay as the accessible way).
 */
import { Check, Mail, MoreHorizontal, Receipt, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { cancelTask, completeTask, reopenTask, snoozeOptions, snoozeTask } from '@/lib/actions/tasks';
import { diffDays } from '@/lib/dates';
import type { Task } from '@/lib/domain/schemas';
import { MESSAGE_KINDS } from '@/lib/engine/correspondence';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { explainTask, taskContact, taskText } from '@/lib/engine/developments';
import { isOverdue, outstanding, type MessageKind } from '@/lib/engine/reminders';
import { fmtDate, fmtMoney, type Lang } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import type { AppSettings } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { FollowUpComposer } from '../shared/FollowUpComposer';
import { TextArea } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, cx, Dot, type Tone } from '../ui/ui';

// ---------------------------------------------------------------- wording

export function taskTone(task: Task, today: string): Tone {
  if (task.status === 'done') return 'ok';
  if (task.status === 'cancelled' || task.status === 'snoozed') return 'na';
  if (isOverdue(task, today)) return 'alert';
  if (task.due_date === today || task.priority === 'urgent') return 'wait';
  return 'info';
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

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Removes what the surrounding layout already says: the company (when the row sits under the
 * company's heading) and the deal reference in brackets (shown on line 2).
 */
export function trimRepeats(text: string, company: string | null, ref: string | null): string {
  let s = text;
  if (company) {
    const n = escapeRe(company);
    s = s
      .replace(new RegExp(`\\s\\(${n}\\)`, 'g'), '')
      .replace(new RegExp(`\\s(?:à|de|par|to|from|with|by)\\s${n}(?=$|[\\s,:;.)])`, 'g'), '')
      .replace(new RegExp(`^(\\S+)\\s${n}\\s`), '$1 ');
  }
  if (ref) s = s.replace(new RegExp(`\\s\\(${escapeRe(ref)}\\)`, 'g'), '');
  s = s.replace(/\s{2,}/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Line 1 of a row: the task as a verb and what, without repeating the company or the deal. */
export function rowText(task: Task, index: DbIndex, settings: AppSettings, lang: Lang, today: string, opts: { omitCompany?: boolean } = {}): string {
  const company = opts.omitCompany ? (taskContact(task, index).company?.company_name ?? null) : null;
  const ref = task.deal_id ? (index.deals.get(task.deal_id)?.deal_reference ?? null) : null;
  // Payment reminders: say the action and the amount; the date and lateness are on line 2.
  if (task.source === 'rule' && task.rule_id === 'payment_due' && task.related_entity_id) {
    const p = index.payments.get(task.related_entity_id);
    if (p && p.amount_due !== null) {
      const money = fmtMoney(outstanding(p) || p.amount_due, p.currency, lang);
      const late = !!p.due_date && p.due_date < today;
      const who = opts.omitCompany ? '' : (index.companies.get(p.counterparty_id ?? '')?.company_name ?? '');
      if (p.payment_direction === 'incoming') {
        if (late) return lang === 'fr' ? `Relancer le paiement de ${money}${who ? ` de ${who}` : ''}` : `Chase the payment of ${money}${who ? ` from ${who}` : ''}`;
        return lang === 'fr' ? `Vérifier la réception de ${money}${who ? ` de ${who}` : ''}` : `Check receipt of ${money}${who ? ` from ${who}` : ''}`;
      }
      return lang === 'fr' ? `Payer ${money}${who ? ` à ${who}` : ''}` : `Pay ${money}${who ? ` to ${who}` : ''}`;
    }
  }
  return trimRepeats(taskText(task, index, settings)[lang], company, ref);
}

/** Line 2 timing: "en retard de 4 j", "pour aujourd'hui", "échéance le 3 déc.", "reportée au…". */
export function whenText(task: Task, today: string, lang: Lang): { text: string; tone: 'alert' | 'wait' | 'ok' | 'muted' } | null {
  const fr = lang === 'fr';
  const d = (iso: string | null | undefined) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  if (task.status === 'done') return { text: task.completion_date ? (fr ? `faite le ${d(task.completion_date)}` : `done ${d(task.completion_date)}`) : fr ? 'faite' : 'done', tone: 'ok' };
  if (task.status === 'cancelled') return { text: fr ? 'annulée' : 'cancelled', tone: 'muted' };
  if (task.status === 'snoozed') return { text: fr ? `reportée au ${d(task.next_reminder_date)}` : `snoozed until ${d(task.next_reminder_date)}`, tone: 'muted' };
  if (!task.due_date) return null;
  if (task.due_date < today) {
    const n = diffDays(task.due_date, today);
    return { text: fr ? `en retard de ${n} j` : `${n} day${n === 1 ? '' : 's'} late`, tone: 'alert' };
  }
  if (task.due_date === today) return { text: fr ? "pour aujourd'hui" : 'due today', tone: 'wait' };
  if (diffDays(today, task.due_date) === 1) return { text: fr ? 'pour demain' : 'due tomorrow', tone: 'muted' };
  return { text: fr ? `échéance le ${d(task.due_date)}` : `due ${d(task.due_date)}`, tone: 'muted' };
}

/** Row action button: 44 px on a phone, compact from `sm` up. */
const ACT = 'inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-colors h-11 px-4 text-[14px] sm:h-8 sm:px-3 sm:text-[13px]';

const WHEN_CLASS = { alert: 'font-medium text-alert', wait: 'text-wait', ok: 'text-ok', muted: 'text-muted' } as const;

// ---------------------------------------------------------------- motion helpers

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

const SWIPE_AT = 84;

/** Horizontal swipe on touch screens; vertical scrolling is left to the browser. */
function useSwipe(enabled: boolean, onLeft: () => void, onRight: (() => void) | null) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; id: number; active: boolean } | null>(null);
  const swiped = useRef(false);
  const reset = () => {
    start.current = null;
    setDx(0);
  };
  const handlers = enabled
    ? {
        onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
          if (e.pointerType === 'mouse') return;
          start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, active: false };
          swiped.current = false;
        },
        onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
          const s = start.current;
          if (!s || s.id !== e.pointerId) return;
          const mx = e.clientX - s.x;
          const my = e.clientY - s.y;
          if (!s.active) {
            if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) return reset(); // the user is scrolling
            if (Math.abs(mx) < 10) return;
            s.active = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }
          const limit = onRight ? 140 : 0;
          setDx(Math.max(-140, Math.min(limit, mx)));
        },
        onPointerUp: () => {
          const s = start.current;
          if (s?.active) {
            swiped.current = true;
            if (dx <= -SWIPE_AT) onLeft();
            else if (dx >= SWIPE_AT && onRight) onRight();
          }
          reset();
        },
        onPointerCancel: reset,
        onClickCapture: (e: ReactMouseEvent) => {
          if (swiped.current) {
            e.preventDefault();
            e.stopPropagation();
            swiped.current = false;
          }
        },
      }
    : {};
  return { dx, handlers };
}

// ---------------------------------------------------------------- overflow menu

function RowMenu({ task, why, onWhy, onCancel }: { task: Task; why: boolean; onWhy: (() => void) | null; onCancel: () => void }) {
  const { store, today, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);
  const item = 'flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-[13.5px] text-ink hover:bg-sunken focus-visible:bg-sunken';
  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('More actions', "Plus d'actions")}
        title={t('Snooze, why, cancel', 'Reporter, pourquoi, annuler')}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex size-11 items-center justify-center rounded-[var(--radius-control)] text-muted transition-colors hover:bg-sunken hover:text-ink sm:size-8"
      >
        <MoreHorizontal size={18} />
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden />
          <div role="menu" className="absolute right-0 z-40 mt-1 w-64 rounded-[10px] bg-surface p-1.5 shadow-2xl shadow-black/40 ring-1 ring-line-strong">
            <div className="px-2.5 pb-1 pt-1.5 text-[12px] text-muted">{t('Snooze until', 'Reporter au')}</div>
            {snoozeOptions(today, settings).map((o) => (
              <button
                key={o.date}
                role="menuitem"
                type="button"
                className={item}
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
            <div className="my-1 h-px bg-line" />
            {onWhy ? (
              <button
                role="menuitem"
                type="button"
                className={item}
                onClick={() => {
                  onWhy();
                  setOpen(false);
                }}
              >
                {why ? t('Hide the reason', 'Masquer la raison') : t('Why this follow-up?', 'Pourquoi cette relance ?')}
              </button>
            ) : null}
            <button
              role="menuitem"
              type="button"
              className={cx(item, 'text-alert')}
              onClick={() => {
                setOpen(false);
                onCancel();
              }}
            >
              {t('Cancel this follow-up…', 'Annuler cette relance…')}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function CancelModal({ task, open, onClose }: { task: Task; open: boolean; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const toast = useToast();
  const [reason, setReason] = useState<string | null>(null);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="sm"
      title={t('Cancel this follow-up', 'Annuler cette relance')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Keep it', 'La garder')}
          </Button>
          <Button
            variant="danger"
            disabled={!reason?.trim()}
            onClick={() => {
              cancelTask(store, task, reason!.trim());
              setReason(null);
              onClose();
              toast(t('Follow-up cancelled', 'Relance annulée'));
            }}
          >
            {t('Cancel the follow-up', 'Annuler la relance')}
          </Button>
        </>
      }
    >
      <TextArea label={t('Why is it no longer needed?', "Pourquoi n'est-elle plus nécessaire ?")} value={reason} onChange={setReason} hint={t('The reason is kept in the history.', "La raison est conservée dans l'historique.")} />
    </Modal>
  );
}

// ---------------------------------------------------------------- the row

/**
 * `grouped`: under a counterparty heading (company left out of the wording).
 * `full`: on the Relances screen, with the company when the wording does not already name it.
 */
export function TaskRow({ task, variant = 'grouped', highlight = false }: { task: Task; variant?: 'grouped' | 'full'; highlight?: boolean }) {
  const { store, index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const [why, setWhy] = useState(highlight);
  const [compose, setCompose] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const open = task.status === 'open' || task.status === 'snoozed';
  const deal = task.deal_id ? (index.deals.get(task.deal_id) ?? null) : null;
  const { company } = taskContact(task, index);
  const text = rowText(task, index, settings, lang, today, { omitCompany: variant === 'grouped' });
  const full = l(taskText(task, index, settings));
  const when = whenText(task, today, lang);
  const explanation = explainTask(task, index, settings, today);
  const closed = closedReasonText(task, t);
  const knownKind = MESSAGE_KINDS.some((m) => m.kind === task.message_kind);
  const expenseTask = task.rule_id === 'expense_reimbursement' || task.rule_id === 'expenses_to_claim';
  const canMessage = open && !expenseTask && (!!task.related_company_id || knownKind);
  const showCompany = variant === 'full' && !!company && !text.includes(company.company_name);

  const done = () => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(
      () => {
        completeTask(store, task, today);
        toast(t('Follow-up marked as done', 'Relance marquée comme faite'));
      },
      prefersReducedMotion() ? 0 : 380,
    );
  };
  const { dx, handlers } = useSwipe(open && !leaving, done, canMessage ? () => setCompose(true) : null);

  return (
    <li id={`task-${task.task_id}`} className={cx('relative', leaving && 'pointer-events-none animate-done')}>
      {/* What a swipe reveals (touch screens only). */}
      {dx !== 0 ? (
        <div aria-hidden className={cx('absolute inset-0 flex items-center rounded-[var(--radius-card)] px-5 text-[14px] font-semibold text-on-solid sm:rounded-none', dx < 0 ? 'justify-end bg-ok' : 'justify-start bg-accent')}>
          {dx < 0 ? (
            <span className="inline-flex items-center gap-1.5">
              <Check size={18} /> {t('Done', 'Fait')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <Mail size={18} /> {t('Message', 'Message')}
            </span>
          )}
        </div>
      ) : null}
      <div
        {...handlers}
        style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        className={cx(
          'relative flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4',
          highlight ? 'bg-accent-soft/60' : 'bg-surface sm:bg-transparent',
          // phone: a card of its own; wider screens: a row inside the list panel
          'rounded-[var(--radius-card)] p-4 ring-1 ring-inset ring-line sm:rounded-none sm:px-5 sm:py-3 sm:ring-0 sm:hover:bg-raised/40',
          open && 'touch-pan-y',
          !dx && 'transition-transform duration-200',
        )}
      >
        <div className="flex min-w-0 flex-1 gap-3">
          <Dot tone={taskTone(task, today)} className="mt-[7px]" />
          <div className="min-w-0 flex-1">
            <p className={cx('line-clamp-2 text-[14.5px] leading-[1.45] sm:text-[14px]', open ? 'text-ink' : 'text-muted')} title={full !== text ? full : undefined}>
              {text}
            </p>
            <p className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] text-muted">
              {deal ? (
                <Link href={routes.deal(deal.deal_id)} className="text-ink-2 hover:text-accent hover:underline">
                  {deal.deal_reference}
                </Link>
              ) : null}
              {showCompany && company ? (
                <Link href={routes.company(company.company_id)} className="truncate hover:text-accent hover:underline">
                  {company.company_name}
                </Link>
              ) : null}
              {when ? (
                <span className={WHEN_CLASS[when.tone]} title={task.due_date ? fmtDate(task.due_date, lang) : undefined}>
                  {when.text}
                </span>
              ) : null}
            </p>
            {closed ? <p className={cx('mt-0.5 text-[13px]', task.closed_reason === 'resolved_by_event' ? 'text-ok' : 'text-muted')}>{closed}</p> : null}
            {why && explanation ? <p className="mt-2 max-w-[68ch] rounded-[var(--radius-control)] bg-sunken px-3 py-2 text-[13px] leading-snug text-ink-2">{l(explanation)}</p> : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 pl-5 sm:gap-1 sm:pl-0">
          {open ? (
            <>
              {expenseTask ? (
                <Link href={task.rule_id === 'expense_reimbursement' ? '/expenses/?tab=claims' : '/expenses/'} className={cx(ACT, 'flex-1 bg-accent-soft text-accent hover:bg-accent/20 sm:flex-none sm:bg-transparent sm:ring-1 sm:ring-inset sm:ring-accent/35 sm:hover:bg-accent-soft')}>
                  <Receipt size={15} />
                  {task.rule_id === 'expense_reimbursement' ? t('Answer', 'Répondre') : t('Prepare', 'Préparer')}
                </Link>
              ) : null}
              {canMessage ? (
                <button type="button" onClick={() => setCompose(true)} className={cx(ACT, 'flex-1 bg-accent-soft text-accent hover:bg-accent/20 sm:flex-none sm:bg-transparent sm:ring-1 sm:ring-inset sm:ring-accent/35 sm:hover:bg-accent-soft')}>
                  <Mail size={15} />
                  {t('Message', 'Message')}
                </button>
              ) : null}
              <button type="button" onClick={done} title={t('Mark as done', 'Marquer comme faite')} className={cx(ACT, 'flex-1 text-ink-2 ring-1 ring-inset ring-line hover:bg-raised hover:text-ink sm:flex-none sm:px-2.5 sm:ring-0')}>
                <Check size={15} />
                {t('Done', 'Fait')}
              </button>
              <RowMenu task={task} why={why} onWhy={explanation ? () => setWhy((w) => !w) : null} onCancel={() => setCancelOpen(true)} />
            </>
          ) : variant === 'full' ? (
            <button
              type="button"
              className={cx(ACT, 'text-ink-2 hover:bg-sunken hover:text-ink')}
              onClick={() => {
                reopenTask(store, task);
                toast(t('Follow-up reopened', 'Relance rouverte'));
              }}
            >
              <RotateCcw size={14} />
              {t('Reopen', 'Rouvrir')}
            </button>
          ) : null}
        </div>
      </div>
      {compose ? <FollowUpComposer open={compose} onClose={() => setCompose(false)} deal={deal} task={task} kind={(task.message_kind as MessageKind | null) ?? null} companyId={task.related_company_id} /> : null}
      {cancelOpen ? <CancelModal task={task} open={cancelOpen} onClose={() => setCancelOpen(false)} /> : null}
    </li>
  );
}
