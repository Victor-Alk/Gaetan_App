/**
 * "Ce qui manque": for each contract, what is missing, with whom it is, and since when.
 *
 * Computed from the records (contracts, bookings, lots, documents, payments) and never from the
 * reminder tasks: a task can be ticked off, a missing B/L cannot. A line leaves only when the thing
 * arrives (its record changes) or when he says it is no longer needed; a chase keeps the line and
 * writes "relancé aujourd'hui" on it.
 *
 * A line appears as soon as somebody has to do something, and turns red once the interval set in
 * Paramètres → Rappels has passed. Waits are counted from the real event (the day the vessel left),
 * not from the reminder date. A received document that waits for his check replaces the line it
 * would close ("Booking reçu, à vérifier"), so nobody is chased for something that has arrived.
 *
 * The rules are listed in docs/WORKFLOW_RULES.md.
 */
import { addBusinessDays, addDays, businessDaysBetween, diffDays, maxDate, minDate, parseISODate } from '../dates';
import { commodityShortName } from '../domain/catalog';
import { DocumentType as DocumentTypeVocab, label, type ContractDirection, type DocumentType, type Label } from '../domain/enums';
import type { Booking, Contract, Deal, ExtractionReview, Payment, Shipment, Task } from '../domain/schemas';
import { fmtDate, fmtNumber, type Lang } from '../format';
import { routes } from '../routes';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import { activeItems, hasDeparted, isLoaded, shipmentChecklists, type ChecklistItem } from './checklist';
import { fieldSince, primaryContact, type DbIndex } from './dbIndex';
import { chasedSince, dismissedSince, snoozedUntil } from './lineNotes';
import { isActionableToday, outstanding, type MessageKind } from './reminders';
import { dealSides, firstName, shortCompany } from './shortNames';
import { neededDirections } from './workflow';

// ============================================================================ types

/** Who has the ball. */
export type Holder = 'me' | 'supplier' | 'customer' | 'forwarder' | 'bank';
export const HOLDERS: Holder[] = ['me', 'supplier', 'customer', 'forwarder', 'bank'];
export const HOLDER_LABELS: Record<Holder, Label> = {
  me: { en: 'Me', fr: 'Moi' },
  supplier: { en: 'Supplier', fr: 'Fournisseur' },
  customer: { en: 'Customer', fr: 'Client' },
  forwarder: { en: 'Forwarder', fr: 'Transitaire' },
  bank: { en: 'Bank', fr: 'Banque' },
};

/** In the order things happen: the first one blocks the others, so it is the one shown in bold. */
export const MISSING_KINDS = [
  'received',
  'contract_to_prepare',
  'contract_to_send',
  'contract_received',
  'internal_signature',
  'counterparty_signature',
  'amendment',
  'date_missing',
  'booking_to_request',
  'booking_request_to_send',
  'booking_awaited',
  'loading',
  'doc_cutoff',
  'departure',
  'drafts_missing',
  'corrections',
  'drafts_to_send',
  'approval',
  'finals_missing',
  'finals_to_bank',
  'bank_receipt',
  'payment_in',
  'payment_out',
  'reminder',
] as const;
export type MissingKind = (typeof MISSING_KINDS)[number];

export type MissingAction = {
  /** check: open the received document; message: prepare a message; record: say it is done, with its date; open: go to the contract. */
  type: 'check' | 'message' | 'record' | 'open' | 'done';
  label: Label;
  href?: string;
  message?: MessageKind;
  /** The recipient is chosen in the message window, among the companies with this role. */
  choose?: 'freight_forwarder' | 'bank';
};

export type MissingItem = {
  /** Stable for the same missing thing: notes (chased, put aside, not needed) are kept under it. */
  key: string;
  kind: MissingKind;
  dealId: string;
  shipmentId: string | null;
  what: Label;
  detail: Label | null;
  holder: Holder;
  /** The company to write to (null: nobody recorded, or his own side). */
  companyId: string | null;
  /** "Lagune, Mariam", "signature du responsable", "banque du client". */
  who: Label | null;
  /** Day the wait began; null while only a future deadline matters. */
  since: string | null;
  sinceNote: Label | null;
  /** A fixed date that is still ahead (cut-off, loading, payment to make). */
  deadline: string | null;
  /** After this day the line is red. */
  limit: string | null;
  late: boolean;
  /** A fixed deadline within two working days. */
  soon: boolean;
  chasedOn: string | null;
  /** Chased, and it is too early to chase again. */
  chaseFresh: boolean;
  action: MissingAction;
  /** Shown only when he asks for it: put aside until a day, or no longer needed. */
  hidden: { why: 'snoozed' | 'dismissed'; until: string | null } | null;
  // What "reçu autrement" needs to write the record (actions/missing.ts).
  entityId: string | null;
  docTypes: DocumentType[];
  docIds: string[];
  directions: ContractDirection[];
  reviewIds: string[];
};

export type MissingLine = {
  key: string;
  deal: Deal;
  shipment: Shipment | null;
  /** "lot B" when the contract has several lots. */
  lot: Label | null;
  /** The first one is shown in bold. */
  items: MissingItem[];
};

export type MissingOverview = {
  /** Contracts in progress. */
  deals: Deal[];
  lines: MissingLine[];
  /** Contracts with at least one line. */
  dealsWithLines: number;
  /** Put aside until a day (not counted in the lines). */
  snoozed: MissingItem[];
  /** Contracts with no line today. */
  quiet: Deal[];
  /** Received documents that no contract was found for. */
  unfiled: ExtractionReview[];
};

// ============================================================================ wording

const L = (en: string, fr: string): Label => ({ en, fr });
const both = (f: (lang: Lang) => string): Label => ({ en: f('en'), fr: f('fr') });
const day = (iso: string, lang: Lang) => fmtDate(iso, lang, { withYear: false });
const onDay = (en: string, fr: string, iso: string | null): Label | null => (iso ? both((lg) => `${lg === 'fr' ? fr : en} ${day(iso, lg)}`) : null);

