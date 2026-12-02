/**
 * Workflow engine. Each deal has seven independent tracks (contract, booking, shipment, draft
 * documents, customer approval, final documents, payment). Each track is derived from the
 * underlying records, never typed in by hand. The overall stage is derived from the tracks;
 * a manual override is possible but must carry a reason.
 */
import { diffDays } from '../dates';
import type { ExecutionStage, Label } from '../domain/enums';
import type { Booking, Contract, Deal, Payment, Shipment, Task } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { activeItems, hasDeparted, isLoaded, shipmentChecklists, type ShipmentChecklist } from './checklist';
import { buildIndex, type DbIndex } from './dbIndex';
import { effectiveDue, isOpen, isOverdue, outstanding, RULE_TRACK, type RuleId, type TrackKey } from './reminders';

export type TrackState = 'done' | 'progress' | 'waiting' | 'attention' | 'not_started' | 'na';

export type TrackCell = {
  key: TrackKey;
  state: TrackState;
  label: Label;
  detail?: Label;
  date?: string | null;
};

export const TRACK_ORDER: TrackKey[] = ['contract', 'booking', 'shipment', 'drafts', 'approval', 'finals', 'payment'];

export const TRACK_LABELS: Record<TrackKey, Label> = {
  contract: { en: 'Contract', fr: 'Contrat' },
  booking: { en: 'Booking', fr: 'Réservation' },
  shipment: { en: 'Shipment', fr: 'Expédition' },
  drafts: { en: 'Draft docs', fr: 'Docs provisoires' },
  approval: { en: 'Approval', fr: 'Approbation' },
  finals: { en: 'Final docs', fr: 'Docs définitifs' },
  payment: { en: 'Payment', fr: 'Paiement' },
};

export type DealView = {
  deal: Deal;
  contracts: Contract[];
  bookings: Booking[];
  shipments: Shipment[];
  checklists: ShipmentChecklist[];
  openTasks: Task[];
  tracks: Record<TrackKey, TrackCell>;
  stage: ExecutionStage;
  stageIsOverride: boolean;
  nextTask: Task | null;
  completionBlockers: Label[];
  lastActivity: string | null;
  latestEta: string | null;
  overdueTasks: number;
};

const L = (en: string, fr: string): Label => ({ en, fr });

const ACTIVE_CONTRACT = (c: Contract) => !c.archived && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled';
const ACTIVE_BOOKING = (b: Booking) => !b.archived && !['cancelled', 'replaced', 'not_required'].includes(b.booking_status);
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 } as const;

export function sortTasks(tasks: Task[], today: string): Task[] {
  return [...tasks].sort((a, b) => {
    const da = effectiveDue(a) ?? '9999-12-31';
    const db = effectiveDue(b) ?? '9999-12-31';
    const oa = isOverdue(a, today) ? 0 : 1;
    const ob = isOverdue(b, today) ? 0 : 1;
    return oa - ob || da.localeCompare(db) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  });
}

/** Latest version of each contract direction. */
export function currentContracts(contracts: Contract[]): Contract[] {
  const byDir = new Map<string, Contract>();
  for (const c of contracts.filter(ACTIVE_CONTRACT)) {
    const prev = byDir.get(c.contract_direction);
    if (!prev || c.version_number > prev.version_number || (c.version_number === prev.version_number && (c.contract_date ?? '') > (prev.contract_date ?? ''))) {
      byDir.set(c.contract_direction, c);
    }
  }
  return [...byDir.values()];
}

/** Which contracts a deal needs: both sides, one, or only those present for a brokerage. */
export function neededDirections(deal: Deal, present: Contract[]): ('purchase' | 'sale')[] {
  switch (deal.deal_type) {
    case 'back_to_back':
      return ['purchase', 'sale'];
    case 'purchase':
      return ['purchase'];
    case 'sale':
      return ['sale'];
    case 'intermediary':
      return [...new Set(present.map((c) => c.contract_direction))];
  }
}

