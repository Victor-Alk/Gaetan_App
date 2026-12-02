'use client';
/**
 * Sending reimbursement requests with Gmail, for every screen (mounted in layout.tsx inside
 * GoogleProvider):
 *  - automatic sending (Frais → Réglages, decided 2026-12-02): when engine/expenseSending.ts says a
 *    request is due, it is made and sent from this browser, if this browser is the one chosen to
 *    send and Google is connected with the send permission. Checked every 30 seconds and on every
 *    change; one tab at a time (Web Locks);
 *  - "Envoyer avec Gmail" on his click, for a request in preparation or a selection of expenses;
 *  - the follow-up to the manager, on his click.
 * The receipts are attached from this browser, or from his Drive when another device added them
 * (useReceiptCopies.ts copies them there). An automatic request never leaves without a receipt that
 * exists: the expense waits until the file can be had, and the screen says so.
 * Before anything is sent the workbook is read, so that what his other devices added or already sent
 * is known here; if it cannot be read, the request leaves all the same.
 * Nothing runs in the demo workspace. The sending itself is lib/actions/sendClaim.ts.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useGoogle } from '@/components/google/GoogleProvider';
import { useToast } from '@/components/ui/overlay';
import { createClaim } from '@/lib/actions/expenses';
import { sendClaimWithGmail, sendReminderWithGmail, type ReminderResult, type SendDeps, type SendResult } from '@/lib/actions/sendClaim';
import type { Expense } from '@/lib/domain/schemas';
import { autoSendBlockers, autoSendPlan, canSendOnClick, pendingExpenses, RETRY_MINUTES, type AutoSendPlan, type ReceiptHold, type SendBlocker } from '@/lib/engine/expenseSending';
import { fmtMoney } from '@/lib/format';
import { isNeedsReconnect, type Bilingual } from '@/lib/google/http';
import { loadReceipt } from '@/lib/receipts';
import { settingsOf } from '@/lib/settings';
import { getActiveWorkspace } from '@/lib/store/persistence';
import { exclusively } from '@/lib/store/tabLock';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useReceiptCopies } from './useReceiptCopies';

const DEVICE_KEY = 'tradedesk.v1.deviceId';
const LOCK_NAME = 'tradedesk-expense-send';
const TICK_MS = 30_000;
/** The longest an automatic request, and a click, wait for the workbook to be read. */
const READ_AUTO_MS = 20_000;
const READ_CLICK_MS = 8_000;

