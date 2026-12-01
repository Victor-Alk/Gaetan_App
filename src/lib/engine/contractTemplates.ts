/**
 * Contract generator and clause check. Deterministic, no AI.
 *  - Templates come from Settings → contract templates, plus one built-in default.
 *  - Placeholders ({{seller}}, {{price}}, …) are filled from the deal, the contract and Settings.
 *    A value that is not known stays visible as [MISSING: name]; nothing is ever invented.
 *  - Legal wording is never changed by the app: only placeholders are replaced.
 *  - The clause check compares a contract text with the approved template, clause by clause,
 *    word by word, and reports missing, modified and added clauses.
 */
import { DocumentType as DocumentTypeVocab, label, type ContractDirection } from '../domain/enums';
import type { Company, Contract, Deal } from '../domain/schemas';
import { formatDate } from '../dates';
import type { AppSettings, ClauseTemplate } from '../settings';
import type { DbIndex } from './dbIndex';

export const PLACEHOLDERS = [
  'contract_reference',
  'contract_date',
  'seller',
  'buyer',
  'commodity',
  'specifications',
  'quantity',
  'unit',
  'price',
  'currency',
  'incoterm',
  'named_place',
  'shipment_period',
  'payment_terms',
  'required_documents',
  'our_company',
] as const;
export type PlaceholderName = (typeof PLACEHOLDERS)[number];

/** Placeholders that may legitimately be empty (left blank instead of [MISSING: …]). */
export const OPTIONAL_PLACEHOLDERS = ['quantity_tolerance'] as const;

export type TemplateValues = Record<string, string | null>;

export const BUILT_IN_TEMPLATE_ID = 'builtin-default';

const PARTICULARS = {
  en: [
    'CONTRACT No. {{contract_reference}}',
    'Date: {{contract_date}}',
    '',
    'Seller: {{seller}}',
    'Buyer: {{buyer}}',
    '',
    'A. Commodity: {{commodity}}',
    'B. Quality and specifications: {{specifications}}',
    'C. Quantity: {{quantity}} {{unit}}{{quantity_tolerance}}',
    'D. Price: {{currency}} {{price}} per {{unit}}, {{incoterm}} {{named_place}} (Incoterms 2020)',
    'E. Shipment period: {{shipment_period}}',
    'F. Payment terms: {{payment_terms}}',
    'G. Documents required: {{required_documents}}',
    '',
    'Prepared by: {{our_company}}',
  ].join('\n'),
  fr: [
    'CONTRAT N° {{contract_reference}}',
    'Date : {{contract_date}}',
    '',
    'Vendeur : {{seller}}',
    'Acheteur : {{buyer}}',
    '',
    'A. Marchandise : {{commodity}}',
    'B. Qualité et spécifications : {{specifications}}',
    'C. Quantité : {{quantity}} {{unit}}{{quantity_tolerance}}',
    'D. Prix : {{currency}} {{price}} par {{unit}}, {{incoterm}} {{named_place}} (Incoterms 2020)',
    'E. Période d’expédition : {{shipment_period}}',
    'F. Conditions de paiement : {{payment_terms}}',
    'G. Documents exigés : {{required_documents}}',
    '',
    'Établi par : {{our_company}}',
  ].join('\n'),
};

const TERMS_HEADING = { en: 'TERMS AND CONDITIONS', fr: 'CONDITIONS GÉNÉRALES' };

const SIGNATURES = {
  en: 'For the Seller: ______________________\n\nFor the Buyer: ______________________',
  fr: 'Pour le Vendeur : ______________________\n\nPour l’Acheteur : ______________________',
};

const BUILT_IN_CLAUSES = {
  en: [
    '1. QUALITY AND WEIGHT: As stated in the particulars above, as certified by the inspection company agreed by the parties.',
    '2. FORCE MAJEURE: Neither party is liable for a delay or failure to perform caused by events beyond its reasonable control, provided it informs the other party in writing without delay.',
    '3. NOTICES: Notices under this contract are valid when sent by email to the addresses used by the parties for this transaction.',
    '4. DISPUTES: The parties shall first seek an amicable settlement. A dispute not settled amicably shall be referred to the arbitration or courts agreed in writing by the parties.',
    '5. ENTIRE AGREEMENT: This contract, with any amendment signed by both parties, is the entire agreement between the parties for this transaction.',
    '6. SIGNATURES: This contract is signed by the authorised representatives of the parties.',
  ].join('\n'),
  fr: [
    '1. QUALITÉ ET POIDS : Selon les conditions particulières ci-dessus, tels que certifiés par la société d’inspection convenue entre les parties.',
    '2. FORCE MAJEURE : Aucune partie n’est responsable d’un retard ou d’une inexécution causés par des événements échappant à son contrôle raisonnable, à condition d’en informer l’autre partie par écrit sans délai.',
    '3. NOTIFICATIONS : Les notifications au titre du présent contrat sont valables lorsqu’elles sont envoyées par e-mail aux adresses utilisées par les parties pour cette opération.',
    '4. LITIGES : Les parties recherchent d’abord un règlement amiable. Un litige non réglé à l’amiable est soumis à l’arbitrage ou aux juridictions convenus par écrit entre les parties.',
    '5. INTÉGRALITÉ : Le présent contrat, avec tout avenant signé par les deux parties, constitue l’intégralité de l’accord entre les parties pour cette opération.',
    '6. SIGNATURES : Le présent contrat est signé par les représentants habilités des parties.',
  ].join('\n'),
};