function contractTrack(deal: Deal, contracts: Contract[]): TrackCell {
  const current = currentContracts(contracts);
  const needed = neededDirections(deal, current);
  if (!needed.length) return { key: 'contract', state: 'na', label: L('Not required', 'Non requis') };
  const items = needed.map((dir) => ({ dir, c: current.find((x) => x.contract_direction === dir) ?? null }));
  const signed = items.filter((i) => i.c?.contract_status === 'signed').length;
  const total = items.length;
  const count = total > 1 ? ` ${signed}/${total}` : '';
  if (signed === total) return { key: 'contract', state: 'done', label: L(`Signed${count}`, `Signé${count}`) };
  const statuses = items.map((i) => i.c?.contract_status ?? null);
  if (statuses.some((s) => s === 'awaiting_internal_approval' || s === 'awaiting_manager_signature'))
    return { key: 'contract', state: 'waiting', label: L('Internal signature', 'Signature interne'), detail: L(`${signed}/${total} signed`, `${signed}/${total} signé(s)`) };
  if (statuses.some((s) => s === 'sent_to_counterparty' || s === 'awaiting_counterparty_signature'))
    return { key: 'contract', state: 'waiting', label: L('Awaiting signature', 'Signature attendue'), detail: L(`${signed}/${total} signed`, `${signed}/${total} signé(s)`) };
  if (statuses.some((s) => s === 'amendment_pending')) return { key: 'contract', state: 'waiting', label: L('Amendment pending', 'Avenant en attente') };
  if (statuses.some((s) => s === 'received')) return { key: 'contract', state: 'progress', label: L('Received, to sign', 'Reçu, à signer') };
  if (statuses.some((s) => s === 'being_prepared' || s === 'required')) return { key: 'contract', state: 'progress', label: L('Being prepared', 'En préparation') };
  if (deal.commercial_status === 'agreement_reached') return { key: 'contract', state: 'not_started', label: L('To prepare', 'À préparer') };
  return { key: 'contract', state: 'not_started', label: L('Not started', 'Non commencé') };
}

function bookingTrack(deal: Deal, bookings: Booking[], shipments: Shipment[], today: string, settings: AppSettings): TrackCell {
  if (!deal.booking_required) return { key: 'booking', state: 'na', label: L('Not required', 'Non requise') };
  const active = bookings.filter(ACTIVE_BOOKING);
  const confirmed = active.filter((b) => ['confirmed', 'received', 'amended'].includes(b.booking_status));
  const needing = shipments.length || 1;
  const cutoff = confirmed.find((b) => {
    const s = shipments.find((x) => x.shipment_id === b.shipment_id);
    if (s && isLoaded(s)) return false;
    const d = b.cargo_cutoff_date;
    return d && diffDays(today, d) >= 0 && diffDays(today, d) <= settings.reminders.cutoff_alert_days;
  });
  if (cutoff) return { key: 'booking', state: 'attention', label: L(`Cut-off ${cutoff.cargo_cutoff_date}`, `Clôture ${cutoff.cargo_cutoff_date}`), date: cutoff.cargo_cutoff_date };
  if (!active.length) return { key: 'booking', state: 'not_started', label: L('To request', 'À demander') };
  const pending = active.filter((b) => !confirmed.includes(b));
  if (confirmed.length >= needing && !pending.length) return { key: 'booking', state: 'done', label: needing > 1 ? L(`Confirmed ${confirmed.length}/${needing}`, `Confirmées ${confirmed.length}/${needing}`) : L('Confirmed', 'Confirmée') };
  if (pending.length) return { key: 'booking', state: 'waiting', label: L('Awaiting forwarder', 'Attente transitaire'), detail: L(`${confirmed.length}/${needing} confirmed`, `${confirmed.length}/${needing} confirmée(s)`) };
  return { key: 'booking', state: 'progress', label: L(`Confirmed ${confirmed.length}/${needing}`, `Confirmées ${confirmed.length}/${needing}`) };
}

