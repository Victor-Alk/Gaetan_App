/**
 * Recent commercial developments and plain-language task wording.
 *
 * Developments are read from the append-only Activity Log only: every line shown on the
 * overview or in the daily briefing corresponds to real log rows. Technical noise (system
 * bookkeeping, reminder housekeeping, containers, required-document rows, settings…) is left out,
 * and several log rows written by one change are merged into one human sentence.
 *
 * Task wording: rule-generated tasks store an English description. `taskText` rebuilds the same
 * sentence in English and French from the records the task points to, so the French interface
 * never shows English text; it falls back to the stored description when a record is missing.
 */
import { addBusinessDays, businessDaysBetween, formatDate } from '../dates';
import {
  BookingStatus,
  CommercialStatus,
  CommunicationChannel,
  ContractStatus,
  DocumentType as DocumentTypeVocab,
  ExecutionStage,
  ShipmentStatus,
  TaskSource,
  label,
  type Actor,
  type DocumentType,
  type Label,
} from '../domain/enums';
import type { Company, Contact, Contract, Task } from '../domain/schemas';
import { fmtMoney, type Lang } from '../format';
import { routes } from '../routes';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import { activeItems, shipmentChecklists } from './checklist';
import { companyName, fieldSince, primaryContact, type DbIndex } from './dbIndex';
import { outstanding, type RuleId } from './reminders';

const L = (en: string, fr: string): Label => ({ en, fr });
const both = (f: (lang: Lang) => string): Label => ({ en: f('en'), fr: f('fr') });
const fd = (iso: string | null | undefined, lang: Lang) => (iso ? formatDate(iso.slice(0, 10), lang) : '');

/** The working day before `today` (weekends and holidays from Settings are skipped). */
export function previousWorkingDay(today: string, settings: AppSettings): string {
  return addBusinessDays(today, -1, workCalendar(settings));
}

// ============================================================================ task wording

function workingDays(n: number, lang: Lang): string {
  if (lang === 'fr') return `${n} jour${n > 1 ? 's' : ''} ouvré${n > 1 ? 's' : ''}`;
  return `${n} working day${n === 1 ? '' : 's'}`;
}

function days(n: number, lang: Lang): string {
  if (lang === 'fr') return `${n} jour${n > 1 ? 's' : ''}`;
  return `${n} day${n === 1 ? '' : 's'}`;
}

function contractCounterparty(c: Contract): string | null {
  return c.contract_direction === 'purchase' ? c.supplier_id : c.customer_id;
}

function docList(types: DocumentType[], lang: Lang): string {
  return types.map((t) => label(DocumentTypeVocab, t, lang).toLowerCase()).join(', ');
}

