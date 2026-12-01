/**
 * Commercial events, detected from explicit wording only.
 *  - Approval must be stated ("we approve…", "nous approuvons…"); silence, "no comments" or a
 *    corrected document are never an approval, and negated or conditional sentences are excluded.
 *  - Payments need explicit payment evidence (MT103, "payment has been made", "virement effectué").
 *    An invoice is never evidence of payment.
 */
import type { DocumentStage, DocumentType } from '../domain/enums';
import { isShippingDocument } from '../domain/catalog';
import { documentTypesIn } from './facts';
import { clip, sentences } from './text';
import type { CommercialEvent, DetectedEvent, Line, SignatureParty, SourceKind } from './types';

export type EventContext = {
  kind: SourceKind;
  type: DocumentType;
  stage: DocumentStage;
  signatures: SignatureParty[];
  /** The message was written by us (outgoing): it cannot carry the counterparty's approval. */
  fromUs: boolean;
  senderIsBank: boolean;
  hasBookingReference: boolean;
};

const APPROVE = /\b(?:we|i)\s+(?:hereby\s+|herewith\s+|now\s+)?(?:approve|accept)\b|\b(?:we|i)\s+(?:hereby\s+)?confirm\s+(?:our\s+)?approval\b|\b(?:is|are|have\s+been|has\s+been|hereby)\s+approved\b|^\s*approved\b|\bnous\s+(?:approuvons|validons|acceptons)\b|\bbon\s+pour\s+accord\b|\b(?:est|sont)\s+(?:approuv[ée]e?s?|valid[ée]e?s?)\b/i;
const APPROVE_NEG = /\b(?:not|never|cannot|can\s?not|unable|before|until|once|unless|if|pending|awaiting|await|yet\s+to|would|could|should|will|shall|to\s+approve|for\s+(?:your\s+)?approval|please\s+approve|kindly\s+approve|request(?:ing|ed)?\s+(?:your\s+)?approval|pas|avant|d[èe]s\s+que|lorsque|si|sans|attente|approbation|merci\s+d['’]approuver)\b|n['’]t\b|n['’]\w+\s+pas\b/i;

const CORRECT = /\bplease\s+(?:correct|amend|change|revise|modify|rectify|update)\b|\b(?:kindly|could\s+you|can\s+you)\s+(?:correct|amend|change|revise|modify|rectify)\b|\b(?:corrections?|amendments?|changes?)\s+(?:are\s+|is\s+)?(?:required|needed|requested|necessary)\b|\bmust\s+(?:read|show|state|be\s+corrected|be\s+amended)\b|\bshould\s+(?:read|show|state)\b|\bto\s+be\s+(?:corrected|amended)\b|\b(?:merci\s+de|veuillez|pri[èe]re\s+de)\s+(?:corriger|modifier|rectifier)\b|\b[àa]\s+corriger\b|\bdoit\s+(?:indiquer|mentionner|[êe]tre\s+corrig[ée]e?)\b/i;
const CORRECT_NEG = /\bno\s+(?:further\s+)?(?:corrections?|changes?|amendments?)\b|\baucune\s+(?:correction|modification)\b|\bnothing\s+to\s+(?:correct|change)\b|\bcorrections?\s+(?:as\s+requested|made|done|applied)\b/i;

const BOOKING_CONFIRMED = /\bwe\s+(?:hereby\s+)?confirm\b|\bbooking\s+(?:is\s+|has\s+been\s+)?confirmed\b|\bconfirmation\s+(?:of|de)\s+(?:the\s+)?(?:booking|r[ée]servation)\b|\bbooking\s+confirmation\b|\bnous\s+confirmons\b|\br[ée]servation\s+confirm[ée]e\b/i;
const BOOKING_NOT_FIRM = /\b(?:provisional|subject\s+to|pending|not\s+(?:yet\s+)?confirmed|on\s+request|unconfirmed|tentative|waiting\s+list|provisoire|sous\s+r[ée]serve|non\s+confirm[ée]e)\b/i;

const SENT_TO_BANK = /\b(?:documents?|originals?)\s+(?:have\s+been\s+|were\s+|are\s+)?(?:sent|presented|submitted|lodged|handed\s+over|couriered|delivered)\s+to\s+(?:the\s+|your\s+|our\s+)?bank\b|\b(?:remis|transmis|d[ée]pos[ée]s?|envoy[ée]s?|pr[ée]sent[ée]s?)\s+[àa]\s+(?:la\s+|notre\s+|votre\s+)?banque\b/i;
const BANK_RECEIVED = /\b(?:acknowledge|confirm)\s+(?:the\s+)?receipt\s+of\s+(?:the\s+)?(?:original\s+|following\s+)?(?:shipping\s+)?documents\b|\b(?:have|has)\s+(?:duly\s+)?received\s+(?:the\s+)?(?:original\s+|following\s+)?(?:shipping\s+)?documents\b|\baccusons\s+(?:bonne\s+)?r[ée]ception\b|\b(?:avons|a)\s+bien\s+re[çc]u\s+(?:les\s+)?(?:documents?|originaux)\b/i;
const RELEASED = /\b(?:documents?|originals?)\s+(?:have\s+been\s+|were\s+|are\s+)?released\b|\btelex\s+release\b|\b(?:documents?\s+)?(?:remis|lib[ée]r[ée]s?|d[ée]livr[ée]s?)\s+(?:au|[àa]\s+l['’])\s*(?:tir[ée]|acheteur|client|importateur)\b/i;
const NEG_GENERIC = /\b(?:not\s+yet|not|will|shall|expected|scheduled|pending|awaiting|please|kindly|pas\s+encore|pas|pr[ée]vu|en\s+attente|merci\s+de|sera|seront|serons|devront?)\b/i;

const PAYMENT = /\bMT\s?103\b|\bwe\s+have\s+(?:today\s+)?(?:paid|remitted|transferred|effected\s+(?:the\s+)?payment|made\s+(?:the\s+)?payment)\b|\bpayment\s+(?:has\s+been|was)\s+(?:made|effected|executed|sent|released|remitted|credited|received)\b|\b(?:funds|amount)\s+(?:has\s+been|have\s+been|was|were)\s+(?:credited|received|transferred|remitted)\b|\bconfirmation\s+of\s+(?:our\s+)?payment\b|\bnous\s+avons\s+(?:effectu[ée]|proc[ée]d[ée]\s+au|r[ée]gl[ée]|pay[ée]|vir[ée])\b|\bvirement\s+(?:a\s+[ée]t[ée]\s+)?(?:effectu[ée]|ex[ée]cut[ée]|[ée]mis)\b|\bpaiement\s+(?:a\s+[ée]t[ée]\s+)?effectu[ée]\b/i;
const PAYMENT_NEG = /\b(?:will|shall|not|yet\s+to|pending|awaiting|due\s+(?:on|by|date)|please\s+(?:pay|transfer|remit|send|settle)|kindly\s+(?:pay|transfer|remit|send|settle)|send\s+(?:us\s+)?(?:the\s+)?(?:MT\s?103|swift)|request|reminder|overdue|pas\s+encore|en\s+attente|merci\s+de\s+(?:payer|r[ée]gler|nous\s+envoyer))\b/i;

const DEPARTED = /\b(?:vessel|ship|navire|m\/v|mv)\b.{0,50}\b(?:has\s+)?(?:sailed|departed|left)\b|\b(?:sailed|departed)\s+(?:from\s+)?[A-Z][A-Za-z]+\s+on\b|\ba\s+(?:appareill[ée]|quitt[ée]\s+le\s+port)\b/i;
const DEPARTED_NEG = /\b(?:not|yet|delayed|will|expected|scheduled|planned|estimated|ETD|pas|pr[ée]vu|retard)\b/i;

type Hit = { sentence: string; page: number | null };

function scan(lines: Line[], re: RegExp, neg: RegExp | null): Hit[] {
  const out: Hit[] = [];
  for (const l of lines) {
    for (const s of sentences(l.text)) {
      if (re.test(s) && !(neg && neg.test(s))) out.push({ sentence: s, page: l.page });
    }
  }
  return out;
}

/** The requested changes: correction sentences plus the numbered or bulleted lines that follow them. */
function correctionDetails(lines: Line[]): string | null {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!CORRECT.test(l.text) || CORRECT_NEG.test(l.text)) continue;
    if (!out.includes(l.text)) out.push(l.text);
    for (let j = i + 1; j < lines.length && /^\s*(?:\d{1,2}[.)]|[-*•–])\s+/.test(lines[j].text); j++) {
      if (!out.includes(lines[j].text)) out.push(lines[j].text);
    }
  }
  return out.length ? out.join('\n') : null;
}

export function detectEvents(lines: Line[], ctx: EventContext): DetectedEvent[] {
  const events: DetectedEvent[] = [];
  const push = (event: CommercialEvent, hit: Hit | null, details: string | null = null) => {
    if (!events.some((e) => e.event === event)) events.push({ event, evidence: hit ? clip(hit.sentence) : '', page: hit?.page ?? null, details });
  };
  const message = ctx.kind !== 'document';

  if (message && !ctx.fromUs) {
    const corrections = scan(lines, CORRECT, CORRECT_NEG);
    if (corrections.length) push('corrections_requested', corrections[0], correctionDetails(lines));
    const approvals = scan(lines, APPROVE, APPROVE_NEG);
    // A message that asks for corrections is not an approval of the same set.
    if (approvals.length && !corrections.length) push('approval', approvals[0]);
  }

  if (ctx.type !== 'commercial_invoice' && ctx.type !== 'proforma_invoice') {
    const pay = scan(lines, PAYMENT, PAYMENT_NEG);
    if (pay.length && (message || ctx.type === 'payment_proof')) push('payment_received', pay[0]);
  }

  if (message || ctx.type === 'bank_document') {
    const received = scan(lines, BANK_RECEIVED, NEG_GENERIC);
    if (received.length && (ctx.senderIsBank || received.some((h) => /\bbank|banque\b/i.test(h.sentence)) || lines.some((l) => /\b(?:remise\s+documentaire|documentary\s+collection|trade\s+finance)\b/i.test(l.text)))) {
      push('documents_received_by_bank', received[0]);
    }
    const sent = scan(lines, SENT_TO_BANK, NEG_GENERIC);
    if (sent.length) push('documents_sent_to_bank', sent[0]);
    const released = scan(lines, RELEASED, NEG_GENERIC);
    if (released.length) push('documents_released', released[0]);
  }

  const departed = scan(lines, DEPARTED, DEPARTED_NEG);
  if (departed.length && (message || ctx.type === 'bill_of_lading')) push('vessel_departed', departed[0]);

  if (ctx.type === 'booking_confirmation' && ctx.hasBookingReference) {
    const title = lines.slice(0, 10);
    const firm = scan(lines, BOOKING_CONFIRMED, BOOKING_NOT_FIRM);
    if (firm.length && !title.some((l) => BOOKING_NOT_FIRM.test(l.text))) push('booking_confirmed', firm[0]);
  }

  if (ctx.type === 'purchase_contract' || ctx.type === 'sales_contract' || ctx.type === 'contract_amendment') {
    if (ctx.signatures.length) push('contract_signed', { sentence: ctx.signatures.map((s) => s.evidence).join(' · '), page: ctx.signatures[0].page });
    else push('contract_received', null);
  }

  if (isShippingDocument(ctx.type)) {
    if (ctx.stage === 'draft') push('draft_documents_received', null);
    else if (ctx.stage === 'final') push('final_documents_received', null);
  }
  return events;
}

const PRIORITY: CommercialEvent[] = [
  'payment_received',
  'payment_made',
  'approval',
  'corrections_requested',
  'documents_received_by_bank',
  'documents_released',
  'documents_sent_to_bank',
  'booking_confirmed',
  'contract_signed',
  'vessel_departed',
  'final_documents_received',
  'draft_documents_received',
  'contract_received',
];

export function primaryEvent(events: DetectedEvent[]): CommercialEvent | null {
  return [...events].sort((a, b) => PRIORITY.indexOf(a.event) - PRIORITY.indexOf(b.event))[0]?.event ?? null;
}

/** Which documents an event sentence is about: types, references and version mentioned. */
export function eventSubject(text: string): { types: DocumentType[]; version: number | null; allDrafts: boolean } {
  const types = documentTypesIn(text);
  const v = /\b(?:version|v\.?)\s*(\d{1,2})\b|\(v(\d{1,2})\)/i.exec(text);
  const version = v ? Number(v[1] ?? v[2]) : null;
  const allDrafts = /\b(?:draft|shipping)\s+documents\b|\bdocuments\s+provisoires\b|\bthe\s+(?:draft\s+)?set\b|\ball\s+(?:the\s+)?(?:draft\s+)?documents\b/i.test(text) && !types.length;
  return { types, version, allDrafts };
}
