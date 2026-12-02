'use client';
/**
 * The Google connection of the trader's own workspace, for every screen: the GIS sign-in for the
 * client ID saved in Settings, the TradeDesk folder tree and workbook once connected, the Sheets
 * sync (only in the 'local' workspace, never the demo), the Gmail import and the Drive filing of
 * approved documents. Mounted in layout.tsx inside WorkspaceProvider and ToastProvider.
 *
 * Safety:
 *  - Nothing runs in the demo workspace. The sync controller watches the store only while the
 *    active workspace is 'local'; it is disposed when the workspace, the workbook or the client
 *    ID changes, and its store is guarded so that a sync still running when he switches to the
 *    demo cannot read or write the demo data.
 *  - Tokens stay inside GoogleAuth (memory only). Nothing here stores them.
 *  - connect() is called straight from the click (GIS needs the user gesture); the GIS script is
 *    preloaded as soon as a client ID is configured so the popup opens synchronously.
 */
import { ExternalLink } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useToast } from '@/components/ui/overlay';
import {
  createSheetsSync,
  describeGoogleError,
  DriveFilingError,
  ensureFolderTree,
  ensureHeaders,
  ensureWorkbook,
  fileApprovedDocument,
  getGoogleAuth,
  GoogleApiError,
  importGmailMessages,
  isNeedsReconnect,
  isValidClientId,
  recordDriveFiling,
  SCOPES,
  type Bilingual,
  type DriveTarget,
  type DriveTree,
  type GoogleAuth,
  type GoogleAuthSnapshot,
  type GoogleAuthStatus,
  type GoogleClient,
  type HeaderCheck,
  type SheetsSyncController,
  type SheetsSyncStatus,
} from '@/lib/google';
import { loadOriginal, usePipeline } from '@/lib/pipeline/usePipeline';
import { getActiveWorkspace } from '@/lib/store/persistence';
import type { TradeStore } from '@/lib/store/store';
import { inTurn } from '@/lib/store/tabLock';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import {
  addPending,
  connectionPhase,
  disconnectedKey,
  IDLE_SETUP,
  lastImportKey,
  pendingFilingKey,
  pillState,
  readJson,
  writeJson,
  type ConnectionPhase,
  type EmailImportState,
  type EmailImportSummary,
  type PillKind,
  type SetupState,
} from './state';

export type GoogleContextValue = {
  /** Google is used only in the trader's own workspace, never in the demo. */
  available: boolean;
  /** A valid OAuth client ID is saved in Settings. */
  configured: boolean;
  clientId: string;
  status: GoogleAuthStatus;
  phase: ConnectionPhase;
  email: string | null;
  missingScopes: readonly string[];
  /** Has connected before (a workbook or folder exists). */
  everConnected: boolean;
  /** Call straight from a click handler (GIS needs the user gesture). Resolves false on failure. */
  connect: (opts?: { consent?: boolean }) => Promise<boolean>;
  /** Loads the GIS script ahead of a click (also done as soon as a client ID is configured). */
  preload: () => void;
  reconnect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
  client: GoogleClient | null;
  tree: DriveTree | null;
  /** For usePipeline({ drive }): set while connected and the folder tree is ready. */
  drive: DriveTarget | null;
  workbook: { id: string; url: string | null } | null;
  headerCheck: HeaderCheck | null;
  setup: SetupState;
  retrySetup: () => void;
  sync: SheetsSyncStatus | null;
  syncNow: () => Promise<void>;
  pill: { kind: PillKind; at: string | null };
  /** The most relevant error to show (sign-in, setup or sync). */
  error: Bilingual | null;
  emailImport: EmailImportState;
  importEmails: () => Promise<void>;
  /** Files an approved document in Drive now, or when Google is next connected. Never throws. */
  fileDocument: (documentId: string) => void;
  pendingFilings: number;
  /** Gmail sending was allowed (scope gmail.send) in the current connection. */
  canSendMail: boolean;
  /** Gmail client without automatic retries, for sending (a send is never repeated blindly). */
  sendClient: GoogleClient | null;
  /** The send permission is asked at the next connection (automatic sending is on). */
  wantsSendPermission: boolean;
};

const DISCONNECTED_SNAPSHOT: GoogleAuthSnapshot = { status: 'disconnected', email: null, grantedScopes: [], missingScopes: [], expiresAt: null, error: null };
const noopSubscribe = () => () => {};
const disconnectedSnapshot = () => DISCONNECTED_SNAPSHOT;
/** The workbook is read again this often while Google is connected… */
const READ_EVERY_MS = 3 * 60_000;
/** …and when he comes back to the tab after this long. */
const BACK_AFTER_MS = 60_000;
const EMPTY_IMPORT: EmailImportState = { running: false, last: null, error: null, needsReconnect: false };