/** The task in plain words, in both languages. */
export function taskText(task: Task, index: DbIndex, settings: AppSettings): Label {
  const fallback = L(task.description, task.description);
  if (task.source !== 'rule' || !task.rule_id) return fallback;
  const rule = task.rule_id as RuleId;
  const cp = (id: string | null | undefined, lang: Lang) => companyName(index, id) || (lang === 'fr' ? 'la contrepartie' : 'the counterparty');
  const deal = task.deal_id ? (index.deals.get(task.deal_id) ?? null) : null;
  const ref = deal?.deal_reference ?? '';
  const parts = (task.dedupe_key ?? '').split(':');
  const entityId = task.related_entity_id ?? '';
  const shipment = (task.shipment_id ? index.shipments.get(task.shipment_id) : undefined) ?? (task.related_entity_type === 'shipments' ? index.shipments.get(entityId) : undefined);
  const sref = shipment?.shipment_reference ?? ref;
  const supplierId = shipment?.supplier_id ?? deal?.supplier_id ?? null;
  const checklist = deal && shipment ? shipmentChecklists(index, deal.deal_id).find((c) => c.shipment?.shipment_id === shipment.shipment_id) : undefined;

  switch (rule) {
    case 'expense_reimbursement': {
      const c = index.db.expenseClaims.find((x) => x.claim_id === entityId);
      if (!c) return fallback;
      const amt = (lg: Lang) => (c.total_amount !== null ? fmtMoney(c.total_amount, c.currency, lg) : '');
      return both((lg) =>
        lg === 'fr'
          ? `As-tu été remboursé${amt(lg) ? ` de ${amt(lg)}` : ''} par ${settings.manager_name || 'ton responsable'} ? (demande ${c.claim_reference} du ${fd(c.sent_date, lg)})`
          : `Have you been reimbursed${amt(lg) ? ` ${amt(lg)}` : ''} by ${settings.manager_name || 'your manager'}? (request ${c.claim_reference} of ${fd(c.sent_date, lg)})`,
      );
    }
    case 'expenses_to_claim': {
      const n = index.db.expenses.filter((x) => !x.archived && x.status === 'to_claim' && x.paid_with !== 'company_card').length;
      return both((lg) =>
        lg === 'fr'
          ? `Envoyer la note de frais à ${settings.manager_name || 'ton responsable'} (${n} dépense${n > 1 ? 's' : ''} à réclamer)`
          : `Send the expense claim to ${settings.manager_name || 'your manager'} (${n} expense${n > 1 ? 's' : ''} to claim)`,
      );
    }
    case 'send_contract':
    case 'review_received_contract':
    case 'internal_signature':
    case 'counterparty_signature': {
      const c = index.contracts.get(entityId);
      if (!c) return fallback;
      const cref = c.contract_reference ?? '';
      const dirEn = c.contract_direction === 'purchase' ? 'purchase' : 'sale';
      const dirFr = c.contract_direction === 'purchase' ? "d'achat" : 'de vente';
      const who = (lang: Lang) => settings.manager_name || (lang === 'fr' ? 'votre responsable' : 'your manager');
      if (rule === 'send_contract') return both((lg) => (lg === 'fr' ? `Finaliser et envoyer le contrat ${dirFr} ${cref} à ${cp(contractCounterparty(c), lg)}` : `Finish and send ${dirEn} contract ${cref} to ${cp(contractCounterparty(c), lg)}`));
      if (rule === 'review_received_contract') return both((lg) => (lg === 'fr' ? `Vérifier le contrat ${cref} reçu de ${cp(contractCounterparty(c), lg)} et le faire signer` : `Review contract ${cref} received from ${cp(contractCounterparty(c), lg)} and get it signed`));
      if (rule === 'internal_signature') return both((lg) => (lg === 'fr' ? `Faire approuver et signer ${cref} par ${who(lg)}` : `Get ${who(lg)} to approve and sign ${cref}`));
      return both((lg) => (lg === 'fr' ? `Demander à ${cp(contractCounterparty(c), lg)} le contrat ${cref} signé` : `Ask ${cp(contractCounterparty(c), lg)} for the signed contract ${cref}`));
    }
    case 'booking_follow_up': {
      const b = index.bookings.get(entityId);
      if (!b) return fallback;
      if (parts[0] === 'send_booking_request') return both((lg) => (lg === 'fr' ? `Envoyer la demande de réservation à ${cp(b.freight_forwarder_id, lg)}` : `Send the booking request to ${cp(b.freight_forwarder_id, lg)}`));
      return both((lg) => (lg === 'fr' ? `Relancer ${cp(b.freight_forwarder_id, lg)} pour la confirmation de réservation (${ref})` : `Follow up with ${cp(b.freight_forwarder_id, lg)} on the booking for ${ref}`));
    }
    case 'cutoff_alert': {
      const kind = parts[1];
      const date = parts[3] ?? task.due_date;
      const b = index.bookings.get(parts[2] ?? entityId);
      const bref = b?.booking_reference ?? '';
      if (kind === 'cargo') return both((lg) => (lg === 'fr' ? `Clôture marchandise le ${fd(date, lg)} (réservation ${bref}) : vérifier que les conteneurs sont entrés au terminal` : `Cargo cut-off on ${fd(date, lg)} (booking ${bref}): make sure the containers are gated in`));
      return both((lg) => (lg === 'fr' ? `Clôture documentaire le ${fd(date, lg)} (réservation ${bref}) : envoyer les instructions d'expédition et la VGM` : `Documentation cut-off on ${fd(date, lg)} (booking ${bref}): send shipping instructions and VGM`));
    }
    case 'request_booking': {
      if (!shipment) return fallback;
      const target = shipment.estimated_departure ?? shipment.expected_loading_date ?? deal?.expected_shipment_date ?? null;
      return both((lg) => (lg === 'fr' ? `Demander une réservation pour ${sref}${target ? ` (expédition prévue le ${fd(target, lg)})` : ''}` : `Request a booking for ${sref}${target ? ` (shipment expected ${fd(target, lg)})` : ''}`));
    }
    case 'loading_update': {
      if (!shipment) return fallback;
      const date = parts[2] ?? shipment.expected_loading_date;
      const late = task.description.startsWith('Loading date');
      if (late) return both((lg) => (lg === 'fr' ? `Date de chargement du ${fd(date, lg)} dépassée pour ${sref} : demander un point à ${cp(supplierId, lg)}` : `Loading date ${fd(date, lg)} has passed for ${sref}: ask ${cp(supplierId, lg)} for an update`));
      return both((lg) => (lg === 'fr' ? `Demander à ${cp(supplierId, lg)} un point sur le chargement de ${sref} (prévu le ${fd(date, lg)})` : `Ask ${cp(supplierId, lg)} for a loading update on ${sref} (loading expected ${fd(date, lg)})`));
    }
    case 'drafts_missing': {
      if (!checklist) return fallback;
      const missing = activeItems(checklist).filter((i) => !i.latestDraft && !i.latestFinal).map((i) => i.type);
      const list = (lg: Lang) => (missing.length ? `${lg === 'fr' ? ' :' : ':'} ${docList(missing, lg)}` : '');
      return both((lg) => (lg === 'fr' ? `Demander à ${cp(supplierId, lg)} les documents provisoires manquants pour ${sref}${list(lg)}` : `Request missing draft documents for ${sref} from ${cp(supplierId, lg)}${list(lg)}`));
    }
    case 'customer_approval': {
      if (!checklist) return fallback;
      const n = activeItems(checklist).filter((i) => i.status === 'sent_to_customer').length;
      return both((lg) => (lg === 'fr' ? `Demander à ${cp(deal?.customer_id, lg)} d'approuver les documents provisoires de ${sref}${n ? ` (${n} en attente)` : ''}` : `Ask ${cp(deal?.customer_id, lg)} to approve the draft documents for ${sref}${n ? ` (${n} awaiting)` : ''}`));
    }
    case 'corrections': {
      const d = index.documents.get(entityId);
      if (!d) return fallback;
      const details = d.correction_details ? ` : ${d.correction_details}` : '';
      return both((lg) =>
        lg === 'fr'
          ? `Demander à ${cp(supplierId, lg)} la version corrigée du document « ${label(DocumentTypeVocab, d.document_type, lg)} » pour ${sref}${details}`
          : `Request a corrected ${label(DocumentTypeVocab, d.document_type, lg).toLowerCase()} for ${sref} from ${cp(supplierId, lg)}${d.correction_details ? `: ${d.correction_details}` : ''}`,
      );
    }
    case 'finals_missing': {
      if (!checklist) return fallback;
      const missing = activeItems(checklist).filter((i) => !i.latestFinal).map((i) => i.type);
      const list = (lg: Lang) => (missing.length ? `${lg === 'fr' ? ' :' : ':'} ${docList(missing, lg)}` : '');
      return both((lg) => (lg === 'fr' ? `Demander à ${cp(supplierId, lg)} les documents définitifs de ${sref}${list(lg)}` : `Request the final documents for ${sref} from ${cp(supplierId, lg)}${list(lg)}`));
    }
    case 'finals_to_bank': {
      const viaBank = ['cad', 'documentary_collection', 'letter_of_credit'].includes(deal?.payment_method ?? '');
      if (viaBank) return both((lg) => (lg === 'fr' ? `Vérifier que les documents originaux de ${sref} sont envoyés à la banque` : `Make sure the original documents for ${sref} are sent to the bank`));
      return both((lg) => (lg === 'fr' ? `Envoyer les documents originaux de ${sref} à ${cp(deal?.customer_id, lg)}` : `Send the original documents for ${sref} to ${cp(deal?.customer_id, lg)}`));
    }
    case 'payment_due': {
      const p = index.payments.get(entityId);
      if (!p || !p.due_date) return fallback;
      const overdue = task.description.startsWith('Overdue');
      const amount = (lg: Lang) => (p.amount_due !== null ? fmtMoney(outstanding(p) || p.amount_due, p.currency, lg) : lg === 'fr' ? 'le montant' : 'the amount');
      if (p.payment_direction === 'incoming') {
        if (overdue) return both((lg) => (lg === 'fr' ? `En retard : ${amount(lg)} de ${cp(p.counterparty_id, lg)}, échéance le ${fd(p.due_date, lg)} (${ref})` : `Overdue: ${amount(lg)} from ${cp(p.counterparty_id, lg)} was due ${fd(p.due_date, lg)} (${ref})`));
        return both((lg) => (lg === 'fr' ? `Vérifier la réception de ${amount(lg)} de ${cp(p.counterparty_id, lg)}, échéance le ${fd(p.due_date, lg)} (${ref})` : `Check receipt of ${amount(lg)} from ${cp(p.counterparty_id, lg)}, due ${fd(p.due_date, lg)} (${ref})`));
      }
      if (overdue) return both((lg) => (lg === 'fr' ? `En retard : ${amount(lg)} à payer à ${cp(p.counterparty_id, lg)}, échéance le ${fd(p.due_date, lg)} (${ref})` : `Overdue: ${amount(lg)} to ${cp(p.counterparty_id, lg)} was due ${fd(p.due_date, lg)} (${ref})`));
      return both((lg) => (lg === 'fr' ? `Payer ${amount(lg)} à ${cp(p.counterparty_id, lg)} avant le ${fd(p.due_date, lg)} (${ref})` : `Pay ${amount(lg)} to ${cp(p.counterparty_id, lg)} by ${fd(p.due_date, lg)} (${ref})`));
    }
    case 'communication_follow_up': {
      const c = index.db.communications.find((x) => x.communication_id === entityId);
      if (!c) return fallback;
      const what = c.identified_action ?? c.short_summary ?? c.subject;
      const who = c.company_id ? companyName(index, c.company_id) : '';
      return both((lg) => (lg === 'fr' ? `Relance : ${what ?? 'conversation'}${who ? ` (${who})` : ''}` : `Follow up: ${what ?? 'conversation'}${who ? ` (${who})` : ''}`));
    }
  }
  return fallback;
}

