/**
 * Recap parser: turns a deal recap pasted from WhatsApp or an e-mail into a partial deal
 * proposal, deterministically (no AI), e.g.
 *   "Confirmé : 300 MT RCN Côte d'Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, vendeur Bandama
 *    Noix, embarquement décembre, paiement 30% avance solde CAD"
 *
 * Every value carries the excerpt it comes from and its certainty:
 *  - explicit: written as such ("300 MT", "vendeur Bandama Noix", "embarquement décembre");
 *  - inferred: deduced by a stated rule (the seller is a third party, so we buy; the place named
 *    after FOB is the port of loading; "1,190 USD/MT" read as 1190 because 1.19 USD per tonne
 *    is not a price) — the rule is given in `note`.
 * Nothing is invented: companies are linked only on a safe name match (unknown names are
 * returned as text), a month without a year gives no dates, an expected shipment date is set
 * only when a full date is written, and anything contradictory is listed in `ambiguities`
 * with the value left empty.
 */
import type { DealInput } from '../actions/deals';
import { DEFAULT_COMMODITIES } from '../domain/catalog';
import { INCOTERMS, type CommercialStatus, type DealType, type PaymentMethod } from '../domain/enums';
import type { Company, Db, ProposedField } from '../domain/schemas';
import { companiesInText, countriesInText, detectCommodity, matchCompany, normalizeName, paymentMethodsIn, advancePercent, unitOf, type QuantityUnit } from '../importer/matching';
import { findMonthPeriods, foldAccents } from '../importer/periods';
import { isOurCompany, ourNames } from '../pipeline/companies';
import { settingsOf } from '../settings';
import { PORTS, type Port } from '../tracking/ports';
import { excerptAround, findDates, parseNumber } from './identifiers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RecapCertainty = 'explicit' | 'inferred';

export type RecapValue<T> = {
  value: T;
  /** The words of the recap the value comes from. */
  evidence: string;
  certainty: RecapCertainty;
  confidence: 'high' | 'medium' | 'low';
  /** How an inferred value was deduced, or a remark. */
  note: string | null;
};

export type RecapSide = 'purchase' | 'sale';

export type RecapParty = {
  role: 'supplier' | 'customer' | 'unknown';
  /** The name as written in the recap. */
  name: string;
  /** Existing company, only on a safe match (same name or known alternative name). */
  company: { company_id: string; company_name: string } | null;
  matchReason: string | null;
  /** Companies with a similar name: never linked automatically. */
  possibleMatches: { company_id: string; company_name: string; reason: string }[];
  /** The name is our own company. */
  isUs: boolean;
  evidence: string;
  certainty: RecapCertainty;
  note: string | null;
};

export type RecapPrice = { amount: number; currency: string; perUnit: string | null; side: RecapSide | null };
export type RecapIncoterm = { incoterm: string; place: string | null; port: { code: string; name: string } | null; side: RecapSide | null };

