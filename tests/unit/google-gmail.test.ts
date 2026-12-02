import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import {
  buildQuery,
  companyDomains,
  decodeBase64Url,
  formatCursor,
  getRawMessage,
  gmailFileInput,
  googleFetch,
  importGmailMessages,
  importNewMessages,
  isGmailMessageImported,
  keywordTerm,
  labelToken,
  listHistory,
  listMessageIds,
  NeedsReconnect,
  parseCursor,
  type GmailEml,
} from '@/lib/google';
import { emptyOps, type Ops } from '@/lib/ops';
import { applyReview } from '@/lib/pipeline/apply';
import { processFile, type RunnerDeps } from '@/lib/pipeline/runner';
import { defaultSettings, readSettings, type AppSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';
const quiet = { sleep: async () => {}, random: () => 0.5 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Msg = { id: string; threadId: string; labelIds: string[]; bytes: Uint8Array };

function eml(id: string, subject: string, from = 'ops@forwarder.example'): Uint8Array {
  return new TextEncoder().encode(
    [`From: Forwarder Ops <${from}>`, 'To: gaetan@example.com', `Subject: ${subject}`, 'Date: Mon, 30 Nov 2026 09:00:00 +0000', `Message-ID: <${id}@forwarder.example>`, 'Content-Type: text/plain; charset=utf-8', '', `Booking confirmation for DEMO-2026-0031. ${subject}`, ''].join('\r\n'),
  );
}

/** In-memory imitation of the Gmail v1 endpoints used by TradeDesk. */
class FakeGmail {
  messages = new Map<string, Msg>();
  /** Ids that the search returns, newest first. */
  matching: string[] = [];
  historyId = 5000;
  oldestHistoryId = 4000;
  history: { id: number; added: { id: string; threadId: string; labelIds: string[] }[] }[] = [];
  queries: string[] = [];
  urls: URL[] = [];
  pageSize = 500;
  failRaw = new Set<string>();

  add(id: string, labelIds = ['INBOX'], subject = `Message ${id}`) {
    this.messages.set(id, { id, threadId: `t-${id}`, labelIds, bytes: eml(id, subject) });
  }

  fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    this.urls.push(url);
    const p = url.pathname.replace('/gmail/v1/users/me', '');
    if (p === '/profile') return json(200, { emailAddress: 'gaetan@example.com', messagesTotal: 10, threadsTotal: 8, historyId: String(this.historyId) });
    if (p === '/messages') {
      this.queries.push(url.searchParams.get('q') ?? '');
      const max = Math.min(Number(url.searchParams.get('maxResults') ?? 100), this.pageSize);
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const ids = this.matching.slice(start, start + max);
      return json(200, { messages: ids.map((id) => ({ id, threadId: this.messages.get(id)?.threadId ?? `t-${id}` })), resultSizeEstimate: this.matching.length, ...(start + max < this.matching.length ? { nextPageToken: String(start + max) } : {}) });
    }
    const m = /^\/messages\/([^/]+)$/.exec(p);
    if (m) {
      const msg = this.messages.get(m[1]);
      if (this.failRaw.has(m[1])) return json(500, { error: { code: 500, message: 'Backend Error' } });
      if (!msg) return json(404, { error: { code: 404, message: 'Not Found' } });
      expect(url.searchParams.get('format')).toBe('raw');
      return json(200, { id: msg.id, threadId: msg.threadId, labelIds: msg.labelIds, historyId: '4999', internalDate: '1796029200000', sizeEstimate: msg.bytes.length, raw: Buffer.from(msg.bytes).toString('base64url') });
    }
    if (p === '/history') {
      const start = Number(url.searchParams.get('startHistoryId'));
      expect(url.searchParams.get('historyTypes')).toBe('messageAdded');
      if (start < this.oldestHistoryId) return json(404, { error: { code: 404, message: 'Requested entity was not found.', errors: [{ reason: 'notFound' }] } });
      const records = this.history.filter((h) => h.id > start);
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      const page = records.slice(offset, offset + 1); // one record per page, to exercise paging
      return json(200, {
        history: page.map((h) => ({ id: String(h.id), messages: h.added.map(({ id, threadId }) => ({ id, threadId })), messagesAdded: h.added.map((message) => ({ message })) })),
        historyId: String(this.historyId),
        ...(offset + 1 < records.length ? { nextPageToken: String(offset + 1) } : {}),
      });
    }
    return json(400, { error: { message: `Unhandled ${url}` } });
  }) as typeof fetch;

  client(token: () => Promise<string> = async () => 'test-token') {
    return googleFetch(token, { fetchImpl: this.fetch, retry: quiet });
  }
}

