import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, TABLES, type TableName } from '@/lib/domain/schemas';
import { baseKey, createSheetsSync, decodeBase, encodeBase, isBusinessEmpty, NeedsReconnect, type KeyValueStorage, type SheetsSyncOptions } from '@/lib/google';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { InMemoryTransport } from '@/lib/sheets/transport';
import { TradeStore, type NewRow } from '@/lib/store/store';

const TODAY = '2026-12-01';
const NOW = `${TODAY}T10:00:00.000Z`;
const quiet = { sleep: async () => {}, random: () => 0.5 };
const SS = 'spreadsheet-1';

function memoryStorage(opts: { failWrites?: boolean } = {}) {
  const data = new Map<string, string>();
  const removed: string[] = [];
  const storage: KeyValueStorage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (opts.failWrites) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => {
      removed.push(k);
      data.delete(k);
    },
  };
  return { storage, data, removed };
}

function controller(store: TradeStore, transport: InMemoryTransport, extra: Partial<SheetsSyncOptions> = {}) {
  return createSheetsSync({
    store,
    spreadsheetId: SS,
    transportFactory: () => transport,
    today: () => TODAY,
    now: () => new Date(NOW),
    retry: quiet,
    storage: memoryStorage().storage,
    ...extra,
  });
}

const demoStore = () => new TradeStore(buildDemoDb(TODAY), { now: () => new Date(NOW) });
const fullReads = (t: InMemoryTransport) => t.calls.filter((c) => c.op === 'read' && c.sheet?.startsWith('Deals,Contracts')).length;

afterEach(() => {
  vi.useRealTimers();
});

