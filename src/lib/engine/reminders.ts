/**
 * Reminder engine: derives the follow-up tasks that the current state of each deal calls for,
 * then reconciles them with the Tasks table:
 *  - a task is created once per condition (dedupe key), never duplicated;
 *  - when the condition disappears (the booking is confirmed, the document arrives, the payment
 *    is recorded) the task is closed automatically, with the reason kept in the history;
 *  - a follow-up you mark as done was a chase, not the arrival of the thing: it comes back after its
 *    interval until the record says it arrived (the chase is kept in the line notes, lineNotes.ts);
 *  - the other tasks you complete yourself are not recreated for the same condition.
 * What is missing on each contract is worked out from the records in missing.ts, not from these tasks.
 * Intervals come from Settings → Reminders and count working days (weekends and holidays skipped).
 */
import { addBusinessDays, addDays, diffDays, maxDate } from '../dates';
import { DocumentType as DocumentTypeVocab, label, type DocumentType, type Priority, type TaskType } from '../domain/enums';
import { blankRow } from '../domain/fields';
import type { Booking, Contract, Db, Deal, Payment, Shipment, Task } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import type { TradeStore } from '../store/store';
import { hasDeparted, isLoaded, shipmentChecklists } from './checklist';
import { buildIndex, companyName, fieldSince, primaryContact, type DbIndex } from './dbIndex';
import { chasedSince } from './lineNotes';

export type TrackKey = 'contract' | 'booking' | 'shipment' | 'drafts' | 'approval' | 'finals' | 'payment';

export type MessageKind =
  | 'send_contract'
  | 'request_contract_signature'
  | 'internal_signature'
  | 'request_booking'
  | 'request_booking_confirmation'
  | 'supplier_loading_update'
  | 'request_draft_documents'
  | 'send_drafts_to_customer'
  | 'request_customer_approval'
  | 'request_corrected_documents'
  | 'request_final_documents'
  | 'send_documents_to_bank'
  | 'request_bank_receipt'
  | 'request_payment_confirmation'
  | 'supplier_payment'
  | 'general_follow_up';

export type RuleId =
  | 'send_contract'
  | 'review_received_contract'
  | 'internal_signature'
  | 'counterparty_signature'
  | 'request_booking'
  | 'booking_follow_up'
  | 'cutoff_alert'
  | 'loading_update'
  | 'drafts_missing'
  | 'customer_approval'
  | 'corrections'
  | 'finals_missing'
  | 'finals_to_bank'
  | 'payment_due'
  | 'communication_follow_up'
  | 'expense_reimbursement'
  | 'expenses_to_claim';

export const RULE_TRACK: Record<RuleId, TrackKey | null> = {
  send_contract: 'contract',
  review_received_contract: 'contract',
  internal_signature: 'contract',
  counterparty_signature: 'contract',
  request_booking: 'booking',
  booking_follow_up: 'booking',
  cutoff_alert: 'booking',
  loading_update: 'shipment',
  drafts_missing: 'drafts',
  customer_approval: 'approval',
  corrections: 'approval',
  finals_missing: 'finals',
  finals_to_bank: 'finals',
  payment_due: 'payment',
  communication_follow_up: null,
  expense_reimbursement: null,
  expenses_to_claim: null,
};

export type DesiredTask = {
  dedupe_key: string;
  rule_id: RuleId;
  deal_id: string | null;
  shipment_id: string | null;
  related_company_id: string | null;
  contact_id: string | null;
  related_entity_type: string;
  related_entity_id: string;
  task_type: TaskType;
  description: string;
  /** The real deadline. A task is overdue only once this date has passed. */
  due_date: string;
  /** When the reminder starts showing in today's list (earlier than the deadline for payments and cut-offs). */
  remind_from: string;
  priority: Priority;
  message_kind: MessageKind | null;
};

const OPEN_DEAL = (d: Deal) => !d.archived && d.commercial_status !== 'cancelled';

function docNames(types: DocumentType[], lang: 'en' | 'fr' = 'en'): string {
  return types.map((t) => label(DocumentTypeVocab, t, lang).toLowerCase()).join(', ');
}

