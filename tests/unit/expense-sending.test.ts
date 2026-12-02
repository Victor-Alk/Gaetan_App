/**
 * Automatic sending of reimbursement requests: when one leaves (engine/expenseSending.ts), the
 * message itself (google/gmailSend.ts, read back with an independent MIME parser) and the sending
 * with its safeguards (actions/sendClaim.ts) against a simulated Gmail. Fictional data only.
 */
import PostalMime from 'postal-mime';
import { describe, expect, it } from 'vitest';
import { cancelClaim, createClaim, markClaimSent } from '@/lib/actions/expenses';
import { MAX_ATTACHMENT_BYTES, sendClaimWithGmail, sendReminderWithGmail, type SendDeps } from '@/lib/actions/sendClaim';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, ExpenseClaimSchema, type Db, type Expense } from '@/lib/domain/schemas';
import { autoSendBlockers, autoSendPlan, canSendOnClick, lastWeekday, nextSendText, nextWeekday, pendingExpenses, RETRY_MINUTES, type SenderInput } from '@/lib/engine/expenseSending';
import { googleFetch, NeedsReconnect } from '@/lib/google';
import { buildMime, encodeHeaderValue, filenameParams, findSentByReference, formatAddress, gmailThreadUrl, isPlainEmail } from '@/lib/google/gmailSend';
import { DEFAULT_EXPENSE_SETTINGS, defaultSettings, readSettings, settingsToRows, type AppSettings, type ExpenseSettings } from '@/lib/settings';
import { TradeStore, type NewRow } from '@/lib/store/store';

const TODAY = '2026-12-02'; // a Wednesday
const BOSS = 'marc.boss@example.com';
const ctx = { actor: 'user' as const, source: 'test' };
const bytesOf = (s: string) => new TextEncoder().encode(s);

/** A workspace with a clock the test moves. */
function setup(patch: Partial<ExpenseSettings> = {}, start = `${TODAY}T09:00:00.000Z`) {
  let clock = start;
  const store = new TradeStore(emptyDb(), { now: () => new Date(clock) });
  const settings: AppSettings = { ...defaultSettings(TODAY), manager_name: 'Marc Béché', expenses: { ...DEFAULT_EXPENSE_SETTINGS, manager_email: BOSS, sender_device: 'laptop', ...patch } };
  const add = (x: Partial<Expense>) => store.insert('expenses', blankRow('expenses', { expense_date: TODAY, vendor: 'Hôtel Démo', amount: 100, currency: 'EUR', paid_with: 'personal_card', status: 'to_claim', filled_by: 'manual', ...x }) as unknown as NewRow<'expenses'>, ctx);
  return { store, settings, add, at: (iso: string) => void (clock = iso), now: () => clock, plan: (today = clock.slice(0, 10)) => autoSendPlan(store.getDb(), settings.expenses, clock, today) };
}

