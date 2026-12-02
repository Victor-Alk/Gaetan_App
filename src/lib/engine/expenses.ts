/**
 * Business expenses (Frais), computed by ordinary code:
 *  - totals of a reimbursement request in the request currency, converted only with a recorded
 *    exchange rate (an expense without a rate is listed as "not converted", never guessed);
 *  - request references (NF-2026-001), the e-mail to the manager and its reminder, the Excel sheet;
 *  - a deterministic reading of a receipt's text (total, VAT, date, currency, a category from
 *    keywords). Claude is only asked when this reading is incomplete (photos, scans), and only
 *    proposes values for the form, which the trader checks.
 */
import { ExpenseCategory, ExpensePaidWith, ExpenseStatus, label, type ExpenseCategory as Category } from '../domain/enums';
import type { Db, Expense, ExpenseClaim, FxRate } from '../domain/schemas';
import type { XlsxSheet } from '../export/xlsx';
import { formatDate } from '../dates';
import { fmtMoney, type Lang } from '../format';
import type { AppSettings } from '../settings';
import { convert, type Conversion } from './finance';
import { excerptAround, findDates, parseNumber } from './identifiers';

// ---------------------------------------------------------------------------
// Totals and references
// ---------------------------------------------------------------------------

/** An expense that should go into the next reimbursement request. */
export const isClaimable = (x: Expense) => !x.archived && x.status === 'to_claim' && x.paid_with !== 'company_card';

export function claimableExpenses(db: Db): Expense[] {
  return db.expenses.filter(isClaimable).sort((a, b) => (a.expense_date ?? '').localeCompare(b.expense_date ?? ''));
}

export function expensesOfClaim(db: Db, claimId: string): Expense[] {
  return db.expenses.filter((x) => !x.archived && x.claim_id === claimId).sort((a, b) => (a.expense_date ?? '').localeCompare(b.expense_date ?? ''));
}

export type ClaimLine = { expense: Expense; converted: number | null; conversion: Conversion | null };
export type ClaimTotals = {
  currency: string;
  lines: ClaimLine[];
  /** Sum of the converted lines. */
  total: number;
  /** Expenses in another currency with no recorded rate: not in `total`. */
  unconverted: Expense[];
  /** Expenses with no amount yet: not in `total`. */
  missingAmount: Expense[];
  conversions: Conversion[];
};

export function claimTotals(expenses: Expense[], currency: string, fx: FxRate[]): ClaimTotals {
  const lines: ClaimLine[] = [];
  const unconverted: Expense[] = [];
  const missingAmount: Expense[] = [];
  const conversions = new Map<string, Conversion>();
  let total = 0;
  for (const x of expenses) {
    if (x.amount === null) {
      missingAmount.push(x);
      lines.push({ expense: x, converted: null, conversion: null });
      continue;
    }
    const c = convert(x.amount, x.currency ?? currency, currency, fx);
    if (c.value === null) unconverted.push(x);
    else total += c.value;
    if (c.conversion) conversions.set(`${c.conversion.from}>${c.conversion.to}`, c.conversion);
    lines.push({ expense: x, converted: c.value, conversion: c.conversion });
  }
  return { currency, lines, total: Math.round(total * 100) / 100, unconverted, missingAmount, conversions: [...conversions.values()] };
}

