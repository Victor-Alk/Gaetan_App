/**
 * Browser sync controller between the local workspace (TradeStore) and the Google Sheets
 * workbook. The rules themselves live in sheets/sync.ts (runSync, three-way merge); this file
 * adds what a browser needs around them:
 *  - the last synchronised snapshot ("base") kept in localStorage, one key per spreadsheet,
 *    compressed when large, kept in memory only when it does not fit (and then the stale stored
 *    copy is removed, because an old base could make a sheet value overwrite a newer local one);
 *  - syncNow() with a single-flight guard (two syncs never overlap; a request made during a sync
 *    runs once more right after it), and a debounced scheduleSync();
 *  - a status snapshot for React (useSyncExternalStore): idle / syncing / ok / error /
 *    needs-reconnect, last sync time, conflicts, invalid rows and row counts.
 *
 * First synchronisation (no base yet):
 *  - empty sheet → the local workspace is uploaded (header row + every record);
 *  - non-empty sheet and an empty local workspace (no business records) → the sheet is imported,
 *    and its Settings rows win over the local defaults;
 *  - both non-empty → merge; values that differ are reported as conflicts ('no_base'), never
 *    overwritten. Settings still at their default here take the workbook's value (firstMergeBase).
 *
 * Verified on 2026-12-01: Sheets API calls go through FetchSheetsTransport (values.batchGet,
 * values.batchUpdate, values.append; request shapes in sheets/transport.ts). values.batchGet lists
 * drive.file among its accepted scopes
 * (https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchGet),
 * and drive.file gives per-file access to files the app created
 * (https://developers.google.com/workspace/sheets/api/scopes). values.batchUpdate and
 * values.append were not re-read individually; the same scope list is expected.
 */
import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate';
import { DEFAULT_COMMODITIES } from '../domain/catalog';
import { emptyDb, TABLES, type Db, type TableName } from '../domain/schemas';
import { derivedDealColumns } from '../export/derived';
import { defaultSettings, readSettings, settingsToRows } from '../settings';
import { FetchSheetsTransport, SheetsHttpError, type RetryOptions, type SheetsTransport } from '../sheets/transport';
import { runSync, storeSink, type InvalidRow, type LocalSink, type SyncConflict, type SyncNote, type SyncReport } from '../sheets/sync';
import { normaliseDb } from '../store/persistence';
import type { TradeStore } from '../store/store';
import { describeGoogleError, isNeedsReconnect, NeedsReconnect, type Bilingual, type TokenGetter } from './http';

export type SheetsSyncState = 'idle' | 'syncing' | 'ok' | 'error' | 'needs-reconnect';
export type SheetsSyncMode = 'upload' | 'import' | 'merge' | 'incremental';
export type BaseStorage = 'local' | 'memory' | 'none';

export type SheetsSyncStatus = {
  spreadsheetId: string;
  state: SheetsSyncState;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  error: Bilingual | null;
  conflicts: SyncConflict[];
  invalid: InvalidRow[];
  notes: SyncNote[];
  counts: { rowsUpdated: number; rowsAppended: number; patched: number; inserted: number; failed: number };
  mode: SheetsSyncMode | null;
  /** Where the base snapshot is kept: 'memory' means the next page load starts a first sync again. */
  baseStorage: BaseStorage;
  /** A sync is waiting for the debounce timer. */
  scheduled: boolean;
};

export type SheetsSyncOutcome = { ok: true; report: SyncReport; mode: SheetsSyncMode } | { ok: false; error: unknown; needsReconnect: boolean };

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type SheetsSyncOptions = {
  store: TradeStore;
  spreadsheetId: string;
  /** Needed unless transportFactory is given (GoogleAuth.getAccessToken). */
  getAccessToken?: TokenGetter;
  fetchImpl?: typeof fetch;
  /** Defaults to FetchSheetsTransport; tests pass an InMemoryTransport. */
  transportFactory?: (spreadsheetId: string) => SheetsTransport;
  /** ISO date of today (YYYY-MM-DD), used for derived deal columns. */
  today: () => string;
  now?: () => Date;
  /** Defaults to globalThis.localStorage; null disables persistence of the base. */
  storage?: KeyValueStorage | null;
  debounceMs?: number;
  retry?: RetryOptions;
  tables?: TableName[];
  /** Largest stored base, in characters (default 2,000,000 ≈ 4 MB of UTF-16). */
  maxBaseChars?: number;
  /** Source written in the Activity Log for sheet edits. */
  source?: string;
  /** Called on HTTP 401 (e.g. GoogleAuth.markUnauthorized). */
  onUnauthorized?: () => void;
  /**
   * Runs a synchronisation when no other tab is doing one (store/tabLock.ts inTurn): two tabs share
   * the same data, and both would add a new row to the workbook.
   */
  inTurn?: <T>(fn: () => Promise<T>) => Promise<T>;
};

export const BASE_KEY_PREFIX = 'tradedesk.v1.sheets.base.';
export const baseKey = (spreadsheetId: string) => `${BASE_KEY_PREFIX}${spreadsheetId}`;

