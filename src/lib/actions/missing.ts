/**
 * What can be done on a line of "Ce qui manque" (engine/missing.ts):
 *  - note a chase, put the line aside until a day, or say it is no longer needed (line notes);
 *  - say the thing arrived or was done outside TradeDesk, with its date. This writes the records
 *    (contract signed, booking confirmed, documents received…), which is what closes the line: every
 *    other screen then agrees with it.
 */
import type { DocumentType, Label } from '../domain/enums';
import { blankRow } from '../domain/fields';
import type { Contract, Deal, Shipment, TradeDocument } from '../domain/schemas';
import { hasDeparted, isUsable } from '../engine/checklist';
import type { DbIndex } from '../engine/dbIndex';
import { withNote } from '../engine/lineNotes';
import type { MissingItem } from '../engine/missing';
import { outstanding } from '../engine/reminders';
import { settingsOf, type LineNote } from '../settings';
import type { NewRow, TradeStore } from '../store/store';
import { planTrackingUpdate } from '../tracking/updates';
import { draftContractsForDeal, insertRow, markContractSent, markContractSigned, recordDocumentEvents, recordPayment, saveBooking, saveShipment, updateRow, waiveRequirement } from './deals';

const SOURCE = 'missing-line';
const opts = { source: SOURCE };
const L = (en: string, fr: string): Label => ({ en, fr });

// ---------------------------------------------------------------------------- notes

/** Writes a note on a line (kept in the workspace settings, so his other devices see it). */
export function noteLine(store: TradeStore, key: string, patch: Partial<LineNote>, today: string): void {
  const notes = settingsOf(store.getDb(), today).line_notes;
  store.setSetting('line_notes', JSON.stringify(withNote(notes, key, patch)), { actor: 'user', source: SOURCE }, `${key} ${JSON.stringify(patch)}`);
}

/** He asked again. The line stays, with "relancé aujourd'hui"; the reminder interval restarts. */
export function noteChased(store: TradeStore, item: MissingItem, today: string): void {
  store.transaction((s) => {
    noteLine(s, item.key, { chased: today }, today);
    if (item.kind === 'booking_awaited' && item.entityId) updateRow(s, 'bookings', item.entityId, { last_follow_up_date: today }, opts);
    if (item.kind === 'loading' && item.entityId) updateRow(s, 'shipments', item.entityId, { supplier_last_contact_date: today }, opts);
  });
}

export function snoozeLine(store: TradeStore, item: MissingItem, until: string, today: string): void {
  noteLine(store, item.key, { until }, today);
}

export function unsnoozeLine(store: TradeStore, item: MissingItem, today: string): void {
  noteLine(store, item.key, { until: undefined }, today);
}

/**
 * "Plus nécessaire". Documents that are not needed are taken off the checklist of the lot (with the
 * reason), so no screen waits for them; anything else is noted on the line.
 */
export function dismissLine(store: TradeStore, item: MissingItem, reason: string, types: DocumentType[], today: string): void {
  if (!reason.trim()) throw new Error('A written reason is required.');
  if ((item.kind === 'drafts_missing' || item.kind === 'finals_missing') && types.length) {
    store.transaction((s) => {
      for (const r of s.getDb().requiredDocuments) {
        if (r.archived || r.deal_id !== item.dealId || !types.includes(r.document_type) || r.requirement_status === 'waived') continue;
        if (r.shipment_id && r.shipment_id !== item.shipmentId) continue;
        waiveRequirement(s, r, reason, opts);
      }
    });
    return;
  }
  noteLine(store, item.key, { off: today, why: reason.trim(), chased: undefined, until: undefined }, today);
}

// ---------------------------------------------------------------------------- arrived or done

export type ResolveField = 'date' | 'types' | 'amount' | 'reference' | 'forwarder' | 'details';

