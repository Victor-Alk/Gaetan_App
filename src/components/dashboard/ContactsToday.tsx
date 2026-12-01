'use client';
/**
 * "Who to contact today": today's actionable tasks grouped by counterparty, with the person to
 * reach, the language to write in, and one-tap phone / WhatsApp / e-mail links.
 */
import { Mail, MessageCircle, Phone } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { CompanyRole, label } from '@/lib/domain/enums';
import type { Company, Contact, Task } from '@/lib/domain/schemas';
import { taskContact, taskText } from '@/lib/engine/developments';
import { isOverdue, type MessageKind } from '@/lib/engine/reminders';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { FollowUpComposer } from '../shared/FollowUpComposer';
import { Badge, cx, Dot, EmptyState } from '../ui/ui';

type Group = { company: Company; contact: Contact | null; tasks: Task[]; overdue: number };

export function groupByCounterparty(tasks: Task[], index: ReturnType<typeof useWorkspace>['index'], today: string): { groups: Group[]; internal: Task[] } {
  const m = new Map<string, Group>();
  const internal: Task[] = [];
  for (const task of tasks) {
    const { company, contact } = taskContact(task, index);
    if (!company) {
      internal.push(task);
      continue;
    }
    const g = m.get(company.company_id) ?? { company, contact, tasks: [], overdue: 0 };
    if (!g.contact && contact) g.contact = contact;
    g.tasks.push(task);
    if (isOverdue(task, today)) g.overdue++;
    m.set(company.company_id, g);
  }
  const groups = [...m.values()].sort((a, b) => b.overdue - a.overdue || b.tasks.length - a.tasks.length || a.company.company_name.localeCompare(b.company.company_name));
  return { groups, internal };
}

function digits(s: string): string {
  return s.replace(/[^\d]/g, '');
}

export function ContactsToday({ tasks }: { tasks: Task[] }) {
  const { index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [compose, setCompose] = useState<Task | null>(null);
  const { groups, internal } = groupByCounterparty(tasks, index, today);

  if (!groups.length && !internal.length) {
    return <EmptyState title={t('Nobody to contact today', 'Personne à contacter aujourd’hui')}>{t('No follow-up is due today.', "Aucune relance n'est prévue aujourd'hui.")}</EmptyState>;
  }

  return (
    <div className="flex flex-col divide-y divide-line">
      {groups.map((g) => {
        const c = g.contact;
        const spoken = c?.preferred_language ?? g.company.preferred_language;
        const phone = c?.phone ?? null;
        const wa = c?.whatsapp ?? null;
        const role = g.company.roles[0];
        return (
          <div key={g.company.company_id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link href={routes.company(g.company.company_id)} className="block truncate text-[13.5px] font-semibold text-ink hover:text-accent hover:underline">
                  {g.company.company_name}
                </Link>
                <div className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-muted">
                  {role ? <span>{label(CompanyRole, role, lang)}</span> : null}
                  {c ? (
                    <>
                      <span className="text-faint">·</span>
                      <span className="text-ink-2">{c.full_name}</span>
                    </>
                  ) : (
                    <span className="text-faint">· {t('no contact person recorded', 'aucun contact enregistré')}</span>
                  )}
                  {spoken ? (
                    <Badge tone="info" className="ml-0.5" title={spoken === 'fr' ? t('Write in French', 'Écrire en français') : t('Write in English', 'Écrire en anglais')}>
                      {spoken.toUpperCase()}
                    </Badge>
                  ) : null}
                </div>
              </div>
              {g.overdue ? <Badge tone="alert">{t(`${g.overdue} overdue`, `${g.overdue} en retard`)}</Badge> : null}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {phone ? (
                <a href={`tel:${phone.replace(/\s+/g, '')}`} className="inline-flex h-7 items-center gap-1 rounded-md bg-sunken px-2 text-[12px] text-ink-2 ring-1 ring-inset ring-line hover:bg-accent-soft hover:text-accent">
                  <Phone size={13} /> {phone}
                </a>
              ) : null}
              {wa ? (
                <a href={`https://wa.me/${digits(wa)}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md bg-sunken px-2 text-[12px] text-ink-2 ring-1 ring-inset ring-line hover:bg-accent-soft hover:text-accent">
                  <MessageCircle size={13} /> WhatsApp
                </a>
              ) : null}
              {c?.email ? (
                <a href={`mailto:${c.email}`} className="inline-flex h-7 max-w-full items-center gap-1 truncate rounded-md bg-sunken px-2 text-[12px] text-ink-2 ring-1 ring-inset ring-line hover:bg-accent-soft hover:text-accent">
                  <Mail size={13} /> <span className="truncate">{c.email}</span>
                </a>
              ) : null}
            </div>
            <ul className="mt-2 flex flex-col gap-1">
              {g.tasks.map((task) => (
                <li key={task.task_id} className="flex items-start gap-2 text-[12.5px]">
                  <Dot tone={isOverdue(task, today) ? 'alert' : 'wait'} className="mt-[6px]" />
                  <span className="min-w-0 flex-1 text-ink-2">{l(taskText(task, index, settings))}</span>
                  {task.related_company_id ? (
                    <button type="button" onClick={() => setCompose(task)} title={t('Prepare a message', 'Préparer un message')} aria-label={t('Prepare a message', 'Préparer un message')} className="shrink-0 rounded p-0.5 text-muted hover:bg-sunken hover:text-accent">
                      <Mail size={14} />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {internal.length ? (
        <div className="py-3 last:pb-0">
          <div className="text-[13px] font-semibold text-ink-2">{t('Internal / no counterparty', 'Interne / sans contrepartie')}</div>
          <ul className="mt-1.5 flex flex-col gap-1">
            {internal.map((task) => (
              <li key={task.task_id} className="flex items-start gap-2 text-[12.5px]">
                <Dot tone={isOverdue(task, today) ? 'alert' : 'wait'} className="mt-[6px]" />
                <span className={cx('min-w-0 flex-1 text-ink-2')}>{l(taskText(task, index, settings))}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {compose ? <FollowUpComposer open onClose={() => setCompose(null)} deal={compose.deal_id ? (index.deals.get(compose.deal_id) ?? null) : null} task={compose} kind={(compose.message_kind as MessageKind | null) ?? null} companyId={compose.related_company_id} /> : null}
    </div>
  );
}
