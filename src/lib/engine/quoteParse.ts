/**
 * Quote from a pasted message (WhatsApp, e-mail, SMS), deterministically (no AI):
 *   "Bonjour Gaetan, on peut faire 300 MT RCN KOR 47 à 1 420 USD/MT FOB Abidjan, valable jusqu'au
 *    5 décembre 2026" → a purchase quote from the sender, every value with the words it comes from.
 *   "15e le kilo" → 15 EUR per kg ("e" after a number, followed by a unit, is read as euros).
 *   "Fret Abidjan - Ho Chi Minh 1 850 USD/40'" → a freight rate.
 *
 * It reuses the recap parser (engine/recap.ts) for prices, parties, product, quality, incoterms,
 * ports and periods, and adds what is specific to quotes: the side (purchase / sale / freight),
 * the validity and the price per container for freight. Unknown → null, contradictions → listed in
 * `ambiguities`, never guessed.
 */
import type { Company, Db, Quote } from '../domain/schemas';
import { matchCompany } from '../importer/matching';
import { findPort } from '../tracking/ports';
import { addDays } from '../dates';
import { excerptAround, findDates, parseNumber } from './identifiers';
import { parseRecap, type RecapValue } from './recap';
import { priceUnitOf } from './quotes';

export type QuoteField = { field: keyof Quote; value: string | number | null; evidence: string; certainty: 'explicit' | 'inferred'; note: string | null };

export type QuoteProposal = {
  draft: Partial<Quote>;
  fields: QuoteField[];
  /** The counterparty as written, and the company it matches safely (if any). */
  counterparty: { name: string; company: Pick<Company, 'company_id' | 'company_name'> | null; possibleMatches: { company_id: string; company_name: string }[] } | null;
  ambiguities: string[];
};

const FREIGHT_WORDS = /\b(fret|freight|ocean\s+freight|taux\s+de\s+fret|all[-\s]?in|BAF|THC)\b/i;
const CONTAINER_UNIT = String.raw`(?:\/|\s+(?:per|par|le|the)\s+)\s*(20\s*(?:'|’|ft|pieds|DV|GP)?|40\s*(?:'|’|ft|pieds|HC|HQ|DV|GP)?|TEU|FEU|conteneurs?|containers?|ctrs?)`;

/** "15e/kg", "15 e le kilo" → "15 EUR/kg" (only when a unit follows, so other "e"s are untouched). */
export function normaliseEuroShorthand(text: string): string {
  return text.replace(/(\d)\s?e\b(?=\s*(?:\/|le\b|la\b|par\b|per\b|the\b|a\b|the\s|\s*(?:kg|kilo|t\b|mt\b|tonne|lb)))/gi, '$1 EUR');
}

function containerUnit(raw: string): '20ft' | '40ft' | null {
  const r = raw.toLowerCase();
  if (r.startsWith('20') || r === 'teu') return '20ft';
  if (r.startsWith('40') || r === 'feu') return '40ft';
  return null;
}

