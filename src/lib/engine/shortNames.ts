/**
 * Short names for tight lists: "Bandama → Coromandel" instead of two full company names.
 * The shortest beginning of the name that says something (not "Société", "The", "Port") and that no
 * other company in the address book shares. Never invented: always the first words of the real name.
 */
import type { Deal } from '../domain/schemas';
import type { DbIndex } from './dbIndex';

/** Legal forms and fillers dropped at either end. */
const LEGAL = new Set(['sarl', 's.a.r.l', 's.a.r.l.', 'sa', 's.a', 's.a.', 'sas', 'sasu', 'suarl', 'ltd', 'ltd.', 'limited', 'pvt', 'pvt.', 'private', 'plc', 'llc', 'inc', 'inc.', 'co', 'co.', 'corp', 'corp.', 'gmbh', 'ag', 'bv', 'b.v', 'b.v.', 'nv', 'srl', 's.r.l', 'spa', 'pte', 'pte.', 'ets', 'ets.', 'sté', 'ste', 'société', 'societe', 'm/s']);
/** Words that say nothing alone: the next word is added. */
const WEAK = new Set(['the', 'la', 'le', 'les', 'l', 'de', 'des', 'du', 'et', 'and', 'of', 'port', 'compagnie', 'company', 'groupe', 'group', 'africa', 'african', 'afrique', 'west', 'ivoire', 'ivory', 'côte', 'cote', 'coast', 'trading', 'import', 'export', 'global', 'general', 'générale', 'international', 'nouvelle', 'new', 'saint', 'san', 'ivoirienne', 'cashew', 'anacarde']);

const clean = (name: string) => name.replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

function words(name: string): string[] {
  const w = clean(name).split(' ').filter(Boolean);
  while (w.length > 1 && LEGAL.has(w[0].toLowerCase())) w.shift();
  while (w.length > 1 && LEGAL.has(w[w.length - 1].toLowerCase())) w.pop();
  return w;
}

const cache = new WeakMap<DbIndex, Map<string, string>>();

export function shortCompany(index: DbIndex, id: string | null | undefined): string {
  if (!id) return '';
  let m = cache.get(index);
  if (!m) cache.set(index, (m = new Map()));
  const known = m.get(id);
  if (known !== undefined) return known;
  const c = index.companies.get(id);
  if (!c) return '';
  const w = words(c.company_name);
  const others = [...index.companies.values()].filter((o) => o.company_id !== id && !o.archived).map((o) => words(o.company_name).map((x) => x.toLowerCase()));
  let n = 1;
  for (; n < w.length; n++) {
    if (w.slice(0, n).every((x) => WEAK.has(x.toLowerCase()) || x.length < 3)) continue;
    const head = w.slice(0, n).map((x) => x.toLowerCase()).join(' ');
    if (!others.some((o) => o.slice(0, n).join(' ') === head)) break;
  }
  const s = w.slice(0, n).join(' ').replace(/[,;.]+$/, '');
  m.set(id, s);
  return s;
}

/** "Mariam" for "Mariam Traoré (Demo)". */
export function firstName(fullName: string | null | undefined): string {
  return clean(fullName ?? '').split(' ')[0] ?? '';
}

/** "Bandama → Coromandel", "Savane (achat)", "vente à Hanse": the two sides of a contract. */
export function dealSides(index: DbIndex, d: Deal, lang: 'fr' | 'en'): string {
  const s = shortCompany(index, d.supplier_id);
  const c = shortCompany(index, d.customer_id);
  if (s && c) return `${s} → ${c}`;
  if (s) return lang === 'fr' ? `${s} (achat)` : `${s} (purchase)`;
  if (c) return lang === 'fr' ? `${c} (vente)` : `${c} (sale)`;
  return d.deal_reference;
}