export function describeTask(task: Task, index: DbIndex, settings: AppSettings, lang: Lang): string {
  return taskText(task, index, settings)[lang];
}

/** Why an automatic task exists, in plain words (shown as a tooltip). */
export function explainTask(task: Task, index: DbIndex, settings: AppSettings, today: string): Label | null {
  if (task.source !== 'rule' || !task.rule_id) {
    const src = TaskSource.labels[task.source];
    if (task.source === 'user') return both((lg) => (lg === 'fr' ? `Créée par vous${task.creation_date ? ` le ${fd(task.creation_date, lg)}` : ''}` : `Created by you${task.creation_date ? ` on ${fd(task.creation_date, lg)}` : ''}`));
    return L(src.en, src.fr);
  }
  const r = settings.reminders;
  const cal = workCalendar(settings);
  const elapsed = (from: string | null | undefined) => (from ? Math.max(0, businessDaysBetween(from.slice(0, 10), today, cal)) : null);
  const parts = (task.dedupe_key ?? '').split(':');
  const entityId = task.related_entity_id ?? '';
  const shipment = task.shipment_id ? index.shipments.get(task.shipment_id) : task.related_entity_type === 'shipments' ? index.shipments.get(entityId) : undefined;
  const rule = task.rule_id as RuleId;
  const deal = task.deal_id ? index.deals.get(task.deal_id) : undefined;

  switch (rule) {
    case 'expense_reimbursement': {
      const c = index.db.expenseClaims.find((x) => x.claim_id === entityId);
      const e = settings.expenses;
      return both((lg) =>
        lg === 'fr'
          ? `Demande envoyée le ${fd(c?.sent_date, lg)}${c?.next_check_date ? `, revérifier le ${fd(c.next_check_date, lg)}` : ''} — règle : demander après ${workingDays(e.reimbursement_check_bd, lg)} si le remboursement est arrivé`
          : `Request sent on ${fd(c?.sent_date, lg)}${c?.next_check_date ? `, check again on ${fd(c.next_check_date, lg)}` : ''} — rule: ask after ${workingDays(e.reimbursement_check_bd, lg)} whether it has been reimbursed`,
      );
    }
    case 'expenses_to_claim': {
      const x = index.db.expenses.find((r) => r.expense_id === entityId);
      const e = settings.expenses;
      return both((lg) => (lg === 'fr' ? `Plus ancienne dépense non réclamée : ${fd(x?.expense_date, lg)} — règle : rappel après ${days(e.unclaimed_reminder_days, lg)}` : `Oldest unclaimed expense: ${fd(x?.expense_date, lg)} — rule: reminder after ${days(e.unclaimed_reminder_days, lg)}`));
    }
    case 'send_contract':
    case 'review_received_contract':
    case 'internal_signature':
    case 'counterparty_signature': {
      const c = index.contracts.get(entityId);
      const since = c ? fieldSince(index, c.contract_id, 'contract_status', c.created_at) : null;
      if (rule === 'send_contract') return both((lg) => (lg === 'fr' ? `Contrat en préparation depuis le ${fd(since, lg)} — règle : l'envoyer sous ${workingDays(r.send_contract_bd, lg)}` : `Contract being prepared since ${fd(since, lg)} — rule: send it within ${workingDays(r.send_contract_bd, lg)}`));
      if (rule === 'review_received_contract') return both((lg) => (lg === 'fr' ? `Contrat reçu le ${fd(since, lg)} — règle : le vérifier et le signer sous ${workingDays(r.send_contract_bd, lg)}` : `Contract received on ${fd(since, lg)} — rule: review and sign it within ${workingDays(r.send_contract_bd, lg)}`));
      if (rule === 'internal_signature') {
        const n = elapsed(since);
        return both((lg) => (lg === 'fr' ? `En attente de signature interne depuis le ${fd(since, lg)}${n !== null ? ` (${workingDays(n, lg)})` : ''} — règle : signer sous ${workingDays(r.contract_signature_bd, lg)}` : `Waiting for internal signature since ${fd(since, lg)}${n !== null ? ` (${workingDays(n, lg)})` : ''} — rule: sign within ${workingDays(r.contract_signature_bd, lg)}`));
      }
      const anchor = parts[2] ?? c?.sent_date ?? since;
      const n = elapsed(anchor);
      return both((lg) => (lg === 'fr' ? `Envoyé le ${fd(anchor, lg)}, pas de retour signé après ${workingDays(n ?? 0, lg)} — règle : relancer après ${workingDays(r.contract_signature_bd, lg)}` : `Sent on ${fd(anchor, lg)}, not signed back after ${workingDays(n ?? 0, lg)} — rule: chase after ${workingDays(r.contract_signature_bd, lg)}`));
    }
    case 'booking_follow_up': {
      if (parts[0] === 'send_booking_request') return L('The booking request has not been sent yet — rule: send it the same day', "La demande de réservation n'est pas encore envoyée — règle : l'envoyer le jour même");
      const b = index.bookings.get(entityId);
      const anchor = parts[2] ?? b?.request_date ?? null;
      const n = elapsed(anchor);
      const wasRequest = !!b && anchor === b.request_date;
      return both((lg) =>
        lg === 'fr'
          ? `${wasRequest ? 'Réservation demandée' : 'Dernière relance'} il y a ${workingDays(n ?? 0, lg)} (${fd(anchor, lg)}) sans confirmation — règle : relancer après ${workingDays(r.booking_confirmation_bd, lg)}`
          : `${wasRequest ? 'Booking requested' : 'Last chased'} ${workingDays(n ?? 0, lg)} ago (${fd(anchor, lg)}) without confirmation — rule: follow up after ${workingDays(r.booking_confirmation_bd, lg)}`,
      );
    }
    case 'cutoff_alert': {
      const date = parts[3] ?? task.due_date;
      const cargo = parts[1] === 'cargo';
      return both((lg) =>
        lg === 'fr'
          ? `Clôture ${cargo ? 'marchandise' : 'documentaire'} le ${fd(date, lg)} — règle : alerte ${days(r.cutoff_alert_days, lg)} avant chaque clôture`
          : `${cargo ? 'Cargo' : 'Documentation'} cut-off on ${fd(date, lg)} — rule: alert ${days(r.cutoff_alert_days, lg)} before every cut-off`,
      );
    }
    case 'request_booking': {
      const target = shipment?.estimated_departure ?? shipment?.expected_loading_date ?? deal?.expected_shipment_date ?? null;
      return both((lg) => (lg === 'fr' ? `Expédition prévue le ${fd(target, lg)} sans réservation — règle : demander la réservation ${days(r.booking_request_days_before_shipment, lg)} avant l'expédition` : `Shipment expected ${fd(target, lg)} with no booking — rule: request the booking ${days(r.booking_request_days_before_shipment, lg)} before shipment`));
    }
    case 'loading_update': {
      const date = parts[2] ?? shipment?.expected_loading_date ?? null;
      return both((lg) => (lg === 'fr' ? `Chargement prévu le ${fd(date, lg)} — règle : demander un point au fournisseur ${days(r.loading_update_days_before, lg)} avant le chargement` : `Loading expected ${fd(date, lg)} — rule: ask the supplier for an update ${days(r.loading_update_days_before, lg)} before loading`));
    }
    case 'drafts_missing': {
      const dep = shipment?.actual_departure ?? shipment?.estimated_departure ?? null;
      return both((lg) => (lg === 'fr' ? `Navire parti le ${fd(dep, lg)}, documents provisoires encore manquants — règle : relancer ${workingDays(r.drafts_missing_bd_after_departure, lg)} après le départ` : `Vessel departed ${fd(dep, lg)} and draft documents are still missing — rule: chase ${workingDays(r.drafts_missing_bd_after_departure, lg)} after departure`));
    }
    case 'customer_approval': {
      const anchor = parts[2] ?? null;
      const n = elapsed(anchor);
      return both((lg) => (lg === 'fr' ? `Documents envoyés au client le ${fd(anchor, lg)}, sans approbation après ${workingDays(n ?? 0, lg)} — règle : relancer après ${workingDays(r.customer_approval_bd, lg)}` : `Drafts sent to the customer on ${fd(anchor, lg)}, no approval after ${workingDays(n ?? 0, lg)} — rule: chase after ${workingDays(r.customer_approval_bd, lg)}`));
    }
    case 'corrections': {
      const d = index.documents.get(entityId);
      return both((lg) => (lg === 'fr' ? `Corrections demandées le ${fd(d?.corrections_requested_date, lg)} — règle : relancer le fournisseur après ${workingDays(r.corrections_bd, lg)}` : `Corrections requested on ${fd(d?.corrections_requested_date, lg)} — rule: chase the corrected document after ${workingDays(r.corrections_bd, lg)}`));
    }
    case 'finals_missing': {
      const approved = shipment ? (index.documentsByDeal.get(shipment.deal_id ?? '') ?? []).filter((x) => x.shipment_id === shipment.shipment_id && x.customer_approval_date).map((x) => x.customer_approval_date!).sort().pop() : undefined;
      return both((lg) => (lg === 'fr' ? `Documents provisoires approuvés${approved ? ` le ${fd(approved, lg)}` : ''} — règle : réclamer les documents définitifs ${workingDays(r.finals_missing_bd_after_approval, lg)} après l'approbation` : `Drafts approved${approved ? ` on ${fd(approved, lg)}` : ''} — rule: chase the final documents ${workingDays(r.finals_missing_bd_after_approval, lg)} after approval`));
    }
    case 'finals_to_bank':
      return both((lg) => (lg === 'fr' ? `Tous les documents définitifs sont reçus — règle : envoyer les originaux sous ${workingDays(r.finals_to_bank_bd, lg)}` : `All final documents received — rule: send the originals within ${workingDays(r.finals_to_bank_bd, lg)}`));
    case 'payment_due': {
      const p = index.payments.get(entityId);
      return both((lg) => (lg === 'fr' ? `Échéance le ${fd(p?.due_date ?? task.due_date, lg)} — règle : premier rappel ${days(r.payment_days_before, lg)} avant l'échéance, urgent une fois dépassée` : `Payment due ${fd(p?.due_date ?? task.due_date, lg)} — rule: first reminder ${days(r.payment_days_before, lg)} before the due date, urgent once overdue`));
    }
    case 'communication_follow_up':
      return both((lg) => (lg === 'fr' ? `Date de relance du ${fd(task.due_date, lg)} notée sur un échange, sans échange plus récent` : `Follow-up date ${fd(task.due_date, lg)} noted on a conversation, with no later exchange recorded`));
  }
  return null;
}

