/**
 * Receipts copied to his Drive and fetched back on another device (lib/receipts.ts), against a
 * simulated Drive: a photo added on the phone reaches the laptop through the workbook and Drive, and
 * is attached to the request the laptop sends. Fictional data only.
 */
import PostalMime from 'postal-mime';
import { describe, expect, it } from 'vitest';
import { versionToUpdate } from '@/components/expenses/ExpenseDialog';
import { createClaim } from '@/lib/actions/expenses';
import { sendClaimWithGmail } from '@/lib/actions/sendClaim';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Db, type Expense } from '@/lib/domain/schemas';
import { autoSendPlan, type ReceiptHold } from '@/lib/engine/expenseSending';
import { ensureFolderTree, googleFetch, NeedsReconnect, type DriveTarget, type GoogleClient } from '@/lib/google';
import { copyReceiptsToDrive, loadReceipt, receiptFileName, RECEIPTS_FOLDER, uniqueReceiptName, withoutDriveCopy, type FileStore } from '@/lib/receipts';
import { DEFAULT_EXPENSE_SETTINGS, defaultSettings } from '@/lib/settings';
import { InMemoryTransport, runSync, storeSink } from '@/lib/sheets/sync';
import type { StoredFile } from '@/lib/store/persistence';
import { TradeStore, type NewRow } from '@/lib/store/store';
import { setup, sha256Hex, type FakeGoogle } from './fakeGoogle';

const TODAY = '2026-12-02';
const ctx = { actor: 'user' as const, source: 'test' };
const JPEG = (text: string) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(text)]);
const PDF = (text: string) => new TextEncoder().encode(`%PDF-1.4 ${text}`);

/** One device: its data, its files and a clock the test moves. */
function device() {
  let clock = `${TODAY}T09:00:00.000Z`;
  const store = new TradeStore(emptyDb(), { now: () => new Date(clock) });
  const kept = new Map<string, StoredFile>();
  const files: FileStore = { get: async (h) => kept.get(h) ?? null, put: async (f) => (kept.set(f.hash, f), true) };
  const addFile = (bytes: Uint8Array, name: string, type: string) => {
    const hash = sha256Hex(bytes);
    kept.set(hash, { hash, name, type, size: bytes.length, data: new Blob([bytes.slice()], { type }), workspace: 'local', addedAt: clock });
    return hash;
  };
  const add = (x: Partial<Expense> = {}) => store.insert('expenses', blankRow('expenses', { expense_date: TODAY, vendor: 'Hôtel Démo', amount: 100, currency: 'EUR', status: 'to_claim', ...x }) as unknown as NewRow<'expenses'>, ctx);
  const photo = (text: string, x: Partial<Expense> = {}) => add({ receipt_id: addFile(JPEG(text), 'IMG_0001.jpg', 'image/jpeg'), receipt_filename: 'IMG_0001.jpg', ...x });
  const row = (id: string) => store.get('expenses', id)!;
  return { store, files, kept, addFile, add, photo, row, at: (iso: string) => void (clock = iso), now: () => clock };
}

/** The workbook in his Drive: each device synchronises with it. */
function workbook() {
  const transport = new InMemoryTransport();
  const bases = new Map<TradeStore, Db>();
  return async (d: ReturnType<typeof device>) => {
    const r = await runSync({ transport, sink: storeSink(d.store), base: bases.get(d.store) ?? null, now: d.now(), retry: { sleep: async () => {} } });
    bases.set(d.store, r.base);
    return r;
  };
}

async function drive(): Promise<{ g: FakeGoogle; client: GoogleClient; target: DriveTarget }> {
  const { g, client } = setup();
  return { g, client, target: { client, tree: await ensureFolderTree(client) } };
}
const uploads = (g: FakeGoogle) => g.calls.filter((c) => c.url.pathname.startsWith('/upload/'));