export const GOOGLE_DEFAULT: GoogleContextValue = {
  available: false,
  configured: false,
  clientId: '',
  status: 'disconnected',
  phase: 'demo',
  email: null,
  missingScopes: [],
  everConnected: false,
  connect: async () => false,
  preload: () => {},
  reconnect: async () => false,
  disconnect: async () => {},
  client: null,
  tree: null,
  drive: null,
  workbook: null,
  headerCheck: null,
  setup: IDLE_SETUP,
  retrySetup: () => {},
  sync: null,
  syncNow: async () => {},
  pill: { kind: 'hidden', at: null },
  error: null,
  emailImport: EMPTY_IMPORT,
  importEmails: async () => {},
  fileDocument: () => {},
  pendingFilings: 0,
  canSendMail: false,
  sendClient: null,
  wantsSendPermission: false,
};

const GoogleCtx = createContext<GoogleContextValue | null>(null);

/** The Google connection. Outside the provider (tests, isolated renders) it reads as "not available". */
export function useGoogle(): GoogleContextValue {
  return useContext(GoogleCtx) ?? GOOGLE_DEFAULT;
}

/** Lets tests and previews render Google screens in any state. */
export function GoogleStateProvider({ value, children }: { value: GoogleContextValue; children: ReactNode }) {
  return <GoogleCtx.Provider value={value}>{children}</GoogleCtx.Provider>;
}

/**
 * The store as seen by the sync: refuses to be read or written once the active workspace is no
 * longer 'local' (setActiveWorkspace runs before the demo replaces the data).
 */