describe('when an automatic request leaves', () => {
  it('waits a few minutes after the last expense saved or corrected, then takes them all together', () => {
    const w = setup();
    expect(w.plan()).toMatchObject({ ready: [], due: false, dueAt: null });
    w.add({ vendor: 'Taxi' });
    w.at(`${TODAY}T09:06:00.000Z`);
    const hotel = w.add({ vendor: 'Hôtel' });
    w.at(`${TODAY}T09:10:30.000Z`);
    expect(w.plan().due).toBe(false);
    expect(w.plan().dueAt).toBe(`${TODAY}T09:16:00.000Z`);
    // A correction pushes it back.
    w.store.update('expenses', hotel.expense_id, { amount: 120 }, ctx);
    expect(w.plan().dueAt).toBe(`${TODAY}T09:20:30.000Z`);
    w.at(`${TODAY}T09:20:30.000Z`);
    expect(w.plan().due).toBe(true);
    expect(w.plan().ready.map((x) => x.vendor)).toEqual(['Taxi', 'Hôtel']);
  });

  it('waits for a receipt out of reach, and is not put back by its copy to Drive', () => {
    const w = setup();
    const taxi = w.add({ vendor: 'Taxi', receipt_id: 'h1' });
    w.add({ vendor: 'Hôtel', currency: 'USD', receipt_id: 'h2' });
    w.at(`${TODAY}T09:09:00.000Z`);
    w.store.update('expenses', taxi.expense_id, { receipt_drive_id: 'd1' }, { actor: 'system', source: 'google:drive', keepUpdatedAt: true });
    expect(w.plan().dueAt).toBe(`${TODAY}T09:10:00.000Z`);
    const held = autoSendPlan(w.store.getDb(), w.settings.expenses, `${TODAY}T10:00:00.000Z`, TODAY, new Map(w.store.getDb().expenses.map((x) => [x.expense_id, 'receipt_elsewhere' as const])));
    expect(held).toMatchObject({ ready: [], due: false, dueAt: null });
    expect(held.held.map((h) => h.reason)).toEqual(['receipt_elsewhere', 'no_rate']); // the first thing to fix
  });

  it('leaves out the company card, refused, archived and already requested expenses', () => {
    const w = setup();
    w.add({ paid_with: 'company_card' });
    w.add({ status: 'rejected' });
    w.store.archive('expenses', w.add({}).expense_id, ctx);
    const claimed = w.add({});
    const claim = createClaim(w.store, [claimed.expense_id], w.settings, TODAY, []);
    expect(pendingExpenses(w.store.getDb())).toEqual([]);
    // Cancelled by him: to claim again.
    cancelClaim(w.store, claim.claim_id);
    expect(pendingExpenses(w.store.getDb()).map((x) => x.expense_id)).toEqual([claimed.expense_id]);
  });

  it('holds back an expense with no exchange rate or no amount instead of guessing', () => {
    const w = setup();
    w.add({ vendor: 'OK' });
    w.add({ vendor: 'Dollars', currency: 'USD' });
    w.add({ vendor: 'Vide', amount: null });
    const p = w.plan();
    expect(p.ready.map((x) => x.vendor)).toEqual(['OK']);
    expect(p.held.map((h) => [h.expense.vendor, h.reason])).toEqual([
      ['Dollars', 'no_rate'],
      ['Vide', 'no_amount'],
    ]);
  });

  it('once a week: on the day, or the first time the app opens after it, once per week', () => {
    expect(lastWeekday('2026-12-02', 1)).toBe('2026-11-30');
    expect(lastWeekday('2026-11-30', 1)).toBe('2026-11-30');
    expect(nextWeekday('2026-12-02', 1)).toBe('2026-12-07');
    expect(nextWeekday('2026-11-30', 1)).toBe('2026-12-07');

    const w = setup({ auto_schedule: 'weekly', auto_weekday: 1 });
    w.add({}); // Wednesday
    expect(w.plan()).toMatchObject({ due: false, dueAt: '2026-12-07' });
    w.at('2026-12-08T08:00:00.000Z'); // the app was closed on Monday
    const p = w.plan();
    expect(p).toMatchObject({ due: true, dueAt: '2026-12-08' });
    const c = createClaim(w.store, p.ready.map((x) => x.expense_id), w.settings, '2026-12-08', [], ctx, { sendMethod: 'auto' });
    markClaimSent(w.store, c.claim_id, '2026-12-08', ctx, { method: 'auto' });
    w.add({});
    expect(w.plan()).toMatchObject({ due: false, dueAt: '2026-12-14' });
    w.at('2026-12-14T08:00:00.000Z');
    expect(w.plan().due).toBe(true);
  });

  it('once a month: from the 1st', () => {
    const w = setup({ auto_schedule: 'monthly' });
    w.add({});
    expect(w.plan()).toMatchObject({ due: false, dueAt: '2027-01-01' });
    w.at('2027-01-04T08:00:00.000Z');
    expect(w.plan().due).toBe(true);
  });

  it('tries a failed automatic request again after a pause, never a request he prepared himself', () => {
    const w = setup();
    const a = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, []);
    w.store.update('expenseClaims', a.claim_id, { send_attempted_at: `${TODAY}T09:00:00.000Z` }, ctx);
    w.at(`${TODAY}T09:05:00.000Z`);
    expect(w.plan()).toMatchObject({ retry: [], waitingRetry: [{ claim_id: a.claim_id }] });
    w.at(new Date(Date.parse(`${TODAY}T09:00:00.000Z`) + RETRY_MINUTES * 60_000).toISOString());
    expect(w.plan().retry.map((c) => c.claim_id)).toEqual([a.claim_id]);
  });

  it('says when in plain words', () => {
    const at = `${TODAY}T09:00:00.000Z`;
    expect(nextSendText({ schedule: 'on_save', due: false, dueAt: `${TODAY}T09:07:10.000Z` }, at, 'fr')).toBe('dans 8 min');
    expect(nextSendText({ schedule: 'on_save', due: true, dueAt: at }, at, 'fr')).toBe('dans un instant');
    expect(nextSendText({ schedule: 'weekly', due: false, dueAt: '2026-12-07' }, at, 'fr')).toBe('lundi 7 décembre');
    expect(nextSendText({ schedule: 'monthly', due: false, dueAt: '2027-01-01' }, at, 'fr')).toBe('le 1er janvier');
    expect(nextSendText({ schedule: 'monthly', due: false, dueAt: null }, at, 'fr')).toBeNull();
  });

  it('names what stops it, and runs on the chosen device only', () => {
    const ok: SenderInput = { settings: { ...DEFAULT_EXPENSE_SETTINGS, manager_email: BOSS, sender_device: 'laptop' }, deviceId: 'laptop', google: { available: true, configured: true, connected: true, canSend: true } };
    expect(autoSendBlockers(ok)).toEqual([]);
    expect(autoSendBlockers({ ...ok, deviceId: 'phone' })).toEqual(['other_device']);
    expect(canSendOnClick({ ...ok, deviceId: 'phone' })).toBe(true);
    expect(autoSendBlockers({ ...ok, settings: { ...ok.settings, sender_device: null } })).toEqual(['no_sender_device']);
    expect(autoSendBlockers({ ...ok, settings: { ...ok.settings, sending: 'manual' } })).toEqual(['manual']);
    expect(autoSendBlockers({ ...ok, settings: { ...ok.settings, manager_email: '' } })).toEqual(['no_manager_email']);
    expect(autoSendBlockers({ ...ok, google: { ...ok.google, connected: false, canSend: false } })).toEqual(['google_disconnected']);
    expect(autoSendBlockers({ ...ok, google: { ...ok.google, canSend: false } })).toEqual(['send_not_allowed']);
    expect(autoSendBlockers({ ...ok, google: { available: true, configured: false, connected: false, canSend: false } })).toEqual(['google_not_configured']);
    expect(canSendOnClick({ ...ok, google: { ...ok.google, canSend: false } })).toBe(false);
  });

  it('reads settings saved before this version with sending on and no device allowed yet', () => {
    const rows = settingsToRows(defaultSettings(TODAY)).map((r) => (r.key === 'expenses' ? { ...r, value: JSON.stringify({ manager_email: BOSS, claim_currency: 'USD' }) } : r));
    expect(readSettings(rows, TODAY).expenses).toMatchObject({ manager_email: BOSS, claim_currency: 'USD', sending: 'auto', auto_schedule: 'on_save', auto_delay_minutes: 10, sender_device: null });
  });
});