/** Next reference of the year: NF-2026-001, NF-2026-002… */
export function nextClaimReference(db: Db, prefix: string, year: string): string {
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-${year}-(\\d+)$`);
  const max = db.expenseClaims.reduce((m, c) => {
    const n = re.exec(c.claim_reference)?.[1];
    return n ? Math.max(m, Number(n)) : m;
  }, 0);
  return `${prefix}-${year}-${String(max + 1).padStart(3, '0')}`;
}

/** Totals per category in one currency (converted lines only), largest first. */
export function totalsByCategory(expenses: Expense[], currency: string, fx: FxRate[]): { category: Category | null; total: number }[] {
  const m = new Map<Category | null, number>();
  for (const l of claimTotals(expenses, currency, fx).lines) {
    if (l.converted === null) continue;
    m.set(l.expense.category, (m.get(l.expense.category) ?? 0) + l.converted);
  }
  return [...m.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

// ---------------------------------------------------------------------------
// E-mails. Sent from his Gmail by TradeDesk when automatic sending is on (decided 2026-12-02,
// to the manager's address only, see actions/sendClaim.ts), otherwise by the trader himself.
// ---------------------------------------------------------------------------

export type ClaimEmail = { to: string | null; subject: string; body: string; lang: Lang };

const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? '';
const day = (iso: string | null, lang: Lang) => (iso ? formatDate(iso, lang, { withYear: true }) : '');

function lineText(l: ClaimLine, currency: string, lang: Lang, noReceipt = false): string {
  const x = l.expense;
  const what = [x.vendor, x.description].filter(Boolean).join(', ') || (lang === 'fr' ? 'Dépense' : 'Expense');
  const cat = x.category ? ` (${label(ExpenseCategory, x.category, lang).toLowerCase()})` : '';
  const amount = fmtMoney(x.amount, x.currency, lang);
  const conv = l.converted !== null && x.currency && x.currency !== currency ? ` = ${fmtMoney(l.converted, currency, lang)}` : '';
  const missing = l.converted === null ? (lang === 'fr' ? ' (non converti : taux de change manquant)' : ' (not converted: no exchange rate)') : '';
  const receipt = noReceipt ? (lang === 'fr' ? ' (justificatif non joint)' : ' (receipt not attached)') : '';
  return `- ${day(x.expense_date, lang)}, ${what}${cat} : ${amount}${conv}${missing}${receipt}`.replace(' : ', lang === 'fr' ? ' : ' : ': ');
}

export function claimEmail(args: {
  claim: Pick<ExpenseClaim, 'claim_reference' | 'currency'>;
  totals: ClaimTotals;
  settings: AppSettings;
  lang?: Lang;
  attachments?: boolean;
  receipts?: boolean;
  /** Expenses whose receipt does not go with this e-mail (none stored, or too heavy): marked in the list. */
  notAttached?: ReadonlySet<string>;
}): ClaimEmail {
  const { claim, totals, settings } = args;
  const lang = args.lang ?? settings.expenses.manager_language;
  const manager = settings.manager_name.trim();
  const me = settings.user_name.trim();
  const total = fmtMoney(totals.total, totals.currency, lang);
  const lines = totals.lines.map((l) => lineText(l, totals.currency, lang, !!args.notAttached?.has(l.expense.expense_id)));
  const rates = totals.conversions.map((c) => `1 ${c.from} = ${c.rate.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 6 })} ${c.to} (${c.source}${c.date ? `, ${day(c.date, lang)}` : ''})`);
  const attachments = args.attachments ?? true;
  // Without any stored receipt only the Excel summary goes with the e-mail.
  const receipts = args.receipts ?? true;
  if (lang === 'fr') {
    const body = [
      manager ? `Bonjour ${firstName(manager)},` : 'Bonjour,',
      '',
      `Je vous adresse ma demande de remboursement de frais professionnels ${claim.claim_reference}, pour un total de ${total}.`,
      '',
      'Détail :',
      ...lines,
      '',
      `Total : ${total}`,
      ...(rates.length ? ['', `Taux de change utilisés : ${rates.join(' ; ')}`] : []),
      ...(totals.unconverted.length ? ['', `${totals.unconverted.length} dépense(s) ne sont pas comprises dans le total faute de taux de change.`] : []),
      '',
      attachments ? (receipts ? 'Vous trouverez les justificatifs et le tableau récapitulatif (Excel) en pièces jointes.' : 'Vous trouverez le tableau récapitulatif (Excel) en pièce jointe.') : 'Je vous transmets les justificatifs et le tableau récapitulatif (Excel) séparément.',
      '',
      'Merci par avance pour le remboursement.',
      '',
      'Bien cordialement,',
      me,
    ].join('\n');
    return { to: settings.expenses.manager_email || null, subject: `Note de frais ${claim.claim_reference} (${total})`, body, lang };
  }
  const body = [
    manager ? `Dear ${firstName(manager)},` : 'Hello,',
    '',
    `Please find my business expense claim ${claim.claim_reference}, for a total of ${total}.`,
    '',
    'Details:',
    ...lines,
    '',
    `Total: ${total}`,
    ...(rates.length ? ['', `Exchange rates used: ${rates.join('; ')}`] : []),
    ...(totals.unconverted.length ? ['', `${totals.unconverted.length} expense(s) are not in the total because no exchange rate is recorded.`] : []),
    '',
    attachments ? (receipts ? 'The receipts and the summary spreadsheet (Excel) are attached.' : 'The summary spreadsheet (Excel) is attached.') : 'I am sending the receipts and the summary spreadsheet (Excel) separately.',
    '',
    'Thank you in advance for the reimbursement.',
    '',
    'Best regards,',
    me,
  ].join('\n');
  return { to: settings.expenses.manager_email || null, subject: `Expense claim ${claim.claim_reference} (${total})`, body, lang };
}

export function claimReminderEmail(claim: ExpenseClaim, settings: AppSettings, lang: Lang = settings.expenses.manager_language): ClaimEmail {
  const manager = settings.manager_name.trim();
  const total = fmtMoney(claim.total_amount, claim.currency, lang);
  if (lang === 'fr') {
    return {
      to: settings.expenses.manager_email || null,
      subject: `Note de frais ${claim.claim_reference} : suivi du remboursement`,
      body: [manager ? `Bonjour ${firstName(manager)},` : 'Bonjour,', '', `Je me permets de revenir vers vous au sujet de ma note de frais ${claim.claim_reference} (${total}) envoyée le ${day(claim.sent_date, lang)}.`, "Pourriez-vous me dire où en est le remboursement ?", '', 'Merci et bonne journée,', settings.user_name].join('\n'),
      lang,
    };
  }
  return {
    to: settings.expenses.manager_email || null,
    subject: `Expense claim ${claim.claim_reference}: reimbursement`,
    body: [manager ? `Dear ${firstName(manager)},` : 'Hello,', '', `I am following up on my expense claim ${claim.claim_reference} (${total}) sent on ${day(claim.sent_date, lang)}.`, 'Could you let me know when the reimbursement will be made?', '', 'Thank you,', settings.user_name].join('\n'),
    lang,
  };
}

export function mailtoFor(e: ClaimEmail): string {
  return `mailto:${encodeURIComponent(e.to ?? '')}?subject=${encodeURIComponent(e.subject)}&body=${encodeURIComponent(e.body)}`;
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

export function expensesSheet(lines: ClaimLine[], currency: string, lang: Lang, title?: string): XlsxSheet {
  const fr = lang === 'fr';
  const headers = fr
    ? ['Date', 'Fournisseur', 'Description', 'Catégorie', 'Payé avec', 'Montant', 'Devise', 'TVA', `Montant (${currency})`, 'Taux utilisé', 'Statut', 'Justificatif']
    : ['Date', 'Vendor', 'Description', 'Category', 'Paid with', 'Amount', 'Currency', 'VAT', `Amount (${currency})`, 'Rate used', 'Status', 'Receipt'];
  const rows = lines.map(({ expense: x, converted, conversion }) => [
    x.expense_date,
    x.vendor,
    x.description,
    x.category ? label(ExpenseCategory, x.category, lang) : null,
    x.paid_with ? label(ExpensePaidWith, x.paid_with, lang) : null,
    x.amount,
    x.currency,
    x.vat_amount,
    converted === null ? null : Math.round(converted * 100) / 100,
    conversion ? `${conversion.rate} (${conversion.source})` : null,
    label(ExpenseStatus, x.status, lang),
    x.receipt_filename,
  ]);
  const total = lines.reduce((s, l) => s + (l.converted ?? 0), 0);
  rows.push([null, null, null, null, null, null, null, fr ? 'Total' : 'Total', Math.round(total * 100) / 100, null, null, null]);
  return { name: title ?? (fr ? 'Frais' : 'Expenses'), headers, rows };
}

// ---------------------------------------------------------------------------
// Reading a receipt's text (no AI)
// ---------------------------------------------------------------------------

export type ReadValue<T> = { value: T; evidence: string; note: string | null };
export type ReceiptReading = {
  vendor: ReadValue<string> | null;
  expense_date: ReadValue<string> | null;
  amount: ReadValue<number> | null;
  currency: ReadValue<string> | null;
  vat_amount: ReadValue<number> | null;
  category: ReadValue<Category> | null;
  warnings: string[];
  /** True when the date, the amount and the currency were all found: no need to ask Claude. */
  complete: boolean;
};

const NUMBER = String.raw`(\d{1,3}(?:[,.\s  ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const CUR = String.raw`(€|EUR|euros?|XOF|F\s?CFA|FCFA|CFA|\$|USD|US\$|GBP|£|CHF|AED|INR|VND|CNY)`;
const CUR_CODE: Record<string, string> = { '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR', xof: 'XOF', fcfa: 'XOF', 'f cfa': 'XOF', cfa: 'XOF', $: 'USD', usd: 'USD', 'us$': 'USD', gbp: 'GBP', '£': 'GBP', chf: 'CHF', aed: 'AED', inr: 'INR', vnd: 'VND', cny: 'CNY' };
const curCode = (raw: string | undefined) => (raw ? (CUR_CODE[raw.toLowerCase().replace(/\s+/g, ' ')] ?? CUR_CODE[raw.toLowerCase().replace(/\s+/g, '')] ?? null) : null);

const TOTAL_LABELS = [
  /net\s+[àa]\s+payer/i,
  /total\s+t\.?t\.?c\.?/i,
  /montant\s+t\.?t\.?c\.?/i,
  /total\s+[àa]\s+payer/i,
  /amount\s+due/i,
  /grand\s+total/i,
  /total\s+due/i,
  /total\s+amount/i,
  /\btotal\b(?!\s*(?:h\.?t|hors|excl|before|tva|vat))/i,
];

const CATEGORY_WORDS: [Category, RegExp][] = [
  ['lodging', /\b(h[oô]tel|hotel|nuit[ée]es?|room|chambre|lodge|r[ée]sidence|airbnb)\b/i],
  ['travel', /\b(airlines?|airways|boarding|vol\s+n|flight|billet\s+d'avion|air\s+c[oô]te|air\s+france|brussels\s+airlines|ethiopian|royal\s+air\s+maroc|emirates|turkish|sncf|train|e-?ticket)\b/i],
  ['local_transport', /\b(taxi|uber|yango|heetch|bolt|vtc|location\s+de\s+voiture|car\s+rental|hertz|avis|europcar|parking|p[ée]age|toll)\b/i],
  ['fuel', /\b(carburant|essence|gasoil|gazole|diesel|super\s+sans\s+plomb|fuel|petroci|shell|station[-\s]service)\b/i],
  ['meals', /\b(restaurant|repas|d[ée]jeuner|d[îi]ner|brasserie|caf[ée]|maquis|meal|lunch|dinner|bistro|pizzeria)\b/i],
  ['telecom', /\b(orange\s+(?:money|ci|c[oô]te)|mtn|moov|recharge|forfait|internet|airtime|data\s+bundle)\b/i],
  ['samples', /\b(laboratoire|laboratory|analyses?|[ée]chantillons?|samples?|cotecna|sgs|bureau\s+veritas|intertek)\b/i],
  ['fees', /\b(visa|timbres?\s+fiscal|frais\s+de\s+dossier|consulat|embassy|ambassade|legali[sz]ation)\b/i],
  ['office', /\b(fournitures|papeterie|stationery|imprimerie|printing|toner|cartouche)\b/i],
];

const NOT_VENDOR = /^(facture|invoice|re[çc]u|receipt|ticket|note|date|tel|t[ée]l|phone|adresse|address|n[°o]|www\.|http|merci|thank|caisse|total|tva|vat|ttc|ht)\b/i;

function amountsAfter(line: string): { value: number; currency: string | null }[] {
  const out: { value: number; currency: string | null }[] = [];
  const re = new RegExp(String.raw`(?:${CUR}\s*)?${NUMBER}(?:\s*${CUR})?`, 'gi');
  for (const m of line.matchAll(re)) {
    const v = parseNumber(m[2].replace(/(\d),(\d{1,2})$/, '$1.$2'));
    if (v === null) continue;
    out.push({ value: v, currency: curCode(m[1] ?? m[3]) });
  }
  return out;
}

/**
 * Reads total, VAT, date, currency, vendor and a category from a receipt's text. Every value keeps
 * the words it was read from. Ambiguous numeric dates ("03/04/2026") are read day/month only when
 * `dayFirst` is set (French receipts), and flagged.
 */
export function readReceipt(text: string, opts: { dayFirst?: boolean; defaultCurrency?: string | null } = {}): ReceiptReading {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // Total: the last line carrying the most specific total label wins.
  let amount: ReadValue<number> | null = null;
  let currencyFromTotal: string | null = null;
  for (const re of TOTAL_LABELS) {
    for (let i = lines.length - 1; i >= 0 && !amount; i--) {
      const m = re.exec(lines[i]);
      if (!m) continue;
      const rest = lines[i].slice(m.index + m[0].length);
      const found = amountsAfter(rest).filter((a) => a.value > 0);
      const next = !found.length && lines[i + 1] ? amountsAfter(lines[i + 1]).filter((a) => a.value > 0) : [];
      const pick = (found.length ? found : next).at(-1);
      if (pick) {
        amount = { value: pick.value, evidence: found.length ? lines[i] : `${lines[i]} ${lines[i + 1]}`, note: null };
        currencyFromTotal = pick.currency;
      }
    }
    if (amount) break;
  }

  // Currency: next to the total, else the most frequent currency written on the receipt.
  let currency: ReadValue<string> | null = null;
  if (currencyFromTotal) currency = { value: currencyFromTotal, evidence: amount!.evidence, note: null };
  else {
    const counts = new Map<string, { n: number; at: string }>();
    for (const m of text.matchAll(new RegExp(String.raw`(?<![A-Za-z])${CUR}(?![A-Za-z])`, 'gi'))) {
      const c = curCode(m[1]);
      if (!c) continue;
      const cur = counts.get(c) ?? { n: 0, at: excerptAround(text, m.index ?? 0, m[0].length, 25) };
      cur.n++;
      counts.set(c, cur);
    }
    const best = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    if (best) currency = { value: best[0], evidence: best[1].at, note: counts.size > 1 ? 'several currencies on the receipt: the most frequent one was taken' : null };
    else if (opts.defaultCurrency && amount) warnings.push('No currency written on the receipt.');
  }

  // VAT.
  let vat: ReadValue<number> | null = null;
  for (const l of lines) {
    const m = /\b(?:TVA|VAT|T\.V\.A\.?)\b(?:\s*\(?\s*\d{1,2}(?:[.,]\d+)?\s*%\s*\)?)?\s*[:=]?\s*(.*)$/i.exec(l);
    if (!m) continue;
    const a = amountsAfter(m[1]).filter((x) => x.value > 0).at(-1);
    if (a && (!amount || a.value < amount.value)) {
      vat = { value: a.value, evidence: l, note: null };
      break;
    }
  }

  // Date: a date that cannot be misread first; else a numeric date read day/month on French receipts.
  let expense_date: ReadValue<string> | null = null;
  const dates = findDates(text);
  const clear = dates.find((d) => d.iso);
  if (clear) expense_date = { value: clear.iso!, evidence: clear.excerpt, note: clear.note };
  else {
    const amb = dates.find((d) => d.ambiguous);
    if (amb && opts.dayFirst) {
      const [d, m, y] = amb.raw.split(/[/.]/).map(Number);
      expense_date = { value: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, evidence: amb.excerpt, note: 'read as day/month/year: check it' };
      warnings.push(`The date ${amb.raw} was read as day/month/year.`);
    } else if (amb) warnings.push(`The date ${amb.raw} could be read two ways: enter it yourself.`);
  }

  // Vendor: the first line that looks like a name (letters, not a label, an amount or a date).
  let vendor: ReadValue<string> | null = null;
  for (const l of lines.slice(0, 6)) {
    if (NOT_VENDOR.test(l)) continue;
    if (!/[A-Za-zÀ-ÿ]{3}/.test(l)) continue;
    if (/\d{2}[/.]\d{2}[/.]\d{2,4}/.test(l) || /^\W*\d/.test(l)) continue;
    vendor = { value: l.replace(/\s{2,}/g, ' ').slice(0, 80), evidence: l, note: 'first line of the receipt' };
    break;
  }

  let category: ReadValue<Category> | null = null;
  for (const [cat, re] of CATEGORY_WORDS) {
    const m = re.exec(text);
    if (m) {
      category = { value: cat, evidence: excerptAround(text, m.index, m[0].length, 25), note: `the word “${m[0]}”` };
      break;
    }
  }

  if (!amount) warnings.push('No total found on the receipt.');
  return { vendor, expense_date, amount, currency, vat_amount: vat, category, warnings, complete: !!(amount && currency && expense_date) };
}