/** His words: BL, booking, originaux. `f`: feminine in French. */
const DOC: Partial<Record<DocumentType, { en: string; fr: string; f?: boolean; shortEn: string; shortFr: string }>> = {
  bill_of_lading: { en: 'B/L', fr: 'BL', shortEn: 'B/L', shortFr: 'BL' },
  commercial_invoice: { en: 'Invoice', fr: 'Facture', f: true, shortEn: 'invoice', shortFr: 'facture' },
  packing_list: { en: 'Packing list', fr: 'Liste de colisage', f: true, shortEn: 'packing list', shortFr: 'colisage' },
  certificate_of_origin: { en: 'Certificate of origin', fr: "Certificat d'origine", shortEn: 'origin', shortFr: 'origine' },
  phytosanitary_certificate: { en: 'Phytosanitary certificate', fr: 'Certificat phyto', shortEn: 'phyto', shortFr: 'phyto' },
  fumigation_certificate: { en: 'Fumigation certificate', fr: 'Certificat de fumigation', shortEn: 'fumigation', shortFr: 'fumigation' },
  weight_certificate: { en: 'Weight certificate', fr: 'Certificat de poids', shortEn: 'weight', shortFr: 'poids' },
  quality_certificate: { en: 'Quality certificate', fr: 'Certificat de qualité', shortEn: 'quality', shortFr: 'qualité' },
  inspection_certificate: { en: 'Inspection certificate', fr: "Certificat d'inspection", shortEn: 'inspection', shortFr: 'inspection' },
  certificate_of_analysis: { en: 'Certificate of analysis', fr: "Certificat d'analyse", shortEn: 'analysis', shortFr: 'analyse' },
  insurance_certificate: { en: 'Insurance certificate', fr: "Certificat d'assurance", shortEn: 'insurance', shortFr: 'assurance' },
  export_declaration: { en: 'Export declaration', fr: "Déclaration d'exportation", f: true, shortEn: 'export declaration', shortFr: "déclaration d'exportation" },
  safety_data_sheet: { en: 'Safety data sheet', fr: 'Fiche de sécurité', f: true, shortEn: 'safety sheet', shortFr: 'fiche de sécurité' },
  booking_confirmation: { en: 'Booking', fr: 'Booking', shortEn: 'booking', shortFr: 'booking' },
  purchase_contract: { en: 'Purchase contract', fr: "Contrat d'achat", shortEn: 'purchase contract', shortFr: "contrat d'achat" },
  sales_contract: { en: 'Sales contract', fr: 'Contrat de vente', shortEn: 'sales contract', shortFr: 'contrat de vente' },
  contract_amendment: { en: 'Amendment', fr: 'Avenant', shortEn: 'amendment', shortFr: 'avenant' },
  payment_proof: { en: 'Proof of payment', fr: 'Preuve de paiement', f: true, shortEn: 'proof of payment', shortFr: 'preuve de paiement' },
};
const DOC_ORDER = Object.keys(DOC) as DocumentType[];
const docRank = (t: DocumentType) => (DOC_ORDER.includes(t) ? DOC_ORDER.indexOf(t) : 99);
const byDoc = (a: DocumentType, b: DocumentType) => docRank(a) - docRank(b);

export function docName(t: DocumentType, lang: Lang): string {
  const d = DOC[t];
  return d ? d[lang] : label(DocumentTypeVocab, t, lang);
}
const docFem = (t: DocumentType) => !!DOC[t]?.f;
function docShort(t: DocumentType, lang: Lang): string {
  const d = DOC[t];
  return d ? (lang === 'fr' ? d.shortFr : d.shortEn) : label(DocumentTypeVocab, t, lang).toLowerCase();
}

const isCertificate = (t: DocumentType) => /certificate/.test(t);

/** "BL, facture, colisage et 5 certificats": every document is counted, only the long tail is grouped. */
function docList(types: DocumentType[], lang: Lang): string {
  const sorted = [...types].sort(byDoc);
  const and = lang === 'fr' ? ' et ' : ' and ';
  if (sorted.length <= 4) {
    const n = sorted.map((t) => docShort(t, lang));
    return n.length > 1 ? `${n.slice(0, -1).join(', ')}${and}${n[n.length - 1]}` : (n[0] ?? '');
  }
  const named = sorted.slice(0, 3);
  const rest = sorted.slice(3);
  const tail = rest.every(isCertificate) ? (lang === 'fr' ? 'certificats' : 'certificates') : lang === 'fr' ? 'autres' : 'others';
  return `${named.map((t) => docShort(t, lang)).join(', ')}${and}${rest.length} ${tail}`;
}

/** Whole units above 1 000: "30 283 USD". The exact amount is in the message and on the contract. */
function money(n: number, currency: string | null, lang: Lang): string {
  const v = fmtNumber(n, lang, Math.abs(n) >= 1000 ? 0 : 2);
  return `${v} ${currency ?? ''}`.trim();
}

const PAYMENT_NAME: Record<string, { en: string; fr: string; f?: boolean }> = {
  advance: { en: 'Advance', fr: 'Acompte' },
  balance: { en: 'Balance', fr: 'Solde' },
  commission: { en: 'Commission', fr: 'Commission', f: true },
};
const paymentName = (p: Payment) => PAYMENT_NAME[p.payment_type ?? ''] ?? { en: 'Payment', fr: 'Paiement' };

const CONTRACT_NAME: Record<ContractDirection, Label> = { purchase: L('Purchase contract', "Contrat d'achat"), sale: L('Sales contract', 'Contrat de vente') };

const weekday = (iso: string, lang: Lang) => new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }).format(parseISODate(iso));

/** "Amandes 15,9 t", "RCN 350 t". */
export function goodsLine(index: DbIndex, deal: Deal, shipment: Shipment | null, lang: Lang): string {
  const short = commodityShortName(deal.commodity_id);
  const c = deal.commodity_id ? index.commodities.get(deal.commodity_id) : undefined;
  const name = deal.commodity_id === 'CY-KERNEL' ? (lang === 'fr' ? 'Amandes' : 'Kernels') : (short ?? (c ? (lang === 'fr' ? c.name_fr : c.name_en) : (deal.product_description ?? '')));
  const q = shipment?.shipped_quantity ?? shipment?.expected_quantity ?? deal.contracted_sales_quantity ?? deal.contracted_purchase_quantity;
  const unit = (shipment?.quantity_unit ?? deal.quantity_unit ?? '').replace(/^MT$/i, 't');
  return [name, q !== null && q !== undefined ? `${fmtNumber(q, lang, 1)} ${unit}`.trim() : null].filter(Boolean).join(' ');
}

const daysWord = (n: number, lang: Lang) => (lang === 'fr' ? `${n} jour${n > 1 ? 's' : ''}` : `${n} day${n === 1 ? '' : 's'}`);

/** The "Depuis" column: "5 jours", "dans 2 jours", "reçu aujourd'hui". */
export function waitText(i: MissingItem, today: string, lang: Lang): string {
  const fr = lang === 'fr';
  if (i.since && i.since <= today) {
    const n = diffDays(i.since, today);
    if (i.kind === 'received') return n === 0 ? (fr ? "reçu aujourd'hui" : 'received today') : n === 1 ? (fr ? 'reçu hier' : 'received yesterday') : fr ? `reçu il y a ${n} jours` : `received ${n} days ago`;
    return n === 0 ? (fr ? "aujourd'hui" : 'today') : daysWord(n, lang);
  }
  const d = i.deadline ?? i.since;
  if (!d) return '';
  const n = diffDays(today, d);
  if (n <= 0) return fr ? "aujourd'hui" : 'today';
  if (n === 1) return fr ? 'demain' : 'tomorrow';
  return fr ? `dans ${n} jours` : `in ${n} days`;
}

/** "relancé aujourd'hui", "relancé hier", "relancé le 28 nov.". */
export function chasedText(i: MissingItem, today: string, lang: Lang): string | null {
  if (!i.chasedOn) return null;
  const n = diffDays(i.chasedOn, today);
  if (lang === 'fr') return n <= 0 ? "relancé aujourd'hui" : n === 1 ? 'relancé hier' : `relancé le ${day(i.chasedOn, lang)}`;
  return n <= 0 ? 'chased today' : n === 1 ? 'chased yesterday' : `chased ${day(i.chasedOn, lang)}`;
}

// ============================================================================ which contracts

/** In progress: not archived, not cancelled, not closed by hand. */
export function dealInProgress(d: Deal): boolean {
  return !d.archived && d.commercial_status !== 'cancelled' && d.stage_override !== 'completed' && d.stage_override !== 'cancelled';
}

/** "lot B" / "lot 2" from DEMO-2026-0037-B; null for a contract with a single lot. */
export function lotLabel(deal: Deal, s: Shipment | null, lots: number): Label | null {
  if (!s || lots < 2) return null;
  const ref = s.shipment_reference ?? '';
  const tail = ref.startsWith(deal.deal_reference) ? ref.slice(deal.deal_reference.length).replace(/^[\s\-/]+/, '') : ref;
  return tail ? L(`lot ${tail}`, `lot ${tail}`) : null;
}