const COMPRESS_ABOVE_CHARS = 100_000;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** "j:" + JSON for small bases, "z:" + base64(zlib(JSON)) for large ones. */
export function encodeBase(db: Db): string {
  const json = JSON.stringify(db);
  if (json.length <= COMPRESS_ABOVE_CHARS) return `j:${json}`;
  return `z:${toBase64(zlibSync(strToU8(json), { level: 6 }))}`;
}

export function decodeBase(raw: string | null): Db | null {
  if (!raw) return null;
  try {
    if (raw.startsWith('j:')) return normaliseDb(JSON.parse(raw.slice(2)));
    if (raw.startsWith('z:')) return normaliseDb(JSON.parse(strFromU8(unzlibSync(fromBase64(raw.slice(2))))));
  } catch {
    /* unreadable: treated as no base (first sync again; differences become conflicts) */
  }
  return null;
}

const DEFAULT_COMMODITY_IDS = new Set(DEFAULT_COMMODITIES.map((c) => c.commodity_id));

/** No business records: Settings, the Activity Log and the commodities every new workspace has do not count. */
export function isBusinessEmpty(db: Db): boolean {
  return (Object.keys(TABLES) as TableName[])
    .filter((t) => t !== 'settings' && t !== 'activityLog')
    .every((t) => (t === 'commodities' ? db.commodities.every((c) => DEFAULT_COMMODITY_IDS.has(c.commodity_id)) : (db[t] as unknown[]).length === 0));
}

/**
 * What a device that already has records compares with at its first synchronisation: nothing for the
 * records (a difference is a question), the default values for the settings. A setting he never
 * touched on this device takes the workbook's value (his manager, the device that sends…); one
 * changed on both sides is still a question. The Google setting describes this very workbook.
 */