describe('the message', () => {
  it('is read back intact by a mail parser: accents, attachments, names', async () => {
    const pdf = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    const mime = buildMime({
      to: BOSS,
      toName: 'Marc Béché',
      from: 'gaetan@example.com',
      subject: 'Note de frais NF-2026-007 (1 234,50 €), déplacement à Korhogo et Yamoussoukro, réunions fournisseurs',
      text: 'Bonjour Marc,\n\nVoici le détail : été, œuvre, 10 €.\n',
      attachments: [
        { name: '2026-12-02 Hôtel Ivoire (nuitée).pdf', type: 'application/pdf', bytes: pdf },
        { name: 'NF-2026-007.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: bytesOf('PK fake') },
      ],
    });
    // 7-bit, CRLF only, no long line.
    expect(/^[\x00-\x7f]*$/.test(mime)).toBe(true);
    expect(/[^\r]\n/.test(mime)).toBe(false);
    expect(Math.max(...mime.split('\r\n').map((l) => l.length))).toBeLessThan(300);

    const m = await PostalMime.parse(mime);
    expect(m.subject).toBe('Note de frais NF-2026-007 (1 234,50 €), déplacement à Korhogo et Yamoussoukro, réunions fournisseurs');
    expect(m.to).toEqual([{ address: BOSS, name: 'Marc Béché' }]);
    expect(m.from?.address).toBe('gaetan@example.com');
    expect(m.text?.replace(/\r\n/g, '\n').trim()).toBe('Bonjour Marc,\n\nVoici le détail : été, œuvre, 10 €.');
    expect(m.attachments.map((a) => [a.filename, a.mimeType, a.disposition])).toEqual([
      ['2026-12-02 Hôtel Ivoire (nuitée).pdf', 'application/pdf', 'attachment'],
      ['NF-2026-007.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'attachment'],
    ]);
    expect(new Uint8Array(m.attachments[0].content as ArrayBuffer)).toEqual(pdf);
  });

  it('cannot be given a second recipient or an extra header', async () => {
    expect(isPlainEmail(BOSS)).toBe(true);
    for (const bad of ['', ' a@b.co', 'a@b', 'a@b.co, c@d.co', 'a@b.co\r\nBcc: x@y.co', 'Marc <a@b.co>']) expect(isPlainEmail(bad), bad).toBe(false);
    expect(() => formatAddress('a@b.co, c@d.co')).toThrow();
    const m = await PostalMime.parse(buildMime({ to: BOSS, toName: 'Marc"\r\nBcc: spy@example.com', subject: 'Frais\r\nBcc: spy@example.com', text: 'x', inReplyTo: '<a@b>\r\nBcc: spy@example.com' }));
    expect(m.bcc ?? []).toEqual([]);
    expect(m.headers.map((h) => h.key)).not.toContain('bcc');
    expect(m.to).toHaveLength(1);
    expect(m.inReplyTo).toBeUndefined();
  });

  it('keeps each encoded word within 75 characters and whole characters', () => {
    const v = encodeHeaderValue(`Réunion ${'é€œ'.repeat(40)}`);
    for (const w of v.split('\r\n ')) expect(w.length).toBeLessThanOrEqual(75);
    expect(encodeHeaderValue('Plain ASCII')).toBe('Plain ASCII');
    expect(filenameParams('Reçu "n° 1".pdf').ascii).toBe('Recu  n_ 1 .pdf');
    expect(gmailThreadUrl('18c/..')).toBe('https://mail.google.com/mail/u/0/#all/18c%2F..');
  });
});

// ---------------------------------------------------------------------------- sending

type Sent = { url: string; body: string; headers: Record<string, string> };

/** A simulated Gmail: what it was asked, and a Sent folder the search reads. */
function fakeGmail(opts: { onSend?: (n: number) => Response | Promise<Response>; sentFolder?: { id: string; threadId: string }[]; headers?: { name: string; value: string }[] } = {}) {
  const sent: Sent[] = [];
  const searches: string[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/messages/send')) {
      sent.push({ url: url.href, body: String(init?.body ?? ''), headers: init?.headers as Record<string, string> });
      return opts.onSend ? opts.onSend(sent.length) : reply(200, { id: `m${sent.length}`, threadId: `t${sent.length}`, labelIds: ['SENT'] });
    }
    if (url.pathname.endsWith('/messages')) {
      searches.push(url.searchParams.get('q') ?? '');
      return reply(200, { messages: opts.sentFolder ?? [], resultSizeEstimate: opts.sentFolder?.length ?? 0 });
    }
    return reply(200, { id: 'm1', payload: { headers: opts.headers ?? [] } });
  }) as typeof fetch;
  const client = googleFetch(async () => 'ya29.test', { fetchImpl, retry: { retries: 0 } });
  return { client, sent, searches, reply };
}

