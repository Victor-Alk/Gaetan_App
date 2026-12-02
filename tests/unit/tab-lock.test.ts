/** One tab at a time (store/tabLock.ts), with a small imitation of the browser's Web Locks. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exclusively, inTurn } from '@/lib/store/tabLock';

function fakeLocks() {
  const held = new Map<string, Promise<void>>();
  return {
    request: async (name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<void>) => {
      if (held.has(name)) {
        if (opts.ifAvailable) return cb(null);
        await Promise.race([held.get(name), new Promise((_, no) => opts.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))]);
      }
      const p = cb({ name }).finally(() => held.delete(name));
      held.set(name, p);
      await p;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('tab lock', () => {
  it('exclusively: the second tab gives up, and is told so', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    const work = vi.fn(async () => {});
    const both = Promise.all([exclusively('x', work), exclusively('x', work)]);
    await vi.runAllTimersAsync();
    expect(await both).toEqual([true, false]);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('inTurn: the second waits for the first, results and errors go through', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    const order: string[] = [];
    const work = (n: string) => async () => {
      order.push(`${n} starts`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`${n} ends`);
      return n;
    };
    expect(await Promise.all([inTurn('x', work('a')), inTurn('x', work('b'))])).toEqual(['a', 'b']);
    expect(order).toEqual(['a starts', 'a ends', 'b starts', 'b ends']);
    await expect(inTurn('x', async () => Promise.reject(new Error('non')))).rejects.toThrow('non');
    expect(await inTurn('x', work('c'))).toBe('c');
  });

  it('a tab that never finishes does not block the others for ever, and no Web Locks means no waiting', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { locks: fakeLocks() });
    void inTurn('x', () => new Promise<void>(() => {}));
    const second = inTurn('x', async () => 'fini');
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await second).toBe('fini');
    vi.stubGlobal('navigator', {});
    expect(await inTurn('x', async () => 1)).toBe(1);
    expect(await exclusively('x', async () => {})).toBe(true);
  });
});
