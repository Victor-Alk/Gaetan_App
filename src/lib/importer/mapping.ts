/**
 * Column mapping suggestions: which TradeDesk field each spreadsheet column most likely holds.
 *
 * Headers are compared after normalisation (case, accents, punctuation, "N°"/"No." and short
 * French/English articles ignored; units and currencies in the header are kept as hints).
 *  - high:   the header is exactly a usual name of the field ("Fournisseur", "Qté (MT)", "B/L")
 *  - medium: the header contains such a name ("Prix achat FOB"), or a generic header ("Date",
 *            "Prix", "Incoterm") or the column values give the answer
 *  - low:    a weak hint from the values only
 * Unknown columns are suggested as "ignore" (their content can still be kept in the deal notes).
 * Each field receives at most one column, except quality and notes, which combine several.
 */
import { INCOTERMS } from '../domain/enums';
import { findContainerNumbers } from '../engine/identifiers';
import { IMPORT_FIELDS, IMPORT_FIELD_BY_KEY } from './fields';
import { currencyOf, detectCommodity, unitOf } from './matching';
import type { Cell, ColumnMapping, ImportFieldKey } from './types';
import { cellText, isNumeric, readContainersCell } from './values';

const STOPWORDS = new Set(['d', 'l', 'de', 'du', 'des', 'la', 'le', 'les', 'of', 'the', 'a', 'au', 'aux', 'en', 'et', 'and', 'per', 'par', 'pour', 'for', 'in', 'on', 'at', 'to']);
const LEADING_ID = new Set(['n', 'no', 'num', 'numero', 'numeros', 'nr', 'number']);
const TRAILING_ID = new Set(['n', 'no', 'num', 'numero', 'nr', 'number', 'ref', 'reference', 'id']);
const CURRENCY_TOKENS = new Set(['usd', 'eur', 'xof', 'fcfa', 'cfa', 'gbp', 'euro', 'euros', 'dollar', 'dollars']);
const UNIT_TOKENS = new Set(['mt', 'tm', 't', 'kg', 'kgs', 'tonnes', 'tonne', 'tons', 'ton', 'lb', 'lbs', 'sacs', 'bags']);

export type NormalizedHeader = {
  /** Normalised header without units, currencies and numbering words: what is compared to synonyms. */
  base: string;
  /** Text written in brackets, as written. */
  hint: string | null;
  currencyHint: string | null;
  unitHint: string | null;
};

function plain(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Joins runs of single letters ("b l" → "bl", "p u" → "pu"). */
function joinSingles(tokens: string[]): string[] {
  const out: string[] = [];
  let run = '';
  for (const t of tokens) {
    if (t.length === 1 && /[a-z]/.test(t)) {
      run += t;
      continue;
    }
    if (run) out.push(run);
    run = '';
    out.push(t);
  }
  if (run) out.push(run);
  return out;
}

export function normalizeHeader(header: string, opts: { stripNumbering?: boolean } = {}): NormalizedHeader {
  const raw = header.replace(/\s+/g, ' ').trim();
  const hints = [...raw.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1].trim()).filter(Boolean);
  const hint = hints.length ? hints.join(' ') : null;
  let currencyHint: string | null = /US\$|\$/.test(raw) ? 'USD' : /€/.test(raw) ? 'EUR' : /F\.?\s?CFA/i.test(raw) ? 'XOF' : null;
  let unitHint: string | null = null;
  // "N°" / "Nº" / "No." are numbering marks.
  const cleaned = raw.replace(/\bN\s*[°º]/gi, ' n ').replace(/[°º]/g, ' ');
  let tokens = joinSingles(plain(cleaned).split(' ').filter(Boolean));
  // Words before "/MT" or "par tonne" describe a price unit; any unit token is a hint.
  for (const t of tokens) {
    if (!currencyHint && CURRENCY_TOKENS.has(t)) currencyHint = currencyOf(t);
    if (!unitHint && UNIT_TOKENS.has(t)) unitHint = unitOf(t);
  }
  const withoutHints = tokens.filter((t) => !CURRENCY_TOKENS.has(t) && !UNIT_TOKENS.has(t));
  if (withoutHints.length) tokens = withoutHints;
  if (opts.stripNumbering !== false) {
    if (tokens.length > 1 && LEADING_ID.has(tokens[0]) && tokens[1] !== 'of') tokens = tokens.slice(1);
    if (tokens.length > 1 && TRAILING_ID.has(tokens[tokens.length - 1])) tokens = tokens.slice(0, -1);
  }
  const content = tokens.filter((t) => !STOPWORDS.has(t));
  const base = (content.length ? content : tokens).join(' ');
  return { base, hint, currencyHint, unitHint };
}

