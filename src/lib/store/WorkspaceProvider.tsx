'use client';
/**
 * Holds the active workspace (demo or your own), keeps it saved, and runs the automation
 * (reminder reconciliation) after every change.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { toISODate } from '../dates';
import { buildDemoDb } from '../demo/seed';
import { DEFAULT_COMMODITIES } from '../domain/catalog';
import { blankRow } from '../domain/fields';
import { emptyDb, type Db } from '../domain/schemas';
import { buildIndex, type DbIndex } from '../engine/dbIndex';
import { reconcileTasks } from '../engine/reminders';
import { allDealViews, type DealView } from '../engine/workflow';
import { emptyOps, type Ops } from '../ops';
import { defaultSettings, readSettings, settingsToRows, type AppSettings } from '../settings';
import {
  DEMO_VERSION,
  SCHEMA_VERSION,
  clearWorkspace,
  deleteFilesOf,
  getActiveWorkspace,
  loadOps,
  loadWorkspace,
  saveOps,
  savedByOtherTab, saveWorkspace,
  setActiveWorkspace,
  type WorkspaceKind,
  type WorkspaceMeta,
} from './persistence';
import { TradeStore } from './store';

export type WorkspaceContextValue = {
  ready: boolean;
  today: string;
  workspace: WorkspaceKind;
  meta: WorkspaceMeta;
  store: TradeStore;
  db: Db;
  index: DbIndex;
  /** Open (non-archived) deals with their derived status. */
  views: DealView[];
  /** All deals including archived ones. */
  allViews: DealView[];
  settings: AppSettings;
  ops: Ops;
  saveError: string | null;
  setLanguage: (lang: 'en' | 'fr') => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateOps: (fn: (ops: Ops) => Ops) => void;
  switchWorkspace: (ws: WorkspaceKind) => void;
  resetDemo: () => void;
  resetLocal: () => Promise<void>;
  replaceDb: (db: Db, reason: string) => void;
  runAutomation: () => void;
};

const Ctx = createContext<WorkspaceContextValue | null>(null);

function freshLocalDb(today: string): Db {
  const store = new TradeStore(emptyDb());
  const ctx = { actor: 'system' as const, source: 'workspace-setup' };
  for (const row of settingsToRows(defaultSettings(today))) store.setSetting(row.key, row.value, ctx);
  for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, ctx);
  return store.getDb();
}