export function guardedStore(store: TradeStore): TradeStore {
  return new Proxy(store, {
    get(target, prop) {
      if (getActiveWorkspace() !== 'local') throw new Error('The workspace changed: synchronisation stopped.');
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

/** A workbook TradeDesk can no longer reach (deleted, or created with another client ID). */
function isUnreachable(e: unknown): boolean {
  return e instanceof GoogleApiError && (e.status === 404 || (e.status === 403 && (e.reason === 'appNotAuthorizedToFile' || e.reason === 'insufficientFilePermissions')));
}

export function GoogleProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const { workspace, settings, store, today, updateSettings, updateOps } = ws;
  const toast = useToast();
  const lang = settings.language;
  const tr = useCallback((m: Bilingual) => m[lang], [lang]);
  const t = useCallback((en: string, fr: string) => (lang === 'fr' ? fr : en), [lang]);

  const local = workspace === 'local';
  const clientId = (settings.google.client_id ?? '').trim();
  const configured = isValidClientId(clientId);
  const auth: GoogleAuth | null = useMemo(() => (local && configured ? getGoogleAuth(clientId) : null), [local, configured, clientId]);
  const snap = useSyncExternalStore(auth?.subscribe ?? noopSubscribe, auth?.getSnapshot ?? disconnectedSnapshot, auth?.getServerSnapshot ?? disconnectedSnapshot);
  const connected = snap.status === 'connected';
  const client = useMemo(() => auth?.client() ?? null, [auth]);
  const sendClient = useMemo(() => auth?.client({ retry: { retries: 0 } }) ?? null, [auth]);

  // Gmail sending (gmail.send) is asked only while Frais → automatic sending is on.
  const wantSend = local && settings.expenses.sending === 'auto';
  useEffect(() => {
    auth?.setExtraScopes(wantSend ? [SCOPES.gmailSend] : []);
  }, [auth, wantSend]);
  const canSendMail = connected && snap.grantedScopes.includes(SCOPES.gmailSend);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const todayRef = useRef(today);
  todayRef.current = today;
  const opsRef = useRef(ws.ops);
  opsRef.current = ws.ops;
  // updateSettings / updateOps are new functions on every render: read them through refs.
  const updateSettingsRef = useRef(updateSettings);
  updateSettingsRef.current = updateSettings;
  const updateOpsRef = useRef(updateOps);
  updateOpsRef.current = updateOps;

  // -- explicit disconnection (per browser)
  const [userDisconnected, setUserDisconnected] = useState(false);
  useEffect(() => setUserDisconnected(readJson<boolean>(disconnectedKey(workspace), false)), [workspace]);
  const markDisconnected = (v: boolean) => {
    setUserDisconnected(v);
    writeJson(disconnectedKey(workspace), v || null);
  };

  // -- preload the GIS script so a click opens the popup at once
  useEffect(() => {
    auth?.preload().catch(() => {
      /* the error shows on connect */
    });
  }, [auth]);

  // -- folder tree, workbook and headers, once connected
  const [tree, setTree] = useState<DriveTree | null>(null);
  const [headerCheck, setHeaderCheck] = useState<HeaderCheck | null>(null);
  const [setup, setSetup] = useState<SetupState>(IDLE_SETUP);
  const [setupNonce, setSetupNonce] = useState(0);
  useEffect(() => {
    // A new account or client ID: start again.
    setTree(null);
    setHeaderCheck(null);
    setSetup(IDLE_SETUP);
  }, [auth]);

  useEffect(() => {
    if (!auth || !client || !connected) return;
    if (tree && setup.state === 'ready') return;
    let cancelled = false;
    setSetup({ state: 'working', error: null, needsReconnect: false });
    (async () => {
      try {
        const nextTree = await ensureFolderTree(client);
        if (cancelled) return;
        const g = settingsRef.current.google;
        let wb: { id: string | null; url: string | null } = { id: g.spreadsheet_id, url: g.spreadsheet_url };
        let check: HeaderCheck | null = null;
        if (wb.id) {
          try {
            check = await ensureHeaders(client, wb.id, { addMissingSheets: true });
          } catch (e) {
            if (!isUnreachable(e)) throw e;
            wb = { id: null, url: null };
          }
        }
        if (!wb.id) {
          const found = await ensureWorkbook(client, nextTree);
          wb = { id: found.spreadsheetId, url: found.url };
          check = await ensureHeaders(client, found.spreadsheetId, { addMissingSheets: true });
        }
        if (cancelled || getActiveWorkspace() !== 'local') return;
        const now = settingsRef.current.google;
        if (now.root_folder_id !== nextTree.rootId || now.spreadsheet_id !== wb.id || now.spreadsheet_url !== wb.url) {
          updateSettingsRef.current({ google: { ...now, root_folder_id: nextTree.rootId, spreadsheet_id: wb.id, spreadsheet_url: wb.url } });
        }
        setTree(nextTree);
        setHeaderCheck(check);
        setSetup({ state: 'ready', error: null, needsReconnect: false });
      } catch (e) {
        if (!cancelled) setSetup({ state: 'error', error: describeGoogleError(e), needsReconnect: isNeedsReconnect(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
    // tree/setup are read to skip work already done; re-running on their change is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, client, connected, setupNonce]);

  // -- Sheets sync: only in the local workspace, with a known workbook
  const spreadsheetId = local ? settings.google.spreadsheet_id : null;
  const [ctrl, setCtrl] = useState<SheetsSyncController | null>(null);
  useEffect(() => {
    if (!local || !auth || !spreadsheetId || userDisconnected) {
      setCtrl(null);
      return;
    }
    const c = createSheetsSync({
      store: guardedStore(store),
      spreadsheetId,
      getAccessToken: () => auth.getAccessToken(),
      onUnauthorized: () => auth.markUnauthorized(),
      today: () => todayRef.current,
      inTurn: (fn) => inTurn('tradedesk-sheets-sync', fn),
    });
    const unwatch = c.watchStore();
    setCtrl(c);
    return () => {
      unwatch();
      c.dispose();
    };
  }, [local, auth, spreadsheetId, userDisconnected, store]);
  const sync = useSyncExternalStore(ctrl?.subscribe ?? noopSubscribe, ctrl ? ctrl.getSnapshot : () => null, () => null);
  const ready = connected && setup.state === 'ready' && !!tree;
  useEffect(() => {
    if (ctrl && ready) void ctrl.syncNow();
  }, [ctrl, ready]);
  // What his other devices changed: read every few minutes, and when he comes back to this tab.
  useEffect(() => {
    if (!ctrl || !ready) return;
    const read = () => {
      if (!ctrl.isSyncing()) void ctrl.syncNow();
    };
    const onVisible = () => {
      const at = ctrl.getSnapshot().lastAttemptAt;
      if (document.visibilityState === 'visible' && (!at || Date.now() - Date.parse(at) > BACK_AFTER_MS)) read();
    };
    const id = setInterval(read, READ_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ctrl, ready]);

  // -- pipeline with Drive (e-mail import and filing)
  const drive = useMemo<DriveTarget | null>(() => (ready && client && tree ? { client, tree } : null), [ready, client, tree]);
  const pipeline = usePipeline({ drive });

  // -- Gmail import
  const [emailImport, setEmailImport] = useState<EmailImportState>(EMPTY_IMPORT);
  useEffect(() => setEmailImport({ ...EMPTY_IMPORT, last: readJson<EmailImportSummary | null>(lastImportKey(workspace), null) }), [workspace]);
  const importing = useRef<Promise<void> | null>(null);
  const runImport = useCallback(
    (trigger: 'manual' | 'auto'): Promise<void> => {
      if (importing.current) return importing.current;
      if (!local || !client || !connected) return Promise.resolve();
      setEmailImport((s) => ({ ...s, running: true, error: null, needsReconnect: false }));
      const p = (async () => {
        try {
          if (opsRef.current.simulateOutage.gmail) throw Object.assign(new Error('Simulated outage'), { messages: { fr: 'Panne Gmail simulée (Paramètres, Connexions, Test de fiabilité). Rien n’a été perdu.', en: 'Simulated Gmail outage (Settings, Connections, Reliability test). Nothing was lost.' } });
          const res = await importGmailMessages({
            client,
            settings: settingsRef.current,
            cursor: opsRef.current.emailCursor,
            today: todayRef.current,
            getDb: () => store.getDb(),
            process: (input) => pipeline.processInput(input),
          });
          if (getActiveWorkspace() !== 'local') return;
          updateOpsRef.current((o) => ({ ...o, emailCursor: res.newCursor }));
          const last: EmailImportSummary = {
            at: new Date().toISOString(),
            trigger,
            imported: res.imported,
            skipped: res.skipped,
            errors: res.errors.map((e) => e.message),
            truncated: res.truncated,
            olderNotImported: res.olderNotImported,
            resynced: res.resynced,
          };
          writeJson(lastImportKey('local'), last);
          setEmailImport({ running: false, last, error: null, needsReconnect: false });
          if (trigger === 'manual' || res.imported) {
            const msg = res.imported
              ? t(`${res.imported} e-mail(s) imported: check them in “To check”.`, `${res.imported} e-mail(s) importé(s) : vérifiez-les dans « À vérifier ».`)
              : t('No new trade e-mail.', 'Aucun nouvel e-mail commercial.');
            toast(msg, res.errors.length ? 'wait' : 'ok');
          }
        } catch (e) {
          const needsReconnect = isNeedsReconnect(e);
          setEmailImport((s) => ({ ...s, running: false, error: describeGoogleError(e), needsReconnect }));
          if (trigger === 'manual') toast(tr(describeGoogleError(e)), needsReconnect ? 'wait' : 'alert');
        } finally {
          importing.current = null;
        }
      })();
      importing.current = p;
      return p;
    },
    [local, client, connected, store, pipeline, toast, t, tr],
  );
  const runImportRef = useRef(runImport);
  runImportRef.current = runImport;
  const autoImport = local && settings.google.auto_import_email;
  const interval = Math.max(5, Math.floor(settings.email.sync_interval_minutes || 10));
  useEffect(() => {
    if (!autoImport || !ready) return;
    const first = setTimeout(() => void runImportRef.current('auto'), 5_000);
    const id = setInterval(() => void runImportRef.current('auto'), interval * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [autoImport, ready, interval]);

  // -- Drive filing of approved documents (now, or at the next connection)
  const [pending, setPending] = useState<string[]>([]);
  useEffect(() => setPending(local ? readJson<string[]>(pendingFilingKey('local'), []) : []), [local]);
  const savePending = useCallback((next: string[]) => {
    setPending(next);
    writeJson(pendingFilingKey('local'), next);
  }, []);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const fileNow = useCallback(
    async (documentId: string) => {
      if (!drive) throw new Error('Google Drive is not ready');
      const db = store.getDb();
      const doc = db.documents.find((d) => d.document_id === documentId);
      if (!doc) return null;
      const deal = doc.deal_id ? db.deals.find((d) => d.deal_id === doc.deal_id) : null;
      const filed = await fileApprovedDocument(drive.client, drive.tree, doc, deal?.deal_reference ?? null, { loadOriginal: () => loadOriginal(doc) });
      if (getActiveWorkspace() !== 'local') return null;
      recordDriveFiling(store, filed);
      return filed;
    },
    [drive, store],
  );

  const fileDocument = useCallback(
    (documentId: string) => {
      if (!local || !configured) return;
      if (!drive) {
        savePending(addPending(pendingRef.current, documentId));
        toast(t('Saved. It will be filed in Google Drive at the next connection.', 'Enregistré. Il sera classé dans Google Drive à la prochaine connexion.'), 'wait');
        return;
      }
      void fileNow(documentId)
        .then((filed) => {
          if (!filed) return;
          toast(
            <span>
              {t('Filed in Google Drive.', 'Classé dans Google Drive.')}{' '}
              <a href={filed.fileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
                {t('Open', 'Ouvrir')}
                <ExternalLink size={12} />
              </a>
            </span>,
            'ok',
          );
        })
        .catch((e) => {
          const temporary = !(e instanceof DriveFilingError);
          if (temporary) savePending(addPending(pendingRef.current, documentId));
          toast(`${t('Saved, but not filed in Google Drive: ', 'Enregistré, mais pas classé dans Google Drive : ')}${tr(describeGoogleError(e))}`, 'wait');
        });
    },
    [local, configured, drive, fileNow, savePending, toast, t, tr],
  );

  // Documents approved while Google was not connected are filed once it is.
  const draining = useRef(false);
  useEffect(() => {
    if (!drive || draining.current || !pendingRef.current.length) return;
    draining.current = true;
    void (async () => {
      let done = 0;
      let left = [...pendingRef.current];
      for (const id of [...left]) {
        try {
          await fileNow(id);
          left = left.filter((x) => x !== id);
          done++;
        } catch (e) {
          if (e instanceof DriveFilingError) left = left.filter((x) => x !== id);
          if (isNeedsReconnect(e)) break;
        }
      }
      savePending(left);
      draining.current = false;
      if (done) toast(t(`${done} approved document(s) filed in Google Drive.`, `${done} document(s) approuvé(s) classé(s) dans Google Drive.`), 'ok');
    })();
  }, [drive, fileNow, savePending, toast, t]);

  // -- actions
  const connect = useCallback(
    (opts: { consent?: boolean } = {}): Promise<boolean> => {
      if (!auth) return Promise.resolve(false);
      // No await before auth.connect: the popup must open inside the click.
      return auth
        .connect(opts.consent ? { prompt: 'consent' } : {})
        .then(() => {
          markDisconnected(false);
          if (setup.state === 'error') setSetupNonce((n) => n + 1);
          return true;
        })
        .catch(() => false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [auth, setup.state, workspace],
  );

  const disconnect = useCallback(async () => {
    markDisconnected(true);
    setTree(null);
    setSetup(IDLE_SETUP);
    await auth?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, workspace]);

  const preload = useCallback(() => {
    auth?.preload().catch(() => {
      /* the error shows on connect */
    });
  }, [auth]);

  const syncNow = useCallback(async () => {
    if (!ctrl) return;
    await ctrl.syncNow();
  }, [ctrl]);

  const everConnected = !!(settings.google.spreadsheet_id || settings.google.root_folder_id);
  const phaseInput = { workspace, configured, status: snap.status, everConnected, userDisconnected, setup, sync: sync ? { state: sync.state, lastSyncedAt: sync.lastSyncedAt } : null };
  const phase = connectionPhase(phaseInput);
  const pill = pillState(phaseInput);
  const error = snap.error && phase !== 'connected' ? snap.error : setup.error ?? (sync?.state === 'error' || sync?.state === 'needs-reconnect' ? sync.error : null);

  const value: GoogleContextValue = {
    available: local,
    configured,
    clientId,
    status: snap.status,
    phase,
    email: snap.email,
    missingScopes: snap.missingScopes,
    everConnected,
    connect,
    preload,
    reconnect: () => connect({ consent: snap.missingScopes.length > 0 }),
    disconnect,
    client: connected ? client : null,
    tree,
    drive,
    workbook: local && settings.google.spreadsheet_id ? { id: settings.google.spreadsheet_id, url: settings.google.spreadsheet_url } : null,
    headerCheck,
    setup,
    retrySetup: () => {
      setSetup(IDLE_SETUP);
      setTree(null);
      setSetupNonce((n) => n + 1);
    },
    sync,
    syncNow,
    pill,
    error,
    emailImport,
    importEmails: () => runImport('manual'),
    fileDocument,
    pendingFilings: pending.length,
    canSendMail,
    sendClient: canSendMail ? sendClient : null,
    wantsSendPermission: wantSend,
  };

  return <GoogleCtx.Provider value={value}>{children}</GoogleCtx.Provider>;
}