export type TaskContact = { company: Company | null; contact: Contact | null };

/** Whom the task is about: the company and the person to contact (named on the task, else the company's first contact). */
export function taskContact(task: Task, index: DbIndex): TaskContact {
  const company = task.related_company_id ? (index.companies.get(task.related_company_id) ?? null) : null;
  const named = task.contact_id ? (index.contacts.get(task.contact_id) ?? null) : null;
  const contact = named && !named.archived ? named : primaryContact(index, task.related_company_id);
  return { company, contact };
}

/** "Jean-Marc Aké · +225 07 00 00 06" — name and the quickest way to reach them. */
export function contactSummary(c: TaskContact): string {
  const bits = [c.contact?.full_name, c.contact?.whatsapp ?? c.contact?.phone ?? c.contact?.email].filter(Boolean);
  return bits.join(' · ');
}

// ============================================================================ developments

export type DevelopmentKind =
  | 'deal_created'
  | 'deal_updated'
  | 'contract_added'
  | 'contract_signed'
  | 'contract_updated'
  | 'booking_requested'
  | 'booking_confirmed'
  | 'booking_updated'
  | 'shipment_added'
  | 'shipment_loaded'
  | 'shipment_departed'
  | 'shipment_arrived'
  | 'shipment_updated'
  | 'eta_changed'
  | 'draft_received'
  | 'final_received'
  | 'document_received'
  | 'document_updated'
  | 'payment_recorded'
  | 'payment_added'
  | 'payment_updated'
  | 'review_pending'
  | 'review_done'
  | 'task_auto_closed'
  | 'task_done'
  | 'task_cancelled'
  | 'communication';

export type DevelopmentTone = 'ok' | 'wait' | 'alert' | 'info' | 'neutral';

export type Development = {
  key: string;
  /** ISO timestamp of the (first) activity-log row behind this line. */
  at: string;
  kind: DevelopmentKind;
  dealId: string | null;
  text: Label;
  actor: Actor;
  /** Number of records summarised by this line (e.g. 8 draft documents). */
  count: number;
  href: string | null;
  tone: DevelopmentTone;
  /** How many activity-log rows support this line. */
  logRows: number;
};

type FieldChange = { prev: string | null; next: string | null };
type Group = { type: string; id: string; dealId: string | null; at: string; actor: Actor; created: boolean; fields: Map<string, FieldChange>; rows: number };
type Raw = Omit<Development, 'count' | 'key' | 'logRows'> & { mergeKey: string; subject?: Label; build?: (subjects: Label[]) => Label; aggregate?: boolean; rows: number };

/** Tables whose changes are never reported (bookkeeping, not commercial events). */
const SKIP_TABLES = new Set(['settings', 'commodities', 'containers', 'requiredDocuments', 'companies', 'contacts', 'fxRates', 'costs', 'workspace']);

const num = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v));

