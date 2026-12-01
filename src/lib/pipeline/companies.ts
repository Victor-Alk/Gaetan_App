/**
 * Finds known companies in a text (names, alternative names, e-mail domains) and recognises our
 * own company. Unknown names are reported as text, never turned into new companies.
 */
import type { Company, Db } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { containsWords, norm } from './text';
import type { Line } from './types';

export type CompanyHit = { company: Company; name: string; line: Line | null; via: 'name' | 'email_domain' };

function namesOf(c: Company): string[] {
  const out = new Set<string>();
  for (const n of [c.company_name, ...c.alternative_names]) {
    const v = norm(n);
    if (v.length >= 4) out.add(v);
    // "Bandama Noix SARL (Demo)" is also written "Bandama Noix SARL"
    const stripped = norm(n.replace(/\((?:demo|démo)\)/gi, ''));
    if (stripped.length >= 6 && stripped.split(' ').length >= 2) out.add(stripped);
  }
  return [...out];
}

export function isOurCompany(c: Company, settings: AppSettings): boolean {
  if (c.roles.includes('internal')) return true;
  const own = norm(settings.company.name ?? '');
  return !!own && norm(c.company_name) === own;
}

export function ourNames(db: Db, settings: AppSettings): string[] {
  const out = new Set<string>();
  const own = norm(settings.company.name ?? '');
  if (own) {
    out.add(own);
    const stripped = norm((settings.company.name ?? '').replace(/\((?:demo|démo)\)/gi, ''));
    if (stripped.split(' ').length >= 2) out.add(stripped);
  }
  for (const c of db.companies) if (c.roles.includes('internal')) for (const n of namesOf(c)) out.add(n);
  return [...out];
}

/** True when the value names our own company. */
export function mentionsUs(value: string, db: Db, settings: AppSettings): boolean {
  const v = norm(value);
  return ourNames(db, settings).some((n) => containsWords(v, n));
}

export function findCompanies(lines: Line[], db: Db, settings: AppSettings, senderAddress?: string | null): CompanyHit[] {
  const hits = new Map<string, CompanyHit>();
  const normLines = lines.map((l) => ({ l, n: norm(l.text) }));
  for (const c of db.companies) {
    if (c.archived || isOurCompany(c, settings)) continue;
    const names = namesOf(c);
    for (const { l, n } of normLines) {
      const name = names.find((x) => containsWords(n, x));
      if (name) {
        hits.set(c.company_id, { company: c, name, line: l, via: 'name' });
        break;
      }
    }
  }
  const domain = senderAddress?.split('@')[1]?.toLowerCase().trim();
  if (domain) {
    for (const c of db.companies) {
      if (c.archived || hits.has(c.company_id) || isOurCompany(c, settings)) continue;
      if (c.email_domains.some((d) => d.toLowerCase() === domain)) hits.set(c.company_id, { company: c, name: domain, line: null, via: 'email_domain' });
    }
  }
  return [...hits.values()];
}

/** The known company named in a value (e.g. "Seller: Bandama Noix SARL (Demo), Bouaké"). */
export function companyInValue(value: string, db: Db, settings: AppSettings): Company | null {
  const v = norm(value);
  let best: { c: Company; len: number } | null = null;
  for (const c of db.companies) {
    if (c.archived || isOurCompany(c, settings)) continue;
    for (const n of namesOf(c)) {
      if (containsWords(v, n) && (!best || n.length > best.len)) best = { c, len: n.length };
    }
  }
  return best?.c ?? null;
}