/** This browser's id: random, kept in this browser only, used to name the one device that sends. */
function readDeviceId(): string | null {
  try {
    const kv = window.localStorage;
    let id = kv.getItem(DEVICE_KEY);
    if (!id) {
      id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      kv.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

export type ExpenseSenderValue = {
  /** The trader's own workspace (nothing is sent from the demo). */
  available: boolean;
  deviceId: string | null;
  isSenderDevice: boolean;
  /** Why automatic sending does not run here now (empty: it runs). */
  blockers: SendBlocker[];
  active: boolean;
  /** A request can be sent with Gmail on a click here. */
  canSendNow: boolean;
  plan: AutoSendPlan;
  nowIso: string;
  busy: boolean;
  sendClaim: (claimId: string) => Promise<SendResult>;
  /** Makes a request of these expenses and sends it with Gmail (his click). */
  sendExpenses: (expenseIds: string[]) => Promise<SendResult>;
  sendReminder: (claimId: string) => Promise<ReminderResult>;
  /** From a click: this browser sends, and Google is (re)connected with the send permission. */
  allowSendingHere: () => Promise<boolean>;
  /** Holds the automatic sending (an expense form is open); call the returned function to release it. */
  pause: () => () => void;
  /** Expenses whose receipt cannot be attached from this browser now, and why. */
  receiptHolds: ReadonlyMap<string, ReceiptHold>;
  /** Receipts of this browser not copied to his Drive yet, and why the last copy failed. */
  receiptsToCopy: number;
  receiptCopyError: Bilingual | null;
};

/** A receipt Drive could not give, remembered until the file or its copy changes. */
const receiptKey = (x: Expense) => `${x.receipt_id}|${x.receipt_drive_id}`;
const isRecent = (at: string | undefined, nowIso: string) => !!at && Date.parse(nowIso) - Date.parse(at) < RETRY_MINUTES * 60_000;

const EMPTY_PLAN: AutoSendPlan = { schedule: 'on_save', ready: [], held: [], due: false, dueAt: null, retry: [], waitingRetry: [] };

const BUSY = { fr: 'Un envoi est déjà en cours. Réessayez dans un instant.', en: 'A send is already running. Try again in a moment.' };
const NO_GMAIL = { fr: 'Gmail n’est pas connecté avec l’autorisation d’envoyer.', en: 'Gmail is not connected with the permission to send.' };

const SenderCtx = createContext<ExpenseSenderValue | null>(null);

const NOT_AVAILABLE: ExpenseSenderValue = {
  available: false,
  deviceId: null,
  isSenderDevice: false,
  blockers: ['google_not_configured'],
  active: false,
  canSendNow: false,
  plan: EMPTY_PLAN,
  nowIso: '',
  busy: false,
  sendClaim: async () => ({ status: 'failed', reference: null, error: { fr: 'Indisponible ici.', en: 'Not available here.' }, reconnect: false }),
  sendExpenses: async () => ({ status: 'failed', reference: null, error: { fr: 'Indisponible ici.', en: 'Not available here.' }, reconnect: false }),
  sendReminder: async () => ({ status: 'failed', error: { fr: 'Indisponible ici.', en: 'Not available here.' }, reconnect: false }),
  allowSendingHere: async () => false,
  pause: () => () => {},
  receiptHolds: new Map(),
  receiptsToCopy: 0,
  receiptCopyError: null,
};

export function useExpenseSender(): ExpenseSenderValue {
  return useContext(SenderCtx) ?? NOT_AVAILABLE;
}

/** Says what happened after a click on "Envoyer avec Gmail". Returns true when the request left. */
export function useSendToast(): (r: SendResult) => boolean {
  const { settings } = useWorkspace();
  const toast = useToast();
  const fr = settings.language === 'fr';
  return (r) => {
    if (r.status === 'sent') {
      const missing = r.notAttached ? (fr ? ` ${r.notAttached} dépense(s) sans justificatif joint.` : ` ${r.notAttached} expense(s) without an attached receipt.`) : '';
      toast(fr ? `Demande ${r.reference} envoyée à ${r.to}.${missing}` : `Request ${r.reference} sent to ${r.to}.${missing}`, r.notAttached ? 'wait' : 'ok');
      return true;
    }
    if (r.status === 'already_sent') {
      toast(fr ? `La demande ${r.reference} était déjà partie : elle est marquée envoyée.` : `Request ${r.reference} had already left: it is marked as sent.`, 'info');
      return true;
    }
    toast(fr ? `Rien n’a été envoyé. ${r.error.fr}` : `Nothing was sent. ${r.error.en}`, r.reconnect ? 'wait' : 'alert');
    return false;
  };
}

/** Lets tests and previews render the expense screens in any sending state. */
export function ExpenseSenderStateProvider({ value, children }: { value: ExpenseSenderValue; children: ReactNode }) {
  return <SenderCtx.Provider value={value}>{children}</SenderCtx.Provider>;
}

export function ExpenseSenderProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const { db, store, settings, workspace, updateSettings } = ws;
  const google = useGoogle();
  const toast = useToast();
  const lang = settings.language;
  const t = useCallback((en: string, fr: string) => (lang === 'fr' ? fr : en), [lang]);
  const local = workspace === 'local';

  const [deviceId, setDeviceId] = useState<string | null>(null);
  useEffect(() => setDeviceId(readDeviceId()), []);

  const [nowIso, setNowIso] = useState(() => new Date().toISOString());
  useEffect(() => {
    const id = setInterval(() => setNowIso(new Date().toISOString()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  // "dans 10 min" is counted from the expense just saved, not from the last tick.
  useEffect(() => setNowIso(new Date().toISOString()), [db]);

  // The real current day: a tab left open overnight must not work with yesterday's date.
  const today = nowIso.slice(0, 10);
  const e = settings.expenses;
  // Receipts still on another device, and those Drive could not give at the last try (tried again
  // every RETRY_MINUTES).
  const copies = useReceiptCopies();
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const receiptHolds = useMemo(() => {
    const m = new Map<string, ReceiptHold>(copies.elsewhere);
    for (const x of refused.size ? pendingExpenses(db) : []) if (isRecent(refused.get(receiptKey(x)), nowIso)) m.set(x.expense_id, x.receipt_drive_id ? 'receipt_unavailable' : 'receipt_elsewhere');
    return m;
  }, [copies.elsewhere, refused, db, nowIso]);
  const plan = useMemo(() => (local ? autoSendPlan(db, e, nowIso, today, receiptHolds) : EMPTY_PLAN), [local, db, e, nowIso, today, receiptHolds]);
  const senderInput = { settings: e, deviceId, google: { available: local && google.available, configured: google.configured, connected: google.phase === 'connected', canSend: google.canSendMail } };
  const blockers = autoSendBlockers(senderInput);
  const active = local && blockers.length === 0 && !!google.sendClient;
  const canSendNow = local && canSendOnClick(senderInput) && !!google.sendClient;

  // Fresh values for the async work.
  const ref = useRef({ settings, google, ops: ws.ops, receiptHolds });
  ref.current = { settings, google, ops: ws.ops, receiptHolds };
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);

  const deps = useCallback((): SendDeps | null => {
    const g = ref.current.google;
    if (!g.sendClient || getActiveWorkspace() !== 'local') return null;
    return {
      store,
      client: g.sendClient,
      settings: settingsOf(store.getDb(), new Date().toISOString().slice(0, 10)),
      today: new Date().toISOString().slice(0, 10),
      now: () => new Date().toISOString(),
      from: g.email,
      loadReceipt: (x: Expense) => loadReceipt(x, ref.current.google.client),
      simulateOutage: ref.current.ops.simulateOutage.gmail,
    };
  }, [store]);

  /** Reads what his other devices changed. Never fails: sending does not depend on the workbook. */
  const catchUp = useCallback(async (maxMs: number) => {
    const g = ref.current.google;
    if (!g.workbook || g.phase !== 'connected') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([g.syncNow().catch(() => undefined), new Promise<void>((r) => (timer = setTimeout(r, maxMs)))]);
    clearTimeout(timer);
  }, []);

  const who = (s = ref.current.settings) => s.manager_name.trim() || s.expenses.manager_email;

  const reportAuto = useCallback(
    (r: SendResult, previousError: string | null) => {
      if (r.status === 'sent') {
        const claim = store.getDb().expenseClaims.find((c) => c.claim_reference === r.reference);
        const total = claim ? fmtMoney(claim.total_amount, claim.currency, lang) : '';
        const extra = r.notAttached ? t(` ${r.notAttached} receipt(s) not attached.`, ` ${r.notAttached} justificatif(s) non joint(s).`) : '';
        toast(t(`Request ${r.reference} (${total}) sent automatically to ${who()}.${extra}`, `Demande ${r.reference} (${total}) envoyée automatiquement à ${who()}.${extra}`), r.notAttached ? 'wait' : 'ok');
      } else if (r.status === 'already_sent') {
        toast(t(`Request ${r.reference} had already left: it is now marked as sent.`, `La demande ${r.reference} était déjà partie : elle est maintenant marquée envoyée.`), 'info');
      } else if (r.error[lang] !== previousError) {
        // Said once per new error, not at every try.
        const ref_ = r.reference ? ` ${r.reference}` : '';
        toast(
          r.reconnect
            ? t(`Request${ref_} is waiting: reconnect Google to send it.`, `La demande${ref_} attend : reconnectez Google pour l’envoyer.`)
            : t(`Request${ref_} has not left. ${r.error.en}`, `La demande${ref_} n’est pas partie. ${r.error.fr}`),
          'wait',
        );
      }
    },
    [store, lang, t, toast],
  );

  // -- automatic sending
  const holdsRef = useRef(0);
  const pause = useCallback(() => {
    holdsRef.current++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holdsRef.current--;
    };
  }, []);

  const runAuto = useCallback(async () => {
    if (busyRef.current || holdsRef.current > 0) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await exclusively(LOCK_NAME, async () => {
        await catchUp(READ_AUTO_MS);
        const now = new Date().toISOString();
        // Read from the data itself: the reading may just have changed the settings too.
        const s = settingsOf(store.getDb(), now.slice(0, 10));
        if (holdsRef.current > 0 || s.expenses.sending !== 'auto' || s.expenses.sender_device !== deviceId || getActiveWorkspace() !== 'local') return;
        const p = autoSendPlan(store.getDb(), s.expenses, now, now.slice(0, 10), ref.current.receiptHolds);
        for (const c of p.retry) {
          const d = deps();
          if (!d) return;
          const r = await sendClaimWithGmail(d, c.claim_id, 'auto');
          reportAuto(r, c.send_error);
          if (r.status === 'failed' && r.reconnect) return;
        }
        if (p.due && p.ready.length) {
          const d = deps();
          if (!d) return;
          // Every receipt must be at hand (fetched from Drive now if another device added it).
          const missing: Expense[] = [];
          for (const x of p.ready) {
            if (!x.receipt_id) continue;
            try {
              if (!(await d.loadReceipt(x))) missing.push(x);
            } catch (err) {
              if (isNeedsReconnect(err)) return;
              missing.push(x);
            }
          }
          if (missing.length) setRefused((m) => new Map([...[...m].filter(([, at]) => isRecent(at, now)), ...missing.map((x) => [receiptKey(x), now] as const)]));
          // Read again: the files took a moment to arrive, and he may have changed something.
          const holds = new Map<string, ReceiptHold>(ref.current.receiptHolds);
          for (const x of missing) holds.set(x.expense_id, 'receipt_unavailable');
          const q = autoSendPlan(store.getDb(), s.expenses, new Date().toISOString(), now.slice(0, 10), holds);
          if (holdsRef.current > 0 || !q.due || !q.ready.length || getActiveWorkspace() !== 'local') return;
          const claim = createClaim(store, q.ready.map((x) => x.expense_id), s, now.slice(0, 10), store.getDb().fxRates, { actor: 'system', source: 'expenses:auto-send' }, { sendMethod: 'auto' });
          reportAuto(await sendClaimWithGmail(d, claim.claim_id, 'auto'), null);
          void ref.current.google.syncNow(); // his other devices learn it at once
        }
      });
    } catch (err) {
      toast(t(`Automatic sending stopped: ${(err as Error).message}`, `L’envoi automatique s’est arrêté : ${(err as Error).message}`), 'alert');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [store, deps, catchUp, deviceId, reportAuto, toast, t]);

  // Just connected: first the workbook is found (or could not be).
  const settled = google.setup.state === 'ready' || google.setup.state === 'error';
  const shouldRun = active && settled && (plan.due || plan.retry.length > 0);
  useEffect(() => {
    if (shouldRun) void runAuto();
  }, [shouldRun, nowIso, runAuto]);

  // -- on his click
  const guarded = useCallback(async <T,>(fn: () => Promise<T>, unavailable: T): Promise<T> => {
    if (busyRef.current) return unavailable;
    busyRef.current = true;
    setBusy(true);
    try {
      let out = unavailable;
      await exclusively(LOCK_NAME, async () => {
        out = await fn();
      });
      return out;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const sendClaim = useCallback(
    (claimId: string) =>
      guarded<SendResult>(async () => {
        await catchUp(READ_CLICK_MS);
        const d = deps();
        return d ? sendClaimWithGmail(d, claimId, 'gmail') : { status: 'failed', reference: null, error: NO_GMAIL, reconnect: true };
      }, { status: 'failed', reference: null, error: BUSY, reconnect: false }),
    [guarded, deps, catchUp],
  );

  const sendExpenses = useCallback(
    (expenseIds: string[]) =>
      guarded<SendResult>(async () => {
        await catchUp(READ_CLICK_MS);
        const d = deps();
        if (!d) return { status: 'failed', reference: null, error: NO_GMAIL, reconnect: true };
        let claimId: string;
        try {
          claimId = createClaim(store, expenseIds, d.settings, new Date().toISOString().slice(0, 10), store.getDb().fxRates, { actor: 'user', source: 'expenses:gmail-send' }).claim_id;
        } catch {
          // The only refusals: nothing left to claim in the selection, or already in a request.
          return { status: 'failed', reference: null, error: { fr: 'Ces dépenses sont déjà dans une demande.', en: 'These expenses are already in a request.' }, reconnect: false };
        }
        return sendClaimWithGmail(d, claimId, 'gmail');
      }, { status: 'failed', reference: null, error: BUSY, reconnect: false }),
    [guarded, deps, catchUp, store],
  );

  const sendReminder = useCallback(
    (claimId: string) =>
      guarded<ReminderResult>(async () => {
        const d = deps();
        return d ? sendReminderWithGmail(d, claimId) : { status: 'failed', error: NO_GMAIL, reconnect: true };
      }, { status: 'failed', error: BUSY, reconnect: false }),
    [guarded, deps],
  );

  const allowSendingHere = useCallback((): Promise<boolean> => {
    if (!local || !deviceId) return Promise.resolve(false);
    if (ref.current.settings.expenses.sender_device !== deviceId) updateSettings({ expenses: { ...ref.current.settings.expenses, sender_device: deviceId } });
    const g = ref.current.google;
    if (g.phase === 'connected' && g.canSendMail) return Promise.resolve(true);
    // Straight from the click: the Google window needs the user gesture. The consent page is asked
    // for again only when he is connected without the send permission (a box left unticked).
    return g.connect(g.phase === 'connected' ? { consent: true } : {});
  }, [local, deviceId, updateSettings]);

  const value: ExpenseSenderValue = {
    available: local,
    deviceId,
    isSenderDevice: !!deviceId && e.sender_device === deviceId,
    blockers,
    active,
    canSendNow,
    plan,
    nowIso,
    busy,
    sendClaim,
    sendExpenses,
    sendReminder,
    allowSendingHere,
    pause,
    receiptHolds,
    receiptsToCopy: copies.toCopy,
    receiptCopyError: copies.error,
  };
  return <SenderCtx.Provider value={value}>{children}</SenderCtx.Provider>;
}
