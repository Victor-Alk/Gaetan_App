/**
 * Task actions shared by every screen.
 */
import { addBusinessDays } from '../dates';
import { blankRow } from '../domain/fields';
import type { Priority, TaskType } from '../domain/enums';
import type { Task } from '../domain/schemas';
import { chaseKeyOfTask } from '../engine/lineNotes';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import type { TradeStore } from '../store/store';
import { noteLine } from './missing';

const ui = { actor: 'user' as const, source: 'ui' };

export function completeTask(store: TradeStore, task: Task, today: string, note?: string) {
  store.update('tasks', task.task_id, { status: 'done', completion_date: today, closed_reason: 'completed', notes: note ?? task.notes }, ui);
  // Record that we followed up, so the next reminder counts from today: a missing document, an
  // approval or a payment stays missing until its record says otherwise.
  const line = chaseKeyOfTask(task);
  if (line) noteLine(store, line, { chased: today }, today);
  if (task.related_entity_type === 'bookings' && task.related_entity_id && task.rule_id === 'booking_follow_up') {
    const b = store.get('bookings', task.related_entity_id);
    if (b) store.update('bookings', b.booking_id, { last_follow_up_date: today }, ui);
  }
  if (task.rule_id === 'loading_update' && task.shipment_id) {
    const s = store.get('shipments', task.shipment_id);
    if (s) store.update('shipments', s.shipment_id, { supplier_last_contact_date: today }, ui);
  }
}

export function snoozeTask(store: TradeStore, task: Task, until: string) {
  store.update('tasks', task.task_id, { status: 'snoozed', next_reminder_date: until, last_reminder_date: task.last_reminder_date }, ui);
}

export function reopenTask(store: TradeStore, task: Task) {
  store.update('tasks', task.task_id, { status: 'open', completion_date: null, closed_reason: null }, ui);
}

export function cancelTask(store: TradeStore, task: Task, reason: string) {
  store.update('tasks', task.task_id, { status: 'cancelled', closed_reason: 'cancelled', notes: reason }, { ...ui, reason });
}

/** Snooze options: tomorrow and in 2 / 5 working days. */
export function snoozeOptions(today: string, settings: AppSettings): { label: { en: string; fr: string }; date: string }[] {
  const cal = workCalendar(settings);
  return [
    { label: { en: 'Next working day', fr: 'Prochain jour ouvré' }, date: addBusinessDays(today, 1, cal) },
    { label: { en: 'In 2 working days', fr: 'Dans 2 jours ouvrés' }, date: addBusinessDays(today, 2, cal) },
    { label: { en: 'In a week', fr: 'Dans une semaine' }, date: addBusinessDays(today, 5, cal) },
  ];
}

export function createTask(
  store: TradeStore,
  values: { description: string; due_date: string | null; priority?: Priority; task_type?: TaskType; deal_id?: string | null; related_company_id?: string | null; contact_id?: string | null; shipment_id?: string | null },
  today: string,
) {
  return store.insert(
    'tasks',
    blankRow('tasks', {
      description: values.description,
      due_date: values.due_date,
      priority: values.priority ?? 'normal',
      task_type: values.task_type ?? 'other',
      deal_id: values.deal_id ?? null,
      related_company_id: values.related_company_id ?? null,
      contact_id: values.contact_id ?? null,
      shipment_id: values.shipment_id ?? null,
      creation_date: today,
      status: 'open',
      source: 'user',
    }) as never,
    ui,
  );
}