export function firstMergeBase(local: Db, today: string): Db {
  const google = local.settings.find((r) => r.key === 'google');
  return { ...emptyDb(), settings: settingsToRows(defaultSettings(today)).map((r) => (r.key === 'google' && google ? google : r)) };
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const EMPTY_COUNTS = { rowsUpdated: 0, rowsAppended: 0, patched: 0, inserted: 0, failed: 0 };

export class SheetsSyncController {
  private readonly storage: KeyValueStorage | null;
  private memoryBase: Db | null = null;
  private memoryBaseLoaded = false;
  private inflight: Promise<SheetsSyncOutcome> | null = null;
  private queued: Promise<SheetsSyncOutcome> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private applying = false;
  private listeners = new Set<() => void>();
  private status: SheetsSyncStatus;
  private disposed = false;

  constructor(private readonly opts: SheetsSyncOptions) {
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.status = {
      spreadsheetId: opts.spreadsheetId,
      state: 'idle',
      lastSyncedAt: null,
      lastAttemptAt: null,
      error: null,
      conflicts: [],
      invalid: [],
      notes: [],
      counts: EMPTY_COUNTS,
      mode: null,
      baseStorage: 'none',
      scheduled: false,
    };
  }

  // -- React

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): SheetsSyncStatus => this.status;

  private set(patch: Partial<SheetsSyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  // -- base snapshot

  /** The last synchronised state, from memory or localStorage. */
  loadBase(): Db | null {
    if (this.memoryBaseLoaded) return this.memoryBase;
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(baseKey(this.opts.spreadsheetId)) ?? null;
    } catch {
      raw = null;
    }
    this.memoryBase = decodeBase(raw);
    this.memoryBaseLoaded = true;
    if (this.memoryBase) this.set({ baseStorage: 'local' });
    return this.memoryBase;
  }

  private saveBase(db: Db): BaseStorage {
    this.memoryBase = db;
    this.memoryBaseLoaded = true;
    const key = baseKey(this.opts.spreadsheetId);
    if (!this.storage) return 'memory';
    const max = this.opts.maxBaseChars ?? 2_000_000;
    let encoded: string | null = null;
    try {
      encoded = encodeBase(db);
    } catch {
      encoded = null;
    }
    if (encoded && encoded.length <= max) {
      try {
        this.storage.setItem(key, encoded);
        return 'local';
      } catch {
        /* quota exceeded or storage blocked: fall through */
      }
    }
    // Never leave an older base behind: it could make a stale sheet value win later.
    try {
      this.storage.removeItem(key);
    } catch {
      /* ignore */
    }
    return 'memory';
  }

  /** Forgets the base (memory and storage): the next sync is a first sync again. */
  resetBase(): void {
    this.memoryBase = null;
    this.memoryBaseLoaded = true;
    try {
      this.storage?.removeItem(baseKey(this.opts.spreadsheetId));
    } catch {
      /* ignore */
    }
    this.set({ baseStorage: 'none', mode: null });
  }

  // -- running

  private transport(): SheetsTransport {
    if (this.opts.transportFactory) return this.opts.transportFactory(this.opts.spreadsheetId);
    const get = this.opts.getAccessToken;
    if (!get) throw new NeedsReconnect('no_token');
    return new FetchSheetsTransport(this.opts.spreadsheetId, get, this.opts.fetchImpl);
  }

  private sink(): LocalSink {
    const inner = storeSink(this.opts.store, this.opts.source ?? 'Google Sheets');
    return {
      getDb: () => inner.getDb(),
      apply: (plan) => {
        // Store changes made here come from the sheet: they must not schedule another sync.
        this.applying = true;
        try {
          return inner.apply(plan);
        } finally {
          this.applying = false;
        }
      },
    };
  }

  private nowIso(): string {
    return (this.opts.now?.() ?? new Date()).toISOString();
  }

  private run(): Promise<SheetsSyncOutcome> {
    const { inTurn } = this.opts;
    if (!inTurn) return this.runNow();
    return inTurn(() => (this.disposed ? Promise.resolve<SheetsSyncOutcome>({ ok: false, error: new Error('Sync controller disposed'), needsReconnect: false }) : this.runNow()));
  }

  private async runNow(): Promise<SheetsSyncOutcome> {
    const startedAt = this.nowIso();
    this.set({ state: 'syncing', lastAttemptAt: startedAt, error: null });
    try {
      const storedBase = this.loadBase();
      const local = this.opts.store.getDb();
      const firstImport = !storedBase && isBusinessEmpty(local);
      // An empty workspace has nothing to defend: using it as the base lets the sheet's values
      // (Settings included) win, instead of being reported as conflicts with local defaults.
      const today = this.opts.today();
      const base = storedBase ?? (firstImport ? local : firstMergeBase(local, today));
      const report = await runSync({
        transport: this.transport(),
        sink: this.sink(),
        base,
        now: startedAt,
        tables: this.opts.tables,
        retry: this.opts.retry,
        derived: (db) => ({ deals: derivedDealColumns(db, today, readSettings(db.settings, today)) }),
      });
      const changedLocally = report.applied.inserted + report.applied.patched > 0;
      let mode: SheetsSyncMode;
      if (storedBase) mode = 'incremental';
      else if (firstImport) mode = changedLocally ? 'import' : 'upload';
      else mode = changedLocally || report.conflicts.length ? 'merge' : 'upload';
      if (!storedBase) report.notes = report.notes.filter((n) => n.kind !== 'row_restored');
      const baseStorage = this.saveBase(report.base);
      this.set({
        state: 'ok',
        lastSyncedAt: this.nowIso(),
        error: null,
        conflicts: report.conflicts,
        invalid: report.invalid,
        notes: report.notes,
        counts: { rowsUpdated: report.rowsUpdated, rowsAppended: report.rowsAppended, patched: report.applied.patched, inserted: report.applied.inserted, failed: report.applied.failed.length },
        mode,
        baseStorage,
      });
      return { ok: true, report, mode };
    } catch (e) {
      const needsReconnect = isNeedsReconnect(e) || (e instanceof SheetsHttpError && e.status === 401);
      if (e instanceof SheetsHttpError && e.status === 401) this.opts.onUnauthorized?.();
      this.set({ state: needsReconnect ? 'needs-reconnect' : 'error', error: needsReconnect ? (isNeedsReconnect(e) ? e.messages : new NeedsReconnect('unauthorized').messages) : describeGoogleError(e) });
      return { ok: false, error: e, needsReconnect };
    }
  }

  private start(): Promise<SheetsSyncOutcome> {
    const p = this.run().finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    return p;
  }

  /**
   * Synchronises now. Never runs two syncs at once: during a sync, callers get a promise for one
   * more sync that starts right after it (several calls share that same follow-up).
   * Never rejects: the outcome says what happened, and the status is updated.
   */
  syncNow(): Promise<SheetsSyncOutcome> {
    if (this.disposed) return Promise.resolve({ ok: false, error: new Error('Sync controller disposed'), needsReconnect: false });
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.set({ scheduled: false });
    }
    if (!this.inflight) return this.start();
    if (!this.queued) {
      const q: Promise<SheetsSyncOutcome> = this.inflight.then(() => {
        this.queued = null;
        return this.start();
      });
      this.queued = q;
    }
    return this.queued;
  }

  /** Debounced sync (e.g. after local edits). The last call wins. */
  scheduleSync(delayMs = this.opts.debounceMs ?? 5_000): void {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.set({ scheduled: false });
      void this.syncNow();
    }, delayMs);
    if (!this.status.scheduled) this.set({ scheduled: true });
  }

  /** Schedules a sync after every local change, except the changes the sync itself applies. */
  watchStore(): () => void {
    return this.opts.store.subscribe(() => {
      if (!this.applying) this.scheduleSync();
    });
  }

  isSyncing(): boolean {
    return this.inflight !== null;
  }

  /** Resolves once no sync is running or queued. */
  async whenIdle(): Promise<void> {
    while (this.inflight || this.queued) await (this.queued ?? this.inflight);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }
}

export function createSheetsSync(opts: SheetsSyncOptions): SheetsSyncController {
  return new SheetsSyncController(opts);
}