export function latestEtaOf(s: Shipment): string | null {
  return s.actual_arrival ?? s.estimated_arrival ?? null;
}

export function etaSlipDays(s: Shipment): number | null {
  if (!s.original_eta || !s.estimated_arrival || s.actual_arrival) return null;
  return diffDays(s.original_eta, s.estimated_arrival);
}

function shipmentTrack(deal: Deal, shipments: Shipment[], today: string, settings: AppSettings): TrackCell {
  if (!shipments.length && !deal.booking_required) return { key: 'shipment', state: 'na', label: L('Not planned', 'Non planifiée') };
  if (!shipments.length) return { key: 'shipment', state: 'not_started', label: L('Not planned', 'Non planifiée') };
  const arrived = shipments.filter((s) => ['arrived', 'delivered'].includes(s.shipment_status) || s.actual_arrival);
  const sailing = shipments.filter((s) => hasDeparted(s) && !arrived.includes(s));
  const loaded = shipments.filter((s) => isLoaded(s) && !hasDeparted(s));
  const preparing = shipments.filter((s) => !isLoaded(s));
  const lateLoading = preparing.find((s) => s.expected_loading_date && s.expected_loading_date < today);
  if (lateLoading) return { key: 'shipment', state: 'attention', label: L('Loading overdue', 'Chargement en retard'), date: lateLoading.expected_loading_date };
  if (arrived.length === shipments.length) return { key: 'shipment', state: 'done', label: L('Arrived', 'Arrivée'), date: latestEtaOf(arrived[0]) };
  const parts: Label[] = [];
  if (shipments.length > 1) {
    const p = (n: number, en: string, fr: string) => (n ? parts.push(L(`${n} ${en}`, `${n} ${fr}`)) : 0);
    p(arrived.length, 'arrived', 'arrivé(s)');
    p(sailing.length, 'at sea', 'en mer');
    p(loaded.length, 'loaded', 'chargé(s)');
    p(preparing.length, 'preparing', 'en préparation');
  }
  const multiDetail = parts.length ? L(parts.map((x) => x.en).join(' · '), parts.map((x) => x.fr).join(' · ')) : undefined;
  if (sailing.length) {
    const eta = sailing.map(latestEtaOf).filter(Boolean).sort()[0] ?? null;
    const slip = Math.max(0, ...sailing.map((s) => etaSlipDays(s) ?? 0));
    if (slip >= settings.tracking.eta_slip_alert_days)
      return { key: 'shipment', state: 'waiting', label: L(`Delayed +${slip} d`, `Retard +${slip} j`), detail: multiDetail ?? L(`ETA ${eta}`, `ETA ${eta}`), date: eta };
    return { key: 'shipment', state: 'progress', label: L('In transit', 'En mer'), detail: multiDetail ?? (eta ? L(`ETA ${eta}`, `ETA ${eta}`) : undefined), date: eta };
  }
  if (loaded.length) return { key: 'shipment', state: 'progress', label: L('Loaded', 'Chargé'), detail: multiDetail };
  const next = preparing.map((s) => s.expected_loading_date).filter(Boolean).sort()[0] ?? null;
  return { key: 'shipment', state: 'progress', label: L('Preparing', 'En préparation'), detail: multiDetail ?? (next ? L(`Loading ${next}`, `Chargement ${next}`) : undefined), date: next };
}