const emailSettings = (patch: Partial<AppSettings['email']> = {}): Pick<AppSettings, 'email'> => ({ email: { ...defaultSettings(TODAY).email, ...patch } });

describe('Gmail search query', () => {
  it('builds labels OR domains OR keywords, minus excluded senders, since a date', () => {
    const q = buildQuery(
      {
        labels: ['TradeDesk', 'Clients/Lagune CNSL'],
        approved_domains: ['Forwarder.example', 'someone@bank.example', 'not a domain'],
        keywords: ['contrat', 'bill of lading', 'B/L', ''],
        excluded_senders: ['newsletter@forwarder.example', '@noreply.example'],
        history_days: 90,
      },
      '2026-11-20',
      { extraDomains: ['lagune-cnsl.example', 'forwarder.example'] },
    );
    expect(q).toBe(
      'after:2026/11/20 {label:TradeDesk label:Clients-Lagune-CNSL from:forwarder.example to:forwarder.example from:bank.example to:bank.example from:lagune-cnsl.example to:lagune-cnsl.example contrat "bill of lading" "B/L"} -from:newsletter@forwarder.example -from:noreply.example',
    );
  });

  it('falls back to newer_than and can leave out sent mail', () => {
    expect(buildQuery({ labels: [], approved_domains: [], keywords: [], excluded_senders: [], history_days: 30 })).toBe('newer_than:30d');
    expect(buildQuery({ labels: ['Trade'], approved_domains: [], keywords: [], excluded_senders: [], history_days: 30 }, null, { includeSent: false })).toBe('newer_than:30d label:Trade -in:sent');
    expect(labelToken('  My Label ')).toBe('My-Label');
    expect(keywordTerm('facture')).toBe('facture');
    expect(keywordTerm('say "hi"')).toBe('"say hi"');
    expect(companyDomains(buildDemoDb(TODAY)).length).toBeGreaterThan(0);
  });
});