function escalate(due: string, today: string, base: Priority): Priority {
  const overdue = diffDays(due, today);
  if (overdue >= 3) return 'urgent';
  if (overdue >= 1 && base !== 'urgent') return 'high';
  return base;
}

export function desiredTasks(index: DbIndex, today: string, settings: AppSettings): DesiredTask[] {
  const r = settings.reminders;
  const cal = workCalendar(settings);
  const out: DesiredTask[] = [];
  const name = (id: string | null | undefined) => companyName(index, id) || 'the counterparty';
  const contactOf = (companyId: string | null) => primaryContact(index, companyId)?.contact_id ?? null;
  /** A chase restarts the interval: the key carries its date, so the task he ticked closes and the next one waits. */
  const chase = (rule: string, entityId: string, since: string, interval: number, anchored = false) => {
    const chased = chasedSince(settings, `${rule}:${entityId}`, since);
    const from = chased ?? since;
    const name = rule === 'approval' ? 'customer_approval' : rule;
    return { key: [name, entityId, ...(anchored ? [since] : []), ...(chased ? [chased] : [])].join(':'), due: addBusinessDays(from, interval, cal) };
  };

  for (const deal of index.db.deals) {
    if (!OPEN_DEAL(deal)) continue;
    const ref = deal.deal_reference;

    // ---------------------------------------------------------------- contracts
    const contracts = (index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled');
    for (const c of contracts) {
      const cp = counterpartyOf(c);
      const cref = c.contract_reference ?? `${c.contract_direction} contract`;
      const since = fieldSince(index, c.contract_id, 'contract_status', c.created_at);
      if (c.contract_status === 'being_prepared' || c.contract_status === 'required') {
        const due = addBusinessDays(since, r.send_contract_bd, cal);
        out.push(task(deal, c, 'send_contract', `send_contract:${c.contract_id}`, 'send_document', `Finish and send ${c.contract_direction} contract ${cref} to ${name(cp)}`, due, 'normal', cp, 'send_contract', today));
      }
      if (c.contract_status === 'received') {
        const due = addBusinessDays(since, r.send_contract_bd, cal);
        out.push(task(deal, c, 'review_received_contract', `review_received_contract:${c.contract_id}`, 'review', `Review contract ${cref} received from ${name(cp)} and get it signed`, due, 'normal', null, null, today));
      }
      if (c.contract_status === 'awaiting_internal_approval' || c.contract_status === 'awaiting_manager_signature' || (c.internal_signature_status === 'pending' && c.contract_status !== 'being_prepared' && c.contract_status !== 'required')) {
        const { key, due } = chase('internal_signature', c.contract_id, since, r.contract_signature_bd);
        const who = settings.manager_name || 'your manager';
        out.push(task(deal, c, 'internal_signature', key, 'internal', `Get ${who} to approve and sign ${cref}`, due, 'normal', null, 'internal_signature', today));
      }
      if (c.contract_status === 'sent_to_counterparty' || c.contract_status === 'awaiting_counterparty_signature') {
        const anchor = c.sent_date ?? since;
        const { key, due } = chase('counterparty_signature', c.contract_id, anchor, r.contract_signature_bd, true);
        out.push(task(deal, c, 'counterparty_signature', key, c.contract_direction === 'purchase' ? 'follow_up_supplier' : 'follow_up_customer', `Ask ${name(cp)} for the signed contract ${cref}`, due, 'normal', cp, 'request_contract_signature', today));
      }
    }

    // ---------------------------------------------------------------- bookings and shipments
    const shipments = (index.shipmentsByDeal.get(deal.deal_id) ?? []).filter((s) => !s.archived);
    const bookings = (index.bookingsByDeal.get(deal.deal_id) ?? []).filter((b) => !b.archived && !['cancelled', 'replaced', 'not_required'].includes(b.booking_status));
    const agreed = deal.commercial_status === 'agreement_reached';

    for (const b of bookings) {
      if (['request_pending', 'required', 'requested', 'awaiting_forwarder'].includes(b.booking_status)) {
        if (b.booking_status === 'request_pending' || b.booking_status === 'required') {
          const due = today;
          out.push(task(deal, b, 'booking_follow_up', `send_booking_request:${b.booking_id}`, 'follow_up_forwarder', `Send the booking request to ${name(b.freight_forwarder_id)}`, due, 'normal', b.freight_forwarder_id, 'request_booking', today, b.shipment_id));
        } else {
          const anchor = maxDate(b.request_date, b.last_follow_up_date) ?? fieldSince(index, b.booking_id, 'booking_status', b.created_at);
          const due = addBusinessDays(anchor, r.booking_confirmation_bd, cal);
          out.push(task(deal, b, 'booking_follow_up', `booking_follow_up:${b.booking_id}:${anchor}`, 'follow_up_forwarder', `Follow up with ${name(b.freight_forwarder_id)} on the booking for ${ref}`, due, 'normal', b.freight_forwarder_id, 'request_booking_confirmation', today, b.shipment_id));
        }
      }
      const shipment = b.shipment_id ? index.shipments.get(b.shipment_id) : undefined;
      const notLoaded = !shipment || !isLoaded(shipment);
      if (notLoaded && ['confirmed', 'received', 'amended'].includes(b.booking_status)) {
        for (const [kind, date] of [
          ['cargo', b.cargo_cutoff_date],
          ['documentation', b.documentation_cutoff_date],
        ] as const) {
          if (!date) continue;
          const alertFrom = addDays(date, -r.cutoff_alert_days);
          if (diffDays(date, today) > 0) continue; // cut-off already passed: the loading task covers it
          out.push(task(deal, b, 'cutoff_alert', `cutoff:${kind}:${b.booking_id}:${date}`, kind === 'cargo' ? 'follow_up_supplier' : 'send_document', kind === 'cargo' ? `Cargo cut-off on ${date} (booking ${b.booking_reference ?? ''}): make sure the containers are gated in` : `Documentation cut-off on ${date} (booking ${b.booking_reference ?? ''}): send shipping instructions and VGM`, date, 'urgent', kind === 'cargo' ? (shipment?.supplier_id ?? deal.supplier_id) : b.freight_forwarder_id, kind === 'cargo' ? 'supplier_loading_update' : null, today, b.shipment_id, alertFrom));
        }
      }
    }

    for (const s of shipments) {
      const sref = s.shipment_reference ?? ref;
      const hasBooking = bookings.some((b) => b.shipment_id === s.shipment_id);
      const target = s.estimated_departure ?? s.expected_loading_date ?? (shipments.length === 1 ? deal.expected_shipment_date : null);
      if (deal.booking_required && agreed && !hasBooking && !isLoaded(s) && target) {
        const due = addDays(target, -r.booking_request_days_before_shipment);
        out.push(task(deal, s, 'request_booking', `request_booking:${s.shipment_id}`, 'follow_up_forwarder', `Request a booking for ${sref} (shipment expected ${target})`, due, 'normal', null, 'request_booking', today, s.shipment_id));
      }
      if (!isLoaded(s) && s.expected_loading_date) {
        const due = addDays(s.expected_loading_date, -r.loading_update_days_before);
        const contacted = s.supplier_last_contact_date && s.supplier_last_contact_date >= due;
        if (!contacted) {
          const late = s.expected_loading_date < today;
          out.push(task(deal, s, 'loading_update', `loading_update:${s.shipment_id}:${s.expected_loading_date}`, 'follow_up_supplier', late ? `Loading date ${s.expected_loading_date} has passed for ${sref}: ask ${name(s.supplier_id ?? deal.supplier_id)} for an update` : `Ask ${name(s.supplier_id ?? deal.supplier_id)} for a loading update on ${sref} (loading expected ${s.expected_loading_date})`, due, late ? 'high' : 'normal', s.supplier_id ?? deal.supplier_id, 'supplier_loading_update', today, s.shipment_id));
        }
      }
    }

    // ---------------------------------------------------------------- shipping documents
    const hasCustomer = !!deal.customer_id && deal.deal_type !== 'purchase' && deal.deal_type !== 'intermediary';
    for (const cl of shipmentChecklists(index, deal.deal_id)) {
      const s = cl.shipment;
      if (!s) continue;
      const items = cl.items.filter((i) => i.status !== 'waived');
      if (!items.length) continue;
      const supplier = s.supplier_id ?? deal.supplier_id;
      const sref = s.shipment_reference ?? ref;

      const missing = items.filter((i) => !i.latestDraft && !i.latestFinal).map((i) => i.type);
      if (hasDeparted(s) && missing.length) {
        const departed = s.actual_departure ?? s.estimated_departure ?? fieldSince(index, s.shipment_id, 'shipment_status', s.created_at);
        const { key, due } = chase('drafts_missing', s.shipment_id, departed, r.drafts_missing_bd_after_departure);
        out.push(task(deal, s, 'drafts_missing', key, 'follow_up_supplier', `Request missing draft documents for ${sref} from ${name(supplier)}: ${docNames(missing)}`, due, 'high', supplier, 'request_draft_documents', today, s.shipment_id));
      }
      if (!hasCustomer) continue;

      const awaiting = items.filter((i) => i.status === 'sent_to_customer');
      if (awaiting.length) {
        const anchor = maxDate(...awaiting.map((i) => i.latestDraft?.sent_to_customer_date)) ?? today;
        const { key, due } = chase('approval', s.shipment_id, anchor, r.customer_approval_bd, true);
        out.push(task(deal, s, 'customer_approval', key, 'follow_up_customer', `Ask ${name(deal.customer_id)} to approve the draft documents for ${sref} (${awaiting.length} awaiting)`, due, 'normal', deal.customer_id, 'request_customer_approval', today, s.shipment_id));
      }
      for (const i of items.filter((x) => x.status === 'corrections_requested')) {
        const d = i.latestDraft!;
        const asked = d.corrections_requested_date ?? today;
        const chased = chasedSince(settings, `corrections:${s.shipment_id}`, asked);
        const due = addBusinessDays(chased ?? asked, r.corrections_bd, cal);
        out.push(task(deal, d, 'corrections', `corrections:${d.document_id}${chased ? `:${chased}` : ''}`, 'follow_up_supplier', `Request a corrected ${docNames([i.type])} for ${sref} from ${name(supplier)}${d.correction_details ? `: ${d.correction_details}` : ''}`, due, 'high', supplier, 'request_corrected_documents', today, s.shipment_id));
      }
      const allApproved = items.every((i) => i.status === 'approved' || !!i.latestFinal);
      const finalsMissing = items.filter((i) => !i.latestFinal).map((i) => i.type);
      if (allApproved && finalsMissing.length && items.some((i) => i.status === 'approved')) {
        const anchor = maxDate(...items.map((i) => i.latestDraft?.customer_approval_date)) ?? today;
        const { key, due } = chase('finals_missing', s.shipment_id, anchor, r.finals_missing_bd_after_approval);
        out.push(task(deal, s, 'finals_missing', key, 'follow_up_supplier', `Request the final documents for ${sref} from ${name(supplier)}: ${docNames(finalsMissing)}`, due, 'high', supplier, 'request_final_documents', today, s.shipment_id));
      }
      const finals = items.map((i) => i.latestFinal);
      if (finals.every(Boolean) && finals.some((f) => !f!.sent_to_bank_date)) {
        const anchor = maxDate(...finals.map((f) => f!.final_version_received_date ?? f!.received_date)) ?? today;
        const due = addBusinessDays(anchor, r.finals_to_bank_bd, cal);
        const viaBank = ['cad', 'documentary_collection', 'letter_of_credit'].includes(deal.payment_method ?? '');
        out.push(task(deal, s, 'finals_to_bank', `finals_to_bank:${s.shipment_id}`, 'send_document', viaBank ? `Make sure the original documents for ${sref} are sent to the bank` : `Send the original documents for ${sref} to ${name(deal.customer_id)}`, due, 'urgent', supplier, 'send_documents_to_bank', today, s.shipment_id));
      }
    }

    // ---------------------------------------------------------------- payments
    for (const p of (index.paymentsByDeal.get(deal.deal_id) ?? []).filter((x) => !x.archived)) {
      if (p.payment_status === 'paid' || p.payment_status === 'cancelled' || !p.due_date) continue;
      const overdue = p.due_date < today;
      const chased = p.payment_direction === 'incoming' ? chasedSince(settings, `payment_in:${p.payment_id}`, p.due_date) : null;
      const due = chased ? addBusinessDays(chased, Math.max(1, r.payment_days_before), cal) : p.due_date;
      const remindFrom = chased ? due : addDays(p.due_date, -r.payment_days_before);
      const onDay = p.due_date === today;
      const amount = p.amount_due !== null ? `${p.currency ?? ''} ${formatAmount(outstanding(p))}` : 'the amount';
      const desc =
        p.payment_direction === 'incoming'
          ? overdue
            ? `Overdue: ${amount} from ${name(p.counterparty_id)} was due ${p.due_date} (${ref})`
            : `Check receipt of ${amount} from ${name(p.counterparty_id)}, due ${p.due_date} (${ref})`
          : overdue
            ? `Overdue: ${amount} to ${name(p.counterparty_id)} was due ${p.due_date} (${ref})`
            : `Pay ${amount} to ${name(p.counterparty_id)} by ${p.due_date} (${ref})`;
      out.push(task(deal, p, 'payment_due', `payment:${p.payment_id}:${p.due_date}${chased ? `:${chased}` : ''}`, 'payment', desc, due, overdue ? 'urgent' : onDay ? 'high' : 'normal', p.counterparty_id, p.payment_direction === 'incoming' ? 'request_payment_confirmation' : 'supplier_payment', today, null, remindFrom));
    }
  }

  // ---------------------------------------------------------------- communication follow-ups
  for (const c of index.db.communications) {
    if (!c.follow_up_date || c.archived) continue;
    if (c.deal_id && !OPEN_DEAL(index.deals.get(c.deal_id) ?? ({ archived: true } as Deal))) continue;
    const later = (c.company_id ? (index.commsByCompany.get(c.company_id) ?? []) : []).some((o) => o.communication_id !== c.communication_id && o.timestamp > c.timestamp);
    if (later) continue;
    out.push({
      dedupe_key: `comm_follow_up:${c.communication_id}`,
      rule_id: 'communication_follow_up',
      deal_id: c.deal_id,
      shipment_id: null,
      related_company_id: c.company_id,
      contact_id: c.contact_id ?? contactOf(c.company_id),
      related_entity_type: 'communications',
      related_entity_id: c.communication_id,
      task_type: 'other',
      description: `Follow up: ${c.identified_action ?? c.short_summary ?? c.subject ?? 'conversation'}${c.company_id ? ` (${name(c.company_id)})` : ''}`,
      due_date: c.follow_up_date,
      remind_from: c.follow_up_date,
      priority: escalate(c.follow_up_date, today, 'normal'),
      message_kind: 'general_follow_up',
    });
  }

  // ---------------------------------------------------------------- business expenses
  out.push(...expenseTasks(index.db, today, settings));

  return dedupe(out);

  function task(
    deal: Deal,
    entity: Contract | Booking | Shipment | Payment | { document_id: string },
    rule: RuleId,
    key: string,
    type: TaskType,
    description: string,
    due: string,
    base: Priority,
    companyId: string | null,
    message: MessageKind | null,
    todayIso: string,
    shipmentId: string | null = null,
    remindFrom: string | null = null,
  ): DesiredTask {
    const [entityType, entityId] = entityRef(entity);
    return {
      dedupe_key: key,
      rule_id: rule,
      deal_id: deal.deal_id,
      shipment_id: shipmentId,
      related_company_id: companyId,
      contact_id: contactOf(companyId),
      related_entity_type: entityType,
      related_entity_id: entityId,
      task_type: type,
      description,
      due_date: due,
      remind_from: remindFrom ?? due,
      priority: escalate(due, todayIso, base),
      message_kind: message,
    };
  }
}

/**
 * Business expenses (Frais):
 *  - a reimbursement request sent to the employer is checked after `reimbursement_check_bd` working
 *    days ("Have you been reimbursed?"); "Not yet" sets next_check_date, which starts a new check;
 *  - expenses not yet claimed trigger one reminder once the oldest is `unclaimed_reminder_days` old.
 * Both close by themselves when the request is marked reimbursed or refused, or the expenses claimed.
 */
export function expenseTasks(db: Db, today: string, settings: AppSettings): DesiredTask[] {
  const e = settings.expenses;
  const cal = workCalendar(settings);
  const out: DesiredTask[] = [];
  const who = settings.manager_name || 'your manager';
  for (const c of db.expenseClaims) {
    if (c.archived || c.status !== 'sent' || !c.sent_date) continue;
    const check = c.next_check_date ?? addBusinessDays(c.sent_date, e.reimbursement_check_bd, cal);
    const amount = c.total_amount !== null ? `${c.currency ?? ''} ${formatAmount(c.total_amount)}`.trim() : 'the amount';
    out.push({
      dedupe_key: `expense_reimbursement:${c.claim_id}:${check}`,
      rule_id: 'expense_reimbursement',
      deal_id: null,
      shipment_id: null,
      related_company_id: null,
      contact_id: null,
      related_entity_type: 'expenseClaims',
      related_entity_id: c.claim_id,
      task_type: 'payment',
      description: `Have you been reimbursed ${amount} by ${who} (request ${c.claim_reference}, sent ${c.sent_date})?`,
      due_date: check,
      remind_from: check,
      priority: 'normal',
      message_kind: null, // the Frais screen offers Reimbursed / Not yet / a reminder e-mail to the manager
    });
  }
  const unclaimed = db.expenses
    .filter((x) => !x.archived && x.status === 'to_claim' && x.paid_with !== 'company_card' && x.expense_date)
    .sort((a, b) => a.expense_date!.localeCompare(b.expense_date!));
  const oldest = unclaimed[0];
  if (oldest) {
    const due = addDays(oldest.expense_date!, e.unclaimed_reminder_days);
    out.push({
      dedupe_key: `expenses_to_claim:${oldest.expense_id}`,
      rule_id: 'expenses_to_claim',
      deal_id: null,
      shipment_id: null,
      related_company_id: null,
      contact_id: null,
      related_entity_type: 'expenses',
      related_entity_id: oldest.expense_id,
      task_type: 'internal',
      description: `Send ${who} the reimbursement request for ${unclaimed.length} expense${unclaimed.length > 1 ? 's' : ''} (oldest ${oldest.expense_date})`,
      due_date: due,
      remind_from: due,
      priority: 'normal',
      message_kind: null,
    });
  }
  return out;
}

function entityRef(e: object): [string, string] {
  const r = e as Record<string, string>;
  if (r.payment_id) return ['payments', r.payment_id];
  if (r.booking_id && !r.shipment_reference && 'booking_status' in r) return ['bookings', r.booking_id];
  if (r.shipment_id && 'shipment_status' in r) return ['shipments', r.shipment_id];
  if (r.contract_id && 'contract_status' in r) return ['contracts', r.contract_id];
  if (r.document_id) return ['documents', r.document_id];
  return ['unknown', ''];
}

function counterpartyOf(c: Contract): string | null {
  return c.contract_direction === 'purchase' ? c.supplier_id : c.customer_id;
}

export function outstanding(p: Payment): number {
  return Math.max(0, (p.amount_due ?? 0) - (p.amount_paid ?? 0));
}

function formatAmount(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
}

function dedupe(tasks: DesiredTask[]): DesiredTask[] {
  const m = new Map<string, DesiredTask>();
  for (const t of tasks) if (!m.has(t.dedupe_key)) m.set(t.dedupe_key, t);
  return [...m.values()];
}

/** When the task should next be looked at: the snooze date if snoozed, else its due date. */
export function effectiveDue(t: Task): string | null {
  return t.status === 'snoozed' ? (t.next_reminder_date ?? t.due_date) : t.due_date;
}

/** First day the task belongs in "today's priorities". */
export function showFrom(t: Task): string | null {
  if (t.status === 'snoozed') return t.next_reminder_date ?? t.due_date;
  return [t.next_reminder_date, t.due_date].filter(Boolean).sort()[0] ?? null;
}

/** Overdue means the real deadline has passed on an open (not snoozed) task. */
export function isOverdue(t: Task, today: string): boolean {
  return t.status === 'open' && !t.archived && !!t.due_date && t.due_date < today;
}

/** Due today or overdue, or its reminder window has started. */
export function isActionableToday(t: Task, today: string): boolean {
  if (!isOpen(t)) return false;
  if (t.status === 'snoozed') return (t.next_reminder_date ?? '9999') <= today;
  return (showFrom(t) ?? '9999') <= today;
}

export function isOpen(t: Task): boolean {
  return !t.archived && (t.status === 'open' || t.status === 'snoozed');
}

export type ReconcileResult = { created: number; updated: number; closed: number };

/** Brings the Tasks table in line with the rules. Idempotent: running it twice changes nothing. */
export function reconcileTasks(store: TradeStore, today: string, settings: AppSettings): ReconcileResult {
  const db: Db = store.getDb();
  const index = buildIndex(db);
  const desired = desiredTasks(index, today, settings);
  const byKey = new Map(desired.map((d) => [d.dedupe_key, d]));
  const ruleTasks = db.tasks.filter((t) => t.source === 'rule' && t.dedupe_key);
  const existing = new Map<string, Task>();
  for (const t of ruleTasks) {
    const prev = existing.get(t.dedupe_key!);
    // Prefer the open one when the same key exists twice (should not happen).
    if (!prev || (isOpen(t) && !isOpen(prev))) existing.set(t.dedupe_key!, t);
  }
  const result: ReconcileResult = { created: 0, updated: 0, closed: 0 };
  const ctx = { actor: 'system' as const, source: 'reminder-engine' };

  store.transaction((s) => {
    for (const d of desired) {
      const cur = existing.get(d.dedupe_key);
      if (!cur) {
        s.insert(
          'tasks',
          blankRow('tasks', {
            deal_id: d.deal_id,
            shipment_id: d.shipment_id,
            related_company_id: d.related_company_id,
            contact_id: d.contact_id,
            task_type: d.task_type,
            description: d.description,
            creation_date: today,
            due_date: d.due_date,
            next_reminder_date: d.remind_from,
            priority: d.priority,
            status: 'open',
            source: 'rule',
            rule_id: d.rule_id,
            dedupe_key: d.dedupe_key,
            related_entity_type: d.related_entity_type,
            related_entity_id: d.related_entity_id,
            message_kind: d.message_kind,
          }) as never,
          { ...ctx, source: `rule:${d.rule_id}` },
        );
        result.created++;
      } else if (isOpen(cur)) {
        const patch: Partial<Task> = {};
        if (cur.description !== d.description) patch.description = d.description;
        if (cur.due_date !== d.due_date) patch.due_date = d.due_date;
        if (cur.priority !== d.priority) patch.priority = d.priority;
        if (cur.status === 'open' && cur.next_reminder_date !== d.remind_from) patch.next_reminder_date = d.remind_from;
        if (cur.status === 'snoozed' && cur.next_reminder_date && cur.next_reminder_date <= today) {
          patch.status = 'open';
          patch.last_reminder_date = today;
        }
        if (Object.keys(patch).length) {
          s.update('tasks', cur.task_id, patch, { ...ctx, source: `rule:${d.rule_id}` });
          result.updated++;
        }
      }
    }
    for (const t of ruleTasks) {
      if (isOpen(t) && !byKey.has(t.dedupe_key!)) {
        s.update(
          'tasks',
          t.task_id,
          { status: 'done', closed_reason: 'resolved_by_event', completion_date: today },
          { ...ctx, source: `rule:${t.rule_id}`, reason: 'Closed automatically: the condition that created this task no longer applies.' },
        );
        result.closed++;
      }
    }
    // Snoozed tasks you created yourself come back when their date arrives.
    for (const t of db.tasks) {
      if (t.source !== 'rule' && t.status === 'snoozed' && t.next_reminder_date && t.next_reminder_date <= today) {
        s.update('tasks', t.task_id, { status: 'open', last_reminder_date: today }, ctx);
        result.updated++;
      }
    }
  });
  return result;
}