const VIA_BANK = new Set(['cad', 'documentary_collection', 'letter_of_credit']);
const LIVE_CONTRACT = (c: Contract) => !c.archived && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled';
const LIVE_BOOKING = (b: Booking) => !b.archived && !['cancelled', 'replaced', 'not_required'].includes(b.booking_status);
const CONFIRMED = ['confirmed', 'received', 'amended'];

// ============================================================================ received, to check

type Arrival = { review: ExtractionReview; type: DocumentType; event: string | null; since: string };

const EVENT_WHAT: Record<string, Label> = {
  approval: L("Customer's answer received, to check", 'Réponse du client reçue, à vérifier'),
  corrections_requested: L('Corrections received, to check', 'Demande de corrections reçue, à vérifier'),
  documents_received_by_bank: L("Bank's answer received, to check", 'Réponse de la banque reçue, à vérifier'),
  documents_sent_to_bank: L('Message about the originals, to check', 'Message sur les originaux, à vérifier'),
  documents_released: L('Release of the originals, to check', 'Libération des originaux, à vérifier'),
  vessel_departed: L('Departure announced, to check', 'Départ du navire annoncé, à vérifier'),
  payment_received: L('Payment announced, to check', 'Paiement annoncé, à vérifier'),
  payment_made: L('Payment announced, to check', 'Paiement annoncé, à vérifier'),
};

/** Which lines a received document or message would close, so they are not shown beside it. */
const EVENT_CLOSES: Record<string, MissingKind[]> = {
  approval: ['approval'],
  corrections_requested: ['approval'],
  documents_received_by_bank: ['bank_receipt'],
  documents_sent_to_bank: ['finals_to_bank'],
  documents_released: ['bank_receipt'],
  vessel_departed: ['departure'],
  payment_received: ['payment_in'],
  booking_confirmed: ['booking_awaited', 'booking_to_request', 'booking_request_to_send'],
};

const SHIPPING = new Set<DocumentType>(['bill_of_lading', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'phytosanitary_certificate', 'fumigation_certificate', 'weight_certificate', 'quality_certificate', 'inspection_certificate', 'certificate_of_analysis', 'insurance_certificate', 'export_declaration', 'safety_data_sheet']);

export function pendingReviews(index: DbIndex): ExtractionReview[] {
  return index.db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived);
}

// ============================================================================ the items of one contract

type Ctx = { index: DbIndex; today: string; settings: AppSettings; reviews: Map<string, ExtractionReview[]>; tasks: Map<string, Task[]> };