function deps(w: ReturnType<typeof setup>, client: SendDeps['client'], patch: Partial<SendDeps> = {}): SendDeps {
  return { store: w.store, client, settings: w.settings, today: TODAY, now: w.now, from: 'gaetan@example.com', loadReceipt: async (x) => (x.receipt_id ? { name: 'scan.pdf', type: 'application/pdf', bytes: bytesOf(`receipt ${x.receipt_id}`) } : null), ...patch };
}
const claimOf = (db: Db, id: string) => db.expenseClaims.find((c) => c.claim_id === id)!;

describe('sending a request with Gmail', () => {
  it('sends the e-mail with the Excel summary and the receipts, only to the manager, and records it', async () => {
    const w = setup();
    const a = w.add({ vendor: 'Hôtel Démo', receipt_id: 'h1', receipt_filename: 'scan.pdf' });
    const b = w.add({ vendor: 'Hôtel Démo', receipt_id: 'h2', receipt_filename: 'scan.pdf', amount: 50 });
    const c = w.add({ vendor: 'Taxi sans reçu', amount: 12 });
    const claim = createClaim(w.store, [a, b, c].map((x) => x.expense_id), w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const g = fakeGmail();
    const r = await sendClaimWithGmail(deps(w, g.client), claim.claim_id, 'auto');
    expect(r).toEqual({ status: 'sent', reference: 'NF-2026-001', to: BOSS, messageId: 'm1', threadId: 't1', receipts: 2, notAttached: 1 });
    expect(g.sent).toHaveLength(1);
    expect(g.sent[0].url).toBe('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media');
    expect(g.sent[0].headers['Content-Type']).toBe('message/rfc822');
    // Before an automatic send: is this reference already in Sent mail?
    expect(g.searches).toEqual([`in:sent subject:"NF-2026-001" to:${BOSS}`]);

    const m = await PostalMime.parse(g.sent[0].body);
    expect(m.to).toEqual([{ address: BOSS, name: 'Marc Béché' }]);
    expect(m.cc ?? []).toEqual([]);
    expect(m.subject).toBe('Note de frais NF-2026-001 (EUR 162)');
    expect(m.text).toMatch(/Taxi sans reçu.*\(justificatif non joint\)/);
    expect(m.text).not.toMatch(/Hôtel Démo.*\(justificatif non joint\)/);
    expect(m.attachments.map((x) => x.filename)).toEqual(['NF-2026-001.xlsx', '2026-12-02 Hôtel Démo.pdf', '2026-12-02 Hôtel Démo (2).pdf']);

    const row = claimOf(w.store.getDb(), claim.claim_id);
    expect(ExpenseClaimSchema.safeParse(row).success).toBe(true);
    expect(row).toMatchObject({ status: 'sent', sent_date: TODAY, send_method: 'auto', gmail_message_id: 'm1', gmail_thread_id: 't1', send_error: null, recipient_email: BOSS });
    expect(w.store.getDb().expenses.every((x) => x.status === 'claimed')).toBe(true);
    expect(w.store.getDb().activityLog.some((l) => l.entity_id === claim.claim_id && l.source === 'expenses:auto-send' && l.actor === 'system')).toBe(true);

    // A second click, or another tab: nothing leaves again.
    expect((await sendClaimWithGmail(deps(w, g.client), claim.claim_id, 'gmail')).status).toBe('already_sent');
    expect(g.sent).toHaveLength(1);
  });

  it('after a send with no answer, looks in Sent mail and never sends twice', async () => {
    const w = setup();
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const cut = fakeGmail({ onSend: () => Promise.reject(new TypeError('Failed to fetch')) });
    const r1 = await sendClaimWithGmail(deps(w, cut.client), claim.claim_id, 'auto');
    expect(r1.status).toBe('failed');
    expect(cut.sent).toHaveLength(1); // no blind retry
    expect(claimOf(w.store.getDb(), claim.claim_id)).toMatchObject({ status: 'draft', send_attempted_at: `${TODAY}T09:00:00.000Z`, send_error: expect.stringMatching(/connexion internet/) });

    w.at(`${TODAY}T09:11:00.000Z`);
    const back = fakeGmail({ sentFolder: [{ id: 'm9', threadId: 't9' }] });
    const r2 = await sendClaimWithGmail(deps(w, back.client), claim.claim_id, 'auto');
    expect(r2.status).toBe('already_sent');
    expect(back.sent).toHaveLength(0);
    expect(back.searches).toEqual([`in:sent subject:"NF-2026-001" to:${BOSS} after:2026/12/01`]);
    expect(claimOf(w.store.getDb(), claim.claim_id)).toMatchObject({ status: 'sent', gmail_message_id: 'm9', gmail_thread_id: 't9', send_error: null });
  });

  it('sends on the next try when Sent mail shows it never left, and not at all when Sent mail cannot be read', async () => {
    const w = setup();
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const down = fakeGmail({ onSend: () => new Response('{}', { status: 503 }) });
    expect((await sendClaimWithGmail(deps(w, down.client), claim.claim_id, 'auto')).status).toBe('failed');
    expect(down.sent).toHaveLength(1);

    const unreadable = { ...fakeGmail().client, json: () => Promise.reject(new TypeError('Failed to fetch')) } as SendDeps['client'];
    expect((await sendClaimWithGmail(deps(w, unreadable), claim.claim_id, 'auto')).status).toBe('failed');
    expect(claimOf(w.store.getDb(), claim.claim_id).status).toBe('draft');

    const up = fakeGmail();
    expect((await sendClaimWithGmail(deps(w, up.client), claim.claim_id, 'auto')).status).toBe('sent');
    expect(up.searches).toEqual([`in:sent subject:"NF-2026-001" to:${BOSS} after:2026/12/01`, `in:sent subject:"NF-2026-001" to:${BOSS}`]);
    expect(up.sent).toHaveLength(1);
  });

  it('does not send by itself a request already in Sent mail (restored backup): it leaves it to him', async () => {
    const w = setup();
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const g = fakeGmail({ sentFolder: [{ id: 'old', threadId: 'old' }] });
    expect(await sendClaimWithGmail(deps(w, g.client), claim.claim_id, 'auto')).toMatchObject({ status: 'failed', error: { fr: expect.stringMatching(/déjà dans vos messages envoyés/) } });
    expect(g.sent).toHaveLength(0);
    expect(claimOf(w.store.getDb(), claim.claim_id)).toMatchObject({ status: 'draft', send_method: null, send_attempted_at: null, send_error: expect.any(String) });
    w.at('2026-12-03T09:00:00.000Z');
    expect(w.plan()).toMatchObject({ ready: [], retry: [], waitingRetry: [] });
    // His own click does send it.
    expect((await sendClaimWithGmail(deps(w, g.client), claim.claim_id, 'gmail')).status).toBe('sent');
    expect(g.sent).toHaveLength(1);
  });

  it('says to reconnect when Google access has ended, and keeps the request', async () => {
    const w = setup();
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, []);
    const client = googleFetch(async () => Promise.reject(new NeedsReconnect('expired')), { retry: { retries: 0 } });
    expect(await sendClaimWithGmail(deps(w, client), claim.claim_id, 'gmail')).toMatchObject({ status: 'failed', reconnect: true });
    expect(claimOf(w.store.getDb(), claim.claim_id)).toMatchObject({ status: 'draft', send_error: expect.stringMatching(/Reconnecter Google/) });
  });

  it('sends nothing without a valid manager address, with a missing amount, or in a simulated outage', async () => {
    const g = fakeGmail();
    const w = setup({ manager_email: 'marc.boss@example.com, other@example.com' });
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, []);
    expect(await sendClaimWithGmail(deps(w, g.client), claim.claim_id, 'gmail')).toMatchObject({ status: 'failed', error: { fr: expect.stringMatching(/adresse e-mail/) } });

    const w2 = setup();
    const c2 = createClaim(w2.store, [w2.add({ amount: null }).expense_id], w2.settings, TODAY, []);
    expect(await sendClaimWithGmail(deps(w2, g.client), c2.claim_id, 'gmail')).toMatchObject({ status: 'failed', error: { fr: expect.stringMatching(/montant/) } });

    const w3 = setup();
    const c3 = createClaim(w3.store, [w3.add({}).expense_id], w3.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    expect(await sendClaimWithGmail(deps(w3, g.client, { simulateOutage: true }), c3.claim_id, 'auto')).toMatchObject({ status: 'failed', error: { fr: expect.stringMatching(/Panne Gmail simulée/) } });
    // The attempt is dated, so the automatic tries stay 10 minutes apart.
    expect(w3.plan()).toMatchObject({ retry: [], waitingRetry: [{ claim_id: c3.claim_id }] });
    expect(g.sent).toHaveLength(0);
  });

  it('leaves out receipts beyond the size limit and names them in the e-mail', async () => {
    const w = setup();
    const big = w.add({ vendor: 'Gros scan', receipt_id: 'big' });
    const small = w.add({ vendor: 'Petit scan', receipt_id: 'small' });
    const claim = createClaim(w.store, [big.expense_id, small.expense_id], w.settings, TODAY, []);
    const g = fakeGmail();
    const r = await sendClaimWithGmail(deps(w, g.client, { loadReceipt: async (x) => ({ name: 'r.jpg', type: 'image/jpeg', bytes: new Uint8Array(x.receipt_id === 'big' ? MAX_ATTACHMENT_BYTES : 10) }) }), claim.claim_id, 'gmail');
    expect(r).toMatchObject({ status: 'sent', receipts: 1, notAttached: 1 });
    const m = await PostalMime.parse(g.sent[0].body);
    expect(m.text).toMatch(/Gros scan.*\(justificatif non joint\)/);
    expect(m.attachments.map((a) => a.filename)).toEqual(['NF-2026-001.xlsx', '2026-12-02 Petit scan.jpg']);
  });

  it('follows up in the same conversation, on his click, and asks again later', async () => {
    const w = setup();
    const claim = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, []);
    await sendClaimWithGmail(deps(w, fakeGmail().client), claim.claim_id, 'gmail');
    const g = fakeGmail({ headers: [{ name: 'Message-Id', value: '<CA+abc@mail.gmail.com>' }, { name: 'Subject', value: 'Note de frais NF-2026-001 (100,00 €)' }] });
    const r = await sendReminderWithGmail(deps(w, g.client), claim.claim_id);
    expect(r).toEqual({ status: 'sent', nextCheck: '2026-12-09' });
    expect(g.sent[0].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    const body = JSON.parse(g.sent[0].body) as { raw: string; threadId: string };
    expect(body.threadId).toBe('t1');
    const m = await PostalMime.parse(Buffer.from(body.raw, 'base64url').toString('latin1'));
    expect(m.subject).toBe('Re: Note de frais NF-2026-001 (100,00 €)');
    expect(m.inReplyTo).toBe('<CA+abc@mail.gmail.com>');
    expect(m.references).toBe('<CA+abc@mail.gmail.com>');
    expect(m.to?.[0].address).toBe(BOSS);
    expect(claimOf(w.store.getDb(), claim.claim_id).next_check_date).toBe('2026-12-09');
    // Not for a request still in preparation.
    const draft = createClaim(w.store, [w.add({}).expense_id], w.settings, TODAY, []);
    expect((await sendReminderWithGmail(deps(w, g.client), draft.claim_id)).status).toBe('failed');
    expect(g.sent).toHaveLength(1);
  });

  it('searches Sent mail with a cleaned reference only', async () => {
    const g = fakeGmail();
    await findSentByReference(g.client, 'NF-2026-001" OR from:x', BOSS, TODAY);
    expect(g.searches).toEqual([`in:sent subject:"NF-2026-001ORfromx" to:${BOSS} after:2026/12/01`]);
    expect(await findSentByReference(g.client, '"""', BOSS, TODAY)).toBeNull();
  });
});