type Synonym = { key: ImportFieldKey; text: string; exactOnly: boolean; order: number };

const SYNONYMS: Synonym[] = (() => {
  const out: Synonym[] = [];
  IMPORT_FIELDS.forEach((f, order) => {
    for (const s of f.synonyms) {
      const exactOnly = s.startsWith('=');
      const text = normalizeHeader(exactOnly ? s.slice(1) : s, { stripNumbering: false }).base;
      if (text) out.push({ key: f.key, text, exactOnly, order });
    }
  });
  return out;
})();

type Scored = { key: ImportFieldKey; score: number; synonym: string; exact: boolean };

/** Best field for a normalised header, or null. */
export function scoreHeader(base: string): Scored | null {
  if (!base) return null;
  let best: Scored | null = null;
  const padded = ` ${base} `;
  for (const s of SYNONYMS) {
    let score = 0;
    let exact = false;
    if (base === s.text) {
      score = 1000 + s.text.length;
      exact = true;
    } else if (!s.exactOnly) {
      const pos = padded.indexOf(` ${s.text} `);
      if (pos >= 0) score = 500 + s.text.length * 10 + (100 - Math.min(pos, 99)) / 100;
    }
    if (score && (!best || score > best.score)) best = { key: s.key, score, synonym: s.text, exact };
  }
  return best;
}

function share(values: Cell[], test: (c: Cell) => boolean): number {
  const filled = values.filter((v) => v !== null);
  if (!filled.length) return 0;
  return filled.filter(test).length / filled.length;
}

const INCOTERM_START = new RegExp(String.raw`^(?:${INCOTERMS.join('|')}|C&F|CNF)\b`, 'i');

/** Suggestion from the values alone, for a column whose header says nothing. */
function fromValues(values: Cell[]): { key: ImportFieldKey; confidence: 'medium' | 'low'; reason: string } | null {
  if (values.filter((v) => v !== null).length < 1) return null;
  if (share(values, (c) => findContainerNumbers(String(c ?? '').toUpperCase()).some((f) => f.valid)) >= 0.5) return { key: 'container_numbers', confidence: 'medium', reason: 'The values look like container numbers.' };
  if (share(values, (c) => typeof c === 'string' && INCOTERM_START.test(c.trim())) >= 0.5) return { key: 'incoterm_unspecified', confidence: 'low', reason: 'The values look like Incoterms; say whether they are the purchase or the sale terms.' };
  if (share(values, (c) => typeof c === 'string' && currencyOf(c) !== null) >= 0.8) return { key: 'currency', confidence: 'medium', reason: 'The values are currency codes.' };
  if (share(values, (c) => typeof c === 'string' && detectCommodity(c)?.strength === 'strong') >= 0.5) return { key: 'commodity', confidence: 'low', reason: 'The values name a commodity (RCN, kernels, CNSL).' };
  return null;
}

/**
 * Suggests a target for each column. `sampleRows` (rows under the header) let the values
 * confirm or correct a header (e.g. a "Payé" column holding amounts).
 */
