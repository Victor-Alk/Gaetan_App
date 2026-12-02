/**
 * Gmail (read-only scope gmail.readonly): finds the trade e-mails chosen in Settings → E-mail and
 * hands each one, as the original RFC 822 bytes, to the document pipeline (.eml path).
 *
 * Verified against the official documentation on 2026-12-01:
 *  - users.getProfile GET https://gmail.googleapis.com/gmail/v1/users/{userId}/profile →
 *    { emailAddress, messagesTotal, threadsTotal, historyId }:
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile
 *  - users.messages.list GET …/users/{userId}/messages?q=&labelIds=&pageToken=&maxResults=
 *    (default 100, max 500)&includeSpamTrash= → { messages: [{ id, threadId }], nextPageToken,
 *    resultSizeEstimate }; q is Gmail search-box syntax:
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list
 *  - users.messages.get …/messages/{id}?format=raw; Message.raw = "The entire email message in
 *    an RFC 2822 formatted and base64url encoded string"; also id, threadId, labelIds, historyId,
 *    internalDate (epoch ms), sizeEstimate:
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages
 *  - users.history.list GET …/users/{userId}/history?startHistoryId=&historyTypes=messageAdded
 *    &pageToken=&maxResults= (max 500) → { history: [{ id, messagesAdded: [{ message }] }],
 *    nextPageToken, historyId }; "Supplying an invalid or out of date startHistoryId typically
 *    returns an HTTP 404 error code" → full sync:
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list and
 *    https://developers.google.com/workspace/gmail/api/guides/sync (history "typically available
 *    for at least one week", may be shorter).
 *  - Search operators from:, to:, label:, {a b} (= OR), -term (exclude), "exact phrase",
 *    after:YYYY/MM/DD, newer_than:Nd: https://support.google.com/mail/answer/7190
 *    Not stated there (common Gmail behaviour, to confirm with a real mailbox): label names with
 *    spaces or "/" are searched with "-" instead; from:domain.com matches every address of the
 *    domain; -in:sent excludes sent mail.
 *
 * Sent mail: messages.list without labelIds returns every message except spam and trash, so mail
 * the trader SENT to an approved domain is found too (to:domain).
 */
import { addDays } from '../dates';
import type { Db } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { describeGoogleError, GoogleApiError, googleFetch, isNeedsReconnect, type GoogleClient, type TokenGetter } from './http';
import type { RetryOptions } from '../sheets/transport';

export const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export type EmailFilters = Pick<AppSettings['email'], 'labels' | 'approved_domains' | 'keywords' | 'excluded_senders' | 'history_days'>;

export type QueryOptions = {
  /** Also match these domains (e.g. companies' email_domains, "recognised automatically"). */
  extraDomains?: string[];
  /** Default true: sent mail is included. false adds -in:sent. */
  includeSent?: boolean;
};

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const ADDRESS = /^[^\s@"(){}]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function cleanDomain(d: string): string | null {
  const v = d.trim().toLowerCase().replace(/^.*@/, '');
  return DOMAIN.test(v) ? v : null;
}

function cleanSender(s: string): string | null {
  const v = s.trim().toLowerCase().replace(/^@/, '');
  if (ADDRESS.test(v) || DOMAIN.test(v)) return v;
  return null;
}

