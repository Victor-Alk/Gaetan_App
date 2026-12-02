/**
 * Sending a reimbursement request (and its follow-up) from the trader's Gmail. The content is the
 * same as the draft he used to send himself: the e-mail of engine/expenses.ts claimEmail, the Excel
 * summary and the receipts kept in this browser.
 *
 * Safeguards (docs/SECURITY.md, "Envoi des demandes de remboursement"):
 *  - Only to the manager address saved in Frais → Réglages, one plain address, checked here.
 *  - Only requests in preparation, made of expenses he saved himself (the form is his check).
 *  - An earlier attempt with no answer is looked up in Sent mail first: found → recorded as sent,
 *    never sent twice.
 *  - Before any automatic send, Sent mail is searched for the same reference. Found → TradeDesk does
 *    not send (an old backup was restored, or another device already sent it): it hands the request
 *    over to him, with the reason.
 *  - Every step is written to the record's history (send_attempted_at, send_error, sent).
 */
import { addBusinessDays } from '../dates';
import type { Expense } from '../domain/schemas';
import { claimEmail, claimReminderEmail, claimTotals, expensesOfClaim, expensesSheet } from '../engine/expenses';
import { safeFilename } from '../export/download';
import { buildXlsx, XLSX_MIME } from '../export/xlsx';
import { buildMime, findSentByReference, isPlainEmail, sendMime, threadHeaders, type MailAttachment } from '../google/gmailSend';
import { describeGoogleError, isNeedsReconnect, type Bilingual, type GoogleClient } from '../google/http';
import type { AppSettings } from '../settings';
import { workCalendar } from '../settings';
import type { TradeStore, WriteContext } from '../store/store';
import { handOverToHim, markClaimSent, recordSendAttempt, recordSendFailure, refreshClaimTotal } from './expenses';

/** Receipts beyond this total stay out of the e-mail (they are named in it); Gmail refuses very large messages. */
export const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

export type ReceiptBytes = { name: string; type: string; bytes: Uint8Array };

export type SendDeps = {
  store: TradeStore;
  /** A Gmail client WITHOUT automatic retries: a send is never repeated blindly. */
  client: GoogleClient;
  settings: AppSettings;
  today: string;
  now: () => string;
  /** The connected Google address, for the From header. */
  from?: string | null;
  /** The receipt file kept in this browser (IndexedDB), or null. */
  loadReceipt: (x: Expense) => Promise<ReceiptBytes | null>;
  /** Paramètres → Connexions → Test de fiabilité: behave as if Gmail were down. */
  simulateOutage?: boolean;
};

export type SendResult =
  | { status: 'sent'; reference: string; to: string; messageId: string; threadId: string; receipts: number; notAttached: number }
  | { status: 'already_sent'; reference: string; to: string }
  | { status: 'failed'; reference: string | null; error: Bilingual; reconnect: boolean };

const ctxFor = (method: 'auto' | 'gmail'): WriteContext => (method === 'auto' ? { actor: 'system', source: 'expenses:auto-send' } : { actor: 'user', source: 'expenses:gmail-send' });

const fail = (reference: string | null, error: Bilingual, reconnect = false): SendResult => ({ status: 'failed', reference, error, reconnect });

const OUTAGE: Bilingual = { fr: 'Panne Gmail simulée (Paramètres, Connexions, Test de fiabilité). Rien n’a été envoyé.', en: 'Simulated Gmail outage (Settings, Connections, Reliability test). Nothing was sent.' };
const ALREADY_THERE: Bilingual = {
  fr: 'Une demande avec cette référence est déjà dans vos messages envoyés : TradeDesk ne l’a pas envoyée une seconde fois. Vérifiez, puis marquez-la envoyée ou envoyez-la vous-même.',
  en: 'A request with this reference is already in your sent messages: TradeDesk did not send it a second time. Check, then mark it as sent or send it yourself.',
};
const NO_EMAIL: Bilingual = { fr: 'L’adresse e-mail de votre responsable manque ou n’est pas valable (Frais, Réglages).', en: 'Your manager’s e-mail address is missing or not valid (Expenses, Settings).' };