export type RecapProposal = {
  /** Which leg(s) of a deal the recap describes, from our point of view. */
  side: RecapValue<RecapSide | 'both'> | null;
  dealType: RecapValue<DealType> | null;
  status: RecapValue<CommercialStatus> | null;
  parties: RecapParty[];
  supplier: RecapParty | null;
  customer: RecapParty | null;
  commodity: RecapValue<{ commodityId: string; description: string }> | null;
  origin: RecapValue<string> | null;
  destination: RecapValue<string> | null;
  quantity: RecapValue<{ amount: number; unit: string }> | null;
  tolerancePct: RecapValue<number> | null;
  containers: RecapValue<{ count: number; type: string | null }> | null;
  /** Every price found, with its side when the recap says it. */
  prices: RecapValue<RecapPrice>[];
  purchasePrice: RecapValue<RecapPrice> | null;
  sellingPrice: RecapValue<RecapPrice> | null;
  currency: RecapValue<string> | null;
  incoterms: RecapValue<RecapIncoterm>[];
  purchaseIncoterm: RecapValue<RecapIncoterm> | null;
  salesIncoterm: RecapValue<RecapIncoterm> | null;
  portOfLoading: RecapValue<{ code: string | null; name: string }> | null;
  portOfDischarge: RecapValue<{ code: string | null; name: string }> | null;
  shipmentPeriod: RecapValue<{ description: string; start: string | null; end: string | null }> | null;
  /** Only when a full, unambiguous date is written for the shipment. */
  expectedShipmentDate: RecapValue<string> | null;
  paymentTerms: RecapValue<string> | null;
  paymentMethod: RecapValue<PaymentMethod> | null;
  paymentMethods: PaymentMethod[];
  advancePct: RecapValue<number> | null;
  quality: {
    kor: RecapValue<string> | null;
    nutCount: RecapValue<string> | null;
    moisture: RecapValue<string> | null;
    defective: RecapValue<string> | null;
    grade: RecapValue<string> | null;
    /** Every specification as written, joined ("KOR 47; humidité 8%"). */
    text: string | null;
  };
  /** Values ready to prefill the new-deal form (createDeal input). deal_type is set only when determined. */
  deal: Partial<DealInput>;
  /** The same values in the review format of the extraction screen (target "deal"). */
  fields: ProposedField[];
  ambiguities: string[];
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** End of a word, accented letters included (JavaScript's \b ignores them). */
const END = String.raw`(?![A-Za-zÀ-ÿ0-9])`;
const NUMBER = String.raw`(\d{1,3}(?:[,.\s  ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;
const CURRENCY = String.raw`(US\$|\$|€|£|USD|EUR|XOF|F\.?\s?CFA|FCFA|CFA|GBP|CNY|RMB|INR|VND|AED|CHF|dollars?(?:\s+US)?|euros?)`;
const PER = String.raw`(?:\s*(?:\/|\bper\b|\bpar\b|\bla\b|\ble\b|\bthe\b|\ba\b)\s*(MT|M\/T|TM|T|tons?|tonnes?|kgs?|kilos?|lbs?)\b|\s*(PMT)\b)?`;
const CURRENCY_CODE: Record<string, string> = { 'us$': 'USD', $: 'USD', '€': 'EUR', '£': 'GBP', usd: 'USD', eur: 'EUR', xof: 'XOF', fcfa: 'XOF', cfa: 'XOF', 'f cfa': 'XOF', 'f.cfa': 'XOF', 'f. cfa': 'XOF', gbp: 'GBP', cny: 'CNY', rmb: 'CNY', inr: 'INR', vnd: 'VND', aed: 'AED', chf: 'CHF', dollar: 'USD', dollars: 'USD', 'dollars us': 'USD', 'dollar us': 'USD', euro: 'EUR', euros: 'EUR' };

const PURCHASE_WORDS = new RegExp(String.raw`\b(?:achats?|achet[ée]e?s?|ach[eè]te|ach[eè]tons|purchase[ds]?|bought|buy(?:ing)?|PA|prix\s+fournisseur|co[uû]t)${END}`, 'gi');
const SALE_WORDS = new RegExp(String.raw`\b(?:ventes?|vendu[es]?|vends|vendons|revente|revendu[es]?|sales?|sold|sell(?:ing)?|PV|prix\s+client|resale)${END}`, 'gi');
const SECTION_WORDS = String.raw`vendeur|seller|fournisseur|supplier|acheteur|buyer|client|customer|paiement|payment|r[èe]glement|embarquement|shipment|shipping|chargement|loading|qualit[ée]|quality|KOR|origine|origin|destination|prix|price|incoterms?|${INCOTERMS.join('|')}|POL|POD|ETD|ETA|humidit[ée]|moisture|grainage|nut\s+count|quantit[ée]|qt[ée]|quantity`;
const PLACEHOLDER_NAME = /^(?:[àa]\s+(?:confirmer|d[ée]finir)|tbc|tbd|n\/?a|inconnu|unknown|\?+|-+)$/i;

type Span = { index: number; length: number };

function ev(text: string, index: number, length: number): string {
  return excerptAround(text, index, length, 30);
}

function val<T>(value: T, evidence: string, certainty: RecapCertainty, confidence: 'high' | 'medium' | 'low', note: string | null = null): RecapValue<T> {
  return { value, evidence, certainty, confidence, note };
}

/** Index of the start of the clause containing `index` (after the last ".", ";", "!", "?" or line break). */
function clauseStart(text: string, index: number): number {
  for (let i = index - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === '\n' || ch === ';' || ch === '!' || ch === '?') return i + 1;
    if (ch === '.' && /\s/.test(text[i + 1] ?? ' ') && !/\d/.test(text[i - 1] ?? '')) return i + 1;
  }
  return 0;
}

/** Closest purchase/sale keyword before `index` in the same clause (within `window` characters). */
function sideBefore(text: string, index: number, window = 60): { side: RecapSide; word: string; at: number } | null {
  const from = Math.max(clauseStart(text, index), index - window);
  const segment = text.slice(from, index);
  let best: { side: RecapSide; word: string; at: number } | null = null;
  for (const [side, re] of [
    ['purchase', PURCHASE_WORDS],
    ['sale', SALE_WORDS],
  ] as [RecapSide, RegExp][]) {
    for (const m of segment.matchAll(re)) {
      const at = from + (m.index ?? 0);
      if (!best || at > best.at) best = { side, word: m[0], at };
    }
  }
  return best;
}

function portExact(value: string): Port | null {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = norm(value);
  if (!n) return null;
  const byCode = PORTS.find((p) => p.code === n.replace(/\s+/g, ''));
  if (byCode) return byCode;
  return PORTS.find((p) => norm(p.name) === n || p.aliases.some((a) => norm(a) === n) || norm(p.name.replace(/\s*\(.*\)$/, '')) === n) ?? null;
}

/** Up to four words after `index`: the longest run that names a known port, else the capitalised words. */
function placeAfter(text: string, index: number): { place: string | null; port: Port | null } {
  const rest = text.slice(index);
  const m = /^\s*(?:incoterms?\s*(?:®\s*)?20\d\d\s*)?[:\-–]?\s*((?:[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\-]*)(?:\s+[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\-]*){0,3})/.exec(rest);
  if (!m) return { place: null, port: null };
  const words = m[1].split(/\s+/);
  for (let k = words.length; k >= 1; k--) {
    const candidate = words.slice(0, k).join(' ');
    const port = portExact(candidate);
    if (port) return { place: candidate, port };
  }
  const stop = new RegExp(String.raw`^(?:${SECTION_WORDS}|à|a|au|aux|de|du|des|le|la|les|et|ou|en|pour|avec|par|sur|at|to|in|on|for|with|and|or|by|via|port|basis|base|terms?|incoterms?|price|prix)$`, 'i');
  const taken: string[] = [];
  for (const w of words) {
    if (stop.test(w) || !/^[A-ZÀ-Ý]/.test(w)) break;
    taken.push(w);
  }
  return { place: taken.length ? taken.join(' ') : null, port: null };
}

function currencyCode(raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return CURRENCY_CODE[v] ?? null;
}

const UNIT_RE = String.raw`(MT|M\/T|TM|T|tonnes?(?:\s+m[ée]triques?)?|tons?|metric\s+tons?|kgs?|kilos?|bags?|sacs?|lbs?|cartons?|ctns?)`;

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

export function parseRecap(input: string, db: Db, opts: { today?: string } = {}): RecapProposal {
  const text = input.replace(/\r\n?/g, '\n').replace(/[  ]/g, ' ');
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const settings = settingsOf(db, today);
  const ambiguities: string[] = [];
  const masked = text.split('');
  const mask = (s: Span) => {
    for (let i = s.index; i < s.index + s.length && i < masked.length; i++) masked[i] = ' ';
  };
  const maskedText = () => masked.join('');

  // ------------------------------------------------------------- dates (masked so their digits are not read as figures)
  const dates: { iso: string | null; ambiguous: boolean; raw: string; index: number }[] = [];
  {
    let from = 0;
    for (const d of findDates(text)) {
      const index = text.indexOf(d.raw, from);
      if (index < 0) continue;
      from = index + d.raw.length;
      dates.push({ iso: d.iso, ambiguous: d.ambiguous, raw: d.raw, index });
      mask({ index, length: d.raw.length });
    }
  }

  // ------------------------------------------------------------- tolerance
  let tolerancePct: RecapValue<number> | null = null;
  {
    const m = /(?:\+\s*\/\s*-|\+\s*-|±|plus\s+ou\s+moins|more\s+or\s+less|\bMOLCO\b)\s*(\d{1,2}(?:[.,]\d+)?)\s*%/i.exec(text);
    if (m) {
      tolerancePct = val(Number(m[1].replace(',', '.')), ev(text, m.index, m[0].length), 'explicit', 'high');
      mask({ index: m.index, length: m[0].length });
    }
  }

  // ------------------------------------------------------------- quality specifications
  const spec = (re: RegExp): RecapValue<string> | null => {
    const m = re.exec(maskedText());
    if (!m) return null;
    mask({ index: m.index, length: m[0].length });
    return val(text.slice(m.index, m.index + m[0].length).trim(), ev(text, m.index, m[0].length), 'explicit', 'high');
  };
  const kor = spec(/\b(?:KOR|outturn|out[\s-]turn|rendement(?:\s+en\s+amandes?)?)\s*(?:de\s+|of\s+|[:=@]\s*)?\d{2}(?:[.,]\d{1,2})?(?:\s*(?:lbs?|livres))?(?:\s*\/\s*80\s*kgs?(?:\s*bags?)?)?(?:\s*(?:basis|base|min(?:imum)?))?/i);
  const nutCount = spec(/\b(?:nut\s*count|NC|grainage|calibre)\s*(?:de\s+|of\s+|[:=]\s*|max\.?\s*)?\d{2,3}(?:\s*[-–\/à]\s*\d{2,3})?(?:\s*(?:nuts?|noix|pcs))?(?:\s*(?:\/|par|per)\s*kg)?|\b\d{2,3}(?:\s*[-–]\s*\d{2,3})?\s*(?:nuts?|noix)\s*(?:\/|par|per)\s*kg\b/i);
  const moisture = spec(/\b(?:moisture|humidit[ée]|MC)\s*(?:max(?:imum)?\.?\s*|de\s+|[:=]\s*)?\d{1,2}(?:[.,]\d{1,2})?\s*%(?:\s*max(?:imum)?)?/i);
  const defective = spec(/\b(?:defective(?:\s+nuts)?|d[ée]fauts?|d[ée]fectueu(?:x|ses)|rejects?|spotted|immatures?)\s*(?:max(?:imum)?\.?\s*|de\s+|[:=]\s*)?\d{1,2}(?:[.,]\d{1,2})?\s*%(?:\s*max(?:imum)?)?/i);
  const grade = spec(/\b(?:W{1,2}\s?-?(?:180|210|240|280|320|450|500)|SW\s?-?\d{3}|SSW|LWP|SWP|BB|SP|DW|WS|LP|SK)\b/);
  const qualityText = [kor, nutCount, moisture, defective, grade].filter(Boolean).map((q) => q!.value).join('; ') || null;

  // ------------------------------------------------------------- advance and other percentages
  const adv = advancePercent(text);
  const advancePct = adv ? val(adv.pct, ev(text, adv.index, adv.raw.length), 'explicit', 'high') : null;
  for (const m of maskedText().matchAll(/\d{1,3}(?:[.,]\d+)?\s*%/g)) mask({ index: m.index ?? 0, length: m[0].length });

  // ------------------------------------------------------------- amounts and prices
  type Amount = { amount: number; currency: string; perUnit: string | null; index: number; length: number; inferredNote: string | null };
  const amounts: Amount[] = [];
  // parseNumber reads "1,190" and "1.190" as 1190 and "1 190,50" as 1190.5; what it cannot read is left empty.
  const readAmount = (numRaw: string): { value: number; note: string | null } | null => {
    const v = parseNumber(numRaw);
    if (v !== null) return { value: v, note: null };
    ambiguities.push(`“${numRaw}” cannot be read as one figure: it is left empty.`);
    return null;
  };
  const unitOfPer = (raw: string | undefined, pmt: string | undefined): string | null => {
    if (pmt) return 'MT';
    if (!raw) return null;
    return unitOf(raw.replace(/^m\/t$/i, 'mt')) ?? null;
  };
  for (const re of [new RegExp(CURRENCY + String.raw`\s*` + NUMBER + PER, 'gi'), new RegExp(NUMBER + String.raw`\s*` + CURRENCY + String.raw`(?![A-Za-z])` + PER, 'gi')]) {
    const currencyFirst = re.source.startsWith('(US');
    for (const m of maskedText().matchAll(re)) {
      const [whole, a, b, perRaw, pmt] = m;
      const curRaw = currencyFirst ? a : b;
      const numRaw = (currencyFirst ? b : a).trim();
      const currency = currencyCode(curRaw);
      if (!currency) continue;
      const perUnit = unitOfPer(perRaw, pmt);
      const r = readAmount(numRaw);
      const index = m.index ?? 0;
      mask({ index, length: whole.length });
      if (!r) continue;
      amounts.push({ amount: r.value, currency, perUnit, index, length: whole.trimEnd().length, inferredNote: r.note });
      if (r.note) ambiguities.push(`${r.note}. Check the price.`);
    }
  }
  amounts.sort((x, y) => x.index - y.index);

  // ------------------------------------------------------------- quantities and containers
  let containers: RecapValue<{ count: number; type: string | null }> | null = null;
  {
    const re = /\b(\d{1,3})\s*(?:x\s*)?(?:(20|40|45)\s*['’]\s*(HC|HQ|GP|DV|RF)?|(?:conteneurs?|containers?|FCL|TC|ctrs?|cntrs?)\b)/gi;
    for (const m of maskedText().matchAll(re)) {
      if (!containers) containers = val({ count: Number(m[1]), type: m[2] ? `${m[2]}'${m[3] ? ` ${m[3].toUpperCase()}` : ''}` : null }, ev(text, m.index ?? 0, m[0].length), 'explicit', 'high');
      mask({ index: m.index ?? 0, length: m[0].length });
    }
  }
  type Qty = { amount: number; unit: QuantityUnit; index: number; length: number };
  const quantities: Qty[] = [];
  for (const m of maskedText().matchAll(new RegExp(NUMBER + String.raw`\s*` + UNIT_RE + String.raw`(?![A-Za-zÀ-ÿ])`, 'gi'))) {
    const unit = unitOf(m[2].replace(/^m\/t$/i, 'mt').replace(/\s+m[ée]triques?$/i, ''));
    if (!unit) continue;
    const v = parseNumber(m[1]);
    if (v === null) {
      ambiguities.push(`“${m[0].trim()}” can be read two ways: the quantity is left empty.`);
      continue;
    }
    quantities.push({ amount: v, unit, index: m.index ?? 0, length: m[0].length });
  }
  let quantity: RecapValue<{ amount: number; unit: string }> | null = null;
  {
    const order: QuantityUnit[] = ['MT', 'kg', 'bags', 'cartons', 'lb'];
    const unit = order.find((u) => quantities.some((q) => q.unit === u));
    if (unit) {
      const same = quantities.filter((q) => q.unit === unit);
      const distinct = [...new Set(same.map((q) => q.amount))];
      if (distinct.length === 1) {
        const q = same[0];
        const others = quantities.filter((x) => x.unit !== unit);
        quantity = val({ amount: q.amount, unit }, ev(text, q.index, q.length), 'explicit', 'high', others.length ? `also written: ${others.map((o) => `${o.amount} ${o.unit}`).join(', ')}` : null);
      } else ambiguities.push(`Several quantities are written (${distinct.map((d) => `${d} ${unit}`).join(', ')}): the quantity is left empty.`);
    } else if (!ambiguities.some((a) => a.includes('the quantity is left empty'))) ambiguities.push('No quantity is stated.');
  }

  // ------------------------------------------------------------- incoterms and ports
  const incoterms: RecapValue<RecapIncoterm>[] = [];
  for (const m of text.matchAll(new RegExp(String.raw`\b(${INCOTERMS.join('|')}|C\s?&\s?F|CNF)\b`, 'g'))) {
    const term = /^(?:C\s?&\s?F|CNF)$/i.test(m[1]) ? 'CFR' : m[1].toUpperCase();
    const index = m.index ?? 0;
    const { place, port } = placeAfter(text, index + m[0].length);
    const priceBefore = [...amounts].reverse().find((a) => a.index < index && index - (a.index + a.length) <= 40 && clauseStart(text, index) <= a.index);
    const kw = sideBefore(text, index);
    const side = priceBefore ? (sideBefore(text, priceBefore.index)?.side ?? null) : (kw?.side ?? null);
    const length = m[0].length + (place ? text.slice(index + m[0].length).indexOf(place) + place.length : 0);
    incoterms.push(val({ incoterm: term, place, port: port ? { code: port.code, name: port.name } : null, side }, ev(text, index, length), 'explicit', 'high', term !== m[1] ? `“${m[1]}” read as CFR` : null));
  }

  // ------------------------------------------------------------- counterparties
  const companies = db.companies.filter((c) => !c.archived);
  const us = ourNames(db, settings);
  const isUsName = (name: string) => {
    const n = normalizeName(name);
    return us.some((u) => ` ${n} `.includes(` ${normalizeName(u)} `));
  };
  const parties: RecapParty[] = [];
  const stopName = new RegExp(String.raw`\s+(?:à|a|au|aux|at|@|pour|for|avec|with|qui|who|sur|on|en|in|via|et|and|par|by|from|is|est|propose|proposes|offers?|${SECTION_WORDS})${END}|\s[-–]\s|\s*\d`, 'i');
  const leadingStop = new RegExp(String.raw`^(?:à|a|au|aux|le|la|les|l'|de|du|des|un|une|the|to|for|is|est|nous|we|us|our|notre|nos)${END}`, 'i');
  const LABELS: { role: 'supplier' | 'customer'; re: RegExp }[] = [
    { role: 'supplier', re: /\b(?:vendeur|seller|fournisseur|supplier|vendor|shipper|exportateur|(?:achet[ée]e?s?|achat|ach[eè]te|ach[eè]tons)\s+(?:à|a|chez|aupr[eè]s\s+de)|aupr[eè]s\s+de|bought\s+from|purchased?\s+from|buy(?:ing)?\s+from)\s*[:=\-–]?\s*/gi },
    { role: 'customer', re: /\b(?:acheteur|buyer|client|customer|importateur|importer|consignee|(?:vendu[es]?|vente|revendu[es]?|revente|vends|vendons)\s+(?:à|a|au)|sold\s+to|sale\s+to|sell(?:ing)?\s+to|resold\s+to)\s*[:=\-–]?\s*/gi },
  ];
  for (const { role, re } of LABELS) {
    for (const m of text.matchAll(re)) {
      const start = (m.index ?? 0) + m[0].length;
      const rest = text.slice(start, start + 120);
      const upTo = /[,;\n(]|\.(?:\s|$)/.exec(rest);
      let name = (upTo ? rest.slice(0, upTo.index) : rest).trim();
      const cut = stopName.exec(name);
      if (cut) name = name.slice(0, cut.index);
      name = name.replace(/[\s.,'’-]+$/, '').trim();
      if (name.split(/\s+/).length > 8) name = name.split(/\s+/).slice(0, 8).join(' ');
      if (name.length < 2 || !/^[A-Za-zÀ-ÿ]/.test(name) || leadingStop.test(name) || PLACEHOLDER_NAME.test(name) || new RegExp(String.raw`^(?:${SECTION_WORDS})$`, 'i').test(name)) continue;
      if (parties.some((p) => normalizeName(p.name) === normalizeName(name) && p.role === role)) continue;
      const evidence = ev(text, m.index ?? 0, m[0].length + name.length);
      const party: RecapParty = { role, name, company: null, matchReason: null, possibleMatches: [], isUs: isUsName(name), evidence, certainty: 'explicit', note: null };
      if (!party.isUs) {
        const match = matchCompany(name, companies.filter((c) => !isOurCompany(c, settings)));
        if (match.kind !== 'none') {
          party.company = { company_id: match.company.company_id, company_name: match.company.company_name };
          party.matchReason = match.reason;
        } else {
          party.possibleMatches = match.possible.map((p) => ({ company_id: p.company.company_id, company_name: p.company.company_name, reason: p.reason }));
          party.note = 'not found in TradeDesk: nothing is created automatically';
          if (party.possibleMatches.length) ambiguities.push(`“${name}” is not a known company but resembles ${party.possibleMatches.map((p) => `“${p.company_name}”`).join(', ')}: choose the company or create a new one.`);
        }
      }
      parties.push(party);
    }
  }
  for (const hit of companiesInText(text, companies)) {
    const c: Company = hit.company;
    if (isOurCompany(c, settings)) continue;
    if (parties.some((p) => p.company?.company_id === c.company_id)) continue;
    const role = c.roles.includes('supplier') && !c.roles.includes('customer') ? 'supplier' : c.roles.includes('customer') && !c.roles.includes('supplier') ? 'customer' : 'unknown';
    const index = text.toLowerCase().indexOf(hit.name.split(' ')[0]);
    parties.push({
      role,
      name: c.company_name,
      company: { company_id: c.company_id, company_name: c.company_name },
      matchReason: `named in the recap (“${hit.name}”)`,
      possibleMatches: [],
      isUs: false,
      evidence: ev(text, Math.max(0, index), hit.name.length),
      certainty: 'inferred',
      note: role === 'unknown' ? 'the recap does not say whether this company sells or buys' : `role taken from the company record (${role})`,
    });
  }
  const third = parties.filter((p) => !p.isUs);
  const pick = (role: 'supplier' | 'customer'): RecapParty | null => {
    const list = third.filter((p) => p.role === role);
    const explicit = list.filter((p) => p.certainty === 'explicit');
    const pool = explicit.length ? explicit : list;
    const distinct = [...new Map(pool.map((p) => [p.company?.company_id ?? normalizeName(p.name), p])).values()];
    if (distinct.length > 1) {
      ambiguities.push(`Several ${role === 'supplier' ? 'sellers' : 'buyers'} are named (${distinct.map((p) => p.name).join(', ')}).`);
      return null;
    }
    return distinct[0] ?? null;
  };
  const supplier = pick('supplier');
  const customer = pick('customer');

  // Words inside company names ("Coromandel Kernels", "Mekong Cashew") are not the commodity.
  const nameSpans: Span[] = [];
  {
    const folded = foldAccents(text).toLowerCase();
    const addSpan = (name: string) => {
      const n = foldAccents(name.replace(/\((?:demo|démo)\)/gi, ' ')).toLowerCase().replace(/\s+/g, ' ').trim();
      if (n.length < 4) return;
      for (let i = folded.indexOf(n); i >= 0; i = folded.indexOf(n, i + 1)) nameSpans.push({ index: i, length: n.length });
    };
    for (const c of companies) for (const n of [c.company_name, ...c.alternative_names]) addSpan(n);
    for (const p of parties) addSpan(p.name);
  }
  const inName = (index: number, length: number) => nameSpans.some((s) => index < s.index + s.length && index + length > s.index);

  // ------------------------------------------------------------- commodity and origin
  const commodityHit = detectCommodity(text, db, inName);
  const commodity = commodityHit
    ? val({ commodityId: commodityHit.commodity_id, description: commodityHit.matched.trim() }, ev(text, commodityHit.index, commodityHit.matched.length), commodityHit.strength === 'strong' ? 'explicit' : 'inferred', commodityHit.strength === 'strong' ? 'high' : 'medium', commodityHit.strength === 'weak' ? `“${commodityHit.matched}” read as raw cashew nuts` : null)
    : null;
  if (!commodity) ambiguities.push('No commodity is named (RCN, kernels, CNSL…).');
  let origin: RecapValue<string> | null = null;
  let destinationLabelled: RecapValue<string> | null = null;
  {
    const folded = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');
    for (const c of countriesInText(text)) {
      // countriesInText indexes a normalised copy; find the country again in the original text.
      const re = new RegExp(String.raw`\b${c.raw.replace(/ /g, String.raw`[\s'’-]+`)}\b`, 'i');
      const m = re.exec(folded);
      const index = m?.index ?? 0;
      const before = folded.slice(Math.max(0, index - 30), index);
      const after = folded.slice(index + (m?.[0].length ?? 0), index + (m?.[0].length ?? 0) + 12);
      const excerpt = ev(text, index, m?.[0].length ?? c.raw.length);
      if (!origin && (/\b(?:origine|origin|provenance)\s*[:\-]?\s*(?:de\s+|d\s+|du\s+)?$/.test(before) || /^\s*origin\b/.test(after))) origin = val(c.name, excerpt, 'explicit', 'high');
      else if (!origin && commodityHit && /\b(?:rcn|noix|cashew|cajou|kernels?|amandes?|cnsl|baume|brutes?)\b[^,.;\n]{0,12}$/.test(before)) origin = val(c.name, excerpt, 'inferred', 'high', 'country written right after the commodity');
      else if (!destinationLabelled && /\b(?:destination|dest\.?|vers|to)\s*[:\-]?\s*$/.test(before)) destinationLabelled = val(c.name, excerpt, 'explicit', 'high');
    }
  }

  // ------------------------------------------------------------- side of the deal
  const purchaseEvidence: { evidence: string; certainty: RecapCertainty; note: string | null }[] = [];
  const saleEvidence: { evidence: string; certainty: RecapCertainty; note: string | null }[] = [];
  {
    const buyRe = new RegExp(String.raw`\b(?:nous\s+achetons|on\s+ach[eè]te|j['’]ach[eè]te|achat|achet[ée]e?s?|we\s+(?:buy|bought|purchase[d]?|are\s+buying)|bought|purchased?\s+from|buying)${END}`, 'i');
    const sellRe = new RegExp(String.raw`\b(?:nous\s+vendons|on\s+vend|je\s+vends|vente|vendu[es]?|revente|revendu[es]?|we\s+(?:sell|sold|are\s+selling)|sold|sale\s+to|selling)${END}`, 'i');
    const b = buyRe.exec(text);
    if (b) purchaseEvidence.push({ evidence: ev(text, b.index, b[0].length), certainty: 'explicit', note: null });
    const s = sellRe.exec(text);
    if (s) saleEvidence.push({ evidence: ev(text, s.index, s[0].length), certainty: 'explicit', note: null });
    for (const p of parties) {
      if (p.certainty !== 'explicit') continue;
      if (p.role === 'supplier') (p.isUs ? saleEvidence : purchaseEvidence).push({ evidence: p.evidence, certainty: 'inferred', note: p.isUs ? 'we are named as the seller, so we sell' : 'the seller is another company, so we buy' });
      if (p.role === 'customer') (p.isUs ? purchaseEvidence : saleEvidence).push({ evidence: p.evidence, certainty: 'inferred', note: p.isUs ? 'we are named as the buyer, so we buy' : 'the buyer is another company, so we sell' });
    }
  }
  let side: RecapValue<RecapSide | 'both'> | null = null;
  if (purchaseEvidence.length && saleEvidence.length) side = val('both', `${purchaseEvidence[0].evidence} / ${saleEvidence[0].evidence}`, purchaseEvidence[0].certainty === 'explicit' && saleEvidence[0].certainty === 'explicit' ? 'explicit' : 'inferred', 'medium', 'the recap describes a purchase and a sale');
  else if (purchaseEvidence.length) side = val('purchase', purchaseEvidence[0].evidence, purchaseEvidence[0].certainty, purchaseEvidence[0].certainty === 'explicit' ? 'high' : 'medium', purchaseEvidence[0].note);
  else if (saleEvidence.length) side = val('sale', saleEvidence[0].evidence, saleEvidence[0].certainty, saleEvidence[0].certainty === 'explicit' ? 'high' : 'medium', saleEvidence[0].note);
  else {
    const sup = third.filter((p) => p.role === 'supplier' && p.company);
    const cus = third.filter((p) => p.role === 'customer' && p.company);
    if (sup.length && !cus.length) side = val('purchase', sup[0].evidence, 'inferred', 'low', `${sup[0].company!.company_name} is recorded as a supplier, so the recap is read as a purchase`);
    else if (cus.length && !sup.length) side = val('sale', cus[0].evidence, 'inferred', 'low', `${cus[0].company!.company_name} is recorded as a customer, so the recap is read as a sale`);
    else ambiguities.push('The recap does not say whether we buy or sell.');
  }
  let dealType: RecapValue<DealType> | null = null;
  const commission = /\b(?:commission|courtage|brokerage|broker|courtier)\b/i.exec(text);
  if (commission) dealType = val('intermediary', ev(text, commission.index, commission[0].length), 'inferred', 'medium', 'a commission or brokerage is mentioned');
  else if (side?.value === 'both') dealType = val('back_to_back', side.evidence, 'inferred', 'medium', 'a purchase and a sale are described');

  // ------------------------------------------------------------- prices by side
  const prices: RecapValue<RecapPrice>[] = [];
  const quantityUnit = quantity?.value.unit ?? null;
  for (const a of amounts) {
    const cue = /(?:(?:^|\s)à\s*|@\s*|\bat\s+|\bprix\b[^,.;\n]{0,20}|\bprice\b[^,.;\n]{0,20}|\bPU\b\s*:?\s*)$/i.test(text.slice(Math.max(0, a.index - 25), a.index));
    const termAfter = new RegExp(String.raw`^\s*[,]?\s*(?:${INCOTERMS.join('|')}|C&F|CNF)\b`).test(text.slice(a.index + a.length, a.index + a.length + 8));
    if (!a.perUnit && !cue && !termAfter) continue; // a total or another amount, not a unit price
    let perUnit = a.perUnit;
    let note = a.inferredNote;
    let certainty: RecapCertainty = a.inferredNote ? 'inferred' : 'explicit';
    if (!perUnit && quantityUnit) {
      perUnit = quantityUnit;
      certainty = 'inferred';
      note = [note, `unit of the price not written: taken as per ${quantityUnit}, the unit of the quantity`].filter(Boolean).join('; ');
    }
    const kw = sideBefore(text, a.index);
    prices.push(val({ amount: a.amount, currency: a.currency, perUnit, side: kw?.side ?? null }, ev(text, a.index, a.length), certainty, certainty === 'explicit' ? 'high' : 'medium', note));
  }
  let purchasePrice: RecapValue<RecapPrice> | null = null;
  let sellingPrice: RecapValue<RecapPrice> | null = null;
  {
    const distinctBy = (list: RecapValue<RecapPrice>[]) => [...new Map(list.map((p) => [`${p.value.amount}|${p.value.currency}|${p.value.perUnit}`, p])).values()];
    const labelledP = distinctBy(prices.filter((p) => p.value.side === 'purchase'));
    const labelledS = distinctBy(prices.filter((p) => p.value.side === 'sale'));
    const unlabelled = distinctBy(prices.filter((p) => p.value.side === null));
    const all = distinctBy(prices);
    if (labelledP.length > 1) ambiguities.push(`Several purchase prices are written (${labelledP.map((p) => p.value.amount).join(', ')}): the purchase price is left empty.`);
    else if (labelledP.length === 1) purchasePrice = labelledP[0];
    if (labelledS.length > 1) ambiguities.push(`Several selling prices are written (${labelledS.map((p) => p.value.amount).join(', ')}): the selling price is left empty.`);
    else if (labelledS.length === 1) sellingPrice = labelledS[0];
    if (!labelledP.length && !labelledS.length) {
      if (all.length > 1) ambiguities.push(`Several prices are written (${all.map((p) => `${p.value.amount} ${p.value.currency}${p.value.perUnit ? `/${p.value.perUnit}` : ''}`).join(', ')}) without saying which is the purchase or the selling price: the price is left empty.`);
      else if (all.length === 1) {
        const p = all[0];
        const note = (n: string) => [p.note, n].filter(Boolean).join('; ');
        if (side?.value === 'purchase') purchasePrice = { ...p, value: { ...p.value, side: 'purchase' }, certainty: 'inferred', note: note('price of the purchase described in the recap') };
        else if (side?.value === 'sale') sellingPrice = { ...p, value: { ...p.value, side: 'sale' }, certainty: 'inferred', note: note('price of the sale described in the recap') };
        else ambiguities.push(`The price ${p.value.amount} ${p.value.currency} is not said to be a purchase or a selling price: it is left empty.`);
      }
    } else if (unlabelled.length) {
      ambiguities.push(`A price is written without saying whether it is the purchase or the selling price (${unlabelled.map((p) => p.value.amount).join(', ')}): it is not used.`);
    }
  }
  const usedPrices = [purchasePrice, sellingPrice].filter(Boolean) as RecapValue<RecapPrice>[];
  const currencies = [...new Set(usedPrices.map((p) => p.value.currency))];
  let currency: RecapValue<string> | null = null;
  if (currencies.length === 1) currency = val(currencies[0], usedPrices[0].evidence, 'explicit', 'high');
  else if (currencies.length > 1) ambiguities.push(`The prices are in different currencies (${currencies.join(', ')}): a deal holds one currency.`);

  // ------------------------------------------------------------- incoterms by side, ports
  const incotermFor = (s: RecapSide): RecapValue<RecapIncoterm> | null => {
    const labelled = incoterms.filter((i) => i.value.side === s);
    if (labelled.length === 1) return labelled[0];
    if (labelled.length > 1) {
      ambiguities.push(`Several ${s} Incoterms are written (${labelled.map((i) => i.value.incoterm).join(', ')}).`);
      return null;
    }
    const free = incoterms.filter((i) => i.value.side === null);
    const other = incoterms.some((i) => i.value.side && i.value.side !== s);
    if (free.length === 1 && !other && side?.value === s) {
      return { ...free[0], value: { ...free[0].value, side: s }, certainty: 'inferred', note: `Incoterm of the ${s} described in the recap` };
    }
    return null;
  };
  const purchaseIncoterm = incotermFor('purchase');
  const salesIncoterm = incotermFor('sale');
  if (incoterms.length > 1 && !purchaseIncoterm && !salesIncoterm) ambiguities.push(`Several Incoterms are written (${incoterms.map((i) => i.value.incoterm).join(', ')}) without saying which side each belongs to.`);
  if (incoterms.length === 1 && !purchaseIncoterm && !salesIncoterm && side?.value === 'both') ambiguities.push(`The Incoterm ${incoterms[0].value.incoterm} is not said to be the purchase or the sale term.`);

  const labelledPort = (re: RegExp): RecapValue<{ code: string | null; name: string }> | null => {
    const m = re.exec(text);
    if (!m) return null;
    const { place, port } = placeAfter(text, (m.index ?? 0) + m[0].length);
    if (!place) return null;
    return val({ code: port?.code ?? null, name: port?.name ?? place }, ev(text, m.index ?? 0, m[0].length + place.length + 1), 'explicit', port ? 'high' : 'medium', port ? null : 'not in the port list: kept as written');
  };
  let portOfLoading = labelledPort(/\b(?:POL|port\s+de\s+chargement|port\s+d['’]embarquement|port\s+of\s+loading|loading\s+port)\b\s*[:=\-–]?/i);
  let portOfDischarge = labelledPort(/\b(?:POD|port\s+de\s+d[ée]chargement|port\s+de\s+destination|port\s+of\s+discharge|discharge\s+port|destination\s+port)\b\s*[:=\-–]?/i);
  for (const i of incoterms) {
    if (!i.value.port) continue;
    const loading = ['FOB', 'FAS', 'FCA', 'EXW'].includes(i.value.incoterm);
    const pv = val({ code: i.value.port.code, name: i.value.port.name }, i.evidence, 'inferred' as RecapCertainty, 'high' as const, loading ? `the place named after ${i.value.incoterm} is where the goods are loaded` : `the place named after ${i.value.incoterm} is the destination`);
    if (loading && !portOfLoading) portOfLoading = pv;
    else if (!loading && !portOfDischarge) portOfDischarge = pv;
  }
  let destination = destinationLabelled;
  if (!destination && portOfDischarge?.value.code) {
    const port = PORTS.find((p) => p.code === portOfDischarge!.value.code);
    if (port) destination = val(port.country, portOfDischarge.evidence, 'inferred', 'high', `country of the port of discharge (${port.name})`);
  }

  // ------------------------------------------------------------- shipment period and date
  const SHIP_CONTEXT = new RegExp(String.raw`\b(?:embarquement|embarqu[ée]e?s?|shipment|shipping|ship|chargement|charg[ée]e?s?|loading|livraison|delivery|exp[ée]dition|ETD|p[ée]riode|period|load)${END}`, 'i');
  const inShipContext = (index: number) => {
    const from = Math.max(clauseStart(text, index), index - 35);
    const segment = text.slice(from, index);
    return SHIP_CONTEXT.test(segment);
  };
  let shipmentPeriod: RecapProposal['shipmentPeriod'] = null;
  let expectedShipmentDate: RecapValue<string> | null = null;
  {
    const periods = findMonthPeriods(text).filter((p) => {
      if (dates.some((d) => p.index >= d.index && p.index < d.index + d.raw.length)) return false; // part of a full date
      if (/^may$/.test(p.description)) return false; // the English verb, not the month
      return true;
    });
    const contextual = periods.filter((p) => inShipContext(p.index));
    const distinct = [...new Map(contextual.map((p) => [p.description.toLowerCase(), p])).values()];
    if (distinct.length === 1) {
      const p = distinct[0];
      shipmentPeriod = val({ description: p.description, start: p.start, end: p.end }, ev(text, p.index, p.description.length), 'explicit', 'high', p.note);
    } else if (distinct.length > 1) ambiguities.push(`Several shipment periods are written (${distinct.map((p) => p.description).join(', ')}).`);
    else if (periods.length) ambiguities.push(`A month is written (${periods.map((p) => p.description).join(', ')}) without saying what it refers to: no shipment period is set.`);
    const shipDates = dates.filter((d) => inShipContext(d.index));
    const exact = [...new Set(shipDates.filter((d) => d.iso && !d.ambiguous).map((d) => d.iso as string))];
    if (exact.length === 1) {
      const d = shipDates.find((x) => x.iso === exact[0])!;
      expectedShipmentDate = val(exact[0], ev(text, d.index, d.raw.length), 'explicit', 'high');
    } else if (exact.length > 1) ambiguities.push(`Several shipment dates are written (${exact.join(', ')}).`);
    for (const d of shipDates.filter((x) => x.ambiguous)) ambiguities.push(`“${d.raw}”: day and month order cannot be determined, so no shipment date is set.`);
  }

  // ------------------------------------------------------------- payment terms
  let paymentTerms: RecapValue<string> | null = null;
  {
    const m = /\b(?:conditions?\s+de\s+paiement|modalit[ée]s?\s+de\s+paiement|terms\s+of\s+payment|payment\s+terms?|paiement|payment|r[èe]glement)\s*(?:by\s+|par\s+)?[:=\-–]?\s*/i.exec(text);
    if (m) {
      const start = m.index + m[0].length;
      const rest = text.slice(start);
      const end = new RegExp(String.raw`\n|;|\.\s+(?=[A-ZÀ-Ý])|\.$|,\s*(?:${['vendeur', 'seller', 'acheteur', 'buyer', 'embarquement', 'shipment', 'qualit[ée]', 'quality', 'KOR', 'origine', 'origin', 'destination', 'POL', 'POD', 'ETD', 'ETA', 'humidit[ée]', 'moisture'].join('|')})${END}`, 'i').exec(rest);
      const termsText = rest.slice(0, end ? end.index : rest.length).trim().replace(/[,.]$/, '');
      if (termsText) paymentTerms = val(termsText, ev(text, m.index, m[0].length + termsText.length), 'explicit', 'high');
    }
  }
  const methodSource = paymentTerms?.value ?? text;
  const methodHits = paymentMethodsIn(methodSource);
  const paymentMethods = [...new Set(methodHits.map((h) => h.method))];
  let paymentMethod: RecapValue<PaymentMethod> | null = null;
  if (paymentMethods.length === 1) {
    const h = methodHits[0];
    paymentMethod = val(h.method, paymentTerms ? paymentTerms.evidence : ev(text, h.index, h.raw.length), 'explicit', 'high', paymentTerms ? null : 'method named outside a payment clause');
    if (!paymentTerms) paymentTerms = val(h.raw, ev(text, h.index, h.raw.length), 'inferred', 'medium', 'only the payment method is written');
  } else if (paymentMethods.length > 1) ambiguities.push(`Several payment methods are named (${paymentMethods.join(', ')}): the method is left empty; the terms are kept as written.`);

  // ------------------------------------------------------------- status
  let status: RecapValue<CommercialStatus> | null = null;
  {
    const pending = /(?:[àa]\s+confirmer|to\s+be\s+confirmed|\bTBC\b|sous\s+r[ée]serve|subject\s+to)/i.exec(text);
    const done = new RegExp(String.raw`\b(?:confirm[ée]e?s?|confirmed|conclu[es]?|deal\s+done|done\s+deal|booked|ferme|firm|agreed|accord\s+conclu)${END}`, 'i').exec(text);
    if (pending) status = val('negotiation', ev(text, pending.index, pending[0].length), 'inferred', 'medium', 'the recap says it is still to be confirmed');
    else if (done) status = val('agreement_reached', ev(text, done.index, done[0].length), 'explicit', 'high');
  }

  // ------------------------------------------------------------- deal proposal
  const proposal: RecapProposal = {
    side,
    dealType,
    status,
    parties,
    supplier,
    customer,
    commodity,
    origin,
    destination,
    quantity,
    tolerancePct,
    containers,
    prices,
    purchasePrice,
    sellingPrice,
    currency,
    incoterms,
    purchaseIncoterm,
    salesIncoterm,
    portOfLoading,
    portOfDischarge,
    shipmentPeriod,
    expectedShipmentDate,
    paymentTerms,
    paymentMethod,
    paymentMethods,
    advancePct,
    quality: { kor, nutCount, moisture, defective, grade, text: qualityText },
    deal: {},
    fields: [],
    ambiguities: [...new Set(ambiguities)],
  };
  const { deal, fields } = toDeal(proposal, db, today);
  proposal.deal = deal;
  proposal.fields = fields;
  return proposal;
}

function toDeal(p: RecapProposal, db: Db, today: string): { deal: Partial<DealInput>; fields: ProposedField[] } {
  const deal: Partial<DealInput> = {};
  const fields: ProposedField[] = [];
  const put = <K extends keyof DealInput>(field: K, value: DealInput[K], v: Pick<RecapValue<unknown>, 'evidence' | 'certainty' | 'confidence'> | null, alternatives: string[] = []) => {
    if (value === null || value === undefined || !v) return;
    (deal as Record<string, unknown>)[field] = value;
    fields.push({ target: 'deal', field, value: value as string | number | boolean, evidence: v.evidence, page: null, certainty: v.certainty, confidence: v.confidence, alternatives, existing_value: null, conflict: false });
  };
  const buys = p.side?.value === 'purchase' || p.side?.value === 'both';
  const sells = p.side?.value === 'sale' || p.side?.value === 'both';
  put('deal_type', p.dealType?.value as DealType, p.dealType);
  put('commercial_status', p.status?.value as CommercialStatus, p.status);
  if (p.commodity) {
    put('commodity_id', p.commodity.value.commodityId, p.commodity);
    const name = db.commodities.find((c) => c.commodity_id === p.commodity!.value.commodityId)?.name_en ?? DEFAULT_COMMODITIES.find((c) => c.commodity_id === p.commodity!.value.commodityId)?.name_en ?? null;
    const description = [p.commodity.value.description, p.quality.grade && !p.commodity.value.description.includes(p.quality.grade.value) ? p.quality.grade.value : null, p.origin ? `${p.origin.value} origin` : null].filter(Boolean).join(', ');
    put('product_description', description || name, p.commodity);
  }
  if (p.supplier?.company) put('supplier_id', p.supplier.company.company_id, { evidence: p.supplier.evidence, certainty: p.supplier.certainty, confidence: p.supplier.certainty === 'explicit' ? 'high' : 'medium' });
  if (p.customer?.company) put('customer_id', p.customer.company.company_id, { evidence: p.customer.evidence, certainty: p.customer.certainty, confidence: p.customer.certainty === 'explicit' ? 'high' : 'medium' });
  if (p.quantity) {
    if (buys) put('contracted_purchase_quantity', p.quantity.value.amount, p.quantity);
    if (sells) put('contracted_sales_quantity', p.quantity.value.amount, p.quantity);
    put('quantity_unit', p.quantity.value.unit, p.quantity);
  }
  if (p.tolerancePct) put('quantity_tolerance_pct', p.tolerancePct.value, p.tolerancePct);
  if (p.purchasePrice) put('purchase_price_per_unit', p.purchasePrice.value.amount, p.purchasePrice);
  if (p.sellingPrice) put('selling_price_per_unit', p.sellingPrice.value.amount, p.sellingPrice);
  if (p.currency) put('currency', p.currency.value, p.currency);
  if (p.purchaseIncoterm) {
    put('purchase_incoterm', p.purchaseIncoterm.value.incoterm, p.purchaseIncoterm);
    put('purchase_named_place', p.purchaseIncoterm.value.place, p.purchaseIncoterm);
  }
  if (p.salesIncoterm) {
    put('sales_incoterm', p.salesIncoterm.value.incoterm, p.salesIncoterm);
    put('sales_named_place', p.salesIncoterm.value.place, p.salesIncoterm);
  }
  if (p.origin) put('country_of_origin', p.origin.value, p.origin);
  if (p.destination) put('country_of_destination', p.destination.value, p.destination);
  if (p.portOfLoading) put('port_of_loading', p.portOfLoading.value.code ?? p.portOfLoading.value.name, p.portOfLoading);
  if (p.portOfDischarge) put('port_of_discharge', p.portOfDischarge.value.code ?? p.portOfDischarge.value.name, p.portOfDischarge);
  if (p.expectedShipmentDate) put('expected_shipment_date', p.expectedShipmentDate.value, p.expectedShipmentDate);
  if (p.paymentTerms) put('payment_terms', p.paymentTerms.value, p.paymentTerms);
  if (p.paymentMethod) put('payment_method', p.paymentMethod.value, p.paymentMethod);
  const notes = [`From a recap pasted on ${today}.`];
  if (p.shipmentPeriod) notes.push(`Shipment period: ${p.shipmentPeriod.value.description}${p.shipmentPeriod.value.start ? ` (${p.shipmentPeriod.value.start} to ${p.shipmentPeriod.value.end})` : ''}`);
  if (p.quality.text) notes.push(`Quality: ${p.quality.text}`);
  if (p.advancePct) notes.push(`Advance: ${p.advancePct.value}%`);
  if (p.containers) notes.push(`Containers: ${p.containers.value.count}${p.containers.value.type ? ` × ${p.containers.value.type}` : ''}`);
  for (const party of p.parties.filter((x) => !x.company && !x.isUs)) notes.push(`${party.role === 'supplier' ? 'Seller' : party.role === 'customer' ? 'Buyer' : 'Company'} named in the recap, not in TradeDesk: ${party.name}`);
  deal.notes = notes.join('\n');
  return { deal, fields };
}
