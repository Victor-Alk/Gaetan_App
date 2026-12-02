/**
 * Sending an e-mail from the trader's own Gmail (scope gmail.send). TradeDesk uses it for one
 * thing only: his reimbursement requests (and their follow-up) to the manager address saved in
 * Frais → Réglages. The decision to send them automatically was taken on 2026-12-02; every other
 * message stays a draft he sends himself.
 *
 * Verified against the official documentation on 2026-12-02:
 *  - users.messages.send: POST https://gmail.googleapis.com/upload/gmail/v1/users/{userId}/messages/send
 *    (upload URI, media upload) and POST https://gmail.googleapis.com/gmail/v1/users/{userId}/messages/send
 *    (metadata URI); userId "me"; scopes include https://www.googleapis.com/auth/gmail.send:
 *    https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send
 *  - "Gmail messages are sent as base64URL encoded strings within the raw field" (RFC 2822 message):
 *    https://developers.google.com/workspace/gmail/api/guides/sending
 *  - Media upload: uploadType=media, Content-Type message/rfc822, the message as the body; the
 *    answer is a Message { id, threadId, labelIds }:
 *    https://developers.google.com/workspace/gmail/api/guides/uploads
 *  - A reply joins a thread when "The Subject headers match" and "The References and In-Reply-To
 *    headers follow the RFC 2822 standard" (same sending guide). threadId is a Message field.
 *  - gmail.send "Send email on your behalf." is a sensitive scope (gmail.readonly is restricted):
 *    https://developers.google.com/workspace/gmail/api/auth/scopes
 *  Not stated in those pages, to confirm with his real account: that Gmail fills in the From
 *  header when it is left out (TradeDesk sets it to the connected address when it knows it).
 *
 * Rules:
 *  - Never retried blindly: a send that may have reached Google (network failure, HTTP 5xx) is
 *    checked in Sent mail (users.messages.list, q in:sent subject:"NF-…") before any new attempt.
 *  - One recipient, a plain address, checked here; header values lose any line break (no header
 *    injection). The message is 7-bit: every part is base64, the subject an RFC 2047 word.
 */
import { addDays } from '../dates';
import { GMAIL_API, listMessageIds, type GmailMessageRef } from './gmail';
import type { GoogleClient } from './http';

export const GMAIL_UPLOAD_SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send';
export const GMAIL_SEND_URL = `${GMAIL_API}/messages/send`;

const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** One plain address (no name, no list). */
export function isPlainEmail(v: string | null | undefined): v is string {
  return typeof v === 'string' && v.length <= 254 && EMAIL.test(v.trim()) && v.trim() === v;
}

// ---------------------------------------------------------------------------- encoding

function bytesToBinary(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
}

export function base64(bytes: Uint8Array): string {
  return btoa(bytesToBinary(bytes));
}