describe('copying receipts to Drive', () => {
  it('copies each receipt of this browser once, in its own folder, and notes it without touching the expense', async () => {
    const { g, target } = await drive();
    const d = device();
    const a = d.photo('taxi', { vendor: 'Taxi/Cocody', expense_date: '2026-11-18' });
    d.add({ vendor: 'Sans reçu' });
    const other = d.add({ receipt_id: 'f'.repeat(64), receipt_filename: 'sur-le-telephone.jpg' });
    const gone = d.photo('archivé');
    d.store.archive('expenses', gone.expense_id, ctx);
    d.at(`${TODAY}T09:08:00.000Z`);

    expect(await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files })).toEqual({ copied: 1, error: null, reconnect: false });
    const copy = g.files.get(d.row(a.expense_id).receipt_drive_id!)!;
    expect(copy.name).toBe('2026-11-18 Taxi Cocody.jpg');
    expect(copy.mimeType).toBe('image/jpeg');
    expect(copy.parents).toEqual([target.tree.sections[RECEIPTS_FOLDER]]);
    expect(g.files.get(copy.parents[0])!.name).toBe('07 - Expense Receipts');
    expect(Buffer.from(copy.content!)).toEqual(Buffer.from(JPEG('taxi')));
    expect(g.calls.some((c) => c.url.pathname.includes('permission'))).toBe(false);
    // Not a change of the expense: same date of change, so the automatic request is not put back.
    expect(d.row(a.expense_id)).toMatchObject({ updated_at: a.updated_at, record_version: a.record_version + 1 });
    expect(withoutDriveCopy(d.store.getDb().expenses).map((x) => x.expense_id)).toEqual([other.expense_id]);

    expect((await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files })).copied).toBe(0);
    expect(uploads(g)).toHaveLength(1);
  });

  it('reuses a file already in Drive, and never notes the copy of a receipt he replaced meanwhile', async () => {
    const { g, target } = await drive();
    const d = device();
    const a = d.photo('même photo');
    const b = d.photo('même photo', { vendor: 'Doublon' });
    await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files });
    expect(d.row(a.expense_id).receipt_drive_id).toBe(d.row(b.expense_id).receipt_drive_id);
    expect(uploads(g)).toHaveLength(1);

    const c = d.photo('ancien reçu');
    const better = d.addFile(PDF('bon reçu'), 'bon.pdf', 'application/pdf');
    const files: FileStore = {
      ...d.files,
      get: async (h) => {
        const f = await d.files.get(h);
        if (h === c.receipt_id) d.store.update('expenses', c.expense_id, { receipt_id: better, receipt_drive_id: null }, ctx);
        return f;
      },
    };
    await copyReceiptsToDrive({ store: d.store, drive: target, files });
    expect(d.row(c.expense_id)).toMatchObject({ receipt_id: better, receipt_drive_id: null });
    await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files });
    expect(g.files.get(d.row(c.expense_id).receipt_drive_id!)!.mimeType).toBe('application/pdf');
  });

  it('says why a copy failed, keeps it for later, and stops when he leaves his workspace', async () => {
    const { g, target } = await drive();
    const d = device();
    const a = d.photo('un');
    const b = d.photo('deux');
    g.uploadError = { status: 403, reason: 'storageQuotaExceeded' };
    const full = await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files });
    expect(full).toMatchObject({ copied: 0, reconnect: false });
    expect(full.error!.fr).toContain('Google Drive est plein');
    expect(uploads(g)).toHaveLength(1); // no use trying the next one
    g.uploadError = { status: 400, reason: 'badRequest' };
    await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files });
    expect(uploads(g)).toHaveLength(3); // a refusal of one file does not block the others
    g.uploadError = null;

    const expired = googleFetch(async () => { throw new NeedsReconnect('expired'); }, { fetchImpl: g.fetch, retry: { retries: 0 } });
    expect(await copyReceiptsToDrive({ store: d.store, drive: { ...target, client: expired }, files: d.files })).toMatchObject({ copied: 0, reconnect: true });
    expect((await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files, proceed: () => false })).copied).toBe(0);
    expect([a, b].map((x) => d.row(x.expense_id).receipt_drive_id)).toEqual([null, null]);
    expect((await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files })).copied).toBe(2);
  });
});

describe('a copy whose Drive id never reached the workbook', () => {
  it('is found by its mark, for the receipts the next request needs', async () => {
    const { g, client, target } = await drive();
    const phone = device();
    const x = phone.photo('téléphone fermé trop tôt');
    const old = phone.photo('déjà demandé', { status: 'claimed' });
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });

    // The laptop has the rows, not the Drive ids.
    const laptop = device();
    for (const r of [x, old]) laptop.add({ ...r });
    expect(await copyReceiptsToDrive({ store: laptop.store, drive: target, files: laptop.files })).toEqual({ copied: 1, error: null, reconnect: false });
    expect(laptop.row(x.expense_id)).toMatchObject({ receipt_drive_id: phone.row(x.expense_id).receipt_drive_id, updated_at: x.updated_at });
    expect(laptop.row(old.expense_id).receipt_drive_id).toBeNull(); // not needed now: no search for it
    expect(uploads(g)).toHaveLength(2);
    // Opened by hand, it is found all the same; with an outdated id too.
    expect((await loadReceipt(laptop.row(old.expense_id), client, { files: laptop.files }))!.type).toBe('image/jpeg');
    const other = device();
    expect(await loadReceipt({ ...x, receipt_drive_id: phone.row(old.expense_id).receipt_drive_id }, client, { files: other.files })).toMatchObject({ name: 'IMG_0001.jpg' });
    expect([...other.kept.values()].map((f) => f.size)).toEqual([JPEG('téléphone fermé trop tôt').length]);
  });

  it('a search that fails is not a problem to show, an expired connection is', async () => {
    const { target } = await drive();
    const laptop = device();
    laptop.add({ receipt_id: 'a'.repeat(64) });
    const client = (status: number) => googleFetch(async () => 't', { fetchImpl: (async () => new Response('{}', { status })) as typeof fetch, retry: { retries: 0 } });
    expect(await copyReceiptsToDrive({ store: laptop.store, drive: { ...target, client: client(503) }, files: laptop.files })).toEqual({ copied: 0, error: null, reconnect: false });
    const expired = googleFetch(async () => { throw new NeedsReconnect('expired'); }, { retry: { retries: 0 } });
    expect((await copyReceiptsToDrive({ store: laptop.store, drive: { ...target, client: expired }, files: laptop.files })).reconnect).toBe(true);
  });

  it('the simulated outage keeps the receipts here and says so', async () => {
    const { g, target } = await drive();
    const d = device();
    const calls = g.calls.length;
    expect(await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files, simulateOutage: true })).toMatchObject({ copied: 0, error: null });
    d.photo('reçu');
    expect((await copyReceiptsToDrive({ store: d.store, drive: target, files: d.files, simulateOutage: true })).error!.fr).toContain('Panne Google Drive simulée');
    expect(g.calls.length).toBe(calls);
  });
});