function draftsTrack(checklists: ShipmentChecklist[]): TrackCell {
  const all = checklists.flatMap(activeItems);
  if (!all.length) return { key: 'drafts', state: 'na', label: L('No checklist', 'Pas de liste') };
  const due = checklists.filter((c) => c.due);
  if (!due.length) return { key: 'drafts', state: 'not_started', label: L('After loading', 'Après chargement') };
  const items = due.flatMap(activeItems);
  const have = items.filter((i) => i.latestDraft || i.latestFinal).length;
  const notDue = checklists.length - due.length;
  if (have === items.length) {
    if (notDue) return { key: 'drafts', state: 'progress', label: L(`${have}/${items.length} received`, `${have}/${items.length} reçus`), detail: L(`${notDue} lot(s) not yet loaded`, `${notDue} lot(s) pas encore chargé(s)`) };
    return { key: 'drafts', state: 'done', label: L(`${have}/${items.length} received`, `${have}/${items.length} reçus`) };
  }
  return { key: 'drafts', state: have ? 'waiting' : 'not_started', label: L(`${have}/${items.length} received`, `${have}/${items.length} reçus`) };
}

function approvalTrack(deal: Deal, checklists: ShipmentChecklist[]): TrackCell {
  if (!deal.customer_id || deal.deal_type === 'purchase' || deal.deal_type === 'intermediary') return { key: 'approval', state: 'na', label: L('Not applicable', 'Sans objet') };
  const items = checklists.filter((c) => c.due).flatMap(activeItems);
  if (!items.length) return { key: 'approval', state: checklists.length ? 'not_started' : 'na', label: checklists.length ? L('Not started', 'Non commencée') : L('No checklist', 'Pas de liste') };
  const corrections = items.filter((i) => i.status === 'corrections_requested');
  if (corrections.length) return { key: 'approval', state: 'attention', label: L('Corrections requested', 'Corrections demandées'), detail: L(`${corrections.length} document(s)`, `${corrections.length} document(s)`) };
  const approved = items.filter((i) => i.status === 'approved' || i.latestFinal).length;
  const notDue = checklists.filter((c) => !c.due).length;
  if (approved === items.length) {
    return notDue
      ? { key: 'approval', state: 'progress', label: L('Approved', 'Approuvés'), detail: L(`${notDue} lot(s) to come`, `${notDue} lot(s) à venir`) }
      : { key: 'approval', state: 'done', label: L('Approved', 'Approuvés') };
  }
  const sent = items.filter((i) => i.status === 'sent_to_customer').length;
  if (sent) return { key: 'approval', state: 'waiting', label: L('Awaiting customer', 'Attente client'), detail: L(`${approved}/${items.length} approved`, `${approved}/${items.length} approuvé(s)`) };
  const received = items.filter((i) => i.status === 'draft_received').length;
  if (received) return { key: 'approval', state: 'progress', label: L('To send to customer', 'À envoyer au client'), detail: L(`${received} ready`, `${received} prêt(s)`) };
  return { key: 'approval', state: 'not_started', label: L('Not started', 'Non commencée') };
}

function finalsTrack(deal: Deal, checklists: ShipmentChecklist[]): TrackCell {
  const all = checklists.flatMap(activeItems);
  if (!all.length) return { key: 'finals', state: 'na', label: L('No checklist', 'Pas de liste') };
  const due = checklists.filter((c) => c.due);
  const items = due.flatMap(activeItems);
  if (!items.length) return { key: 'finals', state: 'not_started', label: L('Not issued', 'Non émis') };
  const finals = items.filter((i) => i.latestFinal);
  const viaBank = ['cad', 'documentary_collection', 'letter_of_credit'].includes(deal.payment_method ?? '');
  if (!finals.length) return { key: 'finals', state: 'not_started', label: L('Not issued', 'Non émis') };
  if (finals.length < items.length) return { key: 'finals', state: 'waiting', label: L(`${finals.length}/${items.length} issued`, `${finals.length}/${items.length} émis`) };
  const rank = (s: string) => ['final_received', 'sent_to_bank', 'received_by_bank', 'released'].indexOf(s);
  const worst = items.map((i) => i.status).sort((a, b) => rank(a) - rank(b))[0];
  const notDue = checklists.length - due.length;
  const more = notDue ? L(`${notDue} lot(s) to come`, `${notDue} lot(s) à venir`) : undefined;
  switch (worst) {
    case 'released':
      return notDue ? { key: 'finals', state: 'progress', label: L('Released', 'Libérés'), detail: more } : { key: 'finals', state: 'done', label: L('Originals released', 'Originaux libérés') };
    case 'received_by_bank':
      return { key: 'finals', state: 'progress', label: L('At the bank', 'À la banque'), detail: more };
    case 'sent_to_bank':
      return { key: 'finals', state: 'progress', label: viaBank ? L('Sent to bank', 'Envoyés à la banque') : L('Originals sent', 'Originaux envoyés'), detail: more };
    default:
      return { key: 'finals', state: 'waiting', label: viaBank ? L('To send to bank', 'À envoyer à la banque') : L('To send', 'À envoyer'), detail: more };
  }
}

