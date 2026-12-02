'use client';
/**
 * "À contacter aujourd'hui": one avatar per counterparty with something to do today, like a row of
 * stories. Red ring: at least one overdue follow-up; amber: due today. A tap jumps to the group in
 * the list below. Read-only: it adds no information the list does not have, only a faster way in.
 */
import type { Task } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Avatar } from '../ui/Avatar';
import { groupByCounterparty } from './FollowUps';

export function ContactStrip({ tasks, max = 10 }: { tasks: Task[]; max?: number }) {
  const { index, today } = useWorkspace();
  const { t } = useT();
  const groups = groupByCounterparty(tasks, index, today).filter((g) => g.company);
  if (!groups.length) return null;
  const shown = groups.slice(0, max);
  const more = groups.length - shown.length;
  return (
    <nav aria-label={t('To contact today', "À contacter aujourd'hui")} className="scroll-thin -mx-1 flex gap-4 overflow-x-auto px-1 pb-1 pt-1.5">
      {shown.map((g) => {
        const c = g.company!;
        const first = c.company_name.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0];
        return (
          <a key={g.key} href={`#group-${g.key}`} className="group flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center" title={`${c.company_name}: ${g.tasks.length} ${t(g.tasks.length > 1 ? 'follow-ups' : 'follow-up', g.tasks.length > 1 ? 'relances' : 'relance')}`}>
            <span className="relative">
              <Avatar name={c.company_name} id={c.company_id} photoId={c.photo_id} driveId={c.photo_drive_id} size={50} ring={g.overdue ? 'alert' : 'wait'} />
              <span className="absolute -bottom-1 -right-1 min-w-[20px] rounded-full bg-canvas px-1 text-center text-[12px] font-semibold leading-5 text-ink ring-1 ring-line-strong font-tabular">{g.tasks.length}</span>
            </span>
            <span className="w-full truncate text-[13px] text-ink-2 group-hover:text-ink">{first}</span>
          </a>
        );
      })}
      {more > 0 ? (
        <a href="#todo" className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 text-center">
          <span className="inline-flex size-[50px] items-center justify-center rounded-full text-[14px] font-medium text-muted ring-1 ring-dashed ring-line-strong">+{more}</span>
          <span className="text-[13px] text-muted">{t('more', 'autres')}</span>
        </a>
      ) : null}
    </nav>
  );
}