describe('Sheets sync controller', () => {
  it('uploads the workspace to an empty sheet, keeps the base, then applies a sheet edit', async () => {
    const store = demoStore();
    const transport = new InMemoryTransport();
    const { storage, data } = memoryStorage();
    const sync = controller(store, transport, { storage });
    const states: string[] = [];
    sync.subscribe(() => states.push(sync.getSnapshot().state));

    const first = await sync.syncNow();
    expect(first.ok).toBe(true);
    expect(sync.getSnapshot()).toMatchObject({ state: 'ok', mode: 'upload', baseStorage: 'local', lastSyncedAt: NOW, conflicts: [], invalid: [] });
    expect(states[0]).toBe('syncing');
    expect(transport.sheets.Deals.length - 1).toBe(store.getDb().deals.length);
    expect(sync.getSnapshot().counts.rowsAppended).toBeGreaterThan(0);
    const stored = data.get(baseKey(SS));
    expect(stored).toBeTruthy();
    expect(decodeBase(stored!)?.deals.length).toBe(store.getDb().deals.length);
    // The estimated gross profit (a derived column) is written.
    const deal = store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0031')!;
    expect(transport.getCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit')).toBe(41100);

    transport.setCell('Deals', 'deal_id', deal.deal_id, 'notes', 'Typed in Google Sheets');
    // A new controller (page reload) finds the stored base: incremental, no conflict.
    const reloaded = controller(store, transport, { storage });
    const second = await reloaded.syncNow();
    expect(second.ok).toBe(true);
    expect(reloaded.getSnapshot()).toMatchObject({ state: 'ok', mode: 'incremental', conflicts: [] });
    expect(reloaded.getSnapshot().counts.patched).toBe(1);
    expect(store.getDb().deals.find((d) => d.deal_id === deal.deal_id)!.notes).toBe('Typed in Google Sheets');
  });

  it('imports a non-empty sheet into an empty workspace, Settings included', async () => {
    const source = demoStore();
    const transport = new InMemoryTransport();
    await controller(source, transport).syncNow();
    // In the sheet, the language was changed to English.
    transport.setCell('Settings', 'key', 'language', 'value', JSON.stringify('en'));

    const fresh = new TradeStore({ ...emptyDb(), settings: settingsToRows(defaultSettings(TODAY)) }, { now: () => new Date(NOW) });
    expect(isBusinessEmpty(fresh.getDb())).toBe(true);
    expect(readSettings(fresh.getDb().settings, TODAY).language).toBe('fr');
    const sync = controller(fresh, transport);
    const out = await sync.syncNow();
    expect(out.ok).toBe(true);
    const snap = sync.getSnapshot();
    expect(snap.mode).toBe('import');
    expect(snap.conflicts).toEqual([]);
    expect(snap.invalid).toEqual([]);
    expect(snap.notes.filter((n) => n.kind === 'row_restored')).toEqual([]);
    const db = fresh.getDb();
    for (const t of Object.keys(TABLES) as TableName[]) {
      if (t === 'activityLog') continue; // append-only: never imported
      expect(db[t].length, t).toBe(source.getDb()[t].length);
    }
    expect(readSettings(db.settings, TODAY).language).toBe('en');
  });

  it('a second device takes the settings of the first, whether or not he already used it', async () => {
    const settingOf = (s: TradeStore) => readSettings(s.getDb().settings, TODAY);
    const newWorkspace = () => new TradeStore({ ...emptyDb(), commodities: buildDemoDb(TODAY).commodities, settings: settingsToRows(defaultSettings(TODAY)) }, { now: () => new Date(NOW) });
    const set = (s: TradeStore, patch: Partial<ReturnType<typeof settingOf>>) => {
      for (const r of settingsToRows({ ...settingOf(s), ...patch })) s.setSetting(r.key, r.value, { actor: 'user', source: 'test' });
    };
    const restored = (c: ReturnType<typeof controller>) => c.getSnapshot().notes.filter((n) => n.kind === 'row_restored');
    const google = { ...defaultSettings(TODAY).google, client_id: 'x.apps.googleusercontent.com', spreadsheet_id: SS };
    const laptop = newWorkspace();
    const e = defaultSettings(TODAY).expenses;
    set(laptop, { manager_name: 'Marc', expenses: { ...e, manager_email: 'marc@example.com', sender_device: 'laptop' }, google: { ...google, spreadsheet_url: 'https://docs.google.com/a' } });
    const transport = new InMemoryTransport();
    const laptopSync = controller(laptop, transport);
    expect((await laptopSync.syncNow()).ok).toBe(true);

    // Just opened: only the commodities every new workspace has.
    const phone = newWorkspace();
    set(phone, { google: { ...google, spreadsheet_url: 'https://drive.google.com/b' } });
    expect(isBusinessEmpty(phone.getDb())).toBe(true);
    const sync = controller(phone, transport);
    await sync.syncNow();
    expect(sync.getSnapshot()).toMatchObject({ mode: 'import', conflicts: [] });
    expect(restored(sync)).toEqual([]);
    expect(settingOf(phone)).toMatchObject({ manager_name: 'Marc', expenses: { sender_device: 'laptop' }, google: { spreadsheet_url: 'https://docs.google.com/a' } });

    // Already used: an expense added before connecting, and his name changed on both sides.
    const used = newWorkspace();
    set(laptop, { user_name: 'Gaétan' });
    await laptopSync.syncNow();
    set(used, { user_name: 'G.', google: { ...google, spreadsheet_url: 'https://drive.google.com/b' } });
    used.insert('expenses', blankRow('expenses', { expense_date: TODAY, vendor: 'Taxi', amount: 10, currency: 'EUR', status: 'to_claim' }) as unknown as NewRow<'expenses'>, { actor: 'user', source: 'test' });
    expect(isBusinessEmpty(used.getDb())).toBe(false);
    const merge = controller(used, transport);
    await merge.syncNow();
    expect(merge.getSnapshot().conflicts.map((c) => [c.id, c.reason])).toEqual([['user_name', 'both_changed']]);
    expect(restored(merge)).toEqual([]);
    expect(settingOf(used)).toMatchObject({ user_name: 'G.', manager_name: 'Marc', expenses: { manager_email: 'marc@example.com', sender_device: 'laptop' } });
    expect(transport.sheets.Expenses).toHaveLength(2);
  });

  it('never runs two syncs at once: calls during a sync share one follow-up sync', async () => {
    const store = demoStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let pending = 0;
    let maxPending = 0;
    class SlowTransport extends InMemoryTransport {
      async readSheets(names: string[]) {
        pending++;
        maxPending = Math.max(maxPending, pending);
        await gate;
        pending--;
        return super.readSheets(names);
      }
    }
    const transport = new SlowTransport();
    const sync = controller(store, transport);
    const a = sync.syncNow();
    const b = sync.syncNow();
    const c = sync.syncNow();
    expect(b).toBe(c);
    expect(sync.isSyncing()).toBe(true);
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.ok && rb.ok).toBe(true);
    expect(maxPending).toBe(1);
    expect(fullReads(transport)).toBe(2);
    expect(rb.ok && rb.mode).toBe('incremental');
    await sync.whenIdle();
    expect(sync.isSyncing()).toBe(false);
  });

  it('two open tabs add a new row to the workbook once', async () => {
    // Both tabs hold the same data (they share it as it is saved) and synchronise at the same moment.
    const rows = async (inTurn?: SheetsSyncOptions['inTurn']) => {
      const transport = new InMemoryTransport();
      const { storage } = memoryStorage();
      const a = demoStore();
      await controller(a, transport, { storage }).syncNow();
      const b = new TradeStore(a.getDb(), { now: () => new Date(NOW) });
      const tabs = [a, b].map((s) => controller(s, transport, { storage, inTurn }));
      a.update('companies', a.getDb().companies[0].company_id, { city: 'Korhogo' }, { actor: 'user', source: 'test' });
      const added = a.insert('companies', { ...a.getDb().companies[0], company_id: 'CO-NEW', company_name: 'Nouvelle (Demo)' }, { actor: 'user', source: 'test' });
      b.replaceDb(a.getDb());
      await Promise.all(tabs.map((t) => t.syncNow()));
      return transport.sheets.Companies.filter((r) => r.includes(added.company_id)).length;
    };
    expect(await rows()).toBe(2); // what would happen without taking turns
    let last: Promise<unknown> = Promise.resolve();
    const inTurn: SheetsSyncOptions['inTurn'] = (fn) => {
      const next = last.then(fn);
      last = next.catch(() => undefined);
      return next;
    };
    expect(await rows(inTurn)).toBe(1);
  });

  it('debounces scheduled syncs, and ignores the store changes it applies itself', async () => {
    vi.useFakeTimers();
    const store = demoStore();
    const transport = new InMemoryTransport();
    const sync = controller(store, transport, { debounceMs: 1_000 });
    const unwatch = sync.watchStore();
    sync.scheduleSync();
    sync.scheduleSync();
    sync.scheduleSync();
    expect(sync.getSnapshot().scheduled).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    await sync.whenIdle();
    expect(fullReads(transport)).toBe(1);
    expect(sync.getSnapshot().scheduled).toBe(false);

    // A sheet edit applied by the sync does not schedule another sync.
    const b = store.getDb().bookings[0];
    transport.setCell('Bookings', 'booking_id', b.booking_id, 'notes', 'From the sheet');
    await sync.syncNow();
    expect(sync.getSnapshot().counts.patched).toBe(1);
    expect(sync.getSnapshot().scheduled).toBe(false);

    // A local edit does.
    store.update('bookings', b.booking_id, { notes: 'Local edit' }, { actor: 'user', source: 'test' });
    expect(sync.getSnapshot().scheduled).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    await sync.whenIdle();
    expect(transport.getCell('Bookings', 'booking_id', b.booking_id, 'notes')).toBe('Local edit');
    unwatch();
    sync.dispose();
  });

  it('reports needs-reconnect when the token is missing or Google answers 401', async () => {
    const store = demoStore();
    const s1 = createSheetsSync({ store, spreadsheetId: SS, getAccessToken: async () => Promise.reject(new NeedsReconnect('expired')), today: () => TODAY, retry: quiet, storage: null });
    const o1 = await s1.syncNow();
    expect(o1).toMatchObject({ ok: false, needsReconnect: true });
    expect(s1.getSnapshot().state).toBe('needs-reconnect');
    expect(s1.getSnapshot().error?.fr).toMatch(/Reconnecter Google/);

    const onUnauthorized = vi.fn();
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), { status: 401 })) as typeof fetch;
    const s2 = createSheetsSync({ store, spreadsheetId: SS, getAccessToken: async () => 'token', fetchImpl, today: () => TODAY, retry: quiet, storage: null, onUnauthorized });
    expect(await s2.syncNow()).toMatchObject({ ok: false, needsReconnect: true });
    expect(s2.getSnapshot().state).toBe('needs-reconnect');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    const t3 = new InMemoryTransport();
    t3.failNext(403);
    const s3 = controller(store, t3);
    expect(await s3.syncNow()).toMatchObject({ ok: false, needsReconnect: false });
    expect(s3.getSnapshot().state).toBe('error');
    expect(s3.getSnapshot().error?.en).toMatch(/refused/);
  });

  it('keeps the base in memory when storage is full or the base too large, and removes a stale copy', async () => {
    const store = demoStore();
    const full = memoryStorage({ failWrites: true });
    const s1 = controller(store, new InMemoryTransport(), { storage: full.storage });
    await s1.syncNow();
    expect(s1.getSnapshot().baseStorage).toBe('memory');
    expect(full.removed).toContain(baseKey(SS));
    expect((await s1.syncNow()).ok && s1.getSnapshot().mode).toBe('incremental');

    const small = memoryStorage();
    small.data.set(baseKey(SS), 'j:{"deals":[]}'); // stale
    const s2 = controller(store, new InMemoryTransport(), { storage: small.storage, maxBaseChars: 10 });
    s2.resetBase();
    await s2.syncNow();
    expect(s2.getSnapshot().baseStorage).toBe('memory');
    expect(small.data.has(baseKey(SS))).toBe(false);
  });

  it('compresses a large base and reads it back', () => {
    const db = buildDemoDb(TODAY);
    const big = { ...db, activityLog: Array.from({ length: 400 }, (_, i) => ({ ...db.activityLog[0], log_id: `LG-${i}`, notes: 'x'.repeat(300) })) };
    const enc = encodeBase(big);
    expect(enc.startsWith('z:')).toBe(true);
    expect(enc.length).toBeLessThan(JSON.stringify(big).length / 3);
    expect(decodeBase(enc)).toEqual(big);
    expect(decodeBase('z:not-base64!')).toBeNull();
    expect(decodeBase('garbage')).toBeNull();
  });
});