/** The built-in starting template (to be reviewed; approved wording belongs in Settings). */
export function builtInTemplate(lang: 'en' | 'fr'): ClauseTemplate {
  return {
    id: BUILT_IN_TEMPLATE_ID,
    name: lang === 'fr' ? 'Modèle TradeDesk par défaut (intégré)' : 'TradeDesk default template (built-in)',
    text: `${PARTICULARS[lang]}\n\n${TERMS_HEADING[lang]}\n\n${BUILT_IN_CLAUSES[lang]}\n\n${SIGNATURES[lang]}`,
  };
}

/** Templates from Settings first, then the built-in default. */
export function availableTemplates(settings: AppSettings, lang: 'en' | 'fr'): ClauseTemplate[] {
  return [...(settings.clause_templates ?? []).filter((t) => t && t.text), builtInTemplate(lang)];
}

/**
 * The full text to fill. A template that already contains placeholders is used as written.
 * A template made only of clauses (no placeholders) is placed after the standard particulars,
 * unchanged, so its legal wording is never altered.
 */
export function composeTemplate(template: ClauseTemplate, lang: 'en' | 'fr'): string {
  if (/\{\{\s*[a-z_]+\s*\}\}/i.test(template.text)) return template.text;
  return `${PARTICULARS[lang]}\n\n${TERMS_HEADING[lang]}\n\n${template.text.trim()}\n\n${SIGNATURES[lang]}`;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

function fmtNum(n: number | null | undefined, lang: 'en' | 'fr', digits: number): string | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(n);
}

function partyText(c: Company | undefined): string | null {
  if (!c) return null;
  return [c.company_name, c.address, c.city, c.country].filter((x, i, arr) => x && !arr.slice(0, i).some((p) => p && x && p.includes(x))).join(', ') || null;
}

export function ourCompanyText(settings: AppSettings): string | null {
  const c = settings.company;
  if (!c.name) return null;
  const parts = [c.name, c.address, c.address && c.city && c.address.includes(c.city) ? null : c.city, c.country].filter(Boolean);
  return parts.join(', ');
}

