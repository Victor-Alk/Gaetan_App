/**
 * Pure helpers behind the Google screens (no React): which state to show, relative times, and
 * the small per-browser records kept in localStorage (last e-mail import, an explicit
 * disconnection, documents waiting to be filed in Drive). Tested in tests/unit/google-ui.test.ts.
 *
 * The localStorage records are conveniences of this browser, never business data: the workspace
 * and the Google workbook stay the source of truth. Every access is wrapped in try/catch.
 */
import type { Bilingual, GoogleAuthStatus, SheetsSyncState } from '@/lib/google';

export type Lang = 'en' | 'fr';

// ---------------------------------------------------------------------------- setup and phases

export type SetupState = {
  /** Folder tree, workbook and header check after a connection. */
  state: 'idle' | 'working' | 'ready' | 'error';
  error: Bilingual | null;
  needsReconnect: boolean;
};

export const IDLE_SETUP: SetupState = { state: 'idle', error: null, needsReconnect: false };

/** Only the permission to send (gmail.send) is missing: reading Gmail and Drive still work. */
export const onlySendMissing = (missing: readonly string[]): boolean => missing.length > 0 && missing.every((s) => s.endsWith('/gmail.send'));

/** What the Connexions block shows. */
export type ConnectionPhase = 'demo' | 'unconfigured' | 'disconnected' | 'connecting' | 'expired' | 'connected';

export type PhaseInput = {
  workspace: string;
  configured: boolean;
  status: GoogleAuthStatus;
  /** A workbook or a Drive folder was created before: he has connected at least once. */
  everConnected: boolean;
  /** He clicked "Déconnecter" in this browser. */
  userDisconnected: boolean;
  setup: Pick<SetupState, 'state' | 'needsReconnect'>;
  sync: { state: SheetsSyncState; lastSyncedAt: string | null } | null;
};

/**
 * Google tokens live about an hour and only in memory: after a reload, or an hour later, the
 * connection must be renewed with one click. That is "expired", not "disconnected", as long as
 * he has connected before and did not disconnect on purpose.
 */
export function connectionPhase(i: PhaseInput): ConnectionPhase {
  if (i.workspace !== 'local') return 'demo';
  if (!i.configured) return 'unconfigured';
  if (i.status === 'connecting') return 'connecting';
  if (i.status === 'connected') return i.sync?.state === 'needs-reconnect' || i.setup.needsReconnect ? 'expired' : 'connected';
  if (i.status === 'expired') return 'expired';
  if (i.everConnected && !i.userDisconnected) return 'expired';
  return 'disconnected';
}

export type PillKind = 'hidden' | 'off' | 'connecting' | 'reconnect' | 'error' | 'syncing' | 'synced' | 'connected';

/** The quiet status in the top bar. Hidden in the demo and when Google is not configured. */
export function pillState(i: PhaseInput): { kind: PillKind; at: string | null } {
  const phase = connectionPhase(i);
  if (phase === 'demo' || phase === 'unconfigured') return { kind: 'hidden', at: null };
  if (phase === 'connecting') return { kind: 'connecting', at: null };
  if (phase === 'expired') return { kind: 'reconnect', at: i.sync?.lastSyncedAt ?? null };
  if (phase === 'disconnected') return { kind: 'off', at: null };
  if (i.setup.state === 'error' || i.sync?.state === 'error') return { kind: 'error', at: i.sync?.lastSyncedAt ?? null };
  if (i.setup.state === 'working' || i.sync?.state === 'syncing') return { kind: 'syncing', at: i.sync?.lastSyncedAt ?? null };
  if (i.sync?.lastSyncedAt) return { kind: 'synced', at: i.sync.lastSyncedAt };
  return { kind: 'connected', at: null };
}

// ---------------------------------------------------------------------------- time

