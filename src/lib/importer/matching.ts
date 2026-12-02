/**
 * Name and vocabulary matching shared by the spreadsheet importer and the recap parser:
 * companies (with legal forms and alternative names), commodities, countries, currencies,
 * units and payment methods. Deterministic; nothing here invents a value.
 *
 * Company matching rules:
 *  - "exact": same name once case, accents and punctuation are ignored, against the company name
 *    or one of its alternative names → safe to link.
 *  - "legal_form": same name apart from the legal form ("Bandama Noix" / "BANDAMA NOIX S.A.R.L."),
 *    when the legal forms do not contradict each other (SA vs SARL) → safe to link.
 *  - anything weaker (one name contains the other, similar spelling, same first word) is only
 *    reported as a possible duplicate and never linked automatically.
 */
import type { PaymentMethod } from '../domain/enums';
import type { Company, Db } from '../domain/schemas';
import { norm } from '../pipeline/text';

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

/** Legal forms: their presence must agree for two names to be the same company. */
const LEGAL_FORMS: Record<string, string> = {
  sarl: 'sarl', sarlu: 'sarl', sa: 'sa', sas: 'sas', sasu: 'sas', eurl: 'eurl', sci: 'sci', gie: 'gie', snc: 'snc', scoop: 'scoops', scoops: 'scoops',
  ltd: 'ltd', limited: 'ltd', llc: 'llc', inc: 'inc', incorporated: 'inc', corp: 'corp', corporation: 'corp', plc: 'plc',
  gmbh: 'gmbh', bv: 'bv', nv: 'nv', ag: 'ag', srl: 'srl', spa: 'spa', sl: 'sl', lda: 'lda', jsc: 'jsc', pte: 'pte', pvt: 'pvt', private: 'pvt', fze: 'fze', fzco: 'fzco', fzc: 'fzc', dmcc: 'dmcc',
};
/** Generic words removed before comparing names, but which say nothing about the entity. */
const NOISE = new Set(['co', 'cie', 'company', 'compagnie', 'ets', 'etablissements', 'ste', 'societe', 'society', 'the', 'et', 'and', 'demo', 'group']);

export type NameParts = { normalized: string; core: string; forms: string[] };