export type ResolveOption = {
  id: string;
  /** In the "…" menu. */
  menu: Label;
  title: Label;
  dateLabel: Label;
  fields: ResolveField[];
  /** Documents to tick (all ticked when the line is about the whole set). */
  types?: DocumentType[];
  /** Nothing ticked at first: he says which ones came. */
  tickNone?: boolean;
  amount?: number | null;
  currency?: string | null;
  dateDefault?: string | null;
  /** The date may be in the future (a planned date). */
  future?: boolean;
  /** A statement to tick before saving: an approval is never assumed. */
  check?: Label;
  detailsLabel?: Label;
};

export type ResolveValues = { date: string; types: DocumentType[]; amount: number | null; reference: string | null; forwarder: string | null; details: string | null };

/** What he can say about a line. The first one is the plain answer ("c'est arrivé", "c'est fait"). */
export function resolveOptions(item: MissingItem, index: DbIndex): ResolveOption[] {
  const s = item.shipmentId ? index.shipments.get(item.shipmentId) : undefined;
  switch (item.kind) {
    case 'contract_to_prepare':
      return [{ id: 'contracts_signed', menu: L('Already signed…', 'Déjà signé…'), title: L('Contract already signed', 'Contrat déjà signé'), dateLabel: L('Signed on', 'Signé le'), fields: ['date'] }];
    case 'contract_to_send':
      return [
        { id: 'contract_sent', menu: L('Sent…', 'Envoyé…'), title: L('Contract sent', 'Contrat envoyé'), dateLabel: L('Sent on', 'Envoyé le'), fields: ['date'] },
        { id: 'contract_signed', menu: L('Already signed by both…', 'Déjà signé des deux côtés…'), title: L('Contract signed by both sides', 'Contrat signé des deux côtés'), dateLabel: L('Signed on', 'Signé le'), fields: ['date'] },
      ];
    case 'contract_received':
    case 'internal_signature':
      return [{ id: 'internal_signed', menu: L('Signed on our side…', 'Signé de notre côté…'), title: L('Signed on our side', 'Signé de notre côté'), dateLabel: L('Signed on', 'Signé le'), fields: ['date'] }];
    case 'counterparty_signature':
      return [{ id: 'counterparty_signed', menu: L('Signed contract received…', 'Contrat signé reçu…'), title: L('Signed contract received', 'Contrat signé reçu'), dateLabel: L('Received on', 'Reçu le'), fields: ['date'] }];
    case 'amendment':
      return [{ id: 'contract_signed', menu: L('Signed by both…', 'Signé des deux côtés…'), title: L('Amendment signed', 'Avenant signé'), dateLabel: L('Signed on', 'Signé le'), fields: ['date'] }];
    case 'date_missing':
      return [{ id: 'shipping_date', menu: L('Set the date…', 'Fixer la date…'), title: L('Planned shipping date', "Date d'expédition prévue"), dateLabel: L('Shipping planned on', 'Expédition prévue le'), fields: ['date'], future: true, dateDefault: null }];
    case 'booking_to_request':
    case 'booking_request_to_send':
      return [
        { id: 'booking_requested', menu: L('Already requested…', 'Déjà demandé…'), title: L('Booking requested', 'Booking demandé'), dateLabel: L('Requested on', 'Demandé le'), fields: ['date', 'forwarder'] },
        { id: 'booking_received', menu: L('Booking received…', 'Booking reçu…'), title: L('Booking received', 'Booking reçu'), dateLabel: L('Received on', 'Reçu le'), fields: ['date', 'reference', 'forwarder'] },
      ];
    case 'booking_awaited':
      return [{ id: 'booking_received', menu: L('Received another way…', 'Reçu autrement…'), title: L('Booking received', 'Booking reçu'), dateLabel: L('Received on', 'Reçu le'), fields: ['date', 'reference'] }];
    case 'loading':
      return [
        { id: 'loaded', menu: L('Loaded…', 'Chargé…'), title: L('Goods loaded', 'Marchandise chargée'), dateLabel: L('Loaded on', 'Chargé le'), fields: ['date'] },
        { id: 'loading_date', menu: L('New loading date…', 'Nouvelle date de chargement…'), title: L('New loading date', 'Nouvelle date de chargement'), dateLabel: L('Loading planned on', 'Chargement prévu le'), fields: ['date'], future: true, dateDefault: null },
      ];
    case 'departure':
      return [
        { id: 'departed', menu: L('The vessel has left…', 'Le navire est parti…'), title: L('The vessel has left', 'Le navire est parti'), dateLabel: L('Left on', 'Parti le'), fields: ['date'], dateDefault: item.since },
        { id: 'etd', menu: L('Departure postponed…', 'Départ reporté…'), title: L('Departure postponed', 'Départ reporté'), dateLabel: L('New departure date', 'Nouvelle date de départ'), fields: ['date'], future: true, dateDefault: null },
      ];
    case 'drafts_missing':
      return [{ id: 'drafts_received', menu: L('Received another way…', 'Reçu autrement…'), title: L('Which documents did you receive?', 'Quels documents avez-vous reçus ?'), dateLabel: L('Received on', 'Reçus le'), fields: ['types', 'date'], types: item.docTypes, tickNone: item.docTypes.length > 1 }];
    case 'corrections':
      return [{ id: 'corrected_received', menu: L('Corrected version received…', 'Version corrigée reçue…'), title: L('Corrected version received', 'Version corrigée reçue'), dateLabel: L('Received on', 'Reçue le'), fields: item.docTypes.length > 1 ? ['types', 'date'] : ['date'], types: item.docTypes }];
    case 'drafts_to_send':
      return [{ id: 'sent_to_customer', menu: L('Already sent to the customer…', 'Déjà envoyés au client…'), title: L('Documents sent to the customer', 'Documents envoyés au client'), dateLabel: L('Sent on', 'Envoyés le'), fields: ['date'] }];
    case 'approval':
      return [
        { id: 'approved', menu: L('Approved by the customer…', 'Approuvés par le client…'), title: L('The customer approved the documents', 'Le client a approuvé les documents'), dateLabel: L('Approved on', 'Approuvés le'), fields: ['date'], check: L('The customer said so explicitly (e-mail, WhatsApp or letter).', 'Le client l’a dit explicitement (e-mail, WhatsApp ou courrier).') },
        { id: 'corrections', menu: L('The customer wants corrections…', 'Le client demande des corrections…'), title: L('Corrections asked by the customer', 'Corrections demandées par le client'), dateLabel: L('Asked on', 'Demandées le'), fields: ['types', 'details', 'date'], types: item.docTypes, tickNone: item.docTypes.length > 1, detailsLabel: L('What must be corrected', 'Ce qui doit être corrigé') },
      ];
    case 'finals_missing':
      return [{ id: 'finals_received', menu: L('Originals received…', 'Originaux reçus…'), title: L('Originals received', 'Originaux reçus'), dateLabel: L('Received on', 'Reçus le'), fields: item.docTypes.length > 1 ? ['types', 'date'] : ['date'], types: item.docTypes }];
    case 'finals_to_bank':
      return [{ id: 'finals_sent', menu: L('Originals sent…', 'Originaux envoyés…'), title: L('Originals sent', 'Originaux envoyés'), dateLabel: L('Sent on', 'Envoyés le'), fields: ['date'] }];
    case 'bank_receipt':
      return [{ id: 'bank_received', menu: L('The bank has confirmed…', 'La banque a confirmé…'), title: L('The bank has the originals', 'La banque a les originaux'), dateLabel: L('Received by the bank on', 'Reçus par la banque le'), fields: ['date'] }];
    case 'payment_in':
    case 'payment_out': {
      const p = item.entityId ? index.payments.get(item.entityId) : undefined;
      const inc = item.kind === 'payment_in';
      return [{ id: 'paid', menu: inc ? L('Payment received…', 'Paiement reçu…') : L('Paid…', 'Payé…'), title: inc ? L('Payment received', 'Paiement reçu') : L('Payment made', 'Paiement effectué'), dateLabel: inc ? L('Received on', 'Reçu le') : L('Paid on', 'Payé le'), fields: ['amount', 'date'], amount: p ? outstanding(p) || null : null, currency: p?.currency ?? index.deals.get(item.dealId)?.currency ?? null }];
    }
    default:
      void s;
      return [];
  }
}

