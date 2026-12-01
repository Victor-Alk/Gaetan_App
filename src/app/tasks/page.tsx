'use client';
/**
 * Tasks & follow-ups: overdue, today, upcoming, snoozed and recently completed tasks, with the
 * reason behind each automatic task, and Done / Snooze / Reopen / Cancel / Prepare message.
 * ?filter=overdue|today|upcoming|snoozed|done selects one group; ?task=<id> highlights one task.
 */
import { Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { TaskItem } from '@/components/dashboard/TaskItem';
import { dealIsOpen } from '@/components/lists/data';
import { FilterChips, ListSearch, matchesText, useQueryParam } from '@/components/lists/ListBits';
import { DateField, SelectField, TextArea } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, Card, EmptyState, PageHeader } from '@/components/ui/ui';
import { createTask } from '@/lib/actions/tasks';
import { addDays } from '@/lib/dates';
import { Priority, TaskSource, TaskType, label, type Priority as PriorityKey, type TaskSource as TaskSourceKey, type TaskType as TaskTypeKey } from '@/lib/domain/enums';
import type { Task } from '@/lib/domain/schemas';
import { companyName, primaryContact } from '@/lib/engine/dbIndex';
import { taskText } from '@/lib/engine/developments';
import { isActionableToday, isOverdue } from '@/lib/engine/reminders';
import { sortTasks } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const GROUPS = ['all', 'overdue', 'today', 'upcoming', 'snoozed', 'done'] as const;
type GroupKey = (typeof GROUPS)[number];
const RECENT_DAYS = 14;

function closedOn(t: Task): string {
  return t.completion_date ?? t.updated_at.slice(0, 10);
}

function NewTaskModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { store, index, today, views } = useWorkspace();
  const { t, lang } = useT();
  const toast = useToast();
  const [description, setDescription] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(today);
  const [priority, setPriority] = useState<PriorityKey | null>('normal');
  const [type, setType] = useState<TaskTypeKey | null>('other');
  const [dealId, setDealId] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const deal = dealId ? index.deals.get(dealId) : undefined;
  const companyOptions = index.db.companies
    .filter((c) => !c.archived && !c.roles.includes('internal'))
    .sort((a, b) => a.company_name.localeCompare(b.company_name))
    .map((c) => ({ value: c.company_id, label: c.company_name }));
  const reset = () => {
    setDescription(null);
    setDue(today);
    setPriority('normal');
    setType('other');
    setDealId(null);
    setCompanyId(null);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('New task', 'Nouvelle tâche')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="primary"
            disabled={!description?.trim()}
            onClick={() => {
              createTask(store, { description: description!.trim(), due_date: due, priority: priority ?? 'normal', task_type: type ?? 'other', deal_id: dealId, related_company_id: companyId, contact_id: primaryContact(index, companyId)?.contact_id ?? null }, today);
              toast(t('Task created', 'Tâche créée'));
              reset();
              onClose();
            }}
          >
            {t('Create the task', 'Créer la tâche')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextArea label={t('What needs to be done?', 'Que faut-il faire ?')} value={description} onChange={setDescription} rows={2} placeholder={t('e.g. Call the supplier about the bags', 'ex. Appeler le fournisseur au sujet des sacs')} />
        <div className="grid gap-3 sm:grid-cols-3">
          <DateField label={t('Due date', 'Échéance')} value={due} onChange={setDue} />
          <SelectField label={t('Priority', 'Priorité')} value={priority} onChange={setPriority} options={Priority.values.map((v) => ({ value: v, label: label(Priority, v, lang) }))} />
          <SelectField label={t('Type', 'Type')} value={type} onChange={setType} options={TaskType.values.map((v) => ({ value: v, label: label(TaskType, v, lang) }))} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label={t('Deal (optional)', 'Affaire (facultatif)')}
            value={dealId}
            onChange={(v) => {
              setDealId(v);
              const d = v ? index.deals.get(v) : undefined;
              if (d && !companyId) setCompanyId(d.supplier_id ?? d.customer_id ?? null);
            }}
            options={views.map((v) => ({ value: v.deal.deal_id, label: `${v.deal.deal_reference}${v.deal.deal_name ? ` — ${v.deal.deal_name}` : ''}` }))}
            placeholder={t('No deal', 'Aucune affaire')}
          />
          <SelectField label={t('Who is it about? (optional)', 'Qui est concerné ? (facultatif)')} value={companyId} onChange={setCompanyId} options={companyOptions} placeholder={t('Nobody in particular', 'Personne en particulier')} hint={companyId ? (primaryContact(index, companyId)?.full_name ?? t('No contact person recorded', 'Aucun contact enregistré')) : deal ? t('Tip: pick the supplier or customer to contact', 'Astuce : choisissez le fournisseur ou le client à contacter') : undefined} />
        </div>
      </div>
    </Modal>
  );
}