/** Values for every placeholder, from the contract first, then the deal, then Settings. Unknown = null. */
export function contractValues(args: {
  index: DbIndex;
  deal: Deal;
  direction: ContractDirection;
  contract?: Partial<Contract> | null;
  settings: AppSettings;
  lang: 'en' | 'fr';
  overrides?: Partial<TemplateValues>;
}): TemplateValues {
  const { index, deal, direction, settings, lang } = args;
  const c: Partial<Contract> = args.contract ?? {};
  const purchase = direction === 'purchase';
  const us = ourCompanyText(settings);
  const supplier = partyText(index.companies.get(c.supplier_id ?? deal.supplier_id ?? ''));
  const customer = partyText(index.companies.get(c.customer_id ?? deal.customer_id ?? ''));
  const commodity = index.commodities.get(deal.commodity_id ?? '');
  const d = (iso: string | null | undefined) => (iso ? formatDate(iso, lang) : null);

  const quantity = c.quantity ?? (purchase ? deal.contracted_purchase_quantity : deal.contracted_sales_quantity);
  const unitPrice = c.unit_price ?? (purchase ? deal.purchase_price_per_unit : deal.selling_price_per_unit);
  const tolerance = c.quantity_tolerance_pct ?? deal.quantity_tolerance_pct;

  let shipmentPeriod: string | null = null;
  if (c.shipment_period_start && c.shipment_period_end) shipmentPeriod = `${d(c.shipment_period_start)} – ${d(c.shipment_period_end)}`;
  else if (c.shipment_period_start || c.shipment_period_end) shipmentPeriod = d(c.shipment_period_start ?? c.shipment_period_end);
  else if (deal.expected_shipment_date) shipmentPeriod = d(deal.expected_shipment_date);

  let docTypes = (c.required_documents ?? []).filter(Boolean);
  if (!docTypes.length) {
    docTypes = [...new Set((index.db.requiredDocuments ?? []).filter((r) => r.deal_id === deal.deal_id && !r.archived && r.requirement_status === 'required').map((r) => r.document_type))];
  }
  const docs = docTypes.length ? docTypes.map((t) => (t in DocumentTypeVocab.labels ? label(DocumentTypeVocab, t as never, lang) : t)).join('; ') : null;

  const values: TemplateValues = {
    contract_reference: c.contract_reference ?? null,
    contract_date: d(c.contract_date),
    seller: purchase ? supplier : us,
    buyer: purchase ? us : customer,
    commodity: c.commodity ?? deal.product_description ?? (commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : null),
    specifications: c.quality_specifications ?? null,
    quantity: fmtNum(quantity, lang, 3),
    unit: c.quantity_unit ?? deal.quantity_unit ?? null,
    quantity_tolerance: tolerance !== null && tolerance !== undefined ? (lang === 'fr' ? ` (± ${fmtNum(tolerance, lang, 2)} %)` : ` (± ${fmtNum(tolerance, lang, 2)}%)`) : null,
    price: fmtNum(unitPrice, lang, 2),
    currency: c.currency ?? deal.currency ?? null,
    incoterm: c.incoterm ?? (purchase ? deal.purchase_incoterm : deal.sales_incoterm) ?? null,
    named_place: c.incoterm_named_place ?? (purchase ? deal.purchase_named_place : deal.sales_named_place) ?? null,
    shipment_period: shipmentPeriod,
    payment_terms: c.payment_terms ?? deal.payment_terms ?? null,
    required_documents: docs,
    our_company: us,
  };
  for (const [k, v] of Object.entries(args.overrides ?? {})) {
    if (v !== undefined) values[k] = v === '' ? null : v;
  }
  return values;
}

// ---------------------------------------------------------------------------
// Filling
// ---------------------------------------------------------------------------

export type FillResult = { text: string; missing: string[]; used: string[] };

/** Replaces {{name}} with its value; unknown values stay visible as [MISSING: name]. */
export function fillTemplate(text: string, values: TemplateValues): FillResult {
  const missing = new Set<string>();
  const used = new Set<string>();
  const optional = new Set<string>(OPTIONAL_PLACEHOLDERS);
  const out = text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (_m, rawName: string) => {
    const name = rawName.toLowerCase();
    used.add(name);
    const v = values[name];
    if (v === null || v === undefined || String(v).trim() === '') {
      if (optional.has(name)) return '';
      missing.add(name);
      return `[MISSING: ${name}]`;
    }
    return String(v);
  });
  return { text: out, missing: [...missing], used: [...used] };
}

// ---------------------------------------------------------------------------
// Clause check
// ---------------------------------------------------------------------------

export type Clause = { key: string; number: string | null; heading: string | null; text: string };

const CLAUSE_START = /^\s*(?:(?:clause|article)\s+)?(\d{1,2}(?:\.\d{1,2})*)[.)]?\s+(\S.*)$/i;
const NUMBER_PREFIX = /^\s*(?:(?:clause|article)\s+)?\d{1,2}(?:\.\d{1,2})*[.)]?\s+/i;

function normaliseWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function headingOf(body: string): string | null {
  const m = /^([^:.\n]{2,60}?)\s*:/.exec(body);
  if (m) return normaliseWs(m[1]).toUpperCase();
  return null;
}