/**
 * Documents he received outside TradeDesk: recorded as received, without a file. The file can be
 * added later from Documents reçus. A corrected version replaces the one it corrects.
 */
function receiveWithoutFile(s: TradeStore, deal: Deal, shipmentId: string, types: DocumentType[], stage: 'draft' | 'final', date: string): TradeDocument[] {
  return types.map((type) => {
    const versions = s.getDb().documents.filter((d) => d.deal_id === deal.deal_id && d.document_type === type && (d.shipment_id === shipmentId || !d.shipment_id) && isUsable(d));
    const last = [...versions].sort((a, b) => b.document_version - a.document_version)[0] ?? null;
    if (last && stage === 'draft') updateRow(s, 'documents', last.document_id, { document_status: 'superseded' }, { ...opts, reason: 'Corrected version received' });
    return insertRow(
      s,
      'documents',
      {
        deal_id: deal.deal_id,
        shipment_id: shipmentId,
        document_type: type,
        document_stage: stage,
        document_status: 'received',
        document_version: (last?.document_version ?? 0) + 1,
        document_reference: last?.document_reference ?? null,
        received_date: date,
        final_version_received_date: stage === 'final' ? date : null,
        supersedes_document_id: last?.document_id ?? null,
        extraction_status: 'not_started',
        review_status: 'approved',
        notes: 'Reçu hors de TradeDesk, sans fichier joint. / Received outside TradeDesk, no file attached.',
      },
      opts,
    );
  });
}