/** A label name as a search token: spaces and "/" become "-". */
export function labelToken(name: string): string | null {
  const v = name.trim().replace(/["{}()]/g, '').replace(/[\s/]+/g, '-');
  return v ? v : null;
}

/** A keyword as a search term: quoted when it is not a single plain word. */
export function keywordTerm(k: string): string | null {
  const v = k.trim().replace(/["{}]/g, '');
  if (!v) return null;
  return /^[\p{L}\p{N}_.-]+$/u.test(v) ? v : `"${v}"`;
}

function gmailDate(iso: string): string {
  return iso.slice(0, 10).replace(/-/g, '/');
}

/**
 * The Gmail search for Settings → E-mail: an e-mail is read when it carries one of the labels, or
 * comes from / goes to an approved domain, or contains a keyword — and does not come from an
 * excluded sender. `since` (YYYY-MM-DD) gives after:; without it, newer_than:<history_days>d.
 */
export function buildQuery(email: EmailFilters, since?: string | null, opts: QueryOptions = {}): string {
  const terms: string[] = [];
  if (since && /^\d{4}-\d{2}-\d{2}/.test(since)) terms.push(`after:${gmailDate(since)}`);
  else terms.push(`newer_than:${Math.max(1, Math.floor(email.history_days || 90))}d`);

  const any: string[] = [];
  for (const l of email.labels ?? []) {
    const t = labelToken(l);
    if (t) any.push(`label:${t}`);
  }
  const domains = [...new Set([...(email.approved_domains ?? []), ...(opts.extraDomains ?? [])].map(cleanDomain).filter((d): d is string => !!d))];
  for (const d of domains) any.push(`from:${d}`, `to:${d}`);
  for (const k of email.keywords ?? []) {
    const t = keywordTerm(k);
    if (t) any.push(t);
  }
  if (any.length === 1) terms.push(any[0]);
  else if (any.length > 1) terms.push(`{${any.join(' ')}}`);

  for (const s of new Set((email.excluded_senders ?? []).map(cleanSender).filter((x): x is string => !!x))) terms.push(`-from:${s}`);
  if (opts.includeSent === false) terms.push('-in:sent');
  return terms.join(' ');
}

/** Domains of the companies in the workspace (recognised without being listed in Settings). */
export function companyDomains(db: Db): string[] {
  return [...new Set(db.companies.filter((c) => !c.archived).flatMap((c) => c.email_domains ?? []))];
}

// ---------------------------------------------------------------------------- base64url

/** Decodes Gmail's base64url (with or without padding) into bytes. */
export function decodeBase64Url(s: string): Uint8Array {
  let b64 = s.replace(/[\s=]+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (b64.length % 4 === 1) throw new Error('Invalid base64url data from Gmail.');
  b64 += '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------- API calls

export type GmailMessageRef = { id: string; threadId: string };

export async function getProfile(client: GoogleClient): Promise<{ emailAddress: string; historyId: string }> {
  const p = await client.json<{ emailAddress: string; historyId: string | number }>(`${GMAIL_API}/profile`, { service: 'gmail' });
  return { emailAddress: p.emailAddress, historyId: String(p.historyId) };
}

/** messages.list over pages, newest first, at most `max` ids. */
export async function listMessageIds(
  client: GoogleClient,
  q: string,
  opts: { max?: number; labelIds?: string[]; includeSpamTrash?: boolean } = {},
): Promise<{ messages: GmailMessageRef[]; truncated: boolean }> {
  const max = opts.max ?? 500;
  const out: GmailMessageRef[] = [];
  let pageToken: string | undefined;
  let truncated = false;
  do {
    const page = await client.json<{ messages?: GmailMessageRef[]; nextPageToken?: string }>(`${GMAIL_API}/messages`, {
      service: 'gmail',
      query: { q, labelIds: opts.labelIds, includeSpamTrash: opts.includeSpamTrash ? true : undefined, maxResults: Math.min(500, Math.max(1, max - out.length)), pageToken },
    });
    out.push(...(page.messages ?? []));
    pageToken = page.nextPageToken;
    if (out.length >= max && pageToken) truncated = true;
  } while (pageToken && out.length < max);
  return { messages: out.slice(0, max), truncated: truncated || out.length > max };
}

export type GmailRawMessage = {
  id: string;
  threadId: string;
  labelIds: string[];
  historyId: string | null;
  /** Epoch milliseconds, as a string (Gmail's format). */
  internalDate: string | null;
  sizeEstimate: number | null;
  /** The RFC 822 message, byte for byte. */
  bytes: Uint8Array;
};

export async function getRawMessage(client: GoogleClient, id: string): Promise<GmailRawMessage> {
  const m = await client.json<{ id: string; threadId: string; labelIds?: string[]; historyId?: string; internalDate?: string; sizeEstimate?: number; raw?: string }>(
    `${GMAIL_API}/messages/${encodeURIComponent(id)}`,
    { service: 'gmail', query: { format: 'raw' } },
  );
  if (!m.raw) throw new GoogleApiError(500, 'gmail', 'noRaw', `Gmail returned message ${id} without its raw content.`);
  return {
    id: m.id,
    threadId: m.threadId,
    labelIds: m.labelIds ?? [],
    historyId: m.historyId ?? null,
    internalDate: m.internalDate ?? null,
    sizeEstimate: m.sizeEstimate ?? null,
    bytes: decodeBase64Url(m.raw),
  };
}

export type HistoryResult = { resync: true } | { resync: false; historyId: string; added: GmailMessageRef[] };

/** Messages added since startHistoryId (drafts and chats left out). 404 → { resync: true }. */
export async function listHistory(client: GoogleClient, startHistoryId: string, opts: { maxPages?: number } = {}): Promise<HistoryResult> {
  const added = new Map<string, GmailMessageRef>();
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  let pages = 0;
  try {
    do {
      const page = await client.json<{
        history?: { id: string; messagesAdded?: { message: { id: string; threadId: string; labelIds?: string[] } }[] }[];
        nextPageToken?: string;
        historyId?: string | number;
      }>(`${GMAIL_API}/history`, { service: 'gmail', query: { startHistoryId, historyTypes: 'messageAdded', maxResults: 500, pageToken } });
      for (const h of page.history ?? []) {
        for (const a of h.messagesAdded ?? []) {
          const labels = a.message.labelIds ?? [];
          if (labels.includes('DRAFT') || labels.includes('CHAT')) continue;
          added.set(a.message.id, { id: a.message.id, threadId: a.message.threadId });
        }
      }
      if (page.historyId !== undefined) historyId = String(page.historyId);
      pageToken = page.nextPageToken;
      pages++;
    } while (pageToken && pages < (opts.maxPages ?? 50));
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 404) return { resync: true };
    throw e;
  }
  if (pageToken) return { resync: true }; // more history than we are willing to page through
  return { resync: false, historyId, added: [...added.values()] };
}

// ---------------------------------------------------------------------------- cursor

/** Stored in Ops.emailCursor as "gmail:<historyId>:<YYYY-MM-DD of that sync>". */
export type GmailCursor = { historyId: string; since: string | null };

export function parseCursor(cursor: string | null | undefined): GmailCursor | null {
  if (!cursor) return null;
  const m = /^gmail:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(cursor);
  if (m) return { historyId: m[1], since: m[2] };
  if (/^\d+$/.test(cursor)) return { historyId: cursor, since: null };
  return null; // anything else (e.g. a demo marker) → full sync
}

export function formatCursor(c: { historyId: string; since: string }): string {
  return `gmail:${c.historyId}:${c.since.slice(0, 10)}`;
}

// ---------------------------------------------------------------------------- import

/** What processEml receives: the e-mail as an .eml file plus its Gmail identifiers. */
export type GmailEml = {
  name: string;
  type: 'message/rfc822';
  bytes: Uint8Array;
  gmail: { messageId: string; threadId: string; labelIds: string[]; historyId: string | null; internalDate: string | null; sizeEstimate: number | null };
  /** For the document row: source_email_id / source_thread_id (Gmail ids, not RFC Message-ID). */
  headers: { source_email_id: string; source_thread_id: string; direction: 'incoming' | 'outgoing' };
};

export type ImportArgs = {
  /** GoogleAuth.getAccessToken (or a fixed token in tests). Ignored when `client` is given. */
  token?: TokenGetter | string;
  client?: GoogleClient;
  settings: Pick<AppSettings, 'email'>;
  /** Ops.emailCursor. */
  cursor: string | null;
  /** Feeds one e-mail to the pipeline: processFile(gmailFileInput(eml), deps), see integration.ts importGmailMessages. */
  processEml: (eml: GmailEml) => Promise<unknown>;
  /** YYYY-MM-DD. */
  today: string;
  /** Messages already in TradeDesk (e.g. a document with source_email_id = id): not downloaded. */
  alreadyImported?: (gmailMessageId: string) => boolean | Promise<boolean>;
  extraDomains?: string[];
  includeSent?: boolean;
  /** At most this many messages are downloaded per run (default 50). */
  maxMessages?: number;
  /** At most this many matching ids are listed in a full search (default 500, newest first). */
  maxListed?: number;
  fetchImpl?: typeof fetch;
  retry?: RetryOptions;
};

export type ImportResult = {
  imported: number;
  skipped: number;
  errors: { id: string; stage: 'download' | 'process'; message: { fr: string; en: string } }[];
  /** Store in Ops.emailCursor. Unchanged when the run was incomplete, so nothing is lost. */
  newCursor: string | null;
  /** True when a full search was made (first run, history too old → 404, or too much history). */
  resynced: boolean;
  /** More messages are waiting: run again (the cursor did not move). */
  truncated: boolean;
  /** Full search only: more matching e-mails than maxListed in the history window; the oldest were left out. */
  olderNotImported: boolean;
  query: string;
};

function outcomeIsDuplicate(o: unknown): boolean {
  return !!o && typeof o === 'object' && 'duplicateOf' in o && (o as { duplicateOf: unknown }).duplicateOf != null;
}

function outcomeFailed(o: unknown): boolean {
  return !!o && typeof o === 'object' && 'status' in o && (o as { status: unknown }).status === 'failed';
}

/**
 * Imports the new matching e-mails, oldest first:
 *  - no cursor → full search over history_days (getProfile's historyId is read first, so a
 *    message arriving meanwhile is found again next time and skipped as a duplicate);
 *  - cursor → history.list since its historyId, kept only if they match the search; a 404 (history
 *    too old) → full search, resynced: true.
 * The cursor advances only when every message was downloaded and handed over.
 */
export async function importNewMessages(args: ImportArgs): Promise<ImportResult> {
  const token = args.token;
  const client =
    args.client ??
    googleFetch(typeof token === 'string' ? async () => token : (token ?? (async () => Promise.reject(new Error('No Google token getter given')))), { fetchImpl: args.fetchImpl, retry: args.retry });
  const email = args.settings.email;
  const maxMessages = args.maxMessages ?? 50;
  const parsed = parseCursor(args.cursor);
  const fullSince = addDays(args.today, -Math.max(1, Math.floor(email.history_days || 90)));

  let resynced = !parsed;
  let newHistoryId: string;
  let candidates: GmailMessageRef[] = [];
  let truncated = false;
  let olderNotImported = false;
  let query = '';

  const history = parsed ? await listHistory(client, parsed.historyId) : ({ resync: true } as const);
  if (!history.resync) {
    newHistoryId = history.historyId;
    if (history.added.length) {
      // History lists every new message; keep those that match the search since the last sync.
      const since = addDays(parsed?.since ?? fullSince, -1);
      query = buildQuery(email, since, { extraDomains: args.extraDomains, includeSent: args.includeSent });
      const matching = await listMessageIds(client, query, { max: 500 });
      const added = new Set(history.added.map((m) => m.id));
      candidates = matching.messages.filter((m) => added.has(m.id));
    }
  } else {
    resynced = true;
    newHistoryId = (await getProfile(client)).historyId;
    query = buildQuery(email, fullSince, { extraDomains: args.extraDomains, includeSent: args.includeSent });
    const listed = await listMessageIds(client, query, { max: args.maxListed ?? 500 });
    candidates = listed.messages;
    olderNotImported = listed.truncated;
  }

  const ordered = [...candidates].reverse(); // Gmail lists newest first

  let imported = 0;
  let skipped = 0;
  let downloads = 0;
  let blocking = false;
  const errors: ImportResult['errors'] = [];
  for (const ref of ordered) {
    if (args.alreadyImported && (await args.alreadyImported(ref.id))) {
      skipped++;
      continue;
    }
    if (downloads >= maxMessages) {
      truncated = true; // the rest is for the next run (the cursor does not move)
      break;
    }
    downloads++;
    let raw: GmailRawMessage;
    try {
      raw = await getRawMessage(client, ref.id);
    } catch (e) {
      if (isNeedsReconnect(e)) throw e;
      errors.push({ id: ref.id, stage: 'download', message: describeGoogleError(e) });
      blocking = true;
      continue;
    }
    if (raw.labelIds.includes('DRAFT') || raw.labelIds.includes('CHAT')) {
      skipped++;
      continue;
    }
    const eml: GmailEml = {
      name: `gmail-${raw.id}.eml`,
      type: 'message/rfc822',
      bytes: raw.bytes,
      gmail: { messageId: raw.id, threadId: raw.threadId, labelIds: raw.labelIds, historyId: raw.historyId, internalDate: raw.internalDate, sizeEstimate: raw.sizeEstimate },
      headers: { source_email_id: raw.id, source_thread_id: raw.threadId, direction: raw.labelIds.includes('SENT') ? 'outgoing' : 'incoming' },
    };
    try {
      const outcome = await args.processEml(eml);
      if (outcomeIsDuplicate(outcome)) skipped++;
      else {
        imported++;
        // A failed job is kept in the inbox with its original for a retry: not blocking.
        if (outcomeFailed(outcome)) errors.push({ id: ref.id, stage: 'process', message: { fr: 'Le traitement de cet e-mail a échoué ; voir la boîte de réception.', en: 'Processing this e-mail failed; see the inbox.' } });
      }
    } catch (e) {
      if (isNeedsReconnect(e)) throw e;
      errors.push({ id: ref.id, stage: 'process', message: describeGoogleError(e) });
      blocking = true;
    }
  }

  const complete = !truncated && !blocking;
  const newCursor = complete ? formatCursor({ historyId: newHistoryId, since: args.today }) : resynced ? null : (args.cursor ?? null);
  return { imported, skipped, errors, newCursor, resynced, truncated, olderNotImported, query };
}
