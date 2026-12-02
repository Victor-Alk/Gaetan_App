/**
 * Carrier API credentials, held in memory for this browser tab only (same pattern as
 * src/lib/ai/session.ts).
 *
 * TradeDesk has no server, so the trader's own carrier credentials are typed in and kept in this
 * module's memory: never written to localStorage, IndexedDB, cookies, the spreadsheet or any log.
 * Closing or reloading the tab forgets them. An OAuth access token obtained from them (Maersk) is
 * cached here too, also in memory only, and dropped whenever the credentials change.
 */
import type { CarrierCredentials, CarrierKey } from './carriers';

type Listener = () => void;

const credentials = new Map<CarrierKey, CarrierCredentials>();
const tokens = new Map<CarrierKey, { clientId: string; token: string; expiresAt: number }>();
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

/** Stores (or, with null or all-empty values, forgets) the credentials for one carrier. */
export function setCarrierCredentials(key: CarrierKey, creds: CarrierCredentials | null) {
  const clean: CarrierCredentials = {};
  for (const [k, v] of Object.entries(creds ?? {})) {
    const t = typeof v === 'string' ? v.trim() : '';
    if (t) clean[k as keyof CarrierCredentials] = t;
  }
  if (Object.keys(clean).length) credentials.set(key, clean);
  else credentials.delete(key);
  tokens.delete(key);
  emit();
}

export function getCarrierCredentials(key: CarrierKey): CarrierCredentials | null {
  const c = credentials.get(key);
  return c ? { ...c } : null;
}

export function hasCarrierCredentials(key: CarrierKey): boolean {
  return credentials.has(key);
}

export function clearAllCarrierCredentials() {
  credentials.clear();
  tokens.clear();
  emit();
}

/** Last four characters of the first credential value, for display. Values are never shown again. */
export function maskedCarrierCredential(key: CarrierKey): string | null {
  const c = credentials.get(key);
  const first = c ? Object.values(c).find((v) => !!v) : undefined;
  return first ? `••••${first.slice(-4)}` : null;
}

/** A cached access token, if it was issued for this client ID and is still valid at `now` (ms). */
export function getCachedCarrierToken(key: CarrierKey, clientId: string, now: number): string | null {
  const t = tokens.get(key);
  return t && t.clientId === clientId && t.expiresAt > now ? t.token : null;
}

export function setCachedCarrierToken(key: CarrierKey, clientId: string, token: string, expiresAt: number) {
  tokens.set(key, { clientId, token, expiresAt });
}

export function forgetCarrierToken(key: CarrierKey) {
  tokens.delete(key);
}

export function subscribeCarrierSession(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Snapshot for useSyncExternalStore: which carriers have credentials, and their masked form. */
let snapshot: { carriers: CarrierKey[]; masked: Partial<Record<CarrierKey, string>> } = { carriers: [], masked: {} };
export function carrierSessionSnapshot() {
  const carriers = [...credentials.keys()].sort();
  const masked: Partial<Record<CarrierKey, string>> = {};
  for (const k of carriers) masked[k] = maskedCarrierCredential(k) ?? undefined;
  const same =
    carriers.length === snapshot.carriers.length && carriers.every((k, i) => k === snapshot.carriers[i] && masked[k] === snapshot.masked[k]);
  if (!same) snapshot = { carriers, masked };
  return snapshot;
}