export function base64Url(text: string): string {
  return base64(new TextEncoder().encode(text)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Base64 cut in 76-character lines (RFC 2045). */
export function wrap76(b64: string): string {
  return (b64.match(/.{1,76}/g) ?? ['']).join('\r\n');
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const isPlainAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/**
 * A header value as RFC 2047 encoded words when it is not plain ASCII: each word carries at most
 * 45 bytes of UTF-8 (60 base64 characters), never cutting a character, words folded on new lines.
 */
export function encodeHeaderValue(value: string): string {
  const v = oneLine(value);
  if (isPlainAscii(v)) return v;
  const enc = new TextEncoder();
  const words: string[] = [];
  let chunk = '';
  for (const ch of v) {
    if (enc.encode(chunk + ch).length > 45) {
      words.push(chunk);
      chunk = ch;
    } else chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(enc.encode(w))}?=`).join('\r\n ');
}

/** "Name <address>" with the name encoded when needed; the address alone without a name. */
export function formatAddress(address: string, name?: string | null): string {
  if (!isPlainEmail(address)) throw new Error('Not a single e-mail address.');
  const n = oneLine(name ?? '').replace(/["\\]/g, '');
  if (!n) return address;
  return isPlainAscii(n) ? `"${n}" <${address}>` : `${encodeHeaderValue(n)} <${address}>`;
}

/** filename="ascii" (fallback) and filename*=UTF-8''… (RFC 2231) for an attachment. */
export function filenameParams(name: string): { ascii: string; extended: string } {
  const clean = oneLine(name).replace(/["\\/]/g, ' ') || 'attachment';
  const ascii = clean.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_');
  const extended = `UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
  return { ascii, extended };
}

// ---------------------------------------------------------------------------- message

export type MailAttachment = { name: string; type: string; bytes: Uint8Array };

export type MailMessage = {
  to: string;
  toName?: string | null;
  /** The connected Gmail address; Gmail is expected to fill it in when absent. */
  from?: string | null;
  subject: string;
  text: string;
  attachments?: MailAttachment[];
  /** RFC 822 Message-ID of the message this one answers (follow-up in the same thread). */
  inReplyTo?: string | null;
  /** Fixed in tests; random otherwise. */
  boundary?: string;
};

function randomBoundary(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `=_TradeDesk_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The RFC 2822 message, CRLF line ends, 7-bit only. The boundary contains "_", which never
 * appears in base64, so no part can contain it.
 */
export function buildMime(m: MailMessage): string {
  const headers: string[] = [];
  if (m.from && isPlainEmail(m.from)) headers.push(`From: ${m.from}`);
  headers.push(`To: ${formatAddress(m.to, m.toName)}`);
  headers.push(`Subject: ${encodeHeaderValue(m.subject)}`);
  if (m.inReplyTo) {
    const id = oneLine(m.inReplyTo);
    if (/^<[^<>\s]+>$/.test(id)) headers.push(`In-Reply-To: ${id}`, `References: ${id}`);
  }
  headers.push('MIME-Version: 1.0');
  const enc = new TextEncoder();
  const textPart = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(base64(enc.encode(m.text.replace(/\r?\n/g, '\r\n'))))];
  const attachments = m.attachments ?? [];
  if (!attachments.length) return [...headers, ...textPart, ''].join('\r\n');

  const boundary = m.boundary ?? randomBoundary();
  const lines = [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', 'This is a multi-part message in MIME format.', `--${boundary}`, ...textPart];
  for (const a of attachments) {
    const { ascii, extended } = filenameParams(a.name);
    const type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(a.type) ? a.type : 'application/octet-stream';
    lines.push(
      `--${boundary}`,
      `Content-Type: ${type}; name="${ascii}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${ascii}"; filename*=${extended}`,
      '',
      wrap76(base64(a.bytes)),
    );
  }
  lines.push(`--${boundary}--`, '');
  return lines.join('\r\n');
}

// ---------------------------------------------------------------------------- API calls

export type SentMessage = { id: string; threadId: string; labelIds?: string[] };

/**
 * Sends the message. Without a thread: media upload (room for receipts). In a thread: the
 * metadata URI with { raw, threadId } (a short follow-up, no attachment).
 * Give a client WITHOUT automatic retries (auth.client({ retry: { retries: 0 } })).
 */
export async function sendMime(client: GoogleClient, mime: string, opts: { threadId?: string | null } = {}): Promise<SentMessage> {
  const res = opts.threadId
    ? await client.json<SentMessage>(GMAIL_SEND_URL, { method: 'POST', service: 'gmail', json: { raw: base64Url(mime), threadId: opts.threadId } })
    : await client.json<SentMessage>(GMAIL_UPLOAD_SEND_URL, { method: 'POST', service: 'gmail', query: { uploadType: 'media' }, headers: { 'Content-Type': 'message/rfc822' }, body: mime });
  if (!res || typeof res.id !== 'string') throw new Error('Gmail did not return the id of the sent message.');
  return res;
}

/**
 * A sent message whose subject carries this reference (e.g. NF-2026-007), to this address. With
 * `since` (the day the request was prepared): only from the day before on, so an older request that
 * used the same reference is not taken for this one. To confirm with his real account: that Gmail's
 * subject search matches a reference with hyphens as a phrase.
 */
export async function findSentByReference(client: GoogleClient, reference: string, to: string, since: string | null): Promise<GmailMessageRef | null> {
  const ref = reference.replace(/[^A-Za-z0-9._-]/g, '');
  if (!ref || !isPlainEmail(to)) return null;
  const after = since ? ` after:${addDays(since.slice(0, 10), -1).replace(/-/g, '/')}` : '';
  const { messages } = await listMessageIds(client, `in:sent subject:"${ref}" to:${to}${after}`, { max: 1 });
  return messages[0] ?? null;
}

/** Message-ID and Subject of a message (users.messages.get, format=metadata), for a reply in its thread. */
export async function threadHeaders(client: GoogleClient, messageId: string): Promise<{ messageId: string | null; subject: string | null }> {
  const m = await client.json<{ payload?: { headers?: { name: string; value: string }[] } }>(`${GMAIL_API}/messages/${encodeURIComponent(messageId)}`, {
    service: 'gmail',
    query: { format: 'metadata', metadataHeaders: ['Message-ID', 'Subject'] },
  });
  const get = (n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? null;
  return { messageId: get('Message-ID'), subject: get('Subject') };
}

/** The conversation in Gmail on the web (first signed-in account). */
export function gmailThreadUrl(threadId: string): string {
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;
}