/** "à l'instant", "il y a 2 min", "il y a 3 h", then the date and time. */
export function relativeTime(iso: string | null | undefined, nowMs: number, lang: Lang): string {
  if (!iso) return lang === 'fr' ? 'jamais' : 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 45) return lang === 'fr' ? 'à l’instant' : 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return lang === 'fr' ? `il y a ${Math.max(1, m)} min` : `${Math.max(1, m)} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return lang === 'fr' ? `il y a ${h} h` : `${h} h ago`;
  const d = new Date(t);
  const date = d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  return lang === 'fr' ? `le ${date} à ${time}` : `on ${date} at ${time}`;
}

/** "Synchronisé il y a 2 min" / "Synced 2 min ago". */
export function syncedLabel(iso: string, nowMs: number, lang: Lang): string {
  const r = relativeTime(iso, nowMs, lang);
  return lang === 'fr' ? `Synchronisé ${r}` : `Synced ${r}`;
}

// ---------------------------------------------------------------------------- values

/** A cell value from a sync conflict, as a person reads it. */
export function displayValue(v: unknown, lang: Lang): string {
  if (v === null || v === undefined || v === '') return lang === 'fr' ? '(vide)' : '(empty)';
  if (Array.isArray(v)) return v.length ? v.map((x) => displayValue(x, lang)).join(', ') : lang === 'fr' ? '(vide)' : '(empty)';
  if (typeof v === 'boolean') return v ? (lang === 'fr' ? 'oui' : 'yes') : lang === 'fr' ? 'non' : 'no';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** A client ID is long: keep the start and the end of its own part (the Google suffix is implied). */
export function shortClientId(id: string): string {
  const s = id.trim();
  const suffix = '.apps.googleusercontent.com';
  const head = s.endsWith(suffix) ? s.slice(0, -suffix.length) : s;
  return head.length > 18 ? `${head.slice(0, 10)}…${head.slice(-6)}` : head;
}

// ---------------------------------------------------------------------------- e-mail import

export type EmailImportSummary = {
  at: string;
  trigger: 'manual' | 'auto';
  imported: number;
  skipped: number;
  errors: Bilingual[];
  truncated: boolean;
  olderNotImported: boolean;
  resynced: boolean;
};

export type EmailImportState = {
  running: boolean;
  last: EmailImportSummary | null;
  error: Bilingual | null;
  needsReconnect: boolean;
};

/** One sentence about the last import. */
export function importSummaryText(s: EmailImportSummary, nowMs: number, lang: Lang): string {
  const when = relativeTime(s.at, nowMs, lang);
  const fr = lang === 'fr';
  const parts: string[] = [];
  if (s.imported) parts.push(fr ? `${s.imported} ${s.imported > 1 ? 'nouveaux e-mails' : 'nouvel e-mail'}` : `${s.imported} new e-mail${s.imported > 1 ? 's' : ''}`);
  if (s.skipped) parts.push(fr ? `${s.skipped} déjà dans TradeDesk` : `${s.skipped} already in TradeDesk`);
  if (s.errors.length) parts.push(fr ? `${s.errors.length} en erreur` : `${s.errors.length} failed`);
  const what = parts.length ? parts.join(', ') : fr ? 'aucun nouvel e-mail' : 'no new e-mail';
  return fr ? `Dernier import ${when} : ${what}.` : `Last import ${when}: ${what}.`;
}

// ---------------------------------------------------------------------------- browser records

export const lastImportKey = (ws: string) => `tradedesk.v1.${ws}.gmail.lastImport`;
export const disconnectedKey = (ws: string) => `tradedesk.v1.${ws}.google.disconnected`;
export const pendingFilingKey = (ws: string) => `tradedesk.v1.${ws}.drive.pendingFiling`;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(): KV | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readJson<T>(key: string, fallback: T, kv: KV | null = storage()): T {
  try {
    const raw = kv?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown, kv: KV | null = storage()): void {
  try {
    if (value === null || value === undefined || (Array.isArray(value) && !value.length)) kv?.removeItem(key);
    else kv?.setItem(key, JSON.stringify(value));
  } catch {
    /* a convenience only */
  }
}

/** Ids waiting to be filed, without duplicates, oldest first. */
export function addPending(list: string[], id: string): string[] {
  return list.includes(id) ? list : [...list, id];
}