/** Lower case, no accents, single letters joined ("s a r l" → "sarl"), "(Demo)" removed. */
export function normalizeName(name: string): string {
  const base = norm(name.replace(/\((?:demo|démo)\)/gi, ' ').replace(/[&+]/g, ' and ')).replace(/'/g, ' ');
  const tokens = base.split(' ').filter(Boolean);
  const out: string[] = [];
  let singles = '';
  for (const t of tokens) {
    if (t.length === 1 && /[a-z]/.test(t)) {
      singles += t;
      continue;
    }
    if (singles) {
      out.push(singles);
      singles = '';
    }
    out.push(t);
  }
  if (singles) out.push(singles);
  return out.join(' ');
}

export function nameParts(name: string): NameParts {
  const normalized = normalizeName(name);
  const tokens = normalized.split(' ').filter(Boolean);
  const forms = new Set<string>();
  const core: string[] = [];
  for (const t of tokens) {
    if (LEGAL_FORMS[t]) forms.add(LEGAL_FORMS[t]);
    else if (!NOISE.has(t)) core.push(t);
  }
  // "Pvt Ltd" is one form.
  if (forms.has('pvt') && forms.has('ltd')) forms.delete('ltd');
  return { normalized, core: core.join(' ') || normalized, forms: [...forms].sort() };
}

export function formsCompatible(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return true;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Stable key used to group spellings of the same name inside one file (core name + legal form). */
export function companyKey(name: string): string {
  const p = nameParts(name);
  return p.forms.length ? `${p.core}|${p.forms.join('+')}` : p.core;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Why two names might be the same company, or null. Never enough to link them automatically. */
export function weakSimilarity(a: string, b: string): string | null {
  const pa = nameParts(a);
  const pb = nameParts(b);
  if (!pa.core || !pb.core) return null;
  if (pa.core === pb.core) return formsCompatible(pa.forms, pb.forms) ? 'same name apart from the legal form' : 'same name but a different legal form';
  const ta = pa.core.split(' ');
  const tb = pb.core.split(' ');
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.some((t) => t.length >= 4) && short.every((t) => long.includes(t))) return 'one name contains the other';
  const ratio = 1 - levenshtein(pa.core, pb.core) / Math.max(pa.core.length, pb.core.length);
  if (ratio >= 0.8 && Math.min(pa.core.length, pb.core.length) >= 5) return `similar spelling (${Math.round(ratio * 100)}% alike)`;
  if (ta[0] === tb[0] && ta[0].length >= 5) return `same first word “${ta[0]}”`;
  return null;
}

export type CompanyMatch =
  | { kind: 'exact'; company: Company; via: 'name' | 'alternative_name'; reason: string; others: Company[] }
  | { kind: 'legal_form'; company: Company; reason: string; others: Company[] }
  | { kind: 'none'; possible: { company: Company; reason: string }[] };

function namesOf(c: Company): string[] {
  return [c.company_name, ...c.alternative_names].filter((n) => n && n.trim());
}

/** Matches a name written in a file or a message against the companies of the database. */
export function matchCompany(name: string, companies: Company[]): CompanyMatch {
  const p = nameParts(name);
  const active = companies.filter((c) => !c.archived);
  const exact: { c: Company; via: 'name' | 'alternative_name' }[] = [];
  const legal: Company[] = [];
  for (const c of active) {
    const names = namesOf(c);
    const hit = names.findIndex((n) => normalizeName(n) === p.normalized);
    if (hit >= 0) {
      exact.push({ c, via: hit === 0 ? 'name' : 'alternative_name' });
      continue;
    }
    // Legal forms are compared with every form the company is known under ("Bandama Noix SA" is
    // not "Bandama Noix SARL", even if the SARL also has an alias without a form).
    const companyForms = [...new Set(names.flatMap((n) => nameParts(n).forms))].sort();
    if (p.core.length >= 3 && formsCompatible(companyForms, p.forms) && names.some((n) => nameParts(n).core === p.core)) legal.push(c);
  }
  if (exact.length) {
    const [first, ...rest] = exact;
    return { kind: 'exact', company: first.c, via: first.via, reason: first.via === 'name' ? `same name as “${first.c.company_name}”` : `known alternative name of “${first.c.company_name}”`, others: rest.map((r) => r.c) };
  }
  if (legal.length) {
    const [first, ...rest] = legal;
    return { kind: 'legal_form', company: first, reason: `same name as “${first.company_name}” apart from the legal form`, others: rest };
  }
  const possible: { company: Company; reason: string }[] = [];
  for (const c of active) {
    for (const n of namesOf(c)) {
      const why = weakSimilarity(name, n);
      if (why) {
        possible.push({ company: c, reason: `${why} (“${n}”)` });
        break;
      }
    }
  }
  return { kind: 'none', possible };
}

/** Companies whose name or alternative name appears in a text as whole words (normalised). */
export function companiesInText(text: string, companies: Company[]): { company: Company; name: string; index: number }[] {
  const hay = ` ${normalizeName(text)} `;
  const out: { company: Company; name: string; index: number }[] = [];
  for (const c of companies) {
    if (c.archived) continue;
    let best: { name: string; index: number } | null = null;
    for (const n of namesOf(c)) {
      const candidates = [normalizeName(n), nameParts(n).core].filter((x) => x.length >= 4 && (x.includes(' ') || x.length >= 6));
      for (const k of candidates) {
        const i = hay.indexOf(` ${k} `);
        if (i >= 0 && (!best || k.length > best.name.length)) best = { name: k, index: i };
      }
    }
    if (best) out.push({ company: c, name: best.name, index: best.index });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Commodities
// ---------------------------------------------------------------------------

export type CommodityHit = { commodity_id: string; matched: string; strength: 'strong' | 'weak'; index: number };

const COMMODITY_RULES: { id: string; strength: 'strong' | 'weak'; re: RegExp }[] = [
  { id: 'CY-CNSL', strength: 'strong', re: /\bCNSL\b|cashew\s+nut\s+shell\s+liquid|baume\s+de\s+cajou|\bbaume\b|\bLCC\b|liquide\s+de\s+coques?\s+de\s+cajou/i },
  { id: 'CY-KERNEL', strength: 'strong', re: /cashew\s+kernels?|\bkernels?\b|amandes?\s+de\s+cajou|\bamandes?\b|\bW{1,2}\s?-?(?:180|210|240|280|320|450|500)\b|\b(?:SW|SSW|LWP|SWP|BB|SP|SSP|DW|WS|LP|SK)\s?-?\d{3}\b/i },
  { id: 'CY-RCN', strength: 'strong', re: /\bRCN\b|raw\s+cashew(?:\s+nuts?)?|cashew\s+nuts?\s+in[\s-]?shell|in[\s-]?shell\s+cashew|noix\s+(?:de\s+cajou\s+)?brutes?|\bNCB\b|anacardes?\b/i },
  { id: 'CY-RCN', strength: 'weak', re: /noix\s+de\s+cajou|cashew\s+nuts?\b|\bcajou\b|\bcashew\b/i },
];

/**
 * Commodity named in a text: built-in rules for RCN, kernels and CNSL, then the catalogue names.
 * `skip` lets the caller ignore words that belong to something else (e.g. "Coromandel Kernels",
 * a company name).
 */
export function detectCommodity(text: string, db?: Pick<Db, 'commodities'> | null, skip?: (index: number, length: number) => boolean): CommodityHit | null {
  for (const r of COMMODITY_RULES) {
    for (const m of text.matchAll(new RegExp(r.re.source, 'gi'))) {
      const index = m.index ?? 0;
      if (skip?.(index, m[0].length)) continue;
      return { commodity_id: r.id, matched: m[0], strength: r.strength, index };
    }
  }
  if (db) {
    const hay = ` ${norm(text)} `;
    for (const c of db.commodities) {
      if (c.archived) continue;
      for (const n of [c.name_en, c.name_fr]) {
        const k = norm(n.replace(/\([^)]*\)/g, ''));
        const i = k.length >= 4 ? hay.indexOf(` ${k} `) : -1;
        if (i >= 0) return { commodity_id: c.commodity_id, matched: n, strength: 'strong', index: i };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Countries
// ---------------------------------------------------------------------------

const COUNTRIES: { name: string; aliases: string[] }[] = [
  { name: "Côte d'Ivoire", aliases: ['cote d ivoire', 'cote divoire', 'ivory coast', 'rci', 'civ'] },
  { name: 'Guinea-Bissau', aliases: ['guinee bissau', 'guinea bissau'] },
  { name: 'Guinea', aliases: ['guinee conakry', 'guinee', 'guinea'] },
  { name: 'Ghana', aliases: ['ghana'] },
  { name: 'Nigeria', aliases: ['nigeria'] },
  { name: 'Benin', aliases: ['benin'] },
  { name: 'Togo', aliases: ['togo'] },
  { name: 'Burkina Faso', aliases: ['burkina faso', 'burkina'] },
  { name: 'Mali', aliases: ['mali'] },
  { name: 'Senegal', aliases: ['senegal'] },
  { name: 'Gambia', aliases: ['gambie', 'gambia'] },
  { name: 'Sierra Leone', aliases: ['sierra leone'] },
  { name: 'Cameroon', aliases: ['cameroun', 'cameroon'] },
  { name: 'Tanzania', aliases: ['tanzanie', 'tanzania'] },
  { name: 'Mozambique', aliases: ['mozambique'] },
  { name: 'Kenya', aliases: ['kenya'] },
  { name: 'Vietnam', aliases: ['vietnam', 'viet nam'] },
  { name: 'India', aliases: ['inde', 'india'] },
  { name: 'Cambodia', aliases: ['cambodge', 'cambodia'] },
  { name: 'Indonesia', aliases: ['indonesie', 'indonesia'] },
  { name: 'Brazil', aliases: ['bresil', 'brazil'] },
  { name: 'China', aliases: ['chine', 'china'] },
  { name: 'United Arab Emirates', aliases: ['emirats arabes unis', 'united arab emirates', 'uae'] },
  { name: 'Netherlands', aliases: ['pays bas', 'netherlands', 'holland', 'hollande'] },
  { name: 'Belgium', aliases: ['belgique', 'belgium'] },
  { name: 'Germany', aliases: ['allemagne', 'germany'] },
  { name: 'France', aliases: ['france'] },
  { name: 'Spain', aliases: ['espagne', 'spain'] },
  { name: 'Italy', aliases: ['italie', 'italy'] },
  { name: 'Türkiye', aliases: ['turquie', 'turkey', 'turkiye'] },
  { name: 'Morocco', aliases: ['maroc', 'morocco'] },
  { name: 'United States', aliases: ['etats unis', 'united states', 'usa'] },
  { name: 'Sri Lanka', aliases: ['sri lanka'] },
  { name: 'Singapore', aliases: ['singapour', 'singapore'] },
  { name: 'Malaysia', aliases: ['malaisie', 'malaysia'] },
];

const COUNTRY_ALIASES = COUNTRIES.flatMap((c) => c.aliases.map((a) => ({ name: c.name, alias: a }))).sort((a, b) => b.alias.length - a.alias.length);

const countryNorm = (s: string) => norm(s).replace(/'/g, ' ').replace(/\s+/g, ' ').trim();

/** A country written as a whole value ("Côte d'Ivoire", "CIV", "Inde"). */
export function countryOf(value: string): string | null {
  const v = countryNorm(value);
  return COUNTRY_ALIASES.find((a) => a.alias === v)?.name ?? null;
}

/** Countries mentioned in a text, in order of appearance. Short codes (RCI, CIV) only as whole words. */
export function countriesInText(text: string): { name: string; index: number; raw: string }[] {
  const hay = ` ${countryNorm(text)} `;
  const out: { name: string; index: number; raw: string }[] = [];
  const taken: [number, number][] = [];
  for (const a of COUNTRY_ALIASES) {
    let from = 0;
    for (;;) {
      const i = hay.indexOf(` ${a.alias} `, from);
      if (i < 0) break;
      from = i + 1;
      if (taken.some(([s, e]) => i < e && i + a.alias.length + 1 > s)) continue;
      taken.push([i, i + a.alias.length + 1]);
      out.push({ name: a.name, index: i, raw: a.alias });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}

// ---------------------------------------------------------------------------
// Currencies and units
// ---------------------------------------------------------------------------

const CURRENCY_WORDS: Record<string, string> = {
  usd: 'USD', 'us$': 'USD', $: 'USD', 'us dollar': 'USD', 'us dollars': 'USD', dollar: 'USD', dollars: 'USD', 'dollars us': 'USD', 'dollar us': 'USD',
  eur: 'EUR', '€': 'EUR', euro: 'EUR', euros: 'EUR',
  xof: 'XOF', fcfa: 'XOF', 'f cfa': 'XOF', cfa: 'XOF', 'f.cfa': 'XOF', 'franc cfa': 'XOF', 'francs cfa': 'XOF',
  gbp: 'GBP', '£': 'GBP', cny: 'CNY', rmb: 'CNY', inr: 'INR', vnd: 'VND', aed: 'AED', chf: 'CHF', jpy: 'JPY',
};

/** ISO 4217 codes accepted as written (a three-letter word outside this list is not taken for a currency). */
const ISO_CURRENCIES = new Set(
  'USD EUR XOF XAF GBP CNY INR VND AED CHF JPY CAD AUD NZD SGD MYR IDR THB KHR LKR HKD BRL NGN GHS GNF ZAR KES TZS MZN TRY SAR QAR OMR KWD BHD SEK NOK DKK PLN CZK HUF RUB MAD TND EGP'.split(' '),
);

/** ISO 4217 code for a currency as written, or null when it is not a currency. */
export function currencyOf(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (CURRENCY_WORDS[v]) return CURRENCY_WORDS[v];
  const code = value.trim().toUpperCase();
  return ISO_CURRENCIES.has(code) ? code : null;
}

export type QuantityUnit = 'MT' | 'kg' | 'lb' | 'bags' | 'cartons';

const UNIT_WORDS: Record<string, QuantityUnit> = {
  mt: 'MT', mts: 'MT', 'm/t': 'MT', 'm t': 'MT', t: 'MT', tm: 'MT', tonne: 'MT', tonnes: 'MT', ton: 'MT', tons: 'MT', 'metric ton': 'MT', 'metric tons': 'MT', 'metric tonne': 'MT', 'metric tonnes': 'MT', 'tonnes metriques': 'MT', 'tonne metrique': 'MT', tmt: 'MT',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogramme: 'kg', kilogrammes: 'kg', kilogram: 'kg', kilograms: 'kg',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  bag: 'bags', bags: 'bags', sac: 'bags', sacs: 'bags', 'jute bags': 'bags',
  carton: 'cartons', cartons: 'cartons', ctn: 'cartons', ctns: 'cartons',
};

export function unitOf(value: string): QuantityUnit | null {
  const v = value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[.]/g, '').replace(/\s+/g, ' ');
  return UNIT_WORDS[v] ?? null;
}

// ---------------------------------------------------------------------------
// Payment methods
// ---------------------------------------------------------------------------

const PAYMENT_RULES: { method: PaymentMethod; re: RegExp }[] = [
  // "CAD" right after an amount is the Canadian dollar, not cash against documents.
  { method: 'cad', re: /(?<![\d.,]\s?)\bCAD\b(?!\s*\d)|cash\s+against\s+documents?|paiement\s+contre\s+documents?|contre\s+(?:remise\s+des\s+)?documents/gi },
  { method: 'letter_of_credit', re: /\bL\s?\/\s?C\b|\bLC\b|\bLOC\b|letter\s+of\s+credit|lettre\s+de\s+cr[ée]dit|cr[ée]dit\s+documentaire|\bcredoc\b|\bSBLC\b/gi },
  { method: 'documentary_collection', re: /\bD\s?\/\s?P\b|documents?\s+against\s+payment|remise\s+documentaire|documentary\s+collection|encaissement\s+documentaire/gi },
  { method: 'bank_transfer', re: /\bT\s?\/\s?T\b|\bTT\b|telegraphic\s+transfer|bank\s+transfer|wire(?:\s+transfer)?|virement(?:\s+bancaire)?|\bSWIFT\b/gi },
];

export type PaymentMethodHit = { method: PaymentMethod; raw: string; index: number };

/** Payment methods named in payment terms ("30% avance T/T, solde CAD"). */
export function paymentMethodsIn(text: string): PaymentMethodHit[] {
  const out: PaymentMethodHit[] = [];
  for (const r of PAYMENT_RULES) {
    for (const m of text.matchAll(r.re)) out.push({ method: r.method, raw: m[0], index: m.index ?? 0 });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** The single payment method of the terms, or null when none or several different ones are named. */
export function singlePaymentMethod(text: string): { method: PaymentMethod | null; all: PaymentMethod[] } {
  const all = [...new Set(paymentMethodsIn(text).map((h) => h.method))];
  return { method: all.length === 1 ? all[0] : null, all };
}

/** Advance percentage written in payment terms ("30% avance", "advance 20%"). */
export function advancePercent(text: string): { pct: number; raw: string; index: number } | null {
  const re = /(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:d['’]\s*)?(?:d[e']\s*)?(?:avance|acompte|advance|prepayment|pre-payment|down\s*payment|upfront|deposit|à\s+la\s+commande|with\s+order)|(?:avance|acompte|advance|prepayment|deposit)\s*(?:de\s+|of\s+)?(\d{1,3}(?:[.,]\d+)?)\s*%/i;
  const m = re.exec(text);
  if (!m) return null;
  const pct = Number((m[1] ?? m[2]).replace(',', '.'));
  return pct > 0 && pct <= 100 ? { pct, raw: m[0], index: m.index } : null;
}