const need = <T>(v: T | null | undefined, what: string): T => {
  if (v === null || v === undefined) throw new Error(`This ${what} no longer exists.`);
  return v;
};

export function resolveLine(store: TradeStore, item: MissingItem, optionId: string, v: ResolveValues, today: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('A date is required.');
  store.transaction((s) => {
    const deal = need(s.get('deals', item.dealId), 'contract');
    const contract = (): Contract => need(item.entityId ? s.get('contracts', item.entityId) : null, 'contract');
    const lot = (): Shipment => need(item.shipmentId ? s.get('shipments', item.shipmentId) : null, 'lot');
    const docs = (): TradeDocument[] => item.docIds.map((id) => s.get('documents', id)).filter((d): d is TradeDocument => !!d);
    const picked = (): DocumentType[] => {
      const t = v.types.filter((x) => item.docTypes.includes(x));
      if (!t.length) throw new Error('Choose at least one document.');
      return t;
    };
    switch (optionId) {
      case 'contracts_signed':
        for (const c of draftContractsForDeal(s, deal, { ...opts, today, origin: 'a contract already signed', directions: item.directions, always: true })) markContractSigned(s, c, { date: v.date, internal: true, counterparty: true }, opts);
        return;
      case 'contract_sent':
        markContractSent(s, contract(), v.date, opts);
        return;
      case 'contract_signed':
        markContractSigned(s, contract(), { date: v.date, internal: true, counterparty: true }, opts);
        return;
      case 'internal_signed':
        markContractSigned(s, contract(), { date: v.date, internal: true, counterparty: false }, opts);
        return;
      case 'counterparty_signed':
        markContractSigned(s, contract(), { date: v.date, internal: false, counterparty: true }, opts);
        return;
      case 'shipping_date':
        if (item.shipmentId) saveShipment(s, { estimated_departure: v.date }, lot(), opts);
        updateRow(s, 'deals', deal.deal_id, { expected_shipment_date: deal.expected_shipment_date ?? v.date }, opts);
        return;
      case 'booking_requested':
      case 'booking_received': {
        const received = optionId === 'booking_received';
        const b = item.entityId ? s.get('bookings', item.entityId) : undefined;
        saveBooking(
          s,
          {
            deal_id: deal.deal_id,
            shipment_id: b?.shipment_id ?? item.shipmentId,
            booking_status: received ? 'confirmed' : 'requested',
            ...(received ? { confirmation_date: v.date } : { request_date: v.date }),
            ...(v.reference?.trim() ? { booking_reference: v.reference.trim() } : {}),
            ...(v.forwarder ? { freight_forwarder_id: v.forwarder } : {}),
            ...(b ? {} : { port_of_loading: deal.port_of_loading, port_of_discharge: deal.port_of_discharge }),
          },
          b ?? null,
          opts,
        );
        return;
      }
      case 'loaded':
        saveShipment(s, { actual_loading_date: v.date, shipment_status: 'container_loaded' }, lot(), opts);
        return;
      case 'loading_date':
        saveShipment(s, { expected_loading_date: v.date }, lot(), opts);
        return;
      case 'departed': {
        const sh = lot();
        if (hasDeparted(sh)) return;
        const { event, patch } = planTrackingUpdate(sh, sh.estimated_arrival, { type: 'departure', date: v.date, value: null, latitude: null, longitude: null, notes: null }, today);
        s.insert('trackingEvents', blankRow('trackingEvents', event) as unknown as NewRow<'trackingEvents'>, { actor: 'user', source: SOURCE });
        updateRow(s, 'shipments', sh.shipment_id, patch, opts);
        return;
      }
      case 'etd':
        saveShipment(s, { estimated_departure: v.date }, lot(), opts);
        return;
      case 'drafts_received':
        receiveWithoutFile(s, deal, lot().shipment_id, picked(), 'draft', v.date);
        return;
      case 'corrected_received':
        receiveWithoutFile(s, deal, lot().shipment_id, item.docTypes.length > 1 ? picked() : item.docTypes, 'draft', v.date);
        return;
      case 'finals_received':
        receiveWithoutFile(s, deal, lot().shipment_id, item.docTypes.length > 1 ? picked() : item.docTypes, 'final', v.date);
        return;
      case 'sent_to_customer':
        recordDocumentEvents(s, docs(), 'sent_to_customer', v.date, null, opts);
        return;
      case 'approved':
        recordDocumentEvents(s, docs(), 'customer_approved', v.date, null, opts);
        return;
      case 'corrections': {
        const t = picked();
        recordDocumentEvents(s, docs().filter((d) => t.includes(d.document_type)), 'corrections_requested', v.date, v.details, opts);
        return;
      }
      case 'finals_sent':
        recordDocumentEvents(s, docs(), 'sent_to_bank', v.date, null, opts);
        return;
      case 'bank_received':
        recordDocumentEvents(s, docs(), 'received_by_bank', v.date, null, opts);
        return;
      case 'paid':
        if (!v.amount) throw new Error('Enter the amount received or paid.');
        recordPayment(s, need(item.entityId ? s.get('payments', item.entityId) : null, 'payment'), { amount: v.amount, date: v.date, bankReference: v.reference }, opts);
        return;
      default:
        throw new Error(`Unknown answer: ${optionId}`);
    }
  });
}

/**
 * After a message is prepared from a line: a chase is noted. For the first message of a step (asking
 * for a booking, sending the drafts to the customer), the step is recorded as done today when he
 * leaves the box ticked, so the line moves on to whoever must answer.
 */
export function messagePrepared(store: TradeStore, item: MissingItem, companyId: string | null, recordStep: boolean, today: string): void {
  const v: ResolveValues = { date: today, types: [], amount: null, reference: null, forwarder: companyId, details: null };
  if (item.kind === 'drafts_to_send') {
    if (recordStep) resolveLine(store, item, 'sent_to_customer', v, today);
  } else if (item.kind === 'booking_to_request' || item.kind === 'booking_request_to_send') {
    if (recordStep) resolveLine(store, item, 'booking_requested', v, today);
  } else noteChased(store, item, today);
}

/** Lines whose message is itself the step ("Préparer"), as opposed to a chase. */
export const isFirstStep = (item: Pick<MissingItem, 'kind'>) => item.kind === 'drafts_to_send' || item.kind === 'booking_to_request' || item.kind === 'booking_request_to_send';
