'use client';
/**
 * "À faire maintenant": today's actionable follow-ups grouped by counterparty. The company is
 * named once, as the heading, with the person to reach, the language to write in and one-tap
 * phone / WhatsApp / e-mail links; each follow-up below it is a task row.
 */
import { Building2 } from 'lucide-react';
import Link from 'next/link';
import type { Company, Contact, Task } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { taskContact } from '@/lib/engine/developments';
import { isOverdue } from '@/lib/engine/reminders';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ContactActions } from '../shared/ContactActions';
import { Avatar } from '../ui/Avatar';
import { cx, EmptyState } from '../ui/ui';
import { TaskRow } from './TaskRow';

export type CounterpartyGroup = { key: string; company: Company | null; contact: Contact | null; tasks: Task[]; overdue: number };

/**
 * Groups tasks by the company they are about, keeping the order of the (already sorted) tasks:
 * the group holding the most overdue follow-up comes first. Tasks without a company form one
 * "internal" group placed by the same rule.
 */
export function groupByCounterparty(tasks: Task[], index: DbIndex, today: string): CounterpartyGroup[] {
  const m = new Map<string, CounterpartyGroup>();
  for (const task of tasks) {
    const { company, contact } = taskContact(task, index);
    const key = company?.company_id ?? '__internal';
    const g = m.get(key) ?? { key, company, contact, tasks: [], overdue: 0 };
    if (!g.contact && contact) g.contact = contact;
    g.tasks.push(task);
    if (isOverdue(task, today)) g.overdue++;
    m.set(key, g);
  }
  const groups = [...m.values()];
  // Stable: groups with an overdue follow-up first, otherwise in order of their first task.
  return groups.map((g, i) => ({ g, i })).sort((a, b) => Number(b.g.overdue > 0) - Number(a.g.overdue > 0) || a.i - b.i).map((x) => x.g);
}

function GroupHeading({ g }: { g: CounterpartyGroup }) {
  const { t } = useT();
  const c = g.contact;
  const spoken = c?.preferred_language ?? g.company?.preferred_language ?? null;
  return (
    <div className="flex items-center gap-3 px-1 pb-2 sm:px-5 sm:pb-1 sm:pt-4">
      {g.company ? (
        <Link href={routes.company(g.company.company_id)} className="shrink-0" tabIndex={-1} aria-hidden>
          <Avatar name={g.company.company_name} id={g.company.company_id} photoId={g.company.photo_id} driveId={g.company.photo_drive_id} size={38} square ring={g.overdue ? 'alert' : 'none'} />
        </Link>
      ) : (
        <span className="inline-flex size-[38px] shrink-0 items-center justify-center rounded-[28%] bg-raised text-muted ring-1 ring-inset ring-line">
          <Building2 size={17} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        {g.company ? (
          <Link href={routes.company(g.company.company_id)} className="block truncate text-[16px] font-medium leading-snug text-ink hover:text-accent">
            {g.company.company_name}
          </Link>
        ) : (
          <span className="block text-[16px] font-medium text-ink">{t('Internal', 'Interne')}</span>
        )}
        <span className="block truncate text-[14px] text-muted">
          {g.company ? (
            c ? (
              <>
                <span className="text-ink-2">{c.full_name}</span>
                {spoken ? <span>{t(spoken === 'fr' ? ', in French' : ', in English', spoken === 'fr' ? ', en français' : ', en anglais')}</span> : null}
              </>
            ) : (
              t('No contact person recorded', 'Aucun contact enregistré')
            )
          ) : (
            t('No counterparty to contact', 'Pas de contrepartie à contacter')
          )}
        </span>
      </div>
      <ContactActions contact={c} company={g.company} compact className="-my-1" />
    </div>
  );
}

export function FollowUpGroups({ tasks, maxGroups = 8 }: { tasks: Task[]; maxGroups?: number }) {
  const { index, today } = useWorkspace();
  const { t } = useT();
  const groups = groupByCounterparty(tasks, index, today);
  if (!groups.length) {
    return (
      <div className="panel rounded-[var(--radius-card)]">
        <EmptyState
          title={t('Nothing to do right now', 'Rien à faire pour le moment')}
          action={
            <Link href={routes.tasks('upcoming')} className="text-[14.5px] font-medium text-accent hover:underline">
              {t('See upcoming follow-ups', 'Voir les relances à venir')}
            </Link>
          }
        >
          {t('No follow-up is due or overdue.', "Aucune relance n'est due ou en retard.")}
        </EmptyState>
      </div>
    );
  }
  const shown = groups.slice(0, maxGroups);
  const hidden = groups.slice(maxGroups).reduce((n, g) => n + g.tasks.length, 0);
  return (
    <div className="flex flex-col gap-6 sm:panel sm:gap-0 sm:rounded-[var(--radius-card)]">
      {shown.map((g, i) => (
        <section key={g.key} id={`group-${g.key}`} aria-label={g.company?.company_name ?? t('Internal', 'Interne')} className={cx('scroll-mt-24 sm:pb-2', i > 0 && 'sm:border-t sm:border-line')}>
          <GroupHeading g={g} />
          <ul className="flex flex-col gap-2 sm:gap-0">
            {g.tasks.map((task) => (
              <TaskRow key={task.task_id} task={task} variant="grouped" />
            ))}
          </ul>
        </section>
      ))}
      <div className="flex items-center justify-center sm:border-t sm:border-line sm:py-3">
        <Link href={routes.tasks()} className="inline-flex h-11 items-center text-[14.5px] font-medium text-accent hover:underline sm:h-auto">
          {hidden ? t(`See all follow-ups (${hidden} more)`, `Voir toutes les relances (${hidden} de plus)`) : t('See all follow-ups', 'Voir toutes les relances')}
        </Link>
      </div>
    </div>
  );
}
