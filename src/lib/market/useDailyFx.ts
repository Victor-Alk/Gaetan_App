'use client';
/**
 * Once a day, when the app is open and online, records the day's reference exchange rates for the
 * currencies used in the workspace (see fx.ts). Can be switched off on the Reference prices screen.
 * Skipped under automated browsers (tests) so their figures stay fixed.
 */
import { useCallback, useEffect, useState } from 'react';
import { useWorkspace } from '../store/WorkspaceProvider';
import { currenciesInUse, ensureXofParity, fetchReferenceRates, lastAutomaticUpdate, recordRates } from './fx';

export const FX_AUTO_KEY = 'tradedesk.fx.auto';

export function fxAutoEnabled(): boolean {
  try {
    return localStorage.getItem(FX_AUTO_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setFxAuto(on: boolean) {
  try {
    localStorage.setItem(FX_AUTO_KEY, on ? 'on' : 'off');
  } catch {
    // storage blocked: the default (on) applies
  }
}

export type FxUpdate = { state: 'idle' | 'running' | 'done' | 'error'; added: number; message: string | null };

export function useFxUpdater() {
  const { store, db, settings, today } = useWorkspace();
  const [status, setStatus] = useState<FxUpdate>({ state: 'idle', added: 0, message: null });
  const run = useCallback(async () => {
    setStatus({ state: 'running', added: 0, message: null });
    try {
      const base = settings.base_currency || 'USD';
      const quotes = currenciesInUse(store.getDb(), base);
      const rows = await fetchReferenceRates(base, quotes);
      ensureXofParity(store, today);
      const added = recordRates(store, rows);
      setStatus({ state: 'done', added, message: null });
      return added;
    } catch (e) {
      setStatus({ state: 'error', added: 0, message: e instanceof Error ? e.message : String(e) });
      return 0;
    }
  }, [store, settings.base_currency, today]);
  return { status, run, last: lastAutomaticUpdate(db.fxRates) };
}

/** Mounted once in the shell. */
export function useDailyFx() {
  const { ready, db, today } = useWorkspace();
  const { run } = useFxUpdater();
  useEffect(() => {
    if (!ready || typeof navigator === 'undefined' || !navigator.onLine || navigator.webdriver) return;
    if (!fxAutoEnabled()) return;
    const last = lastAutomaticUpdate(db.fxRates);
    if (last && last >= today) return;
    const id = window.setTimeout(() => void run(), 2500);
    return () => window.clearTimeout(id);
    // Once per load and day: re-running when rates change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, today]);
}
