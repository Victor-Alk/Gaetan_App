/**
 * The Google screens without a real Google account: which state is shown (connection phase and
 * top-bar pill), the small helpers, the store guard of the sync, and every state of Settings →
 * Connexions, the top-bar pill and the inbox e-mail import rendered to HTML in French and English.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb } from '@/lib/domain/schemas';
import { buildDemoDb } from '@/lib/demo/seed';
import { buildIndex } from '@/lib/engine/dbIndex';
import type { SheetsSyncStatus } from '@/lib/google';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';
import type { GoogleContextValue } from '@/components/google/GoogleProvider';
import { addPending, connectionPhase, displayValue, importSummaryText, pillState, readJson, relativeTime, shortClientId, syncedLabel, writeJson, type PhaseInput } from '@/components/google/state';

const TODAY = '2026-12-01';
const NOW = Date.parse('2026-12-01T10:00:00Z');
const CLIENT = '1234567890-abcdefghijklmnop.apps.googleusercontent.com';
const state: { value: unknown } = { value: null };

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/settings/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({ useWorkspace: () => state.value }));

function workspace(kind: 'local' | 'demo', lang: 'fr' | 'en', google: Partial<{ client_id: string; spreadsheet_id: string; auto_import_email: boolean }> = {}) {
  let store: TradeStore;
  if (kind === 'demo') store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  else {
    store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T08:00:00Z`) });
    const ctx = { actor: 'system' as const, source: 'test' };
    for (const row of settingsToRows(defaultSettings(TODAY))) store.setSetting(row.key, row.value, ctx);
    for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, ctx);
  }
  const ctx = { actor: 'user' as const, source: 'test' };
  store.setSetting('language', JSON.stringify(lang), ctx);
  const base = readSettings(store.getDb().settings, TODAY);
  store.setSetting('google', JSON.stringify({ ...base.google, ...google }), ctx);
  const db = store.getDb();
  return { ready: true, today: TODAY, workspace: kind, store, db, index: buildIndex(db), settings: readSettings(db.settings, TODAY), views: [], allViews: [], ops: { jobs: [], aiUsage: [], extractionCache: {}, simulateOutage: { anthropic: false, gmail: false, sheets: false, drive: false }, emailCursor: null }, setLanguage: () => {}, updateSettings: () => {}, updateOps: () => {}, switchWorkspace: () => {} };
}

const base: PhaseInput = { workspace: 'local', configured: true, status: 'disconnected', everConnected: false, userDisconnected: false, setup: { state: 'idle', needsReconnect: false }, sync: null };

describe('connection phase and top-bar pill', () => {
  it('never shows anything in the demo or without a client ID', () => {
    expect(connectionPhase({ ...base, workspace: 'demo' })).toBe('demo');
    expect(pillState({ ...base, workspace: 'demo', status: 'connected' }).kind).toBe('hidden');
    expect(connectionPhase({ ...base, configured: false })).toBe('unconfigured');
    expect(pillState({ ...base, configured: false }).kind).toBe('hidden');
  });

  it('configured but never connected is "not connected", quiet', () => {
    expect(connectionPhase(base)).toBe('disconnected');
    expect(pillState(base).kind).toBe('off');
  });

  it('a reload after a connection (token gone) asks to reconnect, unless he disconnected on purpose', () => {
    expect(connectionPhase({ ...base, everConnected: true })).toBe('expired');
    expect(pillState({ ...base, everConnected: true }).kind).toBe('reconnect');
    expect(connectionPhase({ ...base, everConnected: true, userDisconnected: true })).toBe('disconnected');
    expect(pillState({ ...base, status: 'expired' }).kind).toBe('reconnect');
  });

  it('connected: connecting, syncing, synced, error and a refused token', () => {
    expect(pillState({ ...base, status: 'connecting' }).kind).toBe('connecting');
    const c = { ...base, status: 'connected' as const };
    expect(pillState(c).kind).toBe('connected');
    expect(pillState({ ...c, setup: { state: 'working', needsReconnect: false } }).kind).toBe('syncing');
    expect(pillState({ ...c, setup: { state: 'ready', needsReconnect: false }, sync: { state: 'syncing', lastSyncedAt: null } }).kind).toBe('syncing');
    expect(pillState({ ...c, setup: { state: 'ready', needsReconnect: false }, sync: { state: 'ok', lastSyncedAt: '2026-12-01T09:58:00Z' } })).toEqual({ kind: 'synced', at: '2026-12-01T09:58:00Z' });
    expect(pillState({ ...c, setup: { state: 'ready', needsReconnect: false }, sync: { state: 'error', lastSyncedAt: null } }).kind).toBe('error');
    expect(pillState({ ...c, setup: { state: 'error', needsReconnect: false } }).kind).toBe('error');
    expect(connectionPhase({ ...c, sync: { state: 'needs-reconnect', lastSyncedAt: null } })).toBe('expired');
    expect(connectionPhase({ ...c, setup: { state: 'error', needsReconnect: true } })).toBe('expired');
  });
});

describe('helpers', () => {
  it('relative times in both languages', () => {
    expect(relativeTime('2026-12-01T09:59:40Z', NOW, 'fr')).toBe('à l’instant');
    expect(relativeTime('2026-12-01T09:58:00Z', NOW, 'fr')).toBe('il y a 2 min');
    expect(relativeTime('2026-12-01T09:58:00Z', NOW, 'en')).toBe('2 min ago');
    expect(relativeTime('2026-12-01T07:00:00Z', NOW, 'fr')).toBe('il y a 3 h');
    expect(relativeTime(null, NOW, 'fr')).toBe('jamais');
    expect(syncedLabel('2026-12-01T09:58:00Z', NOW, 'fr')).toBe('Synchronisé il y a 2 min');
    expect(syncedLabel('2026-12-01T09:58:00Z', NOW, 'en')).toBe('Synced 2 min ago');
  });

  it('import summary, values and client ID', () => {
    const s = { at: '2026-12-01T09:50:00Z', trigger: 'manual' as const, imported: 3, skipped: 5, errors: [], truncated: false, olderNotImported: false, resynced: true };
    expect(importSummaryText(s, NOW, 'fr')).toBe('Dernier import il y a 10 min : 3 nouveaux e-mails, 5 déjà dans TradeDesk.');
    expect(importSummaryText({ ...s, imported: 1, skipped: 0 }, NOW, 'fr')).toBe('Dernier import il y a 10 min : 1 nouvel e-mail.');
    expect(importSummaryText({ ...s, imported: 0, skipped: 0 }, NOW, 'en')).toBe('Last import 10 min ago: no new e-mail.');
    expect(displayValue(null, 'fr')).toBe('(vide)');
    expect(displayValue(['a', 'b'], 'en')).toBe('a, b');
    expect(displayValue(true, 'fr')).toBe('oui');
    expect(shortClientId(CLIENT)).toBe('1234567890…klmnop');
    expect(addPending(addPending([], 'DC1'), 'DC1')).toEqual(['DC1']);
  });

  it('browser records survive a broken storage', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
    expect(readJson('k', 7, broken)).toBe(7);
    expect(() => writeJson('k', { a: 1 }, broken)).not.toThrow();
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    writeJson('k', ['DC1'], kv);
    expect(readJson<string[]>('k', [], kv)).toEqual(['DC1']);
    writeJson('k', [], kv);
    expect(m.has('k')).toBe(false);
  });
});

describe('the sync never touches the demo', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('the guarded store refuses reads and writes once the active workspace is no longer local', async () => {
    const m = new Map<string, string>([['tradedesk.v1.active', 'local']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    const { guardedStore } = await import('@/components/google/GoogleProvider');
    const store = new TradeStore(emptyDb());
    const g = guardedStore(store);
    expect(g.getDb()).toBe(store.getDb());
    m.set('tradedesk.v1.active', 'demo');
    expect(() => g.getDb()).toThrow(/workspace changed/);
    expect(() => g.transaction(() => null)).toThrow(/workspace changed/);
  });
});

// ---------------------------------------------------------------------------- rendering

let GoogleStateProvider: (p: { value: GoogleContextValue; children?: ReactNode }) => ReactNode;
let GOOGLE_DEFAULT: GoogleContextValue;
let GoogleConnectionSection: () => ReactNode;
let SyncPill: () => ReactNode;
let EmailImportButton: () => ReactNode;
let EmailImportStatus: () => ReactNode;
let ConnectionsSettings: () => ReactNode;
let EmailSettings: () => ReactNode;

beforeAll(async () => {
  const gp = await import('@/components/google/GoogleProvider');
  GoogleStateProvider = gp.GoogleStateProvider as typeof GoogleStateProvider;
  GOOGLE_DEFAULT = gp.GOOGLE_DEFAULT;
  ({ GoogleConnectionSection } = await import('@/components/google/GoogleConnection'));
  ({ SyncPill } = await import('@/components/google/SyncPill'));
  const mail = await import('@/components/google/EmailImport');
  EmailImportButton = () => mail.EmailImportButton({});
  EmailImportStatus = mail.EmailImportStatus;
  ({ ConnectionsSettings } = await import('@/components/settings/ConnectionsSettings'));
  ({ EmailSettings } = await import('@/components/settings/EmailSettings'));
});

const sync = (patch: Partial<SheetsSyncStatus> = {}): SheetsSyncStatus => ({
  spreadsheetId: 'SHEET1',
  state: 'ok',
  lastSyncedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
  lastAttemptAt: null,
  error: null,
  conflicts: [],
  invalid: [],
  notes: [],
  counts: { rowsUpdated: 2, rowsAppended: 3, patched: 1, inserted: 0, failed: 0 },
  mode: 'incremental',
  baseStorage: 'local',
  scheduled: false,
  ...patch,
});

function google(phase: GoogleContextValue['phase'], patch: Partial<GoogleContextValue> = {}): GoogleContextValue {
  const connected = phase === 'connected';
  return {
    ...GOOGLE_DEFAULT,
    available: phase !== 'demo',
    configured: phase !== 'demo' && phase !== 'unconfigured',
    clientId: phase === 'unconfigured' ? '' : CLIENT,
    status: connected ? 'connected' : phase === 'connecting' ? 'connecting' : phase === 'expired' ? 'expired' : 'disconnected',
    phase,
    email: connected || phase === 'expired' ? 'gaetan@example.com' : null,
    everConnected: connected || phase === 'expired',
    tree: connected ? { rootId: 'ROOT', sections: {} as never, created: [] } : null,
    workbook: connected || phase === 'expired' ? { id: 'SHEET1', url: 'https://docs.google.com/spreadsheets/d/SHEET1/edit' } : null,
    setup: connected ? { state: 'ready', error: null, needsReconnect: false } : GOOGLE_DEFAULT.setup,
    sync: connected || phase === 'expired' ? sync(phase === 'expired' ? { state: 'needs-reconnect' } : {}) : null,
    pill: pillState({ workspace: phase === 'demo' ? 'demo' : 'local', configured: phase !== 'demo' && phase !== 'unconfigured', status: connected ? 'connected' : phase === 'connecting' ? 'connecting' : phase === 'expired' ? 'expired' : 'disconnected', everConnected: connected, userDisconnected: false, setup: { state: connected ? 'ready' : 'idle', needsReconnect: false }, sync: connected ? { state: 'ok', lastSyncedAt: new Date(Date.now() - 2 * 60_000).toISOString() } : null }),
    ...patch,
  };
}

function render(el: () => ReactNode, g: GoogleContextValue, props: Record<string, unknown> = {}): string {
  return renderToString(createElement(GoogleStateProvider, { value: g }, createElement(el as never, props)));
}

describe.each(['fr', 'en'] as const)('Google screens render in every state (%s)', (lang) => {
  const tx = (en: string, fr: string) => (lang === 'fr' ? fr : en);

  it('Settings → Connexions: demo, not configured, not connected, connecting, to renew, connected', () => {
    state.value = workspace('demo', lang);
    expect(render(GoogleConnectionSection, google('demo'))).toContain(tx('Switch to my workspace', 'Passer à mon espace'));

    state.value = workspace('local', lang);
    const unconf = render(GoogleConnectionSection, google('unconfigured'));
    expect(unconf).toContain(tx('Read the step-by-step guide', 'Lire le guide pas à pas'));
    expect(unconf).toContain('https://github.com/Victor-Alk/Gaetan_App/blob/main/docs/GOOGLE_SETUP.fr.md');
    expect(unconf).toContain(tx('TradeDesk cannot', 'TradeDesk ne peut pas'));

    state.value = workspace('local', lang, { client_id: CLIENT });
    const off = render(GoogleConnectionSection, google('disconnected', { error: { fr: 'Google a refusé la connexion.', en: 'Google refused the sign-in.' } }));
    expect(off).toContain(tx('Connect Google', 'Connecter Google'));
    expect(off).toContain(tx('Google refused the sign-in.', 'Google a refusé la connexion.'));
    expect(render(GoogleConnectionSection, google('connecting'))).toContain(tx('Finish in the Google window', 'Terminez dans la fenêtre Google'));

    const expired = render(GoogleConnectionSection, google('expired'));
    expect(expired).toContain(tx('Reconnect Google', 'Reconnecter Google'));
    expect(expired).toContain('gaetan@example.com');

    const on = render(GoogleConnectionSection, google('connected'));
    expect(on).toContain(tx('Synchronise now', 'Synchroniser maintenant'));
    expect(on).toContain('https://docs.google.com/spreadsheets/d/SHEET1/edit');
    expect(on).toContain('https://drive.google.com/drive/folders/ROOT');
    expect(on).toContain(tx('Synced 2 min ago', 'Synchronisé il y a 2 min'));
    expect(on).toContain(tx('Disconnect', 'Déconnecter'));
  });

  it('connected with conflicts, unreadable rows, a sync error and a missing permission', () => {
    state.value = workspace('local', lang, { client_id: CLIENT, spreadsheet_id: 'SHEET1' });
    const html = render(
      GoogleConnectionSection,
      google('connected', {
        missingScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
        sync: sync({
          state: 'error',
          error: { fr: 'Google Sheets est momentanément indisponible.', en: 'Google Sheets is temporarily unavailable.' },
          conflicts: [{ table: 'deals', sheet: 'Deals', id: 'DL1', field: 'selling_price_per_unit', sheetValue: 1210, localValue: 1190, baseValue: 1150, sheetVersion: 3, localVersion: 4, baseVersion: 2, reason: 'both_changed' }],
          invalid: [{ table: 'deals', sheet: 'Deals', rowNumber: 12, id: 'DL9', messages: ['currency: invalid'] }],
        }),
      }),
    );
    expect(html).toContain(tx('Kept in TradeDesk', 'Gardé dans TradeDesk'));
    expect(html).toContain(tx('Kept in the workbook', 'Gardé dans le classeur'));
    expect(html).toContain('1190');
    expect(html).toContain('1210');
    expect(html).toContain(tx('Nothing was overwritten', 'Rien n’a été écrasé'));
    expect(html).toContain(tx('Tab Deals, row 12', 'Onglet Deals, ligne 12'));
    expect(html).toContain(tx('Google Sheets is temporarily unavailable.', 'Google Sheets est momentanément indisponible.'));
    expect(html).toContain(tx('Gmail was not allowed', 'Gmail n’a pas été autorisé'));
  });

  it('the whole Connexions and E-mail tabs render with and without Google', () => {
    state.value = workspace('local', lang, { client_id: CLIENT, auto_import_email: true });
    const conn = render(ConnectionsSettings, google('connected'));
    expect(conn).toContain(tx('Other services', 'Autres services'));
    expect(conn).not.toContain('server-hosted');
    expect(conn).not.toContain('hébergée sur serveur');
    const mail = render(EmailSettings, google('connected'));
    expect(mail).toContain(tx('Import my e-mails automatically', 'Importer mes e-mails automatiquement'));
    expect(mail).not.toContain('hébergée');
    state.value = workspace('demo', lang);
    expect(render(EmailSettings, google('demo'))).toContain(tx('Available in your own workspace', 'Disponible dans votre propre espace'));
  });

  it('top-bar pill: hidden, synced, syncing, reconnect, error', () => {
    state.value = workspace('local', lang, { client_id: CLIENT });
    expect(render(SyncPill, google('demo'))).toBe('');
    expect(render(SyncPill, google('unconfigured'))).toBe('');
    expect(render(SyncPill, google('connected'))).toContain(tx('Synced 2 min ago', 'Synchronisé il y a 2 min'));
    expect(render(SyncPill, google('connected', { pill: { kind: 'syncing', at: null } }))).toContain(tx('Synchronising…', 'Synchronisation…'));
    const re = render(SyncPill, google('expired', { pill: { kind: 'reconnect', at: null } }));
    expect(re).toContain(tx('Reconnect Google', 'Reconnecter Google'));
    expect(re).toContain('<button');
    const err = render(SyncPill, google('connected', { pill: { kind: 'error', at: null } }));
    expect(err).toContain(tx('Sync error', 'Erreur de synchronisation'));
    expect(err).toContain('/settings/?tab=connections');
  });

  it('inbox: e-mail import button and status in every state', () => {
    state.value = workspace('demo', lang);
    expect(render(EmailImportButton, google('demo'))).toBe('');
    expect(render(EmailImportStatus, google('demo'))).toBe('');
    state.value = workspace('local', lang);
    expect(render(EmailImportButton, google('unconfigured'))).toBe('');
    expect(render(EmailImportStatus, google('unconfigured'))).toContain(tx('connect Google', 'connectez Google'));
    state.value = workspace('local', lang, { client_id: CLIENT, auto_import_email: true });
    expect(render(EmailImportButton, google('disconnected'))).toContain(tx('Connect Google', 'Connecter Google'));
    expect(render(EmailImportButton, google('expired'))).toContain(tx('Reconnect Google', 'Reconnecter Google'));
    expect(render(EmailImportButton, google('connected'))).toContain(tx('Import my e-mails', 'Importer mes e-mails'));
    expect(render(EmailImportButton, google('connected', { emailImport: { running: true, last: null, error: null, needsReconnect: false } }))).toContain(tx('Importing…', 'Import en cours…'));
    const last = { at: new Date(Date.now() - 12 * 60_000).toISOString(), trigger: 'manual' as const, imported: 2, skipped: 4, errors: [{ fr: 'Message illisible.', en: 'Unreadable message.' }], truncated: true, olderNotImported: true, resynced: true };
    const status = render(EmailImportStatus, google('connected', { emailImport: { running: false, last, error: null, needsReconnect: false } }));
    expect(status).toContain(tx('Last import 12 min ago', 'Dernier import il y a 12 min'));
    expect(status).toContain(tx('More e-mails are waiting', 'D’autres e-mails attendent'));
    expect(status).toContain(tx('The oldest e-mails', 'Les plus anciens e-mails'));
    expect(status).toContain(tx('Unreadable message.', 'Message illisible.'));
    expect(status).toContain(tx('Automatic import every 10 min.', 'Import automatique toutes les 10 min.'));
    expect(render(EmailImportStatus, google('connected', { emailImport: { running: false, last: null, error: null, needsReconnect: true } }))).toContain(tx('needs renewing', 'est à renouveler'));
  });
});
