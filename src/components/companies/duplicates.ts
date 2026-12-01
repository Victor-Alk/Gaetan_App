/**
 * Finds companies and contacts that may already exist, so the same partner is not entered twice.
 * Names are compared after removing accents, punctuation, legal forms (SARL, Ltd, GmbH…) and the
 * "(Demo)" marker; e-mail domains and addresses are compared exactly (case-insensitive).
 */
import type { Company, Contact } from '@/lib/domain/schemas';

const LEGAL_FORMS = new Set(['sarl', 'sa', 'sas', 'sasu', 'suarl', 'ltd', 'limited', 'pvt', 'private', 'plc', 'llc', 'inc', 'gmbh', 'ag', 'bv', 'nv', 'spa', 'srl', 'co', 'company', 'cie', 'corp', 'corporation', 'demo', 'jsc', 'pte', 'the', 'et', 'and']);

export function normaliseName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !LEGAL_FORMS.has(w))
    .join(' ');
}

export function normaliseDomain(s: string): string {
  return s.trim().toLowerCase().replace(/^.*@/, '').replace(/^www\./, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** True when two names very probably designate the same company. */
export function similarNames(a: string, b: string): boolean {
  const x = normaliseName(a);
  const y = normaliseName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 5 && long.includes(short)) return true;
  const dist = levenshtein(x, y);
  return dist <= Math.max(1, Math.floor(long.length * 0.15));
}

export type CompanyMatch = { company: Company; reasons: { en: string; fr: string }[] };

export function findSimilarCompanies(companies: Company[], draft: { company_id?: string | null; company_name: string | null; alternative_names: string[]; email_domains: string[] }): CompanyMatch[] {
  const names = [draft.company_name ?? '', ...draft.alternative_names].map((n) => n.trim()).filter(Boolean);
  const domains = draft.email_domains.map(normaliseDomain).filter(Boolean);
  const out: CompanyMatch[] = [];
  for (const c of companies) {
    if (c.company_id === draft.company_id) continue;
    const reasons: CompanyMatch['reasons'] = [];
    const theirs = [c.company_name, ...c.alternative_names];
    const hit = names.find((n) => theirs.some((t) => similarNames(n, t)));
    if (hit) reasons.push({ en: `Similar name: “${hit}”`, fr: `Nom proche : « ${hit} »` });
    const d = domains.find((x) => c.email_domains.map(normaliseDomain).includes(x));
    if (d) reasons.push({ en: `Same e-mail domain: ${d}`, fr: `Même domaine e-mail : ${d}` });
    if (reasons.length) out.push({ company: c, reasons });
  }
  return out;
}

export function emailsOf(c: Pick<Contact, 'email' | 'alternative_emails'>): string[] {
  return [c.email ?? '', ...c.alternative_emails].map((e) => e.trim().toLowerCase()).filter(Boolean);
}

/** Contacts (any company) already using one of these e-mail addresses. */
export function findContactsByEmail(contacts: Contact[], emails: string[], exceptId?: string | null): Contact[] {
  const wanted = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  if (!wanted.size) return [];
  return contacts.filter((c) => c.contact_id !== exceptId && !c.archived && emailsOf(c).some((e) => wanted.has(e)));
}
