/**
 * One tab at a time (Web Locks): TradeDesk may be open in several tabs of the same browser, and
 * some work must not be done twice (sending a request, copying a receipt to Drive, adding a row to
 * the workbook).
 */
type LockManager = { request: (name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<void>) => Promise<void> };

const lockManager = (): LockManager | null => (typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined) ?? null;

/** Long enough for the other tabs to receive what this one just saved (saved after 150 ms). */
const SETTLE_MS = 600;

/**
 * Runs fn unless another tab is already doing the same work (then false). The lock is kept a moment
 * after, so that the other tabs know the result before they may start.
 */
export async function exclusively(name: string, fn: () => Promise<void>): Promise<boolean> {
  const locks = lockManager();
  if (!locks) {
    await fn();
    return true;
  }
  let ran = false;
  await locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    ran = true;
    await fn();
    await new Promise((r) => setTimeout(r, SETTLE_MS));
  });
  return ran;
}

/** A tab suspended by the phone in the middle of its work must not block the others for ever. */
const MAX_WAIT_MS = 60_000;

/** Runs fn once the other tabs have finished the same work. */
export async function inTurn<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  if (!locks) return fn();
  let result: Promise<T> | null = null;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), MAX_WAIT_MS);
  try {
    await locks.request(name, { signal: giveUp.signal }, async () => {
      clearTimeout(timer);
      result = fn();
      await result.catch(() => undefined);
    });
  } catch (e) {
    if (!result && !giveUp.signal.aborted) throw e;
  } finally {
    clearTimeout(timer);
  }
  return result ?? fn();
}