/** File names for the receipts: "2026-11-18 Hôtel Ivoire.pdf", made unique. */
function receiptName(x: Expense, file: ReceiptBytes, used: Set<string>): string {
  const base = safeFilename(`${x.expense_date ?? ''} ${x.vendor ?? x.description ?? 'justificatif'}`).slice(0, 70) || 'justificatif';
  const ext = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? (file.type === 'application/pdf' ? '.pdf' : file.type === 'image/png' ? '.png' : '.jpg');
  let name = `${base}${ext}`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})${ext}`;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Sends one request in preparation with Gmail and records it as sent. `method`: 'auto' when the
 * automatic sending does it, 'gmail' on his click. Never throws: the result says what happened,
 * and a failure is also written on the request (send_error) for the screen.
 */
export async function sendClaimWithGmail(deps: SendDeps, claimId: string, method: 'auto' | 'gmail'): Promise<SendResult> {
  const { store, settings } = deps;
  const lang = settings.language;
  const ctx = ctxFor(method);
  const claim0 = store.getDb().expenseClaims.find((c) => c.claim_id === claimId && !c.archived);
  if (!claim0) return fail(null, { fr: 'Demande introuvable.', en: 'Request not found.' });
  const reference = claim0.claim_reference;
  const to = settings.expenses.manager_email.trim();
  if (claim0.status !== 'draft') return { status: 'already_sent', reference, to: claim0.recipient_email ?? to };
  if (!isPlainEmail(to)) {
    recordSendFailure(store, claimId, NO_EMAIL[lang], ctx);
    return fail(reference, NO_EMAIL);
  }
  const recipient = { name: settings.manager_name.trim() || null, email: to };

  const previousAttempt = claim0.send_attempted_at;
  try {
    // Written first: it spaces the automatic tries whatever happens next.
    recordSendAttempt(store, claimId, deps.now(), ctx);
    if (deps.simulateOutage) throw Object.assign(new Error('Simulated Gmail outage'), { messages: OUTAGE });

    // An earlier attempt got no answer: it may have left. Look before sending again.
    if (previousAttempt && !claim0.gmail_message_id) {
      const found = await findSentByReference(deps.client, reference, to, claim0.prepared_date ?? previousAttempt);
      if (found) {
        markClaimSent(store, claimId, deps.today, ctx, { method, gmailMessageId: found.id, gmailThreadId: found.threadId, recipient });
        return { status: 'already_sent', reference, to };
      }
    }
    if (method === 'auto' && (await findSentByReference(deps.client, reference, to, null))) {
      handOverToHim(store, claimId, ALREADY_THERE[lang], ctx);
      return fail(reference, ALREADY_THERE);
    }

    refreshClaimTotal(store, claimId, store.getDb().fxRates, ctx);
    const db = store.getDb();
    const claim = db.expenseClaims.find((c) => c.claim_id === claimId)!;
    const expenses = expensesOfClaim(db, claimId);
    if (!expenses.length) {
      const e = { fr: 'Cette demande ne contient aucune dépense.', en: 'This request has no expense.' };
      recordSendFailure(store, claimId, e[lang], ctx);
      return fail(reference, e);
    }
    const currency = claim.currency ?? settings.expenses.claim_currency ?? 'EUR';
    const totals = claimTotals(expenses, currency, db.fxRates);
    if (totals.missingAmount.length) {
      const e = { fr: `${totals.missingAmount.length} dépense(s) n’ont pas de montant : complétez-les avant l’envoi.`, en: `${totals.missingAmount.length} expense(s) have no amount: complete them before sending.` };
      recordSendFailure(store, claimId, e[lang], ctx);
      return fail(reference, e);
    }

    const mlang = settings.expenses.manager_language;
    const sheet = buildXlsx([expensesSheet(totals.lines, currency, mlang, reference)]);
    const attachments: MailAttachment[] = [{ name: `${reference}.xlsx`, type: XLSX_MIME, bytes: sheet }];
    let size = sheet.length;
    const notAttached = new Set<string>();
    const used = new Set<string>([`${reference}.xlsx`.toLowerCase()]);
    let receipts = 0;
    for (const x of expenses) {
      const file = x.receipt_id ? await deps.loadReceipt(x) : null;
      if (!file || size + file.bytes.length > MAX_ATTACHMENT_BYTES) {
        notAttached.add(x.expense_id);
        continue;
      }
      attachments.push({ name: receiptName(x, file, used), type: file.type, bytes: file.bytes });
      size += file.bytes.length;
      receipts++;
    }

    const email = claimEmail({ claim, totals, settings, receipts: receipts > 0, notAttached });
    const mime = buildMime({ to, toName: recipient.name, from: deps.from, subject: email.subject, text: email.body, attachments });

    const sent = await sendMime(deps.client, mime);
    markClaimSent(store, claimId, deps.today, ctx, { method, gmailMessageId: sent.id, gmailThreadId: sent.threadId, recipient });
    return { status: 'sent', reference, to, messageId: sent.id, threadId: sent.threadId, receipts, notAttached: notAttached.size };
  } catch (e) {
    const error = describeGoogleError(e);
    recordSendFailure(store, claimId, error[lang], ctx);
    return fail(reference, error, isNeedsReconnect(e));
  }
}

export type ReminderResult = { status: 'sent'; nextCheck: string } | { status: 'failed'; error: Bilingual; reconnect: boolean };

/**
 * "Relancer mon responsable", sent on his click: a reply in the request's Gmail conversation when
 * it was sent with Gmail (same subject, In-Reply-To), a new message otherwise. The next "have you
 * been reimbursed?" question moves 5 working days later.
 */
export async function sendReminderWithGmail(deps: Omit<SendDeps, 'loadReceipt'>, claimId: string): Promise<ReminderResult> {
  const { store, settings } = deps;
  const claim = store.getDb().expenseClaims.find((c) => c.claim_id === claimId && !c.archived);
  if (!claim || (claim.status !== 'sent' && claim.status !== 'partly_reimbursed')) return { status: 'failed', error: { fr: 'Cette demande n’attend pas de remboursement.', en: 'This request is not awaiting a reimbursement.' }, reconnect: false };
  const to = settings.expenses.manager_email.trim();
  if (!isPlainEmail(to)) return { status: 'failed', error: NO_EMAIL, reconnect: false };
  try {
    if (deps.simulateOutage) throw Object.assign(new Error('Simulated Gmail outage'), { messages: OUTAGE });
    const email = claimReminderEmail(claim, settings);
    let subject = email.subject;
    let inReplyTo: string | null = null;
    let threadId: string | null = null;
    if (claim.gmail_message_id && claim.gmail_thread_id) {
      try {
        const h = await threadHeaders(deps.client, claim.gmail_message_id);
        if (h.messageId && h.subject) {
          inReplyTo = h.messageId;
          subject = /^re:/i.test(h.subject) ? h.subject : `Re: ${h.subject}`;
          threadId = claim.gmail_thread_id;
        }
      } catch (e) {
        if (isNeedsReconnect(e)) throw e;
        // The original cannot be read: send a new message instead of a reply.
      }
    }
    const mime = buildMime({ to, toName: settings.manager_name.trim() || null, from: deps.from, subject, text: email.body, inReplyTo });
    await sendMime(deps.client, mime, { threadId });
    const nextCheck = addBusinessDays(deps.today, 5, workCalendar(settings));
    store.update('expenseClaims', claimId, { next_check_date: nextCheck }, { actor: 'user', source: 'expenses:gmail-reminder' });
    return { status: 'sent', nextCheck };
  } catch (e) {
    return { status: 'failed', error: describeGoogleError(e), reconnect: isNeedsReconnect(e) };
  }
}