export function suggestMapping(headers: string[], sampleRows: Cell[][] = []): ColumnMapping[] {
  const sample = sampleRows.slice(0, 50);
  const width = Math.max(headers.length, ...sample.map((r) => r.length), 0);
  const scored: (ColumnMapping & { score: number })[] = [];
  for (let column = 0; column < width; column++) {
    const header = (headers[column] ?? '').trim();
    const values = sample.map((r) => r[column] ?? null);
    const nh = normalizeHeader(header);
    const base: Omit<ColumnMapping, 'target' | 'confidence' | 'reason'> = { column, header, hint: nh.hint, currencyHint: nh.currencyHint, unitHint: nh.unitHint };
    const best = scoreHeader(nh.base);
    if (best) {
      const def = IMPORT_FIELD_BY_KEY[best.key];
      let target: ImportFieldKey = best.key;
      let confidence: ColumnMapping['confidence'] = best.exact && !def.generic ? 'high' : 'medium';
      let reason = best.exact ? `“${header}” is a usual heading for ${def.label.en.toLowerCase()}.` : `“${header}” contains “${best.synonym}”.`;
      if (def.generic) reason += ' The heading is generic: check it.';
      // Values that contradict the header.
      if (target === 'payment_status' && share(values, isNumeric) >= 0.6) {
        target = 'amount_paid';
        confidence = 'medium';
        reason = `“${header}” holds amounts: read as the amount paid to the supplier. Check whether it is money paid or received.`;
      } else if ((target === 'amount_paid' || target === 'amount_received') && values.some((v) => v !== null) && share(values, isNumeric) < 0.4) {
        target = 'payment_status';
        confidence = 'low';
        reason = `“${header}” holds words rather than amounts: read as a payment status.`;
      } else if (target === 'container_numbers' && values.some((v) => v !== null) && share(values, (c) => readContainersCell(c).count !== null) >= 0.6) {
        target = 'container_count';
        confidence = 'medium';
        reason = `“${header}” holds numbers of containers, not container numbers.`;
      }
      scored.push({ ...base, target, confidence, reason, score: best.score });
      continue;
    }
    const byValue = fromValues(values);
    if (byValue) {
      scored.push({ ...base, target: byValue.key, confidence: byValue.confidence, reason: header ? `“${header}” is not a known heading. ${byValue.reason}` : `Column without a heading. ${byValue.reason}`, score: 100 });
      continue;
    }
    const empty = values.every((v) => v === null);
    scored.push({
      ...base,
      target: 'ignore',
      confidence: header ? 'medium' : 'high',
      reason: !header ? (empty ? 'Empty column.' : 'Column without a heading.') : `No TradeDesk field recognised in “${header}”.`,
      score: 0,
    });
  }
  // One column per field (quality and notes may combine several).
  const byTarget = new Map<ImportFieldKey, (ColumnMapping & { score: number })[]>();
  for (const m of scored) {
    if (m.target === 'ignore' || IMPORT_FIELD_BY_KEY[m.target].multiple) continue;
    byTarget.set(m.target, [...(byTarget.get(m.target) ?? []), m]);
  }
  for (const [target, list] of byTarget) {
    if (list.length < 2) continue;
    // A heading that is exactly a usual name beats one that only contains it; then the first column wins.
    const tier = (x: { score: number }) => (x.score >= 1000 ? 2 : x.score >= 500 ? 1 : 0);
    const keep = [...list].sort((a, b) => tier(b) - tier(a) || a.column - b.column)[0];
    for (const m of list) {
      if (m === keep) continue;
      m.reason = `Also looks like ${IMPORT_FIELD_BY_KEY[target].label.en.toLowerCase()}, already taken by column “${keep.header || keep.column + 1}”.`;
      m.target = 'ignore';
      m.confidence = 'low';
    }
  }
  return scored.map(({ score: _score, ...m }) => {
    void _score;
    return m;
  });
}

/** Header cell text for a header row. */
export function headersOf(row: Cell[]): string[] {
  return row.map((c) => cellText(c) ?? '');
}
