/**
 * Receipts of the business expenses (Frais): the file itself.
 *
 *  - It is kept in the browser where it was added (IndexedDB, under its SHA-256: `receipt_id`).
 *  - When Google is connected, a copy goes to his own Drive, "07 - Expense Receipts", and the row
 *    also holds the Drive id (`receipt_drive_id`). His other devices receive both with the workbook,
 *    so a photo taken on the phone can be opened on the laptop and attached to the request it sends.
 *  - Each copy carries its SHA-256: a device that closed before its Drive id reached the workbook does
 *    not make the photo unreachable, the others find it by that mark.
 *  - A file fetched from Drive is used only when its SHA-256 is the one recorded on the expense: a
 *    file replaced or edited in Drive is never attached in place of the receipt he saved.
 * Nothing is shared: TradeDesk never creates a Drive permission (google/drive.ts).
 */
import type { Db, Expense } from './domain/schemas';
import { safeFilename } from './export/download';
import { pendingExpenses } from './engine/expenseSending';
import { download, findBySha256, uploadFile } from './google/drive';
import { describeGoogleError, GoogleApiError, isNeedsReconnect, type Bilingual, type GoogleClient } from './google/http';
import type { DriveTarget } from './google/integration';
import { detectFileKind, mimeOf } from './pipeline/extractText';
import { getFile, putFile, sha256Hex, type StoredFile, type WorkspaceKind } from './store/persistence';
import type { TradeStore } from './store/store';

export const RECEIPTS_FOLDER = '07 - Expense Receipts' as const;

export type ReceiptBytes = { name: string; type: string; bytes: Uint8Array };

type ReceiptRef = Pick<Expense, 'receipt_id' | 'receipt_drive_id' | 'receipt_filename'>;

/** The browser's file store; replaced in the tests. */
export type FileStore = { get: (hash: string) => Promise<StoredFile | null>; put: (file: StoredFile) => Promise<boolean> };
const BROWSER_FILES: FileStore = { get: getFile, put: putFile };

/** "2026-11-18 Hôtel Ivoire.pdf": the name of a receipt in the e-mail, the ZIP and Drive. */
export function receiptFileName(x: Pick<Expense, 'expense_date' | 'vendor' | 'description'>, file: { name: string; type: string }, n = 1): string {
  const base = safeFilename(`${x.expense_date ?? ''} ${x.vendor ?? x.description ?? 'justificatif'}`).slice(0, 70) || 'justificatif';
  const ext = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? (file.type === 'application/pdf' ? '.pdf' : file.type === 'image/png' ? '.png' : '.jpg');
  return `${base}${n > 1 ? ` (${n})` : ''}${ext}`;
}

/** Same, different from the names already used (which it joins). */
export function uniqueReceiptName(x: Pick<Expense, 'expense_date' | 'vendor' | 'description'>, file: { name: string; type: string }, used: Set<string>): string {
  let name = receiptFileName(x, file);
  for (let i = 2; used.has(name.toLowerCase()); i++) name = receiptFileName(x, file, i);
  used.add(name.toLowerCase());
  return name;
}

/** The Drive copy is out of reach for good: deleted, or made with another Google project. */
function isGone(e: unknown): boolean {
  return e instanceof GoogleApiError && (e.status === 404 || (e.status === 403 && (e.reason === 'appNotAuthorizedToFile' || e.reason === 'insufficientFilePermissions')));
}

const SHA256 = /^[0-9a-f]{64}$/;

/** The file under this Drive id if it is still exactly the receipt; null when gone or changed. */
async function fetchCopy(client: GoogleClient, id: string, hash: string): Promise<Uint8Array | null> {
  try {
    const bytes = await download(client, id);
    return (await sha256Hex(bytes.slice().buffer)) === hash ? bytes : null;
  } catch (e) {
    if (isGone(e)) return null;
    throw e;
  }
}

/**
 * The receipt of an expense: from this browser, or from his Drive when it was added on another
 * device (then kept here too). Null when it cannot be had: not copied to Drive yet, deleted from
 * Drive, or no longer the same file. Throws when Drive does not answer (worth another try).
 */