function initialFor(ws: WorkspaceKind, today: string): { db: Db; meta: WorkspaceMeta } {
  const saved = loadWorkspace(ws);
  const staleDemo = ws === 'demo' && saved?.meta.demoVersion !== DEMO_VERSION;
  if (saved && saved.meta.schemaVersion === SCHEMA_VERSION && !staleDemo) return saved;
  const db = ws === 'demo' ? buildDemoDb(today) : freshLocalDb(today);
  return { db, meta: { kind: ws, createdOn: today, schemaVersion: SCHEMA_VERSION, ...(ws === 'demo' ? { demoVersion: DEMO_VERSION } : {}) } };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [today] = useState(() => toISODate(new Date()));
  const [workspace, setWorkspace] = useState<WorkspaceKind>('demo');
  const [meta, setMeta] = useState<WorkspaceMeta>({ kind: 'demo', createdOn: today, schemaVersion: SCHEMA_VERSION });
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [ops, setOps] = useState<Ops>(emptyOps);
  const storeRef = useRef<TradeStore | null>(null);
  if (!storeRef.current) storeRef.current = new TradeStore(emptyDb());
  const store = storeRef.current;
  const wsRef = useRef<WorkspaceKind>('demo');
  const metaRef = useRef(meta);
  metaRef.current = meta;

  const db = useSyncExternalStore(
    (fn) => store.subscribe(fn),
    () => store.getDb(),
    () => store.getDb(),
  );

  const settings = useMemo(() => readSettings(db.settings, today), [db.settings, today]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Save after changes (debounced) and re-run the reminder engine.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runAutomation = useCallback(() => {
    try {
      reconcileTasks(store, today, readSettings(store.getDb().settings, today));
    } catch (e) {
      console.error('Reminder engine failed', e);
    }
  }, [store, today]);

  useEffect(() => {
    const save = () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const res = saveWorkspace(wsRef.current, store.getDb(), metaRef.current, today);
      setSaveError(res.ok ? null : (res.error ?? 'Storage unavailable'));
    };
    let fromOtherTab = false;
    const unsubscribe = store.subscribe(() => {
      if (fromOtherTab) return; // already saved, and its reminders already run, by that tab
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(save, 150);
      if (autoTimer.current) clearTimeout(autoTimer.current);
      autoTimer.current = setTimeout(runAutomation, 400);
    });
    // Never lose a change made just before the tab is closed, reloaded or hidden.
    const flush = () => {
      if (saveTimer.current) save();
    };
    const onVisibility = () => document.visibilityState === 'hidden' && flush();
    // TradeDesk open in two tabs: take what the other one saved, so neither works on old data
    // (a tab left open must not overwrite a change, nor send an expense request a second time).
    const onStorage = (ev: StorageEvent) => {
      if (saveTimer.current) return; // a change made here is about to be saved
      const next = savedByOtherTab(wsRef.current, ev);
      if (!next) return;
      fromOtherTab = true;
      try {
        store.replaceDb(next);
      } finally {
        fromOtherTab = false;
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      flush();
      unsubscribe();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [store, today, runAutomation]);

  const load = useCallback(
    (ws: WorkspaceKind) => {
      const init = initialFor(ws, today);
      wsRef.current = ws;
      setWorkspace(ws);
      setMeta(init.meta);
      metaRef.current = init.meta;
      store.replaceDb(init.db);
      setOps(loadOps(ws, emptyOps()));
      runAutomation();
      const res = saveWorkspace(ws, store.getDb(), init.meta, today);
      setSaveError(res.ok ? null : (res.error ?? 'Storage unavailable'));
    },
    [store, today, runAutomation],
  );

  useEffect(() => {
    load(getActiveWorkspace());
    setReady(true);
  }, [load]);

  const index = useMemo(() => buildIndex(db), [db]);
  const allViews = useMemo(() => allDealViews(index, today, settings, { includeArchived: true }), [index, today, settings]);
  const views = useMemo(() => allViews.filter((v) => !v.deal.archived), [allViews]);

  const value: WorkspaceContextValue = {
    ready,
    today,
    workspace,
    meta,
    store,
    db,
    index,
    views,
    allViews,
    settings,
    ops,
    saveError,
    setLanguage: (lang) => store.setSetting('language', JSON.stringify(lang), { actor: 'user', source: 'ui' }),
    updateSettings: (patch) => {
      const next = { ...settingsRef.current, ...patch };
      for (const row of settingsToRows(next)) {
        if (row.key in patch) store.setSetting(row.key, row.value, { actor: 'user', source: 'settings' });
      }
    },
    updateOps: (fn) =>
      setOps((prev) => {
        const next = fn(prev);
        saveOps(wsRef.current, next);
        return next;
      }),
    switchWorkspace: (ws) => {
      setActiveWorkspace(ws);
      load(ws);
    },
    resetDemo: () => {
      clearWorkspace('demo');
      void deleteFilesOf('demo');
      setActiveWorkspace('demo');
      load('demo');
    },
    resetLocal: async () => {
      clearWorkspace('local');
      await deleteFilesOf('local');
      setActiveWorkspace('local');
      load('local');
    },
    replaceDb: (next, reason) => {
      store.replaceDb(next);
      store.log({ actor: 'user', action: 'database_replaced', entity_type: 'workspace', entity_id: null, deal_id: null, field: null, previous_value: null, new_value: null, source: 'ui', notes: reason });
    },
    runAutomation,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return v;
}