function validity(text: string, quoteDate: string): QuoteField | null {
  const kw = /\b(valable|validit[ée]|valid(?:ity)?|offre\s+ferme|firm\s+offer|expire[s]?|expiring)\b/i.exec(text);
  if (!kw) return null;
  const after = text.slice(kw.index, kw.index + 80);
  const dated = findDates(after).find((d) => d.iso);
  if (dated) return { field: 'valid_until', value: dated.iso, evidence: excerptAround(text, kw.index, Math.min(after.length, 60), 10), certainty: 'explicit', note: null };
  const rel = /(\d{1,3})\s*(jours?|days?|j\b|h\b|heures?|hours?|hrs?)/i.exec(after);
  if (rel) {
    const n = Number(rel[1]);
    const hours = /^h|heure|hour|hr/i.test(rel[2]);
    const days = hours ? Math.ceil(n / 24) : n;
    return { field: 'valid_until', value: addDays(quoteDate, days), evidence: excerptAround(text, kw.index, rel.index + rel[0].length, 10), certainty: 'inferred', note: `${n} ${rel[2]} counted from the quote date` };
  }
  if (/aujourd'?hui|today|ce\s+jour/i.test(after)) return { field: 'valid_until', value: quoteDate, evidence: excerptAround(text, kw.index, 40, 10), certainty: 'explicit', note: null };
  return null;
}

/**
 * @param from  the company the message comes from, when the trader picked it (it wins over a name
 *              found in the text).
 */
export function parseQuote(input: string, db: Db, opts: { today: string; from?: Company | null; sideHint?: Quote['side'] | null }): QuoteProposal {
  const text = normaliseEuroShorthand(input.replace(/\r\n?/g, '\n'));
  const today = opts.today;
  const r = parseRecap(text, db, { today });
  const fields: QuoteField[] = [];
  const ambiguities: string[] = [...r.ambiguities];
  const push = <T,>(field: keyof Quote, v: RecapValue<T> | null, map?: (x: T) => string | number | null) => {
    if (!v) return;
    const value = map ? map(v.value) : (v.value as unknown as string | number);
    if (value === null || value === undefined) return;
    fields.push({ field, value, evidence: v.evidence, certainty: v.certainty, note: v.note });
  };

  // ---------------------------------------------------------------- side
  const isFreight = FREIGHT_WORDS.test(text) && new RegExp(CONTAINER_UNIT, 'i').test(text);
  let side: Quote['side'] | null = opts.sideHint ?? null;
  let sideNote: QuoteField | null = null;
  if (!side && isFreight) {
    side = 'freight';
    const m = FREIGHT_WORDS.exec(text)!;
    sideNote = { field: 'side', value: 'freight', evidence: excerptAround(text, m.index, m[0].length, 25), certainty: 'explicit', note: null };
  }
  if (!side && r.side && r.side.value !== 'both') {
    side = r.side.value === 'purchase' ? 'buy' : 'sell';
    sideNote = { field: 'side', value: side, evidence: r.side.evidence, certainty: r.side.certainty, note: r.side.note };
  }
  // The sender's role decides when the text does not: a supplier offers (we buy), a customer bids (we sell).
  const party = opts.from ? null : (r.supplier ?? r.customer ?? r.parties.find((p) => !p.isUs) ?? null);
  const company = opts.from ?? (party?.company ? db.companies.find((c) => c.company_id === party.company!.company_id) ?? null : null);
  if (!side && company) {
    const roles = company.roles;
    if (roles.includes('supplier') && !roles.includes('customer')) side = 'buy';
    else if (roles.includes('customer') && !roles.includes('supplier')) side = 'sell';
    else if (roles.includes('freight_forwarder') || roles.includes('shipping_line')) side = 'freight';
    if (side) sideNote = { field: 'side', value: side, evidence: company.company_name, certainty: 'inferred', note: `${company.company_name} is recorded as ${roles.join(', ')}` };
  }
  if (!side) ambiguities.push('The message does not say whether this is a purchase price, a selling price or a freight rate: choose it.');
  if (sideNote) fields.push(sideNote);

  // ---------------------------------------------------------------- counterparty
  let counterparty: QuoteProposal['counterparty'] = null;
  if (opts.from) counterparty = { name: opts.from.company_name, company: opts.from, possibleMatches: [] };
  else if (party) counterparty = { name: party.name, company: party.company, possibleMatches: party.possibleMatches };
  if (counterparty?.company) fields.push({ field: 'company_id', value: counterparty.company.company_id, evidence: party?.evidence ?? counterparty.name, certainty: party?.certainty ?? 'explicit', note: party?.matchReason ?? null });
  else if (counterparty && !counterparty.company) {
    const m = matchCompany(counterparty.name, db.companies);
    const found = m.kind === 'none' ? m.possible.map((p) => p.company) : [m.company];
    for (const c of found) if (!counterparty.possibleMatches.some((p) => p.company_id === c.company_id)) counterparty.possibleMatches.push({ company_id: c.company_id, company_name: c.company_name });
  }

  // ---------------------------------------------------------------- price
  if (side === 'freight') {
    const re = new RegExp(String.raw`(US\$|\$|€|USD|EUR)?\s*(\d{1,3}(?:[,.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(US\$|\$|€|USD|EUR)?\s*` + CONTAINER_UNIT, 'i');
    const m = re.exec(text);
    if (m) {
      const amount = parseNumber(m[2]);
      const cur = (m[1] ?? m[3] ?? '').toUpperCase().replace('US$', 'USD').replace('$', 'USD').replace('€', 'EUR') || null;
      const unit = containerUnit(m[4].replace(/\s+/g, ''));
      const evidence = excerptAround(text, m.index, m[0].length, 20);
      if (amount !== null) fields.push({ field: 'price', value: amount, evidence, certainty: 'explicit', note: null });
      if (cur) fields.push({ field: 'currency', value: cur, evidence, certainty: 'explicit', note: null });
      else ambiguities.push('No currency next to the freight rate.');
      if (unit) fields.push({ field: 'price_unit', value: unit, evidence, certainty: 'explicit', note: null });
      else ambiguities.push('The container size (20 or 40 ft) is not written next to the rate.');
    } else ambiguities.push('No freight rate per container found.');
    // Lane: the first two ports named.
    const ports: { name: string; index: number }[] = [];
    for (const m2 of text.matchAll(/[A-Z][A-Za-zÀ-ÿ'’.\- ]{2,30}/g)) {
      for (const w of m2[0].split(/\s*[-–>→\/]\s*|\s+(?:to|à|vers|au)\s+/)) {
        const p = findPort(w.trim());
        if (p && !ports.some((x) => x.name === p.name)) ports.push({ name: p.name, index: m2.index ?? 0 });
      }
    }
    if (ports[0]) fields.push({ field: 'place', value: ports[0].name, evidence: excerptAround(text, ports[0].index, ports[0].name.length, 20), certainty: 'explicit', note: 'port of loading' });
    if (ports[1]) fields.push({ field: 'destination', value: ports[1].name, evidence: excerptAround(text, ports[1].index, ports[1].name.length, 20), certainty: 'explicit', note: 'port of discharge' });
  } else {
    const chosen = side === 'buy' ? (r.purchasePrice ?? (r.prices.length === 1 ? r.prices[0] : null)) : side === 'sell' ? (r.sellingPrice ?? (r.prices.length === 1 ? r.prices[0] : null)) : r.prices.length === 1 ? r.prices[0] : null;
    if (chosen) {
      push('price', chosen, (p) => p.amount);
      push('currency', chosen, (p) => p.currency);
      const unit = priceUnitOf(chosen.value.perUnit);
      if (unit) fields.push({ field: 'price_unit', value: unit, evidence: chosen.evidence, certainty: chosen.certainty, note: chosen.note });
      else ambiguities.push('The unit of the price (per tonne, kg or lb) is not written.');
    } else if (!r.prices.length) ambiguities.push('No price found in the message.');
    const inc = side === 'buy' ? (r.purchaseIncoterm ?? r.incoterms[0] ?? null) : side === 'sell' ? (r.salesIncoterm ?? r.incoterms[0] ?? null) : (r.incoterms[0] ?? null);
    if (inc) {
      push('incoterm', inc, (i) => i.incoterm);
      if (inc.value.place) push('place', inc, (i) => i.port?.name ?? i.place);
    }
    if (r.portOfDischarge && (!inc || inc.value.place !== r.portOfDischarge.value.name)) push('destination', r.portOfDischarge, (p) => p.name);
    if (r.commodity) {
      push('commodity_id', r.commodity, (c) => c.commodityId);
      push('product_description', r.commodity, (c) => c.description);
    }
    push('origin', r.origin);
    if (r.quality.text) fields.push({ field: 'quality', value: r.quality.text, evidence: [r.quality.kor, r.quality.nutCount, r.quality.moisture, r.quality.defective, r.quality.grade].filter(Boolean).map((q) => q!.evidence).join(' … '), certainty: 'explicit', note: null });
    if (r.quantity) {
      push('quantity', r.quantity, (q) => q.amount);
      push('quantity_unit', r.quantity, (q) => q.unit);
    }
    push('shipment_period', r.shipmentPeriod, (p) => p.description);
    push('payment_terms', r.paymentTerms);
  }

  // ---------------------------------------------------------------- dates
  fields.push({ field: 'quote_date', value: today, evidence: '', certainty: 'inferred', note: 'the day the message is recorded; change it if the quote is older' });
  const v = validity(text, today);
  if (v) fields.push(v);

  const draft: Partial<Quote> = { status: 'open', direction: 'received', source_text: input.slice(0, 2000) };
  for (const f of fields) (draft as Record<string, unknown>)[f.field] = f.value;
  if (side) draft.side = side;
  if (opts.from) draft.company_id = opts.from.company_id;
  return { draft, fields, counterparty, ambiguities: [...new Set(ambiguities)] };
}
