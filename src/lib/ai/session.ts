/**
 * The Anthropic API key, held in memory for this browser tab only.
 *
 * This static first version has no server, so the key cannot be kept secret server-side.
 * To honour "never store credentials in the browser", the key is never written to
 * localStorage, IndexedDB, cookies or the spreadsheet: closing or reloading the tab forgets it.
 * The server-hosted version keeps it encrypted on the server instead (see docs/SECURITY.md).
 *
 * Consent: documents are only sent to Anthropic after the user has explicitly allowed it for
 * this session.
 */

type Listener = () => void;

let apiKey: string | null = null;
let consent = false;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

export function setSessionApiKey(key: string | null) {
  const k = key?.trim() || null;
  apiKey = k;
  if (!k) consent = false;
  emit();
}

export function getSessionApiKey(): string | null {
  return apiKey;
}

export function hasSessionApiKey(): boolean {
  return !!apiKey;
}

/** Last four characters only, for display. The full key is never shown again after saving. */
export function maskedKey(): string | null {
  return apiKey ? `••••${apiKey.slice(-4)}` : null;
}

export function setAiConsent(v: boolean) {
  consent = v && !!apiKey;
  emit();
}

export function hasAiConsent(): boolean {
  return consent && !!apiKey;
}

export function subscribeAiSession(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Snapshot for useSyncExternalStore. */
let snapshot = { hasKey: false, consent: false, masked: null as string | null };
export function aiSessionSnapshot() {
  const next = { hasKey: !!apiKey, consent: hasAiConsent(), masked: maskedKey() };
  if (next.hasKey !== snapshot.hasKey || next.consent !== snapshot.consent || next.masked !== snapshot.masked) snapshot = next;
  return snapshot;
}