describe('Gmail API calls', () => {
  it('pages messages.list and caps the number of ids', async () => {
    const g = new FakeGmail();
    g.pageSize = 2;
    g.matching = ['m5', 'm4', 'm3', 'm2', 'm1'];
    const all = await listMessageIds(g.client(), 'q', { max: 10 });
    expect(all.messages.map((m) => m.id)).toEqual(['m5', 'm4', 'm3', 'm2', 'm1']);
    expect(all.truncated).toBe(false);
    expect(g.urls.length).toBe(3);
    const capped = await listMessageIds(g.client(), 'q', { max: 3 });
    expect(capped.messages.map((m) => m.id)).toEqual(['m5', 'm4', 'm3']);
    expect(capped.truncated).toBe(true);
  });

  it('decodes base64url raw messages byte for byte', async () => {
    const bytes = new Uint8Array(256).map((_, i) => 255 - i);
    const b64url = Buffer.from(bytes).toString('base64url');
    expect(b64url).toMatch(/[-_]/); // the URL-safe alphabet is exercised
    expect([...decodeBase64Url(b64url)]).toEqual([...bytes]);
    expect([...decodeBase64Url(Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'))]).toEqual([...bytes]); // padded
    expect(new TextDecoder().decode(decodeBase64Url('w6l0w6k'))).toBe('été');
    const g = new FakeGmail();
    g.add('m1');
    const raw = await getRawMessage(g.client(), 'm1');
    expect(raw).toMatchObject({ id: 'm1', threadId: 't-m1', labelIds: ['INBOX'], internalDate: '1796029200000' });
    expect([...raw.bytes]).toEqual([...g.messages.get('m1')!.bytes]);
  });

  it('pages history and asks for a full sync on 404', async () => {
    const g = new FakeGmail();
    g.history = [
      { id: 4500, added: [{ id: 'a', threadId: 't', labelIds: ['INBOX'] }] },
      { id: 4600, added: [{ id: 'b', threadId: 't', labelIds: ['SENT'] }, { id: 'd', threadId: 'u', labelIds: ['DRAFT'] }] },
      { id: 4700, added: [{ id: 'a', threadId: 't', labelIds: ['INBOX'] }] },
    ];
    const h = await listHistory(g.client(), '4400');
    expect(h).toEqual({ resync: false, historyId: '5000', added: [{ id: 'a', threadId: 't' }, { id: 'b', threadId: 't' }] });
    expect(await listHistory(g.client(), '100')).toEqual({ resync: true });
  });

  it('cursor format', () => {
    expect(parseCursor(formatCursor({ historyId: '123', since: TODAY }))).toEqual({ historyId: '123', since: TODAY });
    expect(parseCursor('987')).toEqual({ historyId: '987', since: null });
    expect(parseCursor('demo-synced')).toBeNull();
    expect(parseCursor(null)).toBeNull();
  });
});

describe('importNewMessages', () => {
  it('first run: full search, oldest first, as .eml files with Gmail ids; cursor = profile historyId', async () => {
    const g = new FakeGmail();
    for (const id of ['m1', 'm2', 'm3']) g.add(id);
    g.add('m4', ['SENT']);
    g.matching = ['m4', 'm3', 'm2', 'm1'];
    const seen: GmailEml[] = [];
    const res = await importNewMessages({ client: g.client(), settings: emailSettings({ approved_domains: ['forwarder.example'], history_days: 30 }), cursor: null, today: TODAY, processEml: async (e) => void seen.push(e) });
    expect(res).toMatchObject({ imported: 4, skipped: 0, errors: [], resynced: true, truncated: false, newCursor: 'gmail:5000:2026-12-01' });
    expect(res.query.startsWith('after:2026/11/01 {')).toBe(true);
    expect(seen.map((e) => e.name)).toEqual(['gmail-m1.eml', 'gmail-m2.eml', 'gmail-m3.eml', 'gmail-m4.eml']);
    expect(seen[0]).toMatchObject({ type: 'message/rfc822', gmail: { messageId: 'm1', threadId: 't-m1' }, headers: { source_email_id: 'm1', source_thread_id: 't-m1', direction: 'incoming' } });
    expect(seen[3].headers.direction).toBe('outgoing');
    expect(new TextDecoder().decode(seen[0].bytes)).toContain('Subject: Message m1');
    expect(g.urls[0].pathname).toBe('/gmail/v1/users/me/profile'); // historyId read before listing
  });

  it('next runs: only new messages from history that match the search; 404 → full resync', async () => {
    const g = new FakeGmail();
    for (const id of ['old', 'n1', 'n2', 'spam-like']) g.add(id);
    g.history = [{ id: 4900, added: [{ id: 'n1', threadId: 't-n1', labelIds: ['INBOX'] }, { id: 'n2', threadId: 't-n2', labelIds: ['INBOX'] }, { id: 'spam-like', threadId: 't', labelIds: ['INBOX'] }] }];
    g.matching = ['n2', 'n1', 'old']; // "spam-like" does not match the filters; "old" is not new
    const got: string[] = [];
    const res = await importNewMessages({ client: g.client(), settings: emailSettings(), cursor: 'gmail:4800:2026-11-30', today: TODAY, processEml: async (e) => void got.push(e.gmail.messageId) });
    expect(got).toEqual(['n1', 'n2']);
    expect(res).toMatchObject({ imported: 2, resynced: false, newCursor: 'gmail:5000:2026-12-01' });
    expect(g.queries.at(-1)!.startsWith('after:2026/11/29 ')).toBe(true); // a day of overlap

    const g2 = new FakeGmail();
    g2.add('x');
    g2.matching = ['x'];
    const r2 = await importNewMessages({ client: g2.client(), settings: emailSettings(), cursor: 'gmail:10:2026-01-01', today: TODAY, processEml: async () => undefined });
    expect(r2).toMatchObject({ resynced: true, imported: 1, newCursor: 'gmail:5000:2026-12-01' });
  });

  it('skips known and duplicate messages, caps downloads per run, and keeps the cursor when incomplete', async () => {
    const g = new FakeGmail();
    for (const id of ['a', 'b', 'c', 'd']) g.add(id);
    g.matching = ['d', 'c', 'b', 'a'];
    const known = new Set(['a']);
    const run = () =>
      importNewMessages({
        client: g.client(),
        settings: emailSettings(),
        cursor: null,
        today: TODAY,
        maxMessages: 2,
        alreadyImported: (id) => known.has(id),
        processEml: async (e) => {
          known.add(e.gmail.messageId);
          return e.gmail.messageId === 'c' ? { duplicateOf: { documentId: 'DC-1', dealId: null } } : { status: 'awaiting_review', duplicateOf: null };
        },
      });
    const r1 = await run();
    expect(r1).toMatchObject({ imported: 1, skipped: 2, truncated: true, newCursor: null }); // a known, b imported, c duplicate; d left
    const r2 = await run();
    expect(r2).toMatchObject({ imported: 1, skipped: 3, truncated: false, newCursor: 'gmail:5000:2026-12-01' });

    // A download failure keeps the previous cursor so the message is not lost.
    const g3 = new FakeGmail();
    g3.add('n1');
    g3.history = [{ id: 4900, added: [{ id: 'n1', threadId: 't-n1', labelIds: ['INBOX'] }] }];
    g3.matching = ['n1'];
    g3.failRaw.add('n1');
    const r3 = await importNewMessages({ client: g3.client(), settings: emailSettings(), cursor: 'gmail:4800:2026-11-30', today: TODAY, processEml: async () => undefined });
    expect(r3.errors).toMatchObject([{ id: 'n1', stage: 'download' }]);
    expect(r3.newCursor).toBe('gmail:4800:2026-11-30');
  });

  it('stops with NeedsReconnect on 401 without moving the cursor', async () => {
    const g = new FakeGmail();
    const err = await importNewMessages({ client: g.client(async () => Promise.reject(new NeedsReconnect('expired'))), settings: emailSettings(), cursor: 'gmail:4800:2026-11-30', today: TODAY, processEml: async () => undefined }).catch((e) => e);
    expect(err).toBeInstanceOf(NeedsReconnect);
    const g401 = new FakeGmail();
    g401.fetch = (async () => json(401, { error: { code: 401, message: 'Invalid Credentials' } })) as typeof fetch;
    await expect(importNewMessages({ client: g401.client(), settings: emailSettings(), cursor: null, today: TODAY, processEml: async () => undefined })).rejects.toBeInstanceOf(NeedsReconnect);
  });

  it('feeds the real pipeline with the Gmail ids: known messages are skipped without download, sent mail is outgoing', async () => {
    const store = new TradeStore(buildDemoDb(TODAY));
    const settings = readSettings(store.getDb().settings, TODAY);
    const opsRef: { ops: Ops } = { ops: emptyOps() };
    const deps: RunnerDeps = {
      store,
      settings,
      today: TODAY,
      workspace: 'demo',
      ops: () => opsRef.ops,
      updateOps: (fn) => {
        opsRef.ops = fn(opsRef.ops);
      },
      hash: async (b) => createHash('sha256').update(b).digest('hex'),
      saveFile: async () => true,
      readPdf: null,
      ai: null,
    };
    const g = new FakeGmail();
    g.add('g1', ['INBOX'], 'Booking confirmed DEMO-2026-0031');
    g.matching = ['g1'];
    const before = store.getDb().documents.length;
    const run = (cursor: string | null) => importGmailMessages({ client: g.client(), getDb: () => store.getDb(), settings, cursor, today: TODAY, process: (input) => processFile(input, deps) });
    const r1 = await run(null);
    expect(r1).toMatchObject({ imported: 1, skipped: 0, errors: [] });
    expect(store.getDb().documents.length).toBe(before + 1);
    const doc = store.getDb().documents.at(-1)!;
    expect(doc.original_filename).toBe('gmail-g1.eml');
    // The Gmail ids are stored (the RFC Message-ID is kept in the notes).
    expect(doc).toMatchObject({ source_email_id: 'g1', source_thread_id: 't-g1' });
    expect(doc.notes).toContain('Message-ID: <g1@forwarder.example>');
    expect(isGmailMessageImported(store.getDb(), 'g1')).toBe(true);
    // The companies' e-mail domains are searched too.
    expect(g.queries.at(-1)).toContain('from:ebrie-logistics.example');

    // Second run: already in TradeDesk, so not even downloaded.
    const rawCalls = () => g.urls.filter((u) => u.pathname.endsWith('/messages/g1')).length;
    const downloads = rawCalls();
    const r2 = await run(null);
    expect(r2).toMatchObject({ imported: 0, skipped: 1 });
    expect(rawCalls()).toBe(downloads);
    expect(store.getDb().documents.length).toBe(before + 1);

    // The e-mail is filed to its deal...
    const deal31 = store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0031')!;
    const review1 = store.getDb().extractionReviews.find((r) => r.document_id === doc.document_id)!;
    expect(review1.proposed_deal_id).toBe(deal31.deal_id);
    applyReview(store, { extractionId: review1.extraction_id, mode: 'all_safe' }, { today: TODAY, settings, actor: 'user' });
    const comm1 = store.getDb().communications.find((c) => c.gmail_message_id === 'g1')!;
    expect(comm1).toMatchObject({ communication_direction: 'incoming', thread_id: 't-g1', deal_id: deal31.deal_id });

    // ...and the trader's reply in the same Gmail thread (label SENT, no deal reference, no RFC
    // References header) is matched through the Gmail thread and recorded as outgoing.
    const sent = [
      'From: Gaetan <gaetan@example.com>',
      'To: Ebrie Booking <booking@ebrie-logistics.example>',
      'Subject: Re: vessel',
      'Date: Tue, 01 Dec 2026 10:00:00 +0000',
      'Message-ID: <s1@example.com>',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Dear Ebrié Logistics, thanks. Please send the vessel ETA when you have it.',
      '',
    ].join('\r\n');
    g.messages.set('s1', { id: 's1', threadId: 't-g1', labelIds: ['SENT'], bytes: new TextEncoder().encode(sent) });
    g.matching = ['s1', 'g1'];
    const r3 = await run(null);
    expect(r3).toMatchObject({ imported: 1, skipped: 1 });
    const sentDoc = store.getDb().documents.find((d) => d.source_email_id === 's1')!;
    expect(sentDoc).toMatchObject({ source_thread_id: 't-g1' });
    expect(sentDoc.notes).toContain('E-mail sent to booking@ebrie-logistics.example');
    const review2 = store.getDb().extractionReviews.find((r) => r.document_id === sentDoc.document_id)!;
    expect(review2.match_level).toBe('strong');
    expect(review2.match_reasons).toContain('Same e-mail thread as a document already filed');
    expect(review2.proposed_deal_id).toBe(deal31.deal_id);
    expect(review2.proposed_fields.find((f) => f.field === 'email_direction')?.value).toBe('outgoing');
    applyReview(store, { extractionId: review2.extraction_id, mode: 'all_safe' }, { today: TODAY, settings, actor: 'user' });
    const comm2 = store.getDb().communications.find((c) => c.gmail_message_id === 's1')!;
    const ebrie = store.getDb().companies.find((c) => c.email_domains.includes('ebrie-logistics.example'))!;
    expect(comm2).toMatchObject({ communication_direction: 'outgoing', thread_id: 't-g1', sender: 'Gaetan <gaetan@example.com>', recipients: 'Ebrie Booking <booking@ebrie-logistics.example>', company_id: ebrie.company_id });
  });

  it('gmailFileInput carries the Gmail ids and the direction', () => {
    const eml: GmailEml = {
      name: 'gmail-x.eml',
      type: 'message/rfc822',
      bytes: new Uint8Array([1]),
      gmail: { messageId: 'x', threadId: 'tx', labelIds: ['SENT'], historyId: null, internalDate: null, sizeEstimate: null },
      headers: { source_email_id: 'x', source_thread_id: 'tx', direction: 'outgoing' },
    };
    expect(gmailFileInput(eml)).toMatchObject({ name: 'gmail-x.eml', type: 'message/rfc822', sourceEmailId: 'x', sourceThreadId: 'tx', direction: 'outgoing', preassignedDealId: null });
    expect(gmailFileInput(eml, { preassignedDealId: 'DL-1' }).preassignedDealId).toBe('DL-1');
  });
});