function TasksContent() {
  const { db, index, settings, today } = useWorkspace();
  const { t, lang } = useT();
  const params = useSearchParams();
  const highlight = params?.get('task') ?? null;
  const [group, setGroup] = useQueryParam<GroupKey>('filter', GROUPS, 'all');
  const [q, setQ] = useState('');
  const [dealFilter, setDealFilter] = useState<string | null>(null);
  const [companyFilter, setCompanyFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<TaskTypeKey | null>(null);
  const [sourceFilter, setSourceFilter] = useState<TaskSourceKey | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  useEffect(() => {
    if (!highlight) return;
    const id = setTimeout(() => document.getElementById(`task-${highlight}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
    return () => clearTimeout(id);
  }, [highlight]);

  const buckets = useMemo(() => {
    const live = db.tasks.filter((x) => !x.archived);
    const open = live.filter((x) => (x.status === 'open' || x.status === 'snoozed') && dealIsOpen(index, x.deal_id));
    const overdue = open.filter((x) => isOverdue(x, today));
    const todayList = open.filter((x) => !isOverdue(x, today) && isActionableToday(x, today));
    const upcoming = open.filter((x) => x.status === 'open' && !isActionableToday(x, today));
    const snoozed = open.filter((x) => x.status === 'snoozed' && !isActionableToday(x, today));
    const done = live.filter((x) => (x.status === 'done' || x.status === 'cancelled') && closedOn(x) >= addDays(today, -RECENT_DAYS)).sort((a, b) => closedOn(b).localeCompare(closedOn(a)) || b.updated_at.localeCompare(a.updated_at));
    return { overdue: sortTasks(overdue, today), today: sortTasks(todayList, today), upcoming: sortTasks(upcoming, today), snoozed: sortTasks(snoozed, today), done };
  }, [db.tasks, index, today]);

  const all = useMemo(() => [...buckets.overdue, ...buckets.today, ...buckets.upcoming, ...buckets.snoozed, ...buckets.done], [buckets]);
  const dealOptions = useMemo(() => {
    const ids = [...new Set(all.map((x) => x.deal_id).filter((x): x is string => !!x))];
    return ids.map((id) => ({ value: id, label: index.deals.get(id)?.deal_reference ?? id })).sort((a, b) => b.label.localeCompare(a.label));
  }, [all, index]);
  const companyOptions = useMemo(() => {
    const ids = [...new Set(all.map((x) => x.related_company_id).filter((x): x is string => !!x))];
    return ids.map((id) => ({ value: id, label: companyName(index, id) || id })).sort((a, b) => a.label.localeCompare(b.label));
  }, [all, index]);

  const keep = (x: Task) => {
    if (dealFilter && x.deal_id !== dealFilter) return false;
    if (companyFilter && x.related_company_id !== companyFilter) return false;
    if (typeFilter && x.task_type !== typeFilter) return false;
    if (sourceFilter && x.source !== sourceFilter) return false;
    if (q.trim()) {
      const text = taskText(x, index, settings);
      return matchesText(q, text.en, text.fr, x.description, index.deals.get(x.deal_id ?? '')?.deal_reference, companyName(index, x.related_company_id));
    }
    return true;
  };

  const effective: GroupKey = group;
  const sections: { key: Exclude<GroupKey, 'all'>; title: string; tasks: Task[]; empty: string }[] = [
    { key: 'overdue', title: t('Overdue', 'En retard'), tasks: buckets.overdue.filter(keep), empty: t('Nothing overdue.', 'Rien en retard.') },
    { key: 'today', title: t('Today', "Aujourd'hui"), tasks: buckets.today.filter(keep), empty: t('Nothing else for today.', "Rien d'autre pour aujourd'hui.") },
    { key: 'upcoming', title: t('Upcoming', 'À venir'), tasks: buckets.upcoming.filter(keep), empty: t('No upcoming task.', 'Aucune tâche à venir.') },
    { key: 'snoozed', title: t('Snoozed', 'Reportées'), tasks: buckets.snoozed.filter(keep), empty: t('No snoozed task.', 'Aucune tâche reportée.') },
    { key: 'done', title: t(`Completed in the last ${RECENT_DAYS} days`, `Terminées ces ${RECENT_DAYS} derniers jours`), tasks: buckets.done.filter(keep), empty: t('Nothing completed recently.', 'Rien de terminé récemment.') },
  ];
  const visible = sections.filter((s) => effective === 'all' || s.key === effective);
  const filtersOn = !!(dealFilter || companyFilter || typeFilter || sourceFilter || q.trim());
  const openCount = buckets.overdue.length + buckets.today.length + buckets.upcoming.length + buckets.snoozed.length;

  return (
    <div>
      <PageHeader
        title={t('Tasks & follow-ups', 'Tâches et relances')}
        subtitle={t(`${openCount} open · ${buckets.overdue.length} overdue · ${buckets.today.length} for today. Automatic tasks open and close themselves as records change.`, `${openCount} ouvertes · ${buckets.overdue.length} en retard · ${buckets.today.length} pour aujourd'hui. Les tâches automatiques s'ouvrent et se ferment selon l'évolution des données.`)}
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewOpen(true)}>
            {t('New task', 'Nouvelle tâche')}
          </Button>
        }
      />

      <div className="mb-3 flex flex-col gap-2.5">
        <FilterChips
          label={t('Show', 'Afficher')}
          value={effective}
          onChange={(k) => setGroup(k)}
          options={[
            { key: 'all', label: t('All', 'Toutes') },
            { key: 'overdue', label: t('Overdue', 'En retard'), count: buckets.overdue.length, tone: 'alert' },
            { key: 'today', label: t('Today', "Aujourd'hui"), count: buckets.today.length, tone: 'wait' },
            { key: 'upcoming', label: t('Upcoming', 'À venir'), count: buckets.upcoming.length },
            { key: 'snoozed', label: t('Snoozed', 'Reportées'), count: buckets.snoozed.length },
            { key: 'done', label: t('Completed', 'Terminées'), count: buckets.done.length, tone: 'ok' },
          ]}
        />
        <div className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))]">
          <div className="col-span-2 flex items-end md:col-span-1">
            <ListSearch value={q} onChange={setQ} placeholder={t('Search tasks, deals, companies…', 'Rechercher tâches, affaires, sociétés…')} />
          </div>
          <SelectField label={t('Deal', 'Affaire')} value={dealFilter} onChange={setDealFilter} options={dealOptions} placeholder={t('All deals', 'Toutes')} />
          <SelectField label={t('Counterparty', 'Contrepartie')} value={companyFilter} onChange={setCompanyFilter} options={companyOptions} placeholder={t('All', 'Toutes')} />
          <SelectField label={t('Type', 'Type')} value={typeFilter} onChange={setTypeFilter} options={TaskType.values.map((v) => ({ value: v, label: label(TaskType, v, lang) }))} placeholder={t('All types', 'Tous')} />
          <SelectField label={t('Source', 'Origine')} value={sourceFilter} onChange={setSourceFilter} options={TaskSource.values.map((v) => ({ value: v, label: label(TaskSource, v, lang) }))} placeholder={t('All sources', 'Toutes')} />
        </div>
        {filtersOn ? (
          <div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQ('');
                setDealFilter(null);
                setCompanyFilter(null);
                setTypeFilter(null);
                setSourceFilter(null);
              }}
            >
              {t('Clear filters', 'Effacer les filtres')}
            </Button>
          </div>
        ) : null}
      </div>

      {!db.tasks.length ? (
        <Card>
          <EmptyState title={t('No task yet', 'Aucune tâche pour le moment')}>{t('Follow-up tasks are created automatically from your deals, and you can add your own.', 'Les relances sont créées automatiquement à partir de vos affaires, et vous pouvez ajouter les vôtres.')}</EmptyState>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {visible.map((s) =>
            effective === 'all' && !s.tasks.length && (s.key === 'snoozed' || s.key === 'upcoming') ? null : (
              <Card
                key={s.key}
                title={
                  <span className="flex items-center gap-2">
                    {s.title}
                    <span className={s.key === 'overdue' && s.tasks.length ? 'font-tabular text-[12px] text-alert' : 'font-tabular text-[12px] font-normal text-muted'}>{s.tasks.length}</span>
                  </span>
                }
              >
                {s.tasks.length ? (
                  <ul className="-my-2.5 divide-y divide-line">
                    {s.tasks.map((task) => (
                      <TaskItem key={task.task_id} task={task} mode="full" highlight={task.task_id === highlight} />
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-muted">{filtersOn ? t('No task matches these filters.', 'Aucune tâche ne correspond à ces filtres.') : s.empty}</p>
                )}
              </Card>
            ),
          )}
        </div>
      )}
      <NewTaskModal open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense>
      <TasksContent />
    </Suspense>
  );
}