function paymentTrack(payments: Payment[], today: string): TrackCell {
  const live = payments.filter((p) => !p.archived && p.payment_status !== 'cancelled');
  if (!live.length) return { key: 'payment', state: 'not_started', label: L('None recorded', 'Aucun enregistré') };
  const open = live.filter((p) => p.payment_status !== 'paid');
  if (!open.length) return { key: 'payment', state: 'done', label: L('All paid', 'Tout payé') };
  const overdue = open.filter((p) => p.due_date && p.due_date < today);
  if (overdue.length) {
    const inc = overdue.filter((p) => p.payment_direction === 'incoming');
    return {
      key: 'payment',
      state: 'attention',
      label: inc.length ? L('Customer overdue', 'Client en retard') : L('Payment overdue', 'Paiement en retard'),
      detail: L(`${overdue.length} overdue`, `${overdue.length} en retard`),
      date: overdue.map((p) => p.due_date).sort()[0],
    };
  }
  const next = open.map((p) => p.due_date).filter(Boolean).sort()[0] ?? null;
  const paid = live.length - open.length;
  if (next && diffDays(today, next) <= 7) return { key: 'payment', state: 'waiting', label: L(`Due ${next}`, `Échéance ${next}`), detail: L(`${paid}/${live.length} paid`, `${paid}/${live.length} payé(s)`), date: next };
  return { key: 'payment', state: 'progress', label: L(`${paid}/${live.length} paid`, `${paid}/${live.length} payé(s)`), detail: next ? L(`Next ${next}`, `Prochaine ${next}`) : L('No due date set', "Pas d'échéance"), date: next };
}

const TRACK_JUDGED_ITSELF = new Set<RuleId>(['payment_due', 'cutoff_alert', 'loading_update']);

const STAGE_FOR_TRACK: Record<TrackKey, ExecutionStage> = {
  contract: 'contracts',
  booking: 'booking',
  shipment: 'shipment',
  drafts: 'draft_documents',
  approval: 'draft_documents',
  finals: 'final_documents',
  payment: 'payments',
};

/** Whether a track no longer holds back the overall stage. */
function settledForStage(cell: TrackCell): boolean {
  if (cell.state === 'done' || cell.state === 'na') return true;
  // Goods that have sailed no longer need action from the trader on the shipment track.
  if (cell.key === 'shipment' && (cell.label.en === 'In transit' || cell.label.en.startsWith('Delayed'))) return true;
  return false;
}