function itemsOf(deal: Deal, ctx: Ctx): MissingItem[] {
  const { index, today, settings } = ctx;
  const r = settings.reminders;
  const cal = workCalendar(settings);
  const bd = (iso: string, n: number) => addBusinessDays(iso, n, cal);
  const id = deal.deal_id;
  const out: MissingItem[] = [];
  const agreed = deal.commercial_status === 'agreement_reached' || deal.commercial_status === 'disputed';
  const shipments = (index.shipmentsByDeal.get(id) ?? []).filter((s) => !s.archived).sort((a, b) => (a.shipment_reference ?? '').localeCompare(b.shipment_reference ?? ''));
  const bookings = (index.bookingsByDeal.get(id) ?? []).filter(LIVE_BOOKING);
  const bookingOf = (s: Shipment) => bookings.find((b) => b.shipment_id === s.shipment_id) ?? (s.booking_id ? bookings.find((b) => b.booking_id === s.booking_id) : undefined) ?? (shipments.length === 1 ? bookings.find((b) => !b.shipment_id) : undefined);
  const arrivals = (ctx.reviews.get(id) ?? []).map((review): Arrival => ({ review, type: review.document_type, event: review.commercial_event, since: review.extraction_date.slice(0, 10) }));

  /** "Lagune, Mariam". */
  const person = (companyId: string | null): Label | null => {
    const c = shortCompany(index, companyId);
    if (!c) return null;
    const p = firstName(primaryContact(index, companyId)?.full_name);
    const s = p ? `${c}, ${p}` : c;
    return L(s, s);
  };

  type Spec = Pick<MissingItem, 'kind' | 'what' | 'holder' | 'action'> & { of: string; interval: number } & Partial<Omit<MissingItem, 'key' | 'late' | 'soon' | 'hidden' | 'chaseFresh'>>;
  const add = (s: Spec) => {
    const key = `${s.kind}:${s.of}`;
    const since = s.since ?? null;
    const deadline = s.deadline ?? null;
    const limit = s.limit ?? null;
    const chasedOn = maxDate(chasedSince(settings, key, since), s.chasedOn, s.holder === 'me' ? null : writtenSince(s.companyId ?? null, since));
    const late = !!limit && today > limit;
    const until = snoozedUntil(settings, key, today);
    const off = dismissedSince(settings, key, since);
    out.push({
      key,
      kind: s.kind,
      dealId: id,
      shipmentId: s.shipmentId ?? null,
      what: s.what,
      detail: s.detail ?? null,
      holder: s.holder,
      companyId: s.companyId ?? null,
      who: s.who !== undefined ? s.who : s.holder === 'me' ? null : person(s.companyId ?? null),
      since,
      sinceNote: s.sinceNote ?? null,
      deadline,
      limit,
      late,
      soon: !!deadline && deadline >= today && businessDaysBetween(today, deadline, cal) <= 2,
      chasedOn,
      chaseFresh: !!chasedOn && bd(chasedOn, Math.max(1, s.interval)) >= today,
      action: s.action,
      hidden: off ? { why: 'dismissed', until: null } : until ? { why: 'snoozed', until } : null,
      entityId: s.entityId ?? null,
      docTypes: s.docTypes ?? [],
      docIds: s.docIds ?? [],
      directions: s.directions ?? [],
      reviewIds: s.reviewIds ?? [],
    });
  };

  /**
   * He wrote to them about this contract after the wait began (a message in the history, outside the
   * message window, which keeps its own note on the line). With several lots the message could be
   * about another one, so nothing is concluded.
   */
  const writtenSince = (companyId: string | null, since: string | null): string | null => {
    if (!companyId || !since || shipments.length > 1) return null;
    const dates = (index.commsByDeal.get(id) ?? [])
      .filter((c) => !c.archived && c.communication_direction === 'outgoing' && c.company_id === companyId && c.timestamp.slice(0, 10) > since && !/^(Relance préparée|Follow-up prepared)/.test(c.short_summary ?? ''))
      .map((c) => c.timestamp.slice(0, 10));
    return maxDate(...dates);
  };

  const CHASE = (message: MessageKind, choose?: MissingAction['choose']): MissingAction => ({ type: 'message', label: L('Chase', 'Relancer'), message, ...(choose ? { choose } : {}) });
  const PREPARE = (message: MessageKind, choose?: MissingAction['choose']): MissingAction => ({ type: 'message', label: L('Prepare', 'Préparer'), message, ...(choose ? { choose } : {}) });
  const OPEN = (tab: string, en = 'Prepare', fr = 'Préparer'): MissingAction => ({ type: 'open', label: L(en, fr), href: routes.deal(id, tab) });
  const RECORD = (en: string, fr: string): MissingAction => ({ type: 'record', label: L(en, fr) });

  // ---------------------------------------------------------------- contracts
  const allContracts = (index.contractsByDeal.get(id) ?? []).filter(LIVE_CONTRACT);
  const replaced = new Set(allContracts.map((c) => c.supersedes_contract_id).filter(Boolean));
  const contracts = allContracts.filter((c) => !replaced.has(c.contract_id));
  const contractArrival = (dir: ContractDirection) => arrivals.some((a) => a.type === (dir === 'purchase' ? 'purchase_contract' : 'sales_contract'));

  if (agreed && deal.deal_type !== 'intermediary' && !shipments.some(isLoaded)) {
    const missing = neededDirections(deal, contracts).filter((dir) => !contracts.some((c) => c.contract_direction === dir) && !contractArrival(dir));
    if (missing.length) {
      const since = deal.agreement_date && deal.agreement_date <= today ? maxDate(deal.agreement_date, deal.created_at.slice(0, 10))! : deal.created_at.slice(0, 10);
      add({
        kind: 'contract_to_prepare',
        of: id,
        interval: r.send_contract_bd,
        what: missing.length > 1 ? L('Contracts to prepare', 'Contrats à préparer') : L(`${CONTRACT_NAME[missing[0]].en} to prepare`, `${CONTRACT_NAME[missing[0]].fr} à préparer`),
        detail: missing.length > 1 ? L('purchase and sale', 'achat et vente') : null,
        holder: 'me',
        since,
        sinceNote: onDay('agreed', 'accord le', deal.agreement_date && deal.agreement_date <= today ? deal.agreement_date : null),
        limit: bd(since, r.send_contract_bd),
        action: OPEN('contracts'),
        directions: missing,
      });
    }
  }
  for (const c of contracts) {
    if (contractArrival(c.contract_direction)) continue;
    const name = CONTRACT_NAME[c.contract_direction];
    const since = fieldSince(index, c.contract_id, 'contract_status', c.created_at);
    const sinceNote = onDay('since', 'depuis le', since);
    const base = { of: c.contract_id, entityId: c.contract_id, directions: [c.contract_direction] };
    const cp = c.contract_direction === 'purchase' ? (c.supplier_id ?? deal.supplier_id) : (c.customer_id ?? deal.customer_id);
    const internalPending = c.internal_signature_status === 'pending';
    if (c.contract_status === 'being_prepared' || c.contract_status === 'required') {
      add({ ...base, kind: 'contract_to_send', interval: r.send_contract_bd, what: L(`${name.en} to send`, `${name.fr} à envoyer`), holder: 'me', companyId: cp, since, sinceNote, limit: bd(since, r.send_contract_bd), action: OPEN('contracts') });
    } else if (c.contract_status === 'received') {
      add({ ...base, kind: 'contract_received', interval: r.send_contract_bd, what: L(`${name.en} received, to sign`, `${name.fr} reçu, à signer`), holder: 'me', companyId: cp, since, sinceNote: onDay('received', 'reçu le', since), limit: bd(since, r.send_contract_bd), action: OPEN('contracts', 'Open', 'Ouvrir') });
    } else if (c.contract_status === 'awaiting_internal_approval' || c.contract_status === 'awaiting_manager_signature' || (internalPending && (c.contract_status === 'sent_to_counterparty' || c.contract_status === 'awaiting_counterparty_signature'))) {
      const manager = settings.manager_name.replace(/\s*\([^)]*\)/g, '').trim();
      const named = manager && !/^manager$/i.test(manager) ? manager : '';
      add({
        ...base,
        kind: 'internal_signature',
        interval: r.contract_signature_bd,
        what: L(`${name.en} not signed`, `${name.fr} pas signé`),
        holder: 'me',
        who: L(named ? `${named}'s signature` : "manager's signature", named ? `signature de ${named}` : 'signature du responsable'),
        since,
        sinceNote,
        limit: bd(since, r.contract_signature_bd),
        action: CHASE('internal_signature'),
      });
    } else if (c.contract_status === 'sent_to_counterparty' || c.contract_status === 'awaiting_counterparty_signature') {
      const sent = c.sent_date ?? since;
      add({
        ...base,
        kind: 'counterparty_signature',
        interval: r.contract_signature_bd,
        what: L(`${name.en} not signed`, `${name.fr} pas signé`),
        holder: c.contract_direction === 'purchase' ? 'supplier' : 'customer',
        companyId: cp,
        since: sent,
        sinceNote: onDay('sent', 'envoyé le', sent),
        limit: bd(sent, r.contract_signature_bd),
        action: CHASE('request_contract_signature'),
      });
    } else if (c.contract_status === 'amendment_pending') {
      add({ ...base, kind: 'amendment', interval: r.contract_signature_bd, what: L('Amendment to finish', 'Avenant à finaliser'), detail: name.en ? L(name.en.toLowerCase(), name.fr.charAt(0).toLowerCase() + name.fr.slice(1)) : null, holder: 'me', since, sinceNote, limit: bd(since, r.contract_signature_bd), action: OPEN('contracts', 'Open', 'Ouvrir') });
    }
  }

  // ---------------------------------------------------------------- booking, loading, departure
  const bookingArrival = arrivals.some((a) => a.type === 'booking_confirmation' || a.event === 'booking_confirmed');
  const departureArrival = arrivals.some((a) => a.event === 'vessel_departed');
  const etdOf = (s: Shipment) => s.estimated_departure ?? bookingOf(s)?.estimated_departure ?? null;
  /** The vessel has left, or should have: documents are expected from here on. */
  const gone = (s: Shipment) => hasDeparted(s) || (!!etdOf(s) && etdOf(s)! < today);

  const bookingItem = (b: Booking | undefined, s: Shipment | null, target: string | null, created: string, first: boolean) => {
    const of = b?.booking_id ?? s?.shipment_id ?? id;
    const shipmentId = s?.shipment_id ?? null;
    if (b && CONFIRMED.includes(b.booking_status)) return;
    if (bookingArrival) return;
    if (b && (b.booking_status === 'requested' || b.booking_status === 'awaiting_forwarder')) {
      const since = b.request_date ?? fieldSince(index, b.booking_id, 'booking_status', b.created_at);
      add({
        kind: 'booking_awaited',
        of,
        interval: r.booking_confirmation_bd,
        entityId: b.booking_id,
        shipmentId,
        what: L('Waiting for the booking', 'On attend le booking'),
        holder: 'forwarder',
        companyId: b.freight_forwarder_id,
        since,
        sinceNote: onDay('requested', 'demandé le', since),
        limit: bd(since, r.booking_confirmation_bd),
        chasedOn: b.last_follow_up_date && b.last_follow_up_date >= since ? b.last_follow_up_date : null,
        action: CHASE('request_booking_confirmation'),
      });
      return;
    }
    if (b) {
      const since = fieldSince(index, b.booking_id, 'booking_status', b.created_at);
      add({ kind: 'booking_request_to_send', of, interval: 1, entityId: b.booking_id, shipmentId, what: L('Booking to request', 'Booking à demander'), holder: 'me', companyId: b.freight_forwarder_id, who: b.freight_forwarder_id ? both((lg) => `${lg === 'fr' ? 'à' : 'from'} ${shortCompany(index, b.freight_forwarder_id)}`) : null, since, sinceNote: onDay('since', 'depuis le', since), limit: since, action: PREPARE('request_booking', b.freight_forwarder_id ? undefined : 'freight_forwarder') });
      return;
    }
    if (!deal.booking_required || !agreed) return;
    if (!target) {
      if (!first) return; // later lots get their date once the earlier ones have sailed
      add({ kind: 'date_missing', of, interval: 1, shipmentId, what: L('Shipping date to set', "Date d'expédition à fixer"), detail: L('without it, the booking cannot be planned', 'sans elle, le booking ne peut pas être prévu'), holder: 'me', since: created, sinceNote: onDay('since', 'depuis le', created), limit: bd(created, 2), action: RECORD('Set', 'Fixer') });
      return;
    }
    const from = addDays(target, -r.booking_request_days_before_shipment);
    if (today < from) return;
    const since = maxDate(from, created)!;
    add({
      kind: 'booking_to_request',
      of,
      interval: 1,
      shipmentId,
      what: L('Booking to request', 'Booking à demander'),
      detail: onDay('shipping planned', 'expédition prévue le', target),
      holder: 'me',
      since,
      sinceNote: onDay('to request since', 'à demander depuis le', since),
      limit: bd(since, 1),
      action: PREPARE('request_booking', 'freight_forwarder'),
    });
  };

  const waitingLots = shipments.filter((s) => !isLoaded(s) && !gone(s));
  if (!shipments.length) bookingItem(bookings[0], null, deal.expected_shipment_date, deal.created_at.slice(0, 10), true);
  for (const s of shipments) {
    const b = bookingOf(s);
    const shipmentId = s.shipment_id;
    const supplier = s.supplier_id ?? deal.supplier_id;
    const etd = etdOf(s);

    if (!isLoaded(s) && !gone(s)) bookingItem(b, s, etd ?? s.expected_loading_date ?? (shipments.length === 1 ? deal.expected_shipment_date : null), maxDate(s.created_at.slice(0, 10), deal.created_at.slice(0, 10))!, s === waitingLots[0]);

    // Loading not confirmed: from a few days before the date, then every day until it is.
    if (!isLoaded(s) && !gone(s)) {
      const cutoff = b && CONFIRMED.includes(b.booking_status) ? b.cargo_cutoff_date : null;
      const planned = s.expected_loading_date;
      const from = minDate(cutoff ? addDays(cutoff, -r.cutoff_alert_days) : null, planned ? addDays(planned, -r.loading_update_days_before) : null);
      const date = cutoff ?? planned;
      if (from && date && today >= from) {
        const past = date < today;
        const contact = s.supplier_last_contact_date && s.supplier_last_contact_date >= from ? s.supplier_last_contact_date : null;
        add({
          kind: 'loading',
          of: `${shipmentId}:${date}`,
          interval: 1,
          entityId: shipmentId,
          shipmentId,
          what: L('Loading not confirmed', 'Chargement pas confirmé'),
          detail: cutoff ? both((lg) => `${lg === 'fr' ? 'clôture cargo' : 'cargo cut-off'} ${weekday(cutoff, lg)} ${day(cutoff, lg)}`) : null,
          holder: 'supplier',
          companyId: supplier,
          since: past ? date : null,
          sinceNote: cutoff ? onDay('to load before', 'à charger avant le', cutoff) : onDay('planned', 'prévu le', planned),
          deadline: past ? null : date,
          limit: date,
          chasedOn: contact,
          action: CHASE('supplier_loading_update'),
        });
      }
      const docs = b && CONFIRMED.includes(b.booking_status) ? b.documentation_cutoff_date : null;
      if (b && docs && docs >= today && today >= addDays(docs, -r.cutoff_alert_days)) {
        add({
          kind: 'doc_cutoff',
          of: `${b.booking_id}:${docs}`,
          interval: 1,
          entityId: b.booking_id,
          shipmentId,
          what: L('Instructions and VGM to send', 'Instructions et VGM à envoyer'),
          detail: both((lg) => `${lg === 'fr' ? 'clôture documents' : 'documentation cut-off'} ${weekday(docs, lg)} ${day(docs, lg)}`),
          holder: 'me',
          companyId: b.freight_forwarder_id,
          deadline: docs,
          sinceNote: onDay('before', 'avant le', docs),
          limit: docs,
          action: { type: 'done', label: L('Done', 'Fait') },
        });
      }
    }

    // The planned departure has passed and nobody recorded it.
    if (!hasDeparted(s) && etd && etd < today && !departureArrival) {
      add({
        kind: 'departure',
        of: `${shipmentId}:${etd}`,
        interval: 1,
        entityId: shipmentId,
        shipmentId,
        what: L('Vessel gone? To confirm', 'Navire parti ? À confirmer'),
        detail: s.vessel_name ? L(s.vessel_name, s.vessel_name) : null,
        holder: 'me',
        companyId: b?.freight_forwarder_id ?? null,
        since: etd,
        sinceNote: onDay('departure planned', 'départ prévu le', etd),
        limit: bd(etd, 1),
        action: RECORD('Confirm', 'Confirmer'),
      });
    }
  }

  // ---------------------------------------------------------------- shipping documents, lot by lot
  const hasCustomer = !!deal.customer_id && deal.deal_type !== 'purchase' && deal.deal_type !== 'intermediary';
  const viaBank = VIA_BANK.has(deal.payment_method ?? '');
  // Documents that arrived and wait for his check, taken out of what is missing (once, for the first lot that lacks them).
  const waitingCheck = arrivals.filter((a) => SHIPPING.has(a.type));
  const spare = waitingCheck.map((a) => a.type);
  const take = (types: DocumentType[]): DocumentType[] => types.filter((t) => {
    const at = spare.indexOf(t);
    if (at < 0) return true;
    spare.splice(at, 1);
    return false;
  });
  const approvalArrival = arrivals.some((a) => EVENT_CLOSES[a.event ?? '']?.includes('approval'));
  const bankArrival = arrivals.some((a) => EVENT_CLOSES[a.event ?? '']?.includes('bank_receipt'));
  let lotsAtBank = 0;
  let checkLot: string | null = null;

  for (const cl of shipmentChecklists(index, id)) {
    const s = cl.shipment;
    const items = activeItems(cl);
    if (!s || !items.length) continue;
    const shipmentId = s.shipment_id;
    const supplier = s.supplier_id ?? deal.supplier_id;
    const latest = (f: (i: ChecklistItem) => string | null | undefined) => maxDate(...items.map(f));
    const changed = (i: ChecklistItem) => (i.latestFinal ?? i.latestDraft)?.updated_at.slice(0, 10) ?? null;
    const base = { of: shipmentId, entityId: shipmentId, shipmentId };

    // 1. Drafts the supplier has not sent, from the day the vessel left.
    const lacking = items.filter((i) => !i.latestDraft && !i.latestFinal).map((i) => i.type);
    const before = spare.length;
    const missing = gone(s) ? take(lacking).sort(byDoc) : lacking;
    if (spare.length < before && !checkLot) checkLot = shipmentId;
    if (gone(s) && missing.length) {
      const left = s.actual_departure ?? etdOf(s) ?? fieldSince(index, shipmentId, 'shipment_status', s.created_at);
      const [top, ...rest] = missing;
      add({
        ...base,
        kind: 'drafts_missing',
        interval: r.drafts_missing_bd_after_departure,
        what: both((lg) => (lg === 'fr' ? `${docName(top, lg)} pas envoyé${docFem(top) ? 'e' : ''}` : `${docName(top, lg)} not sent`)),
        detail: !rest.length
          ? null
          : both((lg) => {
              if (rest.length > 4) return lg === 'fr' ? `manquent aussi ${rest.length} autres documents` : `${rest.length} other documents also missing`;
              const list = rest.map((t) => docShort(t, lg)).join(', ');
              return lg === 'fr' ? `${rest.length > 1 ? 'manquent' : 'manque'} aussi : ${list}` : `also missing: ${list}`;
            }),
        holder: 'supplier',
        companyId: supplier,
        since: left,
        sinceNote: hasDeparted(s) ? onDay('vessel left', 'navire parti le', left) : onDay('departure planned', 'départ prévu le', left),
        limit: bd(left, r.drafts_missing_bd_after_departure),
        action: CHASE('request_draft_documents'),
        docTypes: missing,
      });
    }
    if (!hasCustomer) continue;

    // 2. Corrections the customer asked for.
    const wrong = items.filter((i) => i.status === 'corrections_requested');
    const toCorrect = take(wrong.map((i) => i.type)).sort(byDoc);
    if (toCorrect.length) {
      const docs = wrong.filter((i) => toCorrect.includes(i.type)).map((i) => i.latestDraft!).sort((a, b) => byDoc(a.document_type, b.document_type));
      const since = minDate(...docs.map((d) => d.corrections_requested_date)) ?? docs[0].updated_at.slice(0, 10);
      const [top, ...rest] = toCorrect;
      const asked = firstClause(docs[0].correction_details);
      add({
        ...base,
        kind: 'corrections',
        interval: r.corrections_bd,
        what: both((lg) => (lg === 'fr' ? `${docName(top, lg)} corrigé${docFem(top) ? 'e' : ''} pas renvoyé${docFem(top) ? 'e' : ''}` : `Corrected ${docName(top, lg)} not sent`)),
        detail: rest.length ? both((lg) => (lg === 'fr' ? `à corriger aussi : ${docList(rest, lg)}` : `also to correct: ${docList(rest, lg)}`)) : asked ? L(asked, asked) : null,
        holder: 'supplier',
        companyId: supplier,
        since,
        sinceNote: onDay('asked', 'demandé le', since),
        limit: bd(since, r.corrections_bd),
        action: CHASE('request_corrected_documents'),
        docTypes: toCorrect,
        docIds: docs.map((d) => d.document_id),
      });
    }

    // 3. Drafts complete, not yet sent to the customer.
    const ready = items.filter((i) => i.status === 'draft_received');
    if (ready.length && !lacking.length) {
      const since = maxDate(...ready.map((i) => i.latestDraft?.received_date)) ?? today;
      const types = ready.map((i) => i.type).sort(byDoc);
      add({
        ...base,
        kind: 'drafts_to_send',
        interval: r.drafts_to_customer_bd,
        what: types.length === 1 ? both((lg) => (lg === 'fr' ? `${docName(types[0], lg)} reçu${docFem(types[0]) ? 'e' : ''}, à envoyer au client` : `${docName(types[0], lg)} received, to send to the customer`)) : L('Documents received, to send to the customer', 'Documents reçus, à envoyer au client'),
        detail: types.length > 1 ? both((lg) => docList(types, lg)) : null,
        holder: 'me',
        companyId: deal.customer_id,
        who: deal.customer_id ? both((lg) => `${lg === 'fr' ? 'pour' : 'for'} ${shortCompany(index, deal.customer_id)}`) : null,
        since,
        sinceNote: onDay('received', types.length === 1 ? 'reçu le' : 'reçus le', since),
        limit: bd(since, r.drafts_to_customer_bd),
        action: PREPARE('send_drafts_to_customer'),
        docTypes: types,
        docIds: ready.map((i) => i.latestDraft!.document_id),
      });
    }

    // 4. Sent to the customer, not approved.
    const waiting = items.filter((i) => i.status === 'sent_to_customer');
    if (waiting.length && !approvalArrival) {
      const since = maxDate(...waiting.map((i) => i.latestDraft?.sent_to_customer_date)) ?? latest(changed) ?? today;
      add({
        ...base,
        kind: 'approval',
        interval: r.customer_approval_bd,
        what: L('Customer has not approved the documents', "Client n'a pas approuvé les documents"),
        detail: both((lg) => (lg === 'fr' ? `${waiting.length} document${waiting.length > 1 ? 's' : ''} envoyé${waiting.length > 1 ? 's' : ''}` : `${waiting.length} document${waiting.length > 1 ? 's' : ''} sent`)),
        holder: 'customer',
        companyId: deal.customer_id,
        since,
        sinceNote: onDay('sent', 'envoyés le', since),
        limit: bd(since, r.customer_approval_bd),
        action: CHASE('request_customer_approval'),
        docTypes: waiting.map((i) => i.type).sort(byDoc),
        docIds: waiting.map((i) => i.latestDraft!.document_id),
      });
    }

    // 5. Everything approved, originals not issued.
    const settled = items.every((i) => i.status === 'approved' || !!i.latestFinal);
    const noFinal = items.filter((i) => !i.latestFinal).map((i) => i.type);
    const finals = settled && items.some((i) => i.status === 'approved') ? take(noFinal).sort(byDoc) : [];
    if (finals.length) {
      const since = latest((i) => i.latestDraft?.customer_approval_date) ?? latest(changed) ?? today;
      add({
        ...base,
        kind: 'finals_missing',
        interval: r.finals_missing_bd_after_approval,
        what: finals.length === 1 ? both((lg) => (lg === 'fr' ? `Original pas envoyé : ${docName(finals[0], lg)}` : `Original not sent: ${docName(finals[0], lg)}`)) : L(`Originals not sent (${finals.length})`, `Originaux pas envoyés (${finals.length})`),
        detail: finals.length > 1 ? both((lg) => docList(finals, lg)) : null,
        holder: 'supplier',
        companyId: supplier,
        since,
        sinceNote: onDay('approved by the customer', 'accord client le', since),
        limit: bd(since, r.finals_missing_bd_after_approval),
        action: CHASE('request_final_documents'),
        docTypes: finals,
      });
    }

    // 6. Originals received, not sent on.
    if (items.every((i) => i.latestFinal)) {
      const kept = items.filter((i) => i.status === 'final_received');
      if (kept.length && !arrivals.some((a) => a.event === 'documents_sent_to_bank')) {
        const since = maxDate(...kept.map((i) => i.latestFinal!.final_version_received_date ?? i.latestFinal!.received_date)) ?? today;
        add({
          ...base,
          kind: 'finals_to_bank',
          interval: r.finals_to_bank_bd,
          what: viaBank ? L('Originals to send to the bank', 'Originaux à envoyer à la banque') : L('Originals to send to the customer', 'Originaux à envoyer au client'),
          detail: both((lg) => docList(kept.map((i) => i.type), lg)),
          holder: 'me',
          companyId: supplier,
          since,
          sinceNote: onDay('received', 'reçus le', since),
          limit: bd(since, r.finals_to_bank_bd),
          action: RECORD('Sent', 'Envoyés'),
          docTypes: kept.map((i) => i.type).sort(byDoc),
          docIds: kept.map((i) => i.latestFinal!.document_id),
        });
      }
      const atBank = items.filter((i) => i.status === 'sent_to_bank');
      if (viaBank && !kept.length && atBank.length && !bankArrival) {
        const since = maxDate(...atBank.map((i) => i.latestFinal!.sent_to_bank_date)) ?? latest(changed) ?? today;
        add({
          ...base,
          kind: 'bank_receipt',
          interval: 1,
          what: L('Bank has not confirmed the originals', "Banque n'a pas confirmé les originaux"),
          holder: 'bank',
          who: L("customer's bank", 'banque du client'),
          since,
          sinceNote: onDay('sent', 'envoyés le', since),
          limit: bd(since, r.bank_bd),
          action: CHASE('request_bank_receipt', 'bank'),
          docTypes: atBank.map((i) => i.type).sort(byDoc),
          docIds: atBank.map((i) => i.latestFinal!.document_id),
        });
      }
      if (items.every((i) => i.status === 'received_by_bank' || i.status === 'released')) lotsAtBank++;
    }
  }

  // ---------------------------------------------------------------- payments
  const payments = (index.paymentsByDeal.get(id) ?? []).filter((p) => !p.archived && p.payment_status !== 'cancelled');
  const paymentArrival = arrivals.some((a) => a.type === 'payment_proof' || a.event === 'payment_received');
  const open = payments.filter((p) => p.payment_status !== 'paid');
  const amountOf = (p: Payment, lg: Lang) => {
    const n = outstanding(p);
    return n > 0 ? money(n, p.currency ?? deal.currency, lg) : null;
  };
  const incoming = (p: Payment, since: string, limit: string, note: Label | null) => {
    if (paymentArrival) return;
    const name = paymentName(p);
    add({
      kind: 'payment_in',
      of: p.payment_id,
      interval: r.payment_days_before,
      entityId: p.payment_id,
      what: both((lg) => {
        const a = amountOf(p, lg);
        if (lg === 'fr') return `${name.fr}${a ? ` de ${a}` : ''} pas reçu${name.f ? 'e' : ''}`;
        return `${name.en}${a ? ` of ${a}` : ''} not received`;
      }),
      holder: p.counterparty_id && p.counterparty_id === deal.supplier_id ? 'supplier' : 'customer',
      companyId: p.counterparty_id ?? deal.customer_id,
      since,
      sinceNote: note,
      limit,
      action: CHASE('request_payment_confirmation'),
    });
  };
  for (const p of open.filter((x) => x.payment_direction === 'incoming' && x.due_date && x.due_date <= today)) incoming(p, p.due_date!, p.due_date!, onDay('due', 'échu le', p.due_date));
  // Payment against documents: no due date, but due once the bank has them. Each lot at the bank calls for one payment.
  if (lotsAtBank) {
    const paidLots = payments.filter((p) => p.payment_direction === 'incoming' && p.payment_status === 'paid' && p.payment_type !== 'advance' && p.payment_type !== 'commission').length;
    const datedLots = open.filter((p) => p.payment_direction === 'incoming' && p.due_date && p.payment_type !== 'advance' && p.payment_type !== 'commission').length;
    const undated = open.filter((p) => p.payment_direction === 'incoming' && !p.due_date && p.payment_type !== 'advance' && p.payment_type !== 'commission').sort((a, b) => a.created_at.localeCompare(b.created_at) || a.payment_id.localeCompare(b.payment_id));
    const receipts = (index.documentsByDeal.get(id) ?? []).filter((d) => !d.archived && d.bank_receipt_date).map((d) => d.bank_receipt_date!);
    const atBank = maxDate(...receipts);
    for (const p of undated.slice(0, Math.max(0, lotsAtBank - paidLots - datedLots))) {
      const since = atBank ?? p.created_at.slice(0, 10);
      incoming(p, since, bd(since, r.bank_bd), onDay('bank has the originals since', 'originaux à la banque le', atBank));
    }
  }
  for (const p of open.filter((x) => x.payment_direction === 'outgoing' && x.due_date && today >= addDays(x.due_date, -r.payment_days_before))) {
    const past = p.due_date! < today;
    const name = paymentName(p);
    add({
      kind: 'payment_out',
      of: `${p.payment_id}:${p.due_date}`,
      interval: 1,
      entityId: p.payment_id,
      what: both((lg) => {
        const a = amountOf(p, lg);
        if (lg === 'fr') return `${name.fr}${a ? ` de ${a}` : ''} à payer`;
        return `${name.en}${a ? ` of ${a}` : ''} to pay`;
      }),
      holder: 'me',
      companyId: p.counterparty_id,
      who: p.counterparty_id ? both((lg) => `${lg === 'fr' ? 'à' : 'to'} ${shortCompany(index, p.counterparty_id)}`) : null,
      since: past ? p.due_date : null,
      sinceNote: past ? onDay('due', 'échu le', p.due_date) : onDay('before', 'avant le', p.due_date),
      deadline: past ? null : p.due_date,
      limit: p.due_date,
      action: RECORD('Paid', 'Payé'),
    });
  }

  // ---------------------------------------------------------------- received, waiting for his check
  const CHECK = (href: string): MissingAction => ({ type: 'check', label: L('Check', 'Vérifier'), href });
  const onlyLot = shipments.length === 1 ? shipments[0].shipment_id : null;
  if (waitingCheck.length) {
    const types = waitingCheck.map((a) => a.type).sort(byDoc);
    const since = minDate(...waitingCheck.map((a) => a.since))!;
    const one = types.length === 1;
    add({
      kind: 'received',
      of: waitingCheck.map((a) => a.review.extraction_id).sort()[0],
      interval: 1,
      shipmentId: onlyLot ?? checkLot,
      what: one ? both((lg) => (lg === 'fr' ? `${docName(types[0], lg)} reçu${docFem(types[0]) ? 'e' : ''}, à vérifier` : `${docName(types[0], lg)} received, to check`)) : L(`${types.length} documents received, to check`, `${types.length} documents reçus, à vérifier`),
      detail: one ? null : both((lg) => docList(types, lg)),
      holder: 'me',
      since,
      action: CHECK(one ? routes.review(waitingCheck[0].review.extraction_id) : routes.inbox()),
      docTypes: types,
      reviewIds: waitingCheck.map((a) => a.review.extraction_id),
    });
  }
  for (const a of arrivals.filter((x) => !SHIPPING.has(x.type))) {
    const known = DOC[a.type];
    add({
      kind: 'received',
      of: a.review.extraction_id,
      interval: 1,
      shipmentId: onlyLot,
      what: known
        ? both((lg) => (lg === 'fr' ? `${docName(a.type, lg)} reçu${docFem(a.type) ? 'e' : ''}, à vérifier` : `${docName(a.type, lg)} received, to check`))
        : (EVENT_WHAT[a.event ?? ''] ?? (a.review.source_kind === 'document' ? L('Document received, to check', 'Document reçu, à vérifier') : L('Message received, to check', 'Message reçu, à vérifier'))),
      holder: 'me',
      since: a.since,
      action: CHECK(routes.review(a.review.extraction_id)),
      reviewIds: [a.review.extraction_id],
    });
  }

  // ---------------------------------------------------------------- his own reminders on this contract
  for (const t of ctx.tasks.get(id) ?? []) {
    const c = t.rule_id === 'communication_follow_up' ? index.db.communications.find((x) => x.communication_id === t.related_entity_id) : undefined;
    const text = c ? (c.identified_action ?? c.short_summary ?? c.subject ?? t.description) : t.description;
    const due = t.due_date;
    add({
      kind: 'reminder',
      of: t.task_id,
      interval: 1,
      entityId: t.task_id,
      shipmentId: t.shipment_id,
      what: L(text, text),
      holder: 'me',
      companyId: t.related_company_id,
      who: t.related_company_id ? both((lg) => `${lg === 'fr' ? 'avec' : 'with'} ${shortCompany(index, t.related_company_id)}`) : null,
      since: due && due <= today ? due : null,
      sinceNote: L('your reminder', 'votre rappel'),
      deadline: due && due > today ? due : null,
      limit: due,
      action: { type: 'done', label: L('Done', 'Fait') },
    });
  }
  return out;
}

