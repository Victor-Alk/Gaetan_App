/**
 * Browser persistence for this first version (static hosting, no server):
 *  - the business database of each workspace as JSON in localStorage,
 *  - rolling daily backups (last 7),
 *  - uploaded files in IndexedDB, keyed by their SHA-256 hash.
 * In the Google-connected version, Sheets and Drive replace this layer behind the same interface.
 * Every read and write is wrapped so a blocked or full storage never breaks the app.
 */
import { blankRow } from '../domain/fields';
import { emptyDb, TABLES, type Db, type TableName } from '../domain/schemas';

export type WorkspaceKind = 'demo' | 'local';

export type WorkspaceMeta = {
  kind: WorkspaceKind;
  createdOn: string; // ISO date the workspace (or demo) was generated
  schemaVersion: number;
  /** Version of the demonstration data it was built from (demo workspace only). */
  demoVersion?: number;
};

export const SCHEMA_VERSION = 1;
/**
 * Bumped when the demonstration data changes (new tables or examples): a saved demo built from an
 * older version is rebuilt on the next visit. Never applies to "Mon espace", whose data is the
 * trader's own (new columns are filled in as empty by normaliseDb instead).
 */
export const DEMO_VERSION = 3;
const KEY = (ws: WorkspaceKind) => `tradedesk.v1.${ws}.db`;
const META_KEY = (ws: WorkspaceKind) => `tradedesk.v1.${ws}.meta`;
const BACKUP_KEY = (ws: WorkspaceKind, date: string) => `tradedesk.v1.${ws}.backup.${date}`;
const ACTIVE_KEY = 'tradedesk.v1.active';
const OPS_KEY = (ws: WorkspaceKind) => `tradedesk.v1.${ws}.ops`;

function safeGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): { ok: true } | { ok: false; error: string } {
  try {
    globalThis.localStorage?.setItem(key, value);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function safeRemove(key: string) {
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function getActiveWorkspace(): WorkspaceKind {
  const v = safeGet(ACTIVE_KEY);
  return v === 'local' ? 'local' : 'demo';
}

export function setActiveWorkspace(ws: WorkspaceKind) {
  safeSet(ACTIVE_KEY, ws);
}

/**
 * Fills in any table missing from an older save, and any column added since (as empty: null, []
 * or false), so the app never reads undefined and older rows still validate.
 */
export function normaliseDb(raw: Partial<Db>): Db {
  const db = emptyDb();
  for (const t of Object.keys(TABLES) as TableName[]) {
    const rows = raw[t];
    if (Array.isArray(rows)) (db as Record<string, unknown[]>)[t] = rows.map((r) => blankRow(t, r as never));
  }
  return db;
}

export function loadWorkspace(ws: WorkspaceKind): { db: Db; meta: WorkspaceMeta } | null {
  const raw = safeGet(KEY(ws));
  const meta = safeGet(META_KEY(ws));
  if (!raw || !meta) return null;
  try {
    return { db: normaliseDb(JSON.parse(raw)), meta: JSON.parse(meta) };
  } catch {
    return null;
  }
}

export function saveWorkspace(ws: WorkspaceKind, db: Db, meta: WorkspaceMeta, today: string): { ok: boolean; error?: string } {
  const res = safeSet(KEY(ws), JSON.stringify(db));
  if (!res.ok) return { ok: false, error: res.error };
  safeSet(META_KEY(ws), JSON.stringify(meta));
  // One backup per day, keep the last 7.
  if (!safeGet(BACKUP_KEY(ws, today))) {
    safeSet(BACKUP_KEY(ws, today), JSON.stringify(db));
    const backups = listBackups(ws);
    for (const old of backups.slice(7)) safeRemove(BACKUP_KEY(ws, old));
  }
  return { ok: true };
}

export function clearWorkspace(ws: WorkspaceKind) {
  safeRemove(KEY(ws));
  safeRemove(META_KEY(ws));
  safeRemove(OPS_KEY(ws));
  for (const d of listBackups(ws)) safeRemove(BACKUP_KEY(ws, d));
}

/** Backup dates, newest first. */
export function listBackups(ws: WorkspaceKind): string[] {
  const out: string[] = [];
  try {
    const ls = globalThis.localStorage;
    if (!ls) return out;
    const prefix = `tradedesk.v1.${ws}.backup.`;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k?.startsWith(prefix)) out.push(k.slice(prefix.length));
    }
  } catch {
    /* ignore */
  }
  return out.sort().reverse();
}

export function readBackup(ws: WorkspaceKind, date: string): Db | null {
  const raw = safeGet(BACKUP_KEY(ws, date));
  if (!raw) return null;
  try {
    return normaliseDb(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** The data another tab of this browser just saved for this workspace (a 'storage' event), or null. */
export function savedByOtherTab(ws: WorkspaceKind, ev: Pick<StorageEvent, 'key' | 'newValue'>): Db | null {
  if (ev.key !== KEY(ws) || !ev.newValue) return null;
  try {
    return normaliseDb(JSON.parse(ev.newValue));
  } catch {
    return null;
  }
}

/** Operational data (processing jobs, AI usage). Not business data, not synced to Sheets. */
export function loadOps<T>(ws: WorkspaceKind, fallback: T): T {
  const raw = safeGet(OPS_KEY(ws));
  if (!raw) return fallback;
  try {
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export function saveOps<T>(ws: WorkspaceKind, ops: T) {
  safeSet(OPS_KEY(ws), JSON.stringify(ops));
}

// ---------------------------------------------------------------------------
// Files (IndexedDB)
// ---------------------------------------------------------------------------

const IDB_NAME = 'tradedesk-files';
const IDB_STORE = 'files';

export type StoredFile = { hash: string; name: string; type: string; size: number; data: Blob; workspace: WorkspaceKind; addedAt: string };

function openFiles(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE, { keyPath: 'hash' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putFile(file: StoredFile): Promise<boolean> {
  const db = await openFiles();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(file);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getFile(hash: string): Promise<StoredFile | null> {
  const db = await openFiles();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(hash);
      req.onsuccess = () => resolve((req.result as StoredFile) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Whether the file is in this browser, without reading it. */
export async function hasFile(hash: string): Promise<boolean> {
  const db = await openFiles();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).count(hash);
      req.onsuccess = () => resolve(req.result > 0);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function deleteFilesOf(ws: WorkspaceKind): Promise<void> {
  const db = await openFiles();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        if ((cur.value as StoredFile).workspace === ws) cur.delete();
        cur.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Public URL of a file shipped with the site (demo documents), honouring the GitHub Pages base path. */
export function publicUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  return `${base}/${path.replace(/^\//, '')}`;
}
