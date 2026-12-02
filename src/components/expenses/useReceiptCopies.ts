'use client';
/**
 * The Drive copies of the receipts, in the background of every screen (used by ExpenseSender.tsx,
 * which is mounted in layout.tsx): while Google is connected, each receipt of this browser without
 * a copy is copied to his Drive, whatever the sending mode, so his other devices can open it and
 * attach it. It also finds the copies his other devices made whose id has not reached the workbook.
 * Tried again at the next connection, at the next change, and every few minutes after
 * a failure. Nothing runs in the demo workspace. The work itself is lib/receipts.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGoogle } from '@/components/google/GoogleProvider';
import { useToast } from '@/components/ui/overlay';
import type { ReceiptHold } from '@/lib/engine/expenseSending';
import type { Bilingual } from '@/lib/google';
import { copyReceiptsToDrive, withoutDriveCopy } from '@/lib/receipts';
import { getActiveWorkspace, hasFile } from '@/lib/store/persistence';
import { exclusively } from '@/lib/store/tabLock';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const LOCK_NAME = 'tradedesk-receipt-copy';
/** At once for a receipt just added or a new connection; then spaced, more so after a failure. */
const FIRST_MS = 300;
const NEXT_MS = 3_000;
const RETRY_MS = 5 * 60_000;

export type ReceiptCopies = {
  /** Expenses whose receipt is on another device and not in Drive yet. */
  elsewhere: ReadonlyMap<string, ReceiptHold>;
  /** Receipts of this browser that are not in his Drive yet. */
  toCopy: number;
  /** Why the last copy failed. */
  error: Bilingual | null;
};

const NONE: ReceiptCopies = { elsewhere: new Map(), toCopy: 0, error: null };

export function useReceiptCopies(): ReceiptCopies {
  const { db, store, workspace, settings, ops } = useWorkspace();
  const google = useGoogle();
  const toast = useToast();
  const lang = settings.language;
  const local = workspace === 'local';
  const drive = local ? google.drive : null;
  const outage = ops.simulateOutage?.drive ?? false;

  const [where, setWhere] = useState<Pick<ReceiptCopies, 'elsewhere' | 'toCopy'>>(NONE);
  const [error, setError] = useState<Bilingual | null>(null);
  const [tries, setTries] = useState(0);
  const errorRef = useRef<string | null>(null);

  const list = useMemo(() => (local ? withoutDriveCopy(db.expenses) : []), [local, db.expenses]);

  // Which of them are in this browser (looked up once: a stored file stays).
  const here = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    void (async () => {
      const elsewhere = new Map<string, ReceiptHold>();
      let toCopy = 0;
      for (const x of list) {
        const hash = x.receipt_id!;
        if (!here.current.has(hash) && (await hasFile(hash))) here.current.add(hash);
        if (here.current.has(hash)) toCopy++;
        else elsewhere.set(x.expense_id, 'receipt_elsewhere');
      }
      if (alive) setWhere((w) => (w.toCopy === toCopy && w.elsewhere.size === elsewhere.size && [...elsewhere.keys()].every((k) => w.elsewhere.has(k)) ? w : { elsewhere, toCopy }));
    })();
    return () => {
      alive = false;
    };
  }, [list]);

  const delay = useRef(FIRST_MS);
  useEffect(() => {
    delay.current = FIRST_MS;
  }, [drive, list.length, outage]);

  const running = useRef(false);
  const copy = useCallback(async () => {
    if (!drive || running.current) return;
    running.current = true;
    delay.current = NEXT_MS;
    try {
      await exclusively(LOCK_NAME, async () => {
        const r = await copyReceiptsToDrive({ store, drive, proceed: () => getActiveWorkspace() === 'local', simulateOutage: outage });
        // Google asks to reconnect on its own: not repeated here.
        const problem = r.reconnect ? null : r.error;
        setError(problem);
        // Said once per new reason, not at every try.
        if (problem && problem.en !== errorRef.current) {
          toast(lang === 'fr' ? `Justificatifs pas encore copiés dans votre Drive. ${problem.fr}` : `Receipts not copied to your Drive yet. ${problem.en}`, 'wait');
        }
        errorRef.current = problem?.en ?? null;
        if (problem || !r.copied) delay.current = RETRY_MS;
      });
    } finally {
      running.current = false;
      setTries((n) => n + 1);
    }
  }, [drive, outage, store, toast, lang]);

  // Copies to make, and copies made by his other devices to find.
  const todo = drive ? where.toCopy + where.elsewhere.size : 0;
  useEffect(() => {
    if (!todo) return;
    const id = setTimeout(() => void copy(), delay.current);
    return () => clearTimeout(id);
  }, [todo, copy, tries]);

  return useMemo(() => ({ ...where, error: where.toCopy ? error : null }), [where, error]);
}
