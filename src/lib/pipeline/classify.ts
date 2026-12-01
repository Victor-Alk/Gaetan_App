/**
 * Deterministic classification: document type (English and French keywords), stage (draft,
 * copy, original/final) and signature evidence. Titles weigh more than mentions in the body.
 */
import type { DocumentStage, DocumentType } from '../domain/enums';
import type { Db } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { mentionsUs } from './companies';
import { clip, labelValue } from './text';
import type { Classification, Line, SignatureParty, SourceKind } from './types';

const TYPE_RULES: { type: DocumentType; re: RegExp; label: string }[] = [
  { type: 'contract_amendment', re: /\b(?:contract\s+amendment|amendment\s+(?:no\.?|n°|number|to\s+(?:the\s+)?contract)|addendum|avenant)\b/i, label: 'AMENDMENT / AVENANT' },
  { type: 'purchase_contract', re: /\b(?:purchase\s+contract|purchase\s+agreement|contrat\s+d['’]achat)\b/i, label: 'PURCHASE CONTRACT / CONTRAT D’ACHAT' },
  { type: 'sales_contract', re: /\b(?:sales?\s+contract|sales?\s+agreement|contrat\s+de\s+vente)\b/i, label: 'SALES CONTRACT / CONTRAT DE VENTE' },
  { type: 'booking_confirmation', re: /\b(?:booking\s+confirmation|confirmation\s+of\s+booking|confirmation\s+de\s+r[ée]servation|booking\s+confirmed)\b/i, label: 'BOOKING CONFIRMATION' },
  { type: 'booking_request', re: /\b(?:booking\s+request|request\s+for\s+booking|demande\s+de\s+r[ée]servation)\b/i, label: 'BOOKING REQUEST' },
  { type: 'bill_of_lading', re: /\b(?:bill\s+of\s+lading|connaissement|sea\s*waybill)\b|(?:^|\s)B\/L(?=\s|$|[:.,])/i, label: 'BILL OF LADING / CONNAISSEMENT' },
  { type: 'packing_list', re: /\b(?:packing\s+list|liste\s+de\s+colisage)\b/i, label: 'PACKING LIST' },
  { type: 'phytosanitary_certificate', re: /\bphyto[- ]?sanita(?:ry|ire)\b/i, label: 'PHYTOSANITARY' },
  { type: 'certificate_of_origin', re: /\b(?:certificate\s+of\s+origin|certificat\s+d['’]origine)\b/i, label: 'CERTIFICATE OF ORIGIN' },
  { type: 'fumigation_certificate', re: /\b(?:fumigation\s+certificate|certificate\s+of\s+fumigation|certificat\s+de\s+fumigation)\b/i, label: 'FUMIGATION' },
  { type: 'weight_certificate', re: /\b(?:weight\s+certificate|certificate\s+of\s+weight|certificat\s+de\s+poids)\b/i, label: 'WEIGHT CERTIFICATE' },
  { type: 'quality_certificate', re: /\b(?:quality\s+certificate|certificate\s+of\s+quality|certificat\s+de\s+qualit[ée])\b/i, label: 'QUALITY CERTIFICATE' },
  { type: 'inspection_certificate', re: /\b(?:inspection\s+certificate|certificate\s+of\s+inspection|certificat\s+d['’]inspection)\b/i, label: 'INSPECTION CERTIFICATE' },
  { type: 'certificate_of_analysis', re: /\b(?:certificate\s+of\s+analysis|certificat\s+d['’]analyse)\b/i, label: 'CERTIFICATE OF ANALYSIS' },
  { type: 'safety_data_sheet', re: /\b(?:safety\s+data\s+sheet|MSDS|fiche\s+de\s+donn[ée]es\s+de\s+s[ée]curit[ée])\b/i, label: 'SAFETY DATA SHEET' },
  { type: 'insurance_certificate', re: /\b(?:insurance\s+certificate|certificate\s+of\s+insurance|certificat\s+d['’]assurance)\b/i, label: 'INSURANCE CERTIFICATE' },
  { type: 'export_declaration', re: /\b(?:export\s+declaration|d[ée]claration\s+d['’]exportation)\b/i, label: 'EXPORT DECLARATION' },
  { type: 'proforma_invoice', re: /\b(?:pro-?\s?forma\s+invoice|facture\s+pro-?\s?forma)\b/i, label: 'PROFORMA INVOICE' },
  { type: 'commercial_invoice', re: /\b(?:commercial\s+invoice|facture\s+commerciale)\b|^\s*(?:invoice|facture)\b/i, label: 'COMMERCIAL INVOICE / FACTURE' },
  { type: 'payment_proof', re: /\b(?:MT\s?103|SWIFT\s+(?:copy|message|confirmation)|payment\s+confirmation|proof\s+of\s+payment|confirmation\s+de\s+(?:paiement|virement)|avis\s+de\s+(?:virement|cr[ée]dit|d[ée]bit))\b/i, label: 'PAYMENT CONFIRMATION / MT103' },
];

const TITLE_LINES = 8;

function scoreTypes(lines: Line[]): { type: DocumentType; score: number; label: string }[] {
  const scores = new Map<DocumentType, { score: number; label: string }>();
  // Headings: early lines that are not "Label: value" lines. The earlier the heading, the stronger.
  const title = lines.slice(0, TITLE_LINES).filter((l) => !/^[^:]{1,40}:\s/.test(l.text));
  for (const rule of TYPE_RULES) {
    let score = 0;
    const heading = title.find((l) => rule.re.test(l.text));
    if (heading) score += 10 + (TITLE_LINES - Math.min(heading.index, TITLE_LINES));
    let body = 0;
    for (const l of lines) if (l !== heading && rule.re.test(l.text)) body++;
    score += Math.min(body, 3);
    if (score) scores.set(rule.type, { score, label: rule.label });
  }
  const order = TYPE_RULES.map((r) => r.type);
  return [...scores.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.score - a.score || order.indexOf(a.type) - order.indexOf(b.type));
}

/** Stage from stamps and titles. A draft stamp wins over everything else. */
export function detectStage(lines: Line[], type: DocumentType): DocumentStage {
  const title = lines.slice(0, TITLE_LINES).map((l) => l.text);
  // Stamps are written in capitals ("DRAFT", "ORIGINAL"); ordinary words ("final destination") are not stamps.
  const zone = [...title, ...lines.filter((l) => l.text.length <= 60).map((l) => l.text)];
  const titleDraft = title.some((t) => /^\s*(?:revised\s+)?(?:draft|projet\s+de)\b/i.test(t) || /\b(?:draft\s+(?:bill|b\/l|certificate|invoice|packing|contract|document)|revised\s+draft)\b/i.test(t));
  if (titleDraft || zone.some((t) => /\b(?:DRAFT|PROVISOIRE|PROJET)\b/.test(t))) return 'draft';
  if (zone.some((t) => /\b(?:NON[- ]?NEGOTIABLE|NON[- ]?N[ÉE]GOCIABLE|COPY|COPIE)\b/.test(t))) return 'copy';
  if (zone.some((t) => /\b(?:ORIGINAL|FINAL|D[ÉE]FINITIF|D[ÉE]FINITIVE)\b/.test(t))) return 'final';
  if (type === 'payment_proof') return 'final';
  return 'unknown';
}

const SIGNED_LINE = /^(?:(?:duly\s+|electronically\s+)?signed|sign[ée])\s+(?:for\s+(?:and\s+on\s+behalf\s+of\s+)?(?:the\s+)?(seller|buyer|shipper|vendor|purchaser)|by|pour\s+(?:le\s+|l['’])?(vendeur|acheteur|chargeur)|par)\s*[:\-–]?\s*(.+)$/i;
const SLASH_S = /\/s\/\s*([A-Za-zÀ-ÿ][^/\n]{2,60})/;

function roleOf(raw: string | undefined): SignatureParty['role'] {
  const r = (raw ?? '').toLowerCase();
  if (r === 'seller' || r === 'vendor' || r === 'vendeur') return 'seller';
  if (r === 'buyer' || r === 'purchaser' || r === 'acheteur') return 'buyer';
  if (r === 'shipper' || r === 'chargeur') return 'shipper';
  return 'other';
}

function looksLikeName(s: string): boolean {
  const t = s.replace(/[_.\s-]+$/g, '').trim();
  if (t.length < 3 || /^[_\s.\-]+$/.test(t)) return false;
  return /[A-Za-zÀ-ÿ]{2,}/.test(t) && !/\b(?:date|name|nom|signature|stamp|cachet)\s*$/i.test(t);
}

/** Named signatures only ("Signed for the Seller: Yao Kouassi", "/s/ Name"). Blank lines are not signatures. */
export function detectSignatures(lines: Line[]): SignatureParty[] {
  const out: SignatureParty[] = [];
  for (const l of lines) {
    const m = SIGNED_LINE.exec(l.text);
    if (m && looksLikeName(m[3]) && !/\b(?:to\s+be|must\s+be|shall\s+be|will\s+be|not|un)signed\b/i.test(l.text)) {
      out.push({ role: roleOf(m[1] ?? m[2]), name: m[3].replace(/[_\s]+$/g, '').trim(), evidence: clip(l.text, 160), page: l.page });
      continue;
    }
    const s = SLASH_S.exec(l.text);
    if (s && looksLikeName(s[1])) {
      const pm = /\b(seller|buyer|shipper|vendeur|acheteur)\b/i.exec(l.text);
      out.push({ role: roleOf(pm?.[1]), name: s[1].trim(), evidence: clip(l.text, 160), page: l.page });
    }
  }
  return out;
}

/** Our role in a contract, from the Seller / Buyer lines. */
export function detectOurRole(lines: Line[], db: Db, settings: AppSettings): 'buyer' | 'seller' | null {
  const seller = labelValue(lines, ['seller', 'vendor', 'vendeur', 'the seller', 'le vendeur']);
  const buyer = labelValue(lines, ['buyer', 'purchaser', 'acheteur', 'the buyer', "l['’]acheteur"]);
  if (buyer && mentionsUs(buyer.value, db, settings)) return 'buyer';
  if (seller && mentionsUs(seller.value, db, settings)) return 'seller';
  return null;
}

export function classify(lines: Line[], kind: SourceKind, db: Db, settings: AppSettings): Classification {
  const ranked = scoreTypes(lines);
  let type: DocumentType = 'unknown';
  let reason: string | null = null;
  if (kind === 'document') {
    const top = ranked[0];
    if (top && top.score >= 10) {
      type = top.type;
      reason = `Title reads “${top.label}”`;
    } else if (top) {
      type = top.type;
      reason = `Mentions ${top.label} (no title found)`;
    }
  } else {
    // E-mails and pasted messages are correspondence unless they are a payment advice or a
    // booking confirmation in their own right.
    const pay = ranked.find((r) => r.type === 'payment_proof');
    const booking = ranked.find((r) => r.type === 'booking_confirmation');
    if (pay) {
      type = 'payment_proof';
      reason = `Mentions ${pay.label}`;
    } else if (booking && lines.some((l) => /\bbooking\s*(?:no\.?|number|n°|ref)/i.test(l.text))) {
      type = 'booking_confirmation';
      reason = 'Booking confirmation with a booking number';
    } else {
      type = 'correspondence';
      reason = kind === 'email' ? 'E-mail' : 'Message';
    }
  }
  const ourRole = detectOurRole(lines, db, settings);
  // A seller's "sales contract" is our purchase contract: our role decides the direction.
  if ((type === 'purchase_contract' || type === 'sales_contract') && ourRole) {
    const byRole: DocumentType = ourRole === 'buyer' ? 'purchase_contract' : 'sales_contract';
    if (byRole !== type) reason = `${reason}; we are the ${ourRole}, so it is our ${byRole === 'purchase_contract' ? 'purchase' : 'sales'} contract`;
    type = byRole;
  }
  const isContract = type === 'purchase_contract' || type === 'sales_contract' || type === 'contract_amendment';
  const signatures = isContract ? detectSignatures(lines) : [];
  let stage: DocumentStage = kind === 'document' ? detectStage(lines, type) : 'unknown';
  if (isContract && signatures.length && stage !== 'draft') stage = 'signed';
  return { type, stage, reason, signatures, ourRole };
}