export function dealView(index: DbIndex, dealId: string, today: string, settings: AppSettings): DealView {
  const deal = index.deals.get(dealId)!;
  const contracts = (index.contractsByDeal.get(dealId) ?? []).filter((c) => !c.archived);
  const bookings = (index.bookingsByDeal.get(dealId) ?? []).filter((b) => !b.archived);
  const shipments = (index.shipmentsByDeal.get(dealId) ?? []).filter((s) => !s.archived).sort((a, b) => (a.shipment_reference ?? '').localeCompare(b.shipment_reference ?? ''));
  const payments = (index.paymentsByDeal.get(dealId) ?? []).filter((p) => !p.archived);
  const checklists = shipmentChecklists(index, dealId);
  const openTasks = sortTasks((index.tasksByDeal.get(dealId) ?? []).filter(isOpen), today);

  const tracks: Record<TrackKey, TrackCell> = {
    contract: contractTrack(deal, contracts),
    booking: bookingTrack(deal, bookings, shipments, today, settings),
    shipment: shipmentTrack(deal, shipments, today, settings),
    drafts: draftsTrack(checklists),
    approval: approvalTrack(deal, checklists),
    finals: finalsTrack(deal, checklists),
    payment: paymentTrack(payments, today),
  };

  // A follow-up task past its deadline turns its track red. Payments, cut-offs and loading dates
  // are judged by the tracks themselves, from the real dates, not from reminder tasks.
  for (const t of openTasks) {
    const rule = t.rule_id as RuleId | null;
    const track = rule && !TRACK_JUDGED_ITSELF.has(rule) ? RULE_TRACK[rule] : null;
    if (track && isOverdue(t, today) && tracks[track].state !== 'na') {
      tracks[track] = { ...tracks[track], state: 'attention' };
    }
  }

  const negotiating = ['initial_enquiry', 'offer_preparation', 'offer_sent', 'counteroffer_received', 'negotiation'].includes(deal.commercial_status);
  let stage: ExecutionStage;
  if (deal.commercial_status === 'cancelled') stage = 'cancelled';
  else if (deal.commercial_status === 'disputed') stage = 'disputed';
  else if (negotiating && !currentContracts(contracts).length) stage = 'negotiation';
  else {
    const first = TRACK_ORDER.find((k) => !settledForStage(tracks[k]));
    if (first) stage = STAGE_FOR_TRACK[first];
    else if (tracks.shipment.state !== 'done' && tracks.shipment.state !== 'na') stage = 'shipment';
    else stage = openTasks.length ? 'completion' : 'completed';
  }

  const completionBlockers: Label[] = [];
  for (const k of TRACK_ORDER) {
    const c = tracks[k];
    if (c.state !== 'done' && c.state !== 'na') completionBlockers.push(L(`${TRACK_LABELS[k].en}: ${c.label.en}`, `${TRACK_LABELS[k].fr} : ${c.label.fr}`));
  }
  if (openTasks.length) completionBlockers.push(L(`${openTasks.length} open task(s)`, `${openTasks.length} tâche(s) ouverte(s)`));

  const activity = index.db.activityLog.filter((l) => l.deal_id === dealId).map((l) => l.timestamp).sort();
  const sailing = shipments.filter((s) => hasDeparted(s) && !s.actual_arrival);
  const overdueTasks = openTasks.filter((t) => isOverdue(t, today)).length;

  return {
    deal,
    contracts,
    bookings,
    shipments,
    checklists,
    openTasks,
    tracks,
    stage: deal.stage_override ?? stage,
    stageIsOverride: !!deal.stage_override,
    nextTask: openTasks[0] ?? null,
    completionBlockers,
    lastActivity: activity.length ? activity[activity.length - 1].slice(0, 10) : null,
    latestEta: sailing.map(latestEtaOf).filter(Boolean).sort()[0] ?? null,
    overdueTasks,
  };
}

export function allDealViews(index: DbIndex, today: string, settings: AppSettings, opts: { includeArchived?: boolean } = {}): DealView[] {
  return index.db.deals
    .filter((d) => opts.includeArchived || !d.archived)
    .map((d) => dealView(index, d.deal_id, today, settings))
    .sort((a, b) => b.deal.deal_reference.localeCompare(a.deal.deal_reference));
}

/** Deals cannot be marked completed while anything applicable is outstanding (unless waived). */
export function canComplete(view: DealView): { ok: boolean; blockers: Label[] } {
  return { ok: view.completionBlockers.length === 0, blockers: view.completionBlockers };
}

export function paymentOutstanding(p: Payment): number {
  return outstanding(p);
}

export { buildIndex };