export function recentDevelopments(index: DbIndex, settings: AppSettings, today: string, opts: { since?: string } = {}): Development[] {
  const since = opts.since ?? previousWorkingDay(today, settings);
  const groups = new Map<string, Group>();
  for (const row of index.db.activityLog) {
    const day = row.timestamp.slice(0, 10);
    if (day < since || !row.entity_id || SKIP_TABLES.has(row.entity_type)) continue;
    const k = `${row.entity_type}|${row.entity_id}|${row.timestamp.slice(0, 16)}`;
    let g = groups.get(k);
    if (!g) {
      g = { type: row.entity_type, id: row.entity_id, dealId: row.deal_id, at: row.timestamp, actor: row.actor, created: false, fields: new Map(), rows: 0 };
      groups.set(k, g);
    }
    g.rows++;
    if (row.timestamp < g.at) g.at = row.timestamp;
    if (row.action === 'created') g.created = true;
    else if (row.field) g.fields.set(row.field, { prev: row.previous_value, next: row.new_value });
  }

  const raws: Raw[] = [];
  for (const g of groups.values()) raws.push(...describeGroup(g, index, settings, since));

  // Merge lines that describe the same thing (one per subject) or the same batch of documents.
  const merged = new Map<string, Raw[]>();
  for (const r of raws) merged.set(r.mergeKey, [...(merged.get(r.mergeKey) ?? []), r]);
  const out: Development[] = [];
  for (const [key, list] of merged) {
    const first = [...list].sort((a, b) => a.at.localeCompare(b.at))[0];
    const subjects = list.map((r) => r.subject).filter((s): s is Label => !!s);
    const text = first.build && subjects.length ? first.build(subjects) : first.text;
    out.push({ key, at: first.at, kind: first.kind, dealId: first.dealId, text, actor: first.actor, count: first.aggregate ? list.length : 1, href: first.href, tone: first.tone, logRows: list.reduce((s, r) => s + r.rows, 0) });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
}

function describeGroup(g: Group, index: DbIndex, settings: AppSettings, since: string): Raw[] {
  const base = { at: g.at, actor: g.actor, rows: g.rows };
  const dealHref = (id: string | null, tab?: string) => (id ? routes.deal(id, tab) : null);
  const f = (name: string) => g.fields.get(name);
  const cp = (id: string | null | undefined) => companyName(index, id);

  switch (g.type) {
    case 'deals': {
      const d = index.deals.get(g.id);
      if (!d) return [];
      const out: Raw[] = [];
      if (g.created) {
        const who = [cp(d.supplier_id), cp(d.customer_id)].filter(Boolean).join(' → ');
        out.push({ ...base, kind: 'deal_created', dealId: d.deal_id, mergeKey: `deal_created|${d.deal_id}`, href: dealHref(d.deal_id), tone: 'info', text: both((lg) => `${lg === 'fr' ? 'Nouvelle affaire' : 'New deal'} ${d.deal_reference}${d.product_description ? ` — ${d.product_description}` : ''}${who ? ` (${who})` : ''}`) });
        return out;
      }
      const cs = f('commercial_status');
      if (cs?.next && cs.next in CommercialStatus.labels) {
        const lab = CommercialStatus.labels[cs.next as keyof typeof CommercialStatus.labels];
        out.push({ ...base, kind: 'deal_updated', dealId: d.deal_id, mergeKey: `deal_status|${d.deal_id}|${cs.next}`, href: dealHref(d.deal_id), tone: cs.next === 'cancelled' || cs.next === 'disputed' ? 'alert' : 'info', text: L(`Commercial status: ${lab.en}`, `Statut commercial : ${lab.fr}`) });
      }
      if (f('archived')?.next === 'true') out.push({ ...base, kind: 'deal_updated', dealId: d.deal_id, mergeKey: `deal_archived|${d.deal_id}`, href: dealHref(d.deal_id), tone: 'neutral', text: L('Deal archived', 'Affaire archivée') });
      const so = f('stage_override');
      if (so && 'stage_override' in d) {
        const lab = so.next && so.next in ExecutionStage.labels ? ExecutionStage.labels[so.next as keyof typeof ExecutionStage.labels] : null;
        out.push({ ...base, kind: 'deal_updated', dealId: d.deal_id, mergeKey: `deal_override|${d.deal_id}|${so.next}`, href: dealHref(d.deal_id), tone: 'wait', text: lab ? L(`Stage set by hand: ${lab.en}`, `Étape fixée manuellement : ${lab.fr}`) : L('Manual stage removed', 'Étape manuelle retirée') });
      }
      return out;
    }

    case 'contracts': {
      const c = index.contracts.get(g.id);
      if (!c) return [];
      const cref = c.contract_reference ?? (c.contract_direction === 'purchase' ? 'purchase contract' : 'sales contract');
      const href = dealHref(c.deal_id, 'contracts');
      const signed: Raw = { ...base, kind: 'contract_signed', dealId: c.deal_id, mergeKey: `contract_signed|${c.contract_id}`, href, tone: 'ok', text: L(`Contract ${cref} signed`, `Contrat ${cref} signé`) };
      if (g.created) {
        if (c.contract_status === 'signed' && c.signed_date && c.signed_date >= since) return [signed];
        const lab = ContractStatus.labels[c.contract_status];
        const dirFr = c.contract_direction === 'purchase' ? "d'achat" : 'de vente';
        return [{ ...base, kind: 'contract_added', dealId: c.deal_id, mergeKey: `contract_added|${c.contract_id}`, href, tone: 'info', text: L(`New ${c.contract_direction} contract ${cref}: ${lab.en.toLowerCase()}`, `Nouveau contrat ${dirFr} ${cref} : ${lab.fr.toLowerCase()}`) }];
      }
      const st = f('contract_status');
      if (st?.next === 'signed') return [signed];
      if (st?.next && st.next in ContractStatus.labels) {
        const lab = ContractStatus.labels[st.next as keyof typeof ContractStatus.labels];
        return [{ ...base, kind: 'contract_updated', dealId: c.deal_id, mergeKey: `contract_status|${c.contract_id}|${st.next}`, href, tone: st.next === 'cancelled' ? 'alert' : 'info', text: L(`Contract ${cref}: ${lab.en.toLowerCase()}`, `Contrat ${cref} : ${lab.fr.toLowerCase()}`) }];
      }
      const out: Raw[] = [];
      if (f('internal_signature_status')?.next === 'signed') out.push({ ...base, kind: 'contract_updated', dealId: c.deal_id, mergeKey: `contract_int|${c.contract_id}`, href, tone: 'ok', text: L(`Contract ${cref} signed on our side`, `Contrat ${cref} signé de notre côté`) });
      if (f('counterparty_signature_status')?.next === 'signed') out.push({ ...base, kind: 'contract_updated', dealId: c.deal_id, mergeKey: `contract_cp|${c.contract_id}`, href, tone: 'ok', text: L(`Contract ${cref} signed by ${cp(contractCounterparty(c)) || 'the counterparty'}`, `Contrat ${cref} signé par ${cp(contractCounterparty(c)) || 'la contrepartie'}`) });
      return out;
    }

    case 'bookings': {
      const b = index.bookings.get(g.id);
      if (!b) return [];
      const bref = b.booking_reference ?? '';
      const href = dealHref(b.deal_id, 'booking');
      const confirmed: Raw = { ...base, kind: 'booking_confirmed', dealId: b.deal_id, mergeKey: `booking_confirmed|${b.booking_id}`, href, tone: 'ok', text: both((lg) => `${lg === 'fr' ? 'Réservation' : 'Booking'}${bref ? ` ${bref}` : ''} ${lg === 'fr' ? 'confirmée' : 'confirmed'}${b.vessel_name ? ` — ${b.vessel_name}${b.voyage_number ? ` / ${b.voyage_number}` : ''}` : ''}${b.cargo_cutoff_date ? (lg === 'fr' ? `, clôture marchandise ${fd(b.cargo_cutoff_date, lg)}` : `, cargo cut-off ${fd(b.cargo_cutoff_date, lg)}`) : ''}`) };
      const isConfirmed = (s: string | null | undefined) => s === 'confirmed' || s === 'received';
      if (g.created) {
        if (isConfirmed(b.booking_status) && b.confirmation_date && b.confirmation_date >= since) return [confirmed];
        const fwd = cp(b.freight_forwarder_id);
        return [{ ...base, kind: 'booking_requested', dealId: b.deal_id, mergeKey: `booking_added|${b.booking_id}`, href, tone: 'info', text: both((lg) => (lg === 'fr' ? `Réservation ${BookingStatus.labels[b.booking_status].fr.toLowerCase()}${fwd ? ` (${fwd})` : ''}` : `Booking ${BookingStatus.labels[b.booking_status].en.toLowerCase()}${fwd ? ` (${fwd})` : ''}`)) }];
      }
      const st = f('booking_status');
      if (isConfirmed(st?.next)) return [confirmed];
      if (st?.next && st.next in BookingStatus.labels) {
        const lab = BookingStatus.labels[st.next as keyof typeof BookingStatus.labels];
        return [{ ...base, kind: 'booking_updated', dealId: b.deal_id, mergeKey: `booking_status|${b.booking_id}|${st.next}`, href, tone: st.next === 'cancelled' ? 'alert' : 'info', text: L(`Booking${bref ? ` ${bref}` : ''}: ${lab.en.toLowerCase()}`, `Réservation${bref ? ` ${bref}` : ''} : ${lab.fr.toLowerCase()}`) }];
      }
      const cut = f('cargo_cutoff_date');
      const etd = f('estimated_departure');
      if (cut?.next || etd?.next) {
        return [
          {
            ...base,
            kind: 'booking_updated',
            dealId: b.deal_id,
            mergeKey: `booking_dates|${b.booking_id}|${cut?.next}|${etd?.next}`,
            href,
            tone: 'wait',
            text: both((lg) => {
              const bits = [cut?.next ? (lg === 'fr' ? `clôture marchandise ${fd(cut.next, lg)}` : `cargo cut-off ${fd(cut.next, lg)}`) : null, etd?.next ? `ETD ${fd(etd.next, lg)}` : null].filter(Boolean).join(', ');
              return lg === 'fr' ? `Réservation${bref ? ` ${bref}` : ''} : dates mises à jour (${bits})` : `Booking${bref ? ` ${bref}` : ''}: dates updated (${bits})`;
            }),
          },
        ];
      }
      return [];
    }

    case 'shipments': {
      const s = index.shipments.get(g.id);
      if (!s) return [];
      const sref = s.shipment_reference ?? index.deals.get(s.deal_id ?? '')?.deal_reference ?? '';
      const href = dealHref(s.deal_id, 'shipments');
      if (g.created) return [{ ...base, kind: 'shipment_added', dealId: s.deal_id, mergeKey: `shipment_added|${s.shipment_id}`, href, tone: 'info', text: both((lg) => (lg === 'fr' ? `Expédition ${sref} planifiée${s.expected_loading_date ? `, chargement prévu le ${fd(s.expected_loading_date, lg)}` : ''}` : `Shipment ${sref} planned${s.expected_loading_date ? `, loading expected ${fd(s.expected_loading_date, lg)}` : ''}`)) }];
      const out: Raw[] = [];
      const st = f('shipment_status')?.next ?? null;
      if (f('actual_arrival')?.next || st === 'arrived' || st === 'delivered') out.push(shipmentRaw('shipment_arrived', s.shipment_id, s.deal_id, sref, href, base, s.vessel_name));
      else if (f('actual_departure')?.next || st === 'departed' || st === 'in_transit') out.push(shipmentRaw('shipment_departed', s.shipment_id, s.deal_id, sref, href, base, s.vessel_name));
      else if (f('actual_loading_date')?.next || st === 'container_loaded') out.push(shipmentRaw('shipment_loaded', s.shipment_id, s.deal_id, sref, href, base, s.vessel_name));
      else if (st && st in ShipmentStatus.labels) {
        const lab = ShipmentStatus.labels[st as keyof typeof ShipmentStatus.labels];
        out.push({ ...base, kind: 'shipment_updated', dealId: s.deal_id, mergeKey: `shipment_status|${s.shipment_id}|${st}`, href, tone: 'info', text: L(`${sref}: ${lab.en.toLowerCase()}`, `${sref} : ${lab.fr.toLowerCase()}`) });
      }
      const eta = f('estimated_arrival');
      if (eta?.next && eta.next !== eta.prev && !s.actual_arrival) {
        out.push({ ...base, kind: 'eta_changed', dealId: s.deal_id, mergeKey: `eta|${s.shipment_id}|${eta.next}`, href: routes.tracking(s.shipment_id), tone: 'wait', text: both((lg) => (eta.prev ? (lg === 'fr' ? `${sref} : ETA décalée du ${fd(eta.prev, lg)} au ${fd(eta.next, lg)}` : `${sref}: ETA moved from ${fd(eta.prev, lg)} to ${fd(eta.next, lg)}`) : lg === 'fr' ? `${sref} : ETA ${fd(eta.next, lg)}` : `${sref}: ETA ${fd(eta.next, lg)}`)) });
      }
      return out;
    }

    case 'trackingEvents': {
      if (!g.created) return [];
      const e = index.db.trackingEvents.find((x) => x.event_id === g.id);
      if (!e || !e.shipment_id) return [];
      const s = index.shipments.get(e.shipment_id);
      const sref = s?.shipment_reference ?? '';
      const href = dealHref(e.deal_id, 'shipments');
      switch (e.event_type) {
        case 'departure':
          return [shipmentRaw('shipment_departed', e.shipment_id, e.deal_id, sref, href, base, s?.vessel_name ?? null)];
        case 'arrival':
        case 'discharge':
          return [shipmentRaw('shipment_arrived', e.shipment_id, e.deal_id, sref, href, base, s?.vessel_name ?? null)];
        case 'eta_update':
          if (!e.value) return [];
          return [{ ...base, kind: 'eta_changed', dealId: e.deal_id, mergeKey: `eta|${e.shipment_id}|${e.value.slice(0, 10)}`, href: routes.tracking(e.shipment_id), tone: 'wait', text: both((lg) => (lg === 'fr' ? `${sref} : nouvelle ETA ${fd(e.value, lg)}` : `${sref}: new ETA ${fd(e.value, lg)}`)) }];
        case 'etd_update':
          if (!e.value) return [];
          return [{ ...base, kind: 'shipment_updated', dealId: e.deal_id, mergeKey: `etd|${e.shipment_id}|${e.value.slice(0, 10)}`, href, tone: 'wait', text: both((lg) => (lg === 'fr' ? `${sref} : nouvelle ETD ${fd(e.value, lg)}` : `${sref}: new ETD ${fd(e.value, lg)}`)) }];
        case 'transhipment':
          return [{ ...base, kind: 'shipment_updated', dealId: e.deal_id, mergeKey: `tranship|${e.shipment_id}|${e.event_date.slice(0, 10)}`, href, tone: 'info', text: L(`${sref}: transhipment${e.location ? ` at ${e.location}` : ''}`, `${sref} : transbordement${e.location ? ` à ${e.location}` : ''}`) }];
        default:
          return [];
      }
    }

    case 'documents': {
      const d = index.documents.get(g.id);
      if (!d || !d.deal_id) return []; // unclassified documents are reported through their review
      const s = d.shipment_id ? index.shipments.get(d.shipment_id) : undefined;
      const sref = s?.shipment_reference ?? index.deals.get(d.deal_id)?.deal_reference ?? '';
      const href = dealHref(d.deal_id, 'documents');
      const subject = L(label(DocumentTypeVocab, d.document_type, 'en').toLowerCase(), label(DocumentTypeVocab, d.document_type, 'fr').toLowerCase());
      const scope = `${d.deal_id}|${d.shipment_id ?? ''}|${g.at.slice(0, 10)}`;
      const plural = (subjects: Label[], lg: Lang) => subjects.map((x) => x[lg]).join(', ');
      if (g.created) {
        const draft = d.document_stage === 'draft';
        const final = d.document_stage === 'final' || d.document_stage === 'signed';
        const kind: DevelopmentKind = draft ? 'draft_received' : final ? 'final_received' : 'document_received';
        return [
          {
            ...base,
            kind,
            dealId: d.deal_id,
            mergeKey: `${kind}|${scope}`,
            href,
            tone: 'ok',
            subject,
            aggregate: true,
            text: subject,
            build: (subjects) =>
              both((lg) => {
                const n = subjects.length;
                if (lg === 'fr') {
                  const what = draft ? (n > 1 ? `${n} documents provisoires reçus` : 'Document provisoire reçu') : final ? (n > 1 ? `${n} documents définitifs reçus` : 'Document définitif reçu') : n > 1 ? `${n} documents reçus` : 'Document reçu';
                  return `${what} pour ${sref} : ${plural(subjects, lg)}`;
                }
                const what = draft ? (n > 1 ? `${n} draft documents received` : 'Draft document received') : final ? (n > 1 ? `${n} final documents received` : 'Final document received') : n > 1 ? `${n} documents received` : 'Document received';
                return `${what} for ${sref}: ${plural(subjects, lg)}`;
              }),
          },
        ];
      }
      const st = f('document_status')?.next ?? null;
      const status =
        st && ['sent_to_customer', 'approved', 'corrections_requested', 'sent_to_bank', 'received_by_bank', 'released'].includes(st)
          ? st
          : f('corrections_requested_date')?.next
            ? 'corrections_requested'
            : f('customer_approval_date')?.next
              ? 'approved'
              : f('sent_to_customer_date')?.next
                ? 'sent_to_customer'
                : f('original_document_released_date')?.next
                  ? 'released'
                  : f('bank_receipt_date')?.next
                    ? 'received_by_bank'
                    : f('sent_to_bank_date')?.next
                      ? 'sent_to_bank'
                      : null;
      if (!status) return [];
      const words: Record<string, [string, string, DevelopmentTone]> = {
        sent_to_customer: ['Sent to the customer for approval', 'Envoyé(s) au client pour approbation', 'info'],
        approved: ['Approved by the customer', 'Approuvé(s) par le client', 'ok'],
        corrections_requested: ['Customer asked for corrections', 'Corrections demandées par le client', 'alert'],
        sent_to_bank: ['Sent to the bank', 'Envoyé(s) à la banque', 'info'],
        received_by_bank: ['Received by the bank', 'Reçu(s) par la banque', 'ok'],
        released: ['Originals released', 'Originaux libérés', 'ok'],
      };
      const [en, fr, tone] = words[status];
      return [
        {
          ...base,
          kind: 'document_updated',
          dealId: d.deal_id,
          mergeKey: `doc_${status}|${scope}`,
          href,
          tone,
          subject,
          aggregate: true,
          text: subject,
          build: (subjects) => both((lg) => `${lg === 'fr' ? fr : en} (${sref})${lg === 'fr' ? ' :' : ':'} ${plural(subjects, lg)}${status === 'corrections_requested' && d.correction_details ? ` — ${d.correction_details}` : ''}`),
        },
      ];
    }

    case 'payments': {
      const p = index.payments.get(g.id);
      if (!p) return [];
      const href = dealHref(p.deal_id, 'payments');
      const who = cp(p.counterparty_id);
      const incoming = p.payment_direction === 'incoming';
      const recorded = (amount: number | null): Raw => ({
        ...base,
        kind: 'payment_recorded',
        dealId: p.deal_id,
        mergeKey: `payment_recorded|${p.payment_id}|${g.at.slice(0, 16)}`,
        href,
        tone: 'ok',
        text: both((lg) => {
          const money = fmtMoney(amount, p.currency, lg);
          if (lg === 'fr') return incoming ? `Paiement reçu : ${money}${who ? ` de ${who}` : ''}` : `Paiement effectué : ${money}${who ? ` à ${who}` : ''}`;
          return incoming ? `Payment received: ${money}${who ? ` from ${who}` : ''}` : `Payment made: ${money}${who ? ` to ${who}` : ''}`;
        }),
      });
      if (g.created) {
        if (p.amount_paid && p.payment_date && p.payment_date >= since) return [recorded(p.amount_paid)];
        return [
          {
            ...base,
            kind: 'payment_added',
            dealId: p.deal_id,
            mergeKey: `payment_added|${p.payment_id}`,
            href,
            tone: 'info',
            text: both((lg) => {
              const money = p.amount_due !== null ? fmtMoney(p.amount_due, p.currency, lg) : lg === 'fr' ? 'montant à confirmer' : 'amount to be confirmed';
              if (lg === 'fr') return `Paiement prévu : ${money} ${incoming ? 'de' : 'à'} ${who || 'la contrepartie'}${p.due_date ? `, échéance le ${fd(p.due_date, lg)}` : ''}`;
              return `Payment expected: ${money} ${incoming ? 'from' : 'to'} ${who || 'the counterparty'}${p.due_date ? `, due ${fd(p.due_date, lg)}` : ''}`;
            }),
          },
        ];
      }
      const paid = f('amount_paid');
      const st = f('payment_status');
      if (paid || st?.next === 'paid' || st?.next === 'partially_paid') {
        const delta = paid ? (num(paid.next) ?? 0) - (num(paid.prev) ?? 0) : null;
        return [recorded(delta !== null && delta > 0 ? delta : p.amount_paid)];
      }
      const due = f('due_date');
      if (due?.next) return [{ ...base, kind: 'payment_updated', dealId: p.deal_id, mergeKey: `payment_due|${p.payment_id}|${due.next}`, href, tone: 'wait', text: both((lg) => (lg === 'fr' ? `Échéance de paiement${who ? ` (${who})` : ''} fixée au ${fd(due.next, lg)}` : `Payment due date${who ? ` (${who})` : ''} set to ${fd(due.next, lg)}`)) }];
      return [];
    }

    case 'extractionReviews': {
      const r = index.db.extractionReviews.find((x) => x.extraction_id === g.id);
      if (!r) return [];
      const doc = r.document_id ? index.documents.get(r.document_id) : undefined;
      const name = doc?.original_filename ?? doc?.document_reference ?? label(DocumentTypeVocab, r.document_type, 'en');
      if (g.created) {
        if (r.review_status !== 'pending' || r.archived) return [];
        return [{ ...base, kind: 'review_pending', dealId: null, mergeKey: `review_pending|${r.extraction_id}`, href: routes.review(r.extraction_id), tone: 'wait', text: L(`Document awaiting classification: ${name}`, `Document à classer : ${name}`) }];
      }
      const st = f('review_status')?.next;
      if (st === 'approved' || st === 'partially_approved') return [{ ...base, kind: 'review_done', dealId: doc?.deal_id ?? r.proposed_deal_id, mergeKey: `review_done|${r.extraction_id}`, href: routes.review(r.extraction_id), tone: 'ok', text: L(`Document reviewed and applied: ${name}`, `Document vérifié et appliqué : ${name}`) }];
      if (st === 'rejected' || st === 'unrelated') return [{ ...base, kind: 'review_done', dealId: null, mergeKey: `review_done|${r.extraction_id}`, href: routes.review(r.extraction_id), tone: 'neutral', text: L(`Document set aside: ${name}`, `Document écarté : ${name}`) }];
      return [];
    }

    case 'tasks': {
      const t = index.db.tasks.find((x) => x.task_id === g.id);
      const st = f('status')?.next;
      if (!t || !st) return [];
      const reason = f('closed_reason')?.next ?? t.closed_reason;
      const desc = taskText(t, index, settings);
      if (st === 'done' && (reason === 'resolved_by_event' || g.actor === 'system')) {
        return [{ ...base, kind: 'task_auto_closed', dealId: t.deal_id, mergeKey: `task_closed|${t.task_id}`, href: routes.tasks('done'), tone: 'ok', text: L(`Closed automatically (the condition no longer applies): ${desc.en}`, `Clôturée automatiquement (la condition ne s'applique plus) : ${desc.fr}`) }];
      }
      if (st === 'done') return [{ ...base, kind: 'task_done', dealId: t.deal_id, mergeKey: `task_done|${t.task_id}`, href: routes.tasks('done'), tone: 'ok', text: L(`Done: ${desc.en}`, `Fait : ${desc.fr}`) }];
      if (st === 'cancelled') return [{ ...base, kind: 'task_cancelled', dealId: t.deal_id, mergeKey: `task_cancelled|${t.task_id}`, href: routes.tasks('done'), tone: 'neutral', text: L(`Cancelled: ${desc.en}${t.notes ? ` (${t.notes})` : ''}`, `Annulée : ${desc.fr}${t.notes ? ` (${t.notes})` : ''}`) }];
      return [];
    }

    case 'communications': {
      if (!g.created) return [];
      const c = index.db.communications.find((x) => x.communication_id === g.id);
      if (!c || c.archived) return [];
      const who = cp(c.company_id);
      const ch = CommunicationChannel.labels[c.channel];
      const what = c.short_summary ?? c.subject ?? '';
      const dirEn = c.communication_direction === 'incoming' ? 'received' : c.communication_direction === 'outgoing' ? 'sent' : '';
      const dirFr = c.communication_direction === 'incoming' ? 'reçu' : c.communication_direction === 'outgoing' ? 'envoyé' : '';
      return [{ ...base, kind: 'communication', dealId: c.deal_id, mergeKey: `comm|${c.communication_id}`, href: c.deal_id ? routes.deal(c.deal_id, 'communications') : c.company_id ? routes.company(c.company_id) : null, tone: 'neutral', text: L(`${ch.en}${dirEn ? ` ${dirEn}` : ''}${who ? ` — ${who}` : ''}${what ? `: ${what}` : ''}`, `${ch.fr}${dirFr ? ` ${dirFr}` : ''}${who ? ` — ${who}` : ''}${what ? ` : ${what}` : ''}`) }];
    }
  }
  return [];
}

function shipmentRaw(kind: 'shipment_arrived' | 'shipment_departed' | 'shipment_loaded', shipmentId: string, dealId: string | null, sref: string, href: string | null, base: { at: string; actor: Actor; rows: number }, vessel: string | null): Raw {
  const text =
    kind === 'shipment_arrived'
      ? L(`${sref}: arrival confirmed`, `${sref} : arrivée confirmée`)
      : kind === 'shipment_departed'
        ? L(`${sref}: vessel${vessel ? ` ${vessel}` : ''} departed`, `${sref} : navire${vessel ? ` ${vessel}` : ''} parti`)
        : L(`${sref}: goods loaded`, `${sref} : marchandise chargée`);
  return { ...base, kind, dealId, mergeKey: `${kind}|${shipmentId}`, href, tone: kind === 'shipment_loaded' ? 'info' : 'ok', text };
}

export type DealDevelopments = { dealId: string | null; dealReference: string | null; items: Development[] };

/** Groups developments per deal (most recent deal first); items without a deal come last. */
export function groupByDeal(devs: Development[], index: DbIndex): DealDevelopments[] {
  const m = new Map<string | null, Development[]>();
  for (const d of devs) m.set(d.dealId, [...(m.get(d.dealId) ?? []), d]);
  return [...m.entries()]
    .map(([dealId, items]) => ({ dealId, dealReference: dealId ? (index.deals.get(dealId)?.deal_reference ?? null) : null, items }))
    .sort((a, b) => (a.dealId === null ? 1 : b.dealId === null ? -1 : b.items[0].at.localeCompare(a.items[0].at)));
}

/** Headline counts used by the daily briefing. */
export const DEVELOPMENT_COUNTS: { kind: DevelopmentKind; label: (n: number) => Label }[] = [
  { kind: 'deal_created', label: (n) => L(`${n} deal${n > 1 ? 's' : ''} created`, `${n} affaire${n > 1 ? 's' : ''} créée${n > 1 ? 's' : ''}`) },
  { kind: 'contract_signed', label: (n) => L(`${n} contract${n > 1 ? 's' : ''} signed`, `${n} contrat${n > 1 ? 's' : ''} signé${n > 1 ? 's' : ''}`) },
  { kind: 'booking_confirmed', label: (n) => L(`${n} booking${n > 1 ? 's' : ''} confirmed`, `${n} réservation${n > 1 ? 's' : ''} confirmée${n > 1 ? 's' : ''}`) },
  { kind: 'draft_received', label: (n) => L(`${n} draft document${n > 1 ? 's' : ''} received`, `${n} document${n > 1 ? 's' : ''} provisoire${n > 1 ? 's' : ''} reçu${n > 1 ? 's' : ''}`) },
  { kind: 'payment_recorded', label: (n) => L(`${n} payment${n > 1 ? 's' : ''} recorded`, `${n} paiement${n > 1 ? 's' : ''} enregistré${n > 1 ? 's' : ''}`) },
  { kind: 'review_pending', label: (n) => L(`${n} document${n > 1 ? 's' : ''} awaiting classification`, `${n} document${n > 1 ? 's' : ''} à classer`) },
];

export function countByKind(devs: Development[]): Map<DevelopmentKind, number> {
  const m = new Map<DevelopmentKind, number>();
  for (const d of devs) m.set(d.kind, (m.get(d.kind) ?? 0) + d.count);
  return m;
}