export async function loadReceipt(x: ReceiptRef, client: GoogleClient | null, opts: { workspace?: WorkspaceKind; files?: FileStore } = {}): Promise<ReceiptBytes | null> {
  if (!x.receipt_id) return null;
  const files = opts.files ?? BROWSER_FILES;
  const here = await files.get(x.receipt_id);
  if (here) return { name: here.name, type: here.type, bytes: new Uint8Array(await here.data.arrayBuffer()) };
  if (!client) return null;
  let bytes = x.receipt_drive_id ? await fetchCopy(client, x.receipt_drive_id, x.receipt_id) : null;
  if (!bytes && SHA256.test(x.receipt_id)) {
    const found = await findBySha256(client, x.receipt_id);
    if (found && found.id !== x.receipt_drive_id) bytes = await fetchCopy(client, found.id, x.receipt_id);
  }
  if (!bytes) return null;
  const name = x.receipt_filename ?? 'justificatif';
  let type: string;
  try {
    type = mimeOf(detectFileKind(name, '', bytes.subarray(0, 8), bytes.length));
  } catch {
    return null;
  }
  // Kept here for the next time; a full or blocked storage only means another download.
  await files.put({ hash: x.receipt_id, name, type, size: bytes.length, data: new Blob([bytes.slice()], { type }), workspace: opts.workspace ?? 'local', addedAt: new Date().toISOString() }).catch(() => false);
  return { name, type, bytes };
}

const OUTAGE: Bilingual = { fr: 'Panne Google Drive simulée (Paramètres, Connexions, Test de fiabilité). Les justificatifs restent sur cet appareil.', en: 'Simulated Google Drive outage (Settings, Connections, Reliability test). The receipts stay on this device.' };

/** Expenses with a receipt that has no copy in Drive yet (the file may be on another device). */
export function withoutDriveCopy(expenses: Expense[]): Expense[] {
  return expenses.filter((x) => !x.archived && x.receipt_id && !x.receipt_drive_id);
}

/** Expenses whose receipt the next request needs: to claim, or in a request being prepared. */
function neededForARequest(db: Db): Set<string> {
  const drafts = new Set(db.expenseClaims.filter((c) => !c.archived && c.status === 'draft').map((c) => c.claim_id));
  return new Set([...pendingExpenses(db), ...db.expenses.filter((x) => !x.archived && x.claim_id && drafts.has(x.claim_id))].map((x) => x.expense_id));
}

/** `copied`: Drive ids noted on expenses. */
export type CopyResult = { copied: number; error: Bilingual | null; reconnect: boolean };

/**
 * Copies to Drive every receipt of this browser that has no copy there yet, and writes the Drive id
 * on its expense. A receipt already in Drive (same SHA-256) is reused, never uploaded twice. For the
 * receipts of other devices that the next request needs, notes the copy they made, if any. Never
 * throws: what could not be copied stays to copy, with the first reason.
 */
export async function copyReceiptsToDrive(d: { store: TradeStore; drive: DriveTarget; /** False once he has left his own workspace. */ proceed?: () => boolean; files?: FileStore; /** Paramètres → Connexions → Test de fiabilité. */ simulateOutage?: boolean }): Promise<CopyResult> {
  const files = d.files ?? BROWSER_FILES;
  const out: CopyResult = { copied: 0, error: null, reconnect: false };
  const needed = neededForARequest(d.store.getDb());
  let searching = true;
  const note = (x: Expense, driveId: string) => {
    // He may have replaced the receipt meanwhile: the copy is then of the old one.
    const now = d.store.get('expenses', x.expense_id);
    if (!now || now.receipt_id !== x.receipt_id || now.receipt_drive_id) return;
    // Not a change of the expense: it must not postpone the request (engine/expenseSending.ts).
    d.store.update('expenses', x.expense_id, { receipt_drive_id: driveId }, { actor: 'system', source: 'google:drive', keepUpdatedAt: true });
    out.copied++;
  };
  for (const x of withoutDriveCopy(d.store.getDb().expenses)) {
    if (d.proceed && !d.proceed()) break;
    try {
      const f = await files.get(x.receipt_id!);
      if (!f) {
        // On another device, which copies it. Its copy may be there already.
        if (d.simulateOutage || !searching || !needed.has(x.expense_id) || !SHA256.test(x.receipt_id!)) continue;
        try {
          const found = await findBySha256(d.drive.client, x.receipt_id!);
          if (found && (!d.proceed || d.proceed())) note(x, found.id);
        } catch (e) {
          if (isNeedsReconnect(e)) throw e;
          searching = false; // nothing of this browser is at stake: looked up again later
        }
        continue;
      }
      if (d.simulateOutage) {
        out.error = OUTAGE;
        break;
      }
      const up = await uploadFile(d.drive.client, {
        bytes: new Uint8Array(await f.data.arrayBuffer()),
        name: receiptFileName(x, f),
        mimeType: f.type || 'application/octet-stream',
        parentId: d.drive.tree.sections[RECEIPTS_FOLDER],
        sha256: x.receipt_id!,
      });
      if (d.proceed && !d.proceed()) break;
      note(x, up.id);
    } catch (e) {
      out.error ??= describeGoogleError(e);
      if (isNeedsReconnect(e)) {
        out.reconnect = true;
        break;
      }
      // Only a refusal of this very file lets the others go on.
      if (!(e instanceof GoogleApiError) || (e.status !== 400 && e.status !== 413)) break;
    }
  }
  return out;
}