describe('fetching a receipt', () => {
  it('reads this browser first, then Drive, and keeps what it fetched', async () => {
    const { g, client, target } = await drive();
    const phone = device();
    const x = phone.photo('photo du téléphone');
    expect(await loadReceipt(x, client, { files: phone.files })).toMatchObject({ name: 'IMG_0001.jpg', type: 'image/jpeg' });
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    const row = phone.row(x.expense_id);

    const laptop = device();
    expect(await loadReceipt(row, null, { files: laptop.files })).toBeNull(); // Google not connected
    const before = g.calls.length;
    const got = await loadReceipt(row, client, { files: laptop.files });
    expect(got).toMatchObject({ name: 'IMG_0001.jpg', type: 'image/jpeg' });
    expect(Buffer.from(got!.bytes)).toEqual(Buffer.from(JPEG('photo du téléphone')));
    expect(g.calls.length).toBe(before + 1);
    await loadReceipt(row, client, { files: laptop.files });
    expect(g.calls.length).toBe(before + 1); // kept here
    expect(await loadReceipt({ ...row, receipt_id: null }, client, { files: laptop.files })).toBeNull();
  });

  it('never takes a file changed in Drive for the receipt, and tells “deleted” from “not answering”', async () => {
    const { g, client, target } = await drive();
    const phone = device();
    const x = phone.photo('original');
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    const row = phone.row(x.expense_id);
    const laptop = device();
    g.files.get(row.receipt_drive_id!)!.content = JPEG('autre chose');
    expect(await loadReceipt(row, client, { files: laptop.files })).toBeNull();
    expect(laptop.kept.size).toBe(0);
    g.files.delete(row.receipt_drive_id!);
    expect(await loadReceipt(row, client, { files: laptop.files })).toBeNull();
    const down = googleFetch(async () => 't', { fetchImpl: (async () => new Response('{}', { status: 503 })) as typeof fetch, retry: { retries: 0 } });
    await expect(loadReceipt(row, down, { files: laptop.files })).rejects.toThrow(/503/);
  });

  it('names files after the expense, each once', () => {
    const x = { expense_date: '2026-11-18', vendor: null, description: 'Péage: A1' };
    const used = new Set<string>();
    expect([1, 2, 3].map(() => uniqueReceiptName(x, { name: 'scan.PDF', type: 'application/pdf' }, used))).toEqual(['2026-11-18 Péage A1.PDF', '2026-11-18 Péage A1 (2).PDF', '2026-11-18 Péage A1 (3).PDF']);
    expect(receiptFileName({ expense_date: null, vendor: null, description: null }, { name: 'justificatif', type: 'image/png' })).toBe('justificatif.png');
  });
});