/** The first thing asked for, when the request is long ("Consignee must read …; notify party …"). */
function firstClause(text: string | null): string | null {
  const t = text?.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  if (t.length <= 70) return t;
  const cut = t.split(/(?<=\S)\s*[;\n]\s*|(?<=[a-zà-ÿ)'’"»])\.\s+/)[0];
  return cut.length < t.length ? `${cut}…` : t;
}

// ============================================================================ the overview

const KIND_RANK = new Map(MISSING_KINDS.map((k, i) => [k, i]));

/** Within one line: what arrived, then what is late or has a close deadline, then the rest; in each, what blocks the others first. */
function byChain(a: MissingItem, b: MissingItem): number {
  const g = (i: MissingItem) => (i.kind === 'received' ? 0 : i.soon || (i.late && !i.chaseFresh) ? 1 : 2);
  return g(a) - g(b) || KIND_RANK.get(a.kind)! - KIND_RANK.get(b.kind)! || (a.since ?? a.deadline ?? '9').localeCompare(b.since ?? b.deadline ?? '9') || a.key.localeCompare(b.key);
}

/** 0 arrived and waits for his check, 1 fixed deadline within two working days, 2 past the limit, 3 the rest. */
function urgency(i: MissingItem): number {
  if (i.kind === 'received') return 0;
  if (i.soon) return 1;
  if (i.late && !i.chaseFresh) return 2;
  return i.chaseFresh ? 4 : 3;
}

function byUrgency(a: MissingItem, b: MissingItem): number {
  const u = urgency(a) - urgency(b);
  if (u) return u;
  return (a.since ?? a.deadline ?? '9999').localeCompare(b.since ?? b.deadline ?? '9999') || KIND_RANK.get(a.kind)! - KIND_RANK.get(b.kind)! || a.key.localeCompare(b.key);
}

/** Every missing thing, hidden ones included. */
export function missingItems(index: DbIndex, today: string, settings: AppSettings, deals: Deal[] = index.db.deals.filter(dealInProgress)): MissingItem[] {
  const reviews = new Map<string, ExtractionReview[]>();
  for (const r of pendingReviews(index)) if (r.proposed_deal_id) reviews.set(r.proposed_deal_id, [...(reviews.get(r.proposed_deal_id) ?? []), r]);
  const tasks = new Map<string, Task[]>();
  for (const t of index.db.tasks) {
    if (!t.deal_id || !isActionableToday(t, today) || (t.source === 'rule' && t.rule_id !== 'communication_follow_up')) continue;
    tasks.set(t.deal_id, [...(tasks.get(t.deal_id) ?? []), t]);
  }
  const ctx: Ctx = { index, today, settings, reviews, tasks };
  return deals.flatMap((d) => itemsOf(d, ctx));
}

export function missingOverview(index: DbIndex, today: string, settings: AppSettings, deals: Deal[] = index.db.deals.filter(dealInProgress)): MissingOverview {
  const all = missingItems(index, today, settings, deals);
  const byDeal = new Map<string, MissingItem[]>();
  for (const i of all) if (!i.hidden) byDeal.set(i.dealId, [...(byDeal.get(i.dealId) ?? []), i]);

  const lines: MissingLine[] = [];
  for (const deal of deals) {
    const items = byDeal.get(deal.deal_id);
    if (!items) continue;
    const lots = (index.shipmentsByDeal.get(deal.deal_id) ?? []).filter((s) => !s.archived).length;
    const groups = new Map<string | null, MissingItem[]>();
    for (const i of items) {
      const k = lots > 1 ? i.shipmentId : null;
      groups.set(k, [...(groups.get(k) ?? []), i]);
    }
    // Things about the whole contract join the most urgent lot, so a contract never has a line without a lot beside its lots.
    const whole = groups.get(null);
    if (whole && groups.size > 1) {
      groups.delete(null);
      const first = [...groups.entries()].sort((a, b) => byUrgency([...a[1]].sort(byChain)[0], [...b[1]].sort(byChain)[0]))[0][0];
      groups.set(first, [...groups.get(first)!, ...whole]);
    }
    for (const [shipmentId, list] of groups) {
      const shipment = shipmentId ? (index.shipments.get(shipmentId) ?? null) : null;
      lines.push({ key: `${deal.deal_id}:${shipmentId ?? ''}`, deal, shipment, lot: lotLabel(deal, shipment, lots), items: [...list].sort(byChain) });
    }
  }
  lines.sort((a, b) => byUrgency(a.items[0], b.items[0]) || a.deal.deal_reference.localeCompare(b.deal.deal_reference));
  const withLines = new Set(lines.map((l) => l.deal.deal_id));
  return {
    deals,
    lines,
    dealsWithLines: withLines.size,
    snoozed: all.filter((i) => i.hidden?.why === 'snoozed'),
    quiet: deals.filter((d) => !withLines.has(d.deal_id)),
    unfiled: pendingReviews(index).filter((r) => !r.proposed_deal_id || !index.deals.has(r.proposed_deal_id)),
  };
}

/**
 * The lines where somebody in particular has something to do, with that thing in front.
 * "Moi" therefore shows a payment he must make even when the line's first item is with the supplier.
 */
export function linesFor(lines: MissingLine[], holder: Holder | null): MissingLine[] {
  if (!holder) return lines;
  return lines
    .filter((l) => l.items.some((i) => i.holder === holder))
    .map((l) => ({ ...l, items: [...l.items.filter((i) => i.holder === holder).sort(byUrgency), ...l.items.filter((i) => i.holder !== holder)] }))
    .sort((a, b) => byUrgency(a.items[0], b.items[0]) || a.deal.deal_reference.localeCompare(b.deal.deal_reference));
}

/** Which tab of the contract shows what an item is about. */
export function tabFor(kind: MissingKind): string | undefined {
  switch (kind) {
    case 'contract_to_prepare':
    case 'contract_to_send':
    case 'contract_received':
    case 'internal_signature':
    case 'counterparty_signature':
    case 'amendment':
      return 'contracts';
    case 'booking_to_request':
    case 'booking_request_to_send':
    case 'booking_awaited':
    case 'doc_cutoff':
      return 'booking';
    case 'loading':
    case 'departure':
      return 'shipping';
    case 'drafts_missing':
    case 'corrections':
    case 'drafts_to_send':
    case 'approval':
    case 'finals_missing':
    case 'finals_to_bank':
    case 'bank_receipt':
      return 'documents';
    case 'payment_in':
    case 'payment_out':
      return 'payments';
    default:
      return undefined;
  }
}

// One computation per change, shared by the menu, the opening screen and the contract pages.
const memo = new WeakMap<DbIndex, { today: string; settings: AppSettings; deals: Deal[] | undefined; value: MissingOverview }>();

export function cachedOverview(index: DbIndex, today: string, settings: AppSettings, deals?: Deal[]): MissingOverview {
  const m = memo.get(index);
  if (m && m.today === today && m.settings === settings && m.deals === deals) return m.value;
  const value = missingOverview(index, today, settings, deals);
  memo.set(index, { today, settings, deals, value });
  return value;
}