/** Splits a text into its preamble and numbered clauses ("1.", "2)", "3.1", "Article 4"). */
export function splitClauses(text: string): Clause[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Clause[] = [];
  let cur: { number: string | null; lines: string[] } = { number: null, lines: [] };
  const flush = () => {
    const body = cur.lines.join('\n').trim();
    if (cur.number === null && !body) return;
    const bodyAfterNumber = cur.number ? body.replace(NUMBER_PREFIX, '') : body;
    out.push({ key: cur.number ?? 'preamble', number: cur.number, heading: cur.number ? headingOf(bodyAfterNumber) : null, text: body });
  };
  for (const line of lines) {
    const m = CLAUSE_START.exec(line);
    if (m && /^[A-Za-zÀ-ÿ"'«(]/.test(m[2])) {
      flush();
      cur = { number: m[1], lines: [line] };
    } else {
      cur.lines.push(line);
    }
  }
  flush();
  // Duplicate numbers get a suffix so every clause keeps a unique key.
  const seen = new Map<string, number>();
  return out.map((c) => {
    const n = (seen.get(c.key) ?? 0) + 1;
    seen.set(c.key, n);
    return n > 1 ? { ...c, key: `${c.key}#${n}` } : c;
  });
}

export type DiffOp = { op: 'same' | 'added' | 'removed'; text: string };

function tokens(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

function pushOp(ops: DiffOp[], op: DiffOp['op'], word: string) {
  const last = ops[ops.length - 1];
  if (last && last.op === op) last.text += ` ${word}`;
  else ops.push({ op, text: word });
}

/** Word-level difference from a (template) to b (contract). Whitespace is ignored; case and punctuation are not. */
export function diffWords(a: string, b: string): DiffOp[] {
  const A = tokens(a);
  const B = tokens(b);
  let start = 0;
  while (start < A.length && start < B.length && A[start] === B[start]) start++;
  let endA = A.length;
  let endB = B.length;
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) {
    endA--;
    endB--;
  }
  const ops: DiffOp[] = [];
  for (let i = 0; i < start; i++) pushOp(ops, 'same', A[i]);
  const a2 = A.slice(start, endA);
  const b2 = B.slice(start, endB);
  const n = a2.length;
  const m = b2.length;
  if (n * m > 4_000_000) {
    // Too large for a word-by-word comparison: report the middle as replaced.
    for (const w of a2) pushOp(ops, 'removed', w);
    for (const w of b2) pushOp(ops, 'added', w);
  } else if (n || m) {
    // Longest common subsequence table, filled from the end.
    const width = m + 1;
    const dp = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] = a2[i] === b2[j] ? dp[(i + 1) * width + j + 1] + 1 : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a2[i] === b2[j]) {
        pushOp(ops, 'same', a2[i]);
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        pushOp(ops, 'removed', a2[i]);
        i++;
      } else {
        pushOp(ops, 'added', b2[j]);
        j++;
      }
    }
    while (i < n) pushOp(ops, 'removed', a2[i++]);
    while (j < m) pushOp(ops, 'added', b2[j++]);
  }
  for (let i = endA; i < A.length; i++) pushOp(ops, 'same', A[i]);
  return ops;
}

export type ClauseStatus = 'same' | 'modified' | 'missing' | 'added';

export type ClauseResult = {
  key: string;
  number: string | null;
  heading: string | null;
  status: ClauseStatus;
  templateText: string | null;
  contractText: string | null;
  diff: DiffOp[];
};

/**
 * Compares a contract with the approved template clause by clause. Clauses are matched by number,
 * then by heading (to survive renumbering).
 */
export function compareClauses(templateText: string, contractText: string): ClauseResult[] {
  const tpl = splitClauses(templateText);
  const con = splitClauses(contractText);
  const used = new Set<string>();
  const results: ClauseResult[] = [];
  for (const tc of tpl) {
    let match = con.find((c) => !used.has(c.key) && c.key === tc.key);
    if (!match && tc.heading) match = con.find((c) => !used.has(c.key) && c.heading === tc.heading);
    if (!match) {
      results.push({ key: tc.key, number: tc.number, heading: tc.heading, status: 'missing', templateText: tc.text, contractText: null, diff: [{ op: 'removed', text: normaliseWs(tc.text) }] });
      continue;
    }
    used.add(match.key);
    // The clause number itself is not part of the wording comparison.
    const strip = (c: Clause) => (c.number ? c.text.replace(NUMBER_PREFIX, '') : c.text);
    const diff = diffWords(strip(tc), strip(match));
    const changed = diff.some((d) => d.op !== 'same');
    results.push({ key: tc.key, number: match.number ?? tc.number, heading: tc.heading ?? match.heading, status: changed ? 'modified' : 'same', templateText: tc.text, contractText: match.text, diff });
  }
  for (const c of con) {
    if (used.has(c.key)) continue;
    results.push({ key: c.key, number: c.number, heading: c.heading, status: 'added', templateText: null, contractText: c.text, diff: [{ op: 'added', text: normaliseWs(c.text) }] });
  }
  return results;
}

export function summariseClauses(results: ClauseResult[]): Record<ClauseStatus, number> {
  const out: Record<ClauseStatus, number> = { same: 0, modified: 0, missing: 0, added: 0 };
  for (const r of results) out[r.status]++;
  return out;
}

/** Marker used when a generated contract text is kept in the contract record's notes. */
export const GENERATED_TEXT_MARKER = '--- Generated contract text ---';

export function generatedTextOf(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const i = notes.indexOf(GENERATED_TEXT_MARKER);
  if (i < 0) return null;
  return notes.slice(i + GENERATED_TEXT_MARKER.length).replace(/^[^\n]*\n/, '').trim() || null;
}