describe('from the phone to the laptop', () => {
  it('the laptop holds the expense until the photo is in Drive, then sends it attached', async () => {
    const { client, target } = await drive();
    const phone = device();
    const laptop = device();
    const sync = workbook();
    const settings = { ...defaultSettings(TODAY), manager_name: 'Marc', expenses: { ...DEFAULT_EXPENSE_SETTINGS, manager_email: 'marc@example.com' } };

    // The row arrives first: the photo is still on the phone.
    const x = phone.photo('reçu du taxi', { vendor: 'Taxi' });
    await sync(phone);
    expect((await sync(laptop)).conflicts).toEqual([]);
    expect(laptop.row(x.expense_id)).toMatchObject({ receipt_id: x.receipt_id, receipt_drive_id: null });
    const later = `${TODAY}T10:00:00.000Z`;
    const elsewhere = new Map<string, ReceiptHold>([[x.expense_id, 'receipt_elsewhere']]);
    expect(autoSendPlan(laptop.store.getDb(), settings.expenses, later, TODAY, elsewhere)).toMatchObject({ ready: [], due: false, held: [{ reason: 'receipt_elsewhere' }] });
    expect(autoSendPlan(laptop.store.getDb(), settings.expenses, later, TODAY).due).toBe(true);

    // Copied by the phone, it reaches the laptop and goes into the e-mail.
    phone.at(`${TODAY}T09:08:00.000Z`);
    laptop.at(`${TODAY}T09:09:00.000Z`);
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    await sync(phone);
    await sync(laptop);
    expect(laptop.row(x.expense_id).receipt_drive_id).toBe(phone.row(x.expense_id).receipt_drive_id);
    // The note about the copy does not restart the delay on the laptop either.
    expect(laptop.row(x.expense_id).updated_at).toBe(x.updated_at);
    const claim = createClaim(laptop.store, [x.expense_id], settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const sent: string[] = [];
    const gmail = googleFetch(async () => 't', {
      retry: { retries: 0 },
      fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
        if (!String(url).includes('/messages/send')) return Response.json({ messages: [] });
        sent.push(String(init?.body));
        return Response.json({ id: 'm1', threadId: 't1' });
      }) as typeof fetch,
    });
    const r = await sendClaimWithGmail({ store: laptop.store, client: gmail, settings, today: TODAY, now: () => later, loadReceipt: (e) => loadReceipt(e, client, { files: laptop.files }) }, claim.claim_id, 'auto');
    expect(r).toMatchObject({ status: 'sent', receipts: 1, notAttached: 0 });
    const m = await PostalMime.parse(sent[0]);
    expect(m.attachments.map((a) => a.filename)).toEqual(['NF-2026-001.xlsx', '2026-12-02 Taxi.jpg']);
    expect(Buffer.from(m.attachments[1].content as ArrayBuffer)).toEqual(Buffer.from(JPEG('reçu du taxi')));

    // Drive not answering at that moment: the request waits, it does not leave without its receipt.
    const y = phone.photo('hôtel');
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    await sync(laptop); // the claim
    await sync(phone);
    await sync(laptop);
    const second = createClaim(laptop.store, [y.expense_id], settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const down = googleFetch(async () => 't', { fetchImpl: (async () => new Response('{}', { status: 503 })) as typeof fetch, retry: { retries: 0 } });
    expect(await sendClaimWithGmail({ store: laptop.store, client: gmail, settings, today: TODAY, now: () => later, loadReceipt: (e) => loadReceipt(e, down, { files: laptop.files }) }, second.claim_id, 'auto')).toMatchObject({ status: 'failed', reconnect: false });
    expect(sent).toHaveLength(1);
  });

  it('a receipt replaced on the phone replaces it on the laptop, with no conflict to settle', async () => {
    const { target } = await drive();
    const phone = device();
    const laptop = device();
    const sync = workbook();
    const x = phone.photo('flou');
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    await sync(phone);
    await sync(laptop);
    expect(laptop.row(x.expense_id).receipt_drive_id).not.toBeNull();

    phone.store.update('expenses', x.expense_id, { receipt_id: phone.addFile(JPEG('net'), 'net.jpg', 'image/jpeg'), receipt_drive_id: null, receipt_filename: 'net.jpg' }, ctx);
    await sync(phone);
    const report = await sync(laptop);
    expect(report.conflicts).toEqual([]);
    expect(laptop.row(x.expense_id)).toMatchObject({ receipt_id: sha256Hex(JPEG('net')), receipt_drive_id: null });

    // A cell emptied by hand, the receipt unchanged, is still a question for him.
    await copyReceiptsToDrive({ store: phone.store, drive: target, files: phone.files });
    await sync(phone);
    await sync(laptop);
    phone.store.update('expenses', x.expense_id, { receipt_drive_id: null }, ctx);
    await sync(phone);
    expect((await sync(laptop)).conflicts).toMatchObject([{ field: 'receipt_drive_id', reason: 'cleared_in_sheet' }]);
  });
});

describe('an expense open in the form while its receipt is copied', () => {
  it('his change is still accepted, unless the expense itself changed', () => {
    const d = device();
    const opened = d.photo('reçu');
    d.store.update('expenses', opened.expense_id, { receipt_drive_id: 'd1' }, { actor: 'system', source: 'google:drive', keepUpdatedAt: true });
    expect(versionToUpdate(d.row(opened.expense_id), opened)).toBe(opened.record_version + 1);
    d.store.update('expenses', opened.expense_id, { amount: 12 }, ctx);
    expect(versionToUpdate(d.row(opened.expense_id), opened)).toBe(opened.record_version);
    expect(versionToUpdate(undefined, opened)).toBe(opened.record_version);
  });
});
