/**
 * The glue between the Google library and the document pipeline: the few calls the screens need,
 * so that Settings → Connexions, the inbox "Importer mes e-mails" button and the review approval
 * all wire Google the same way. Nothing here touches React, window or the GIS script.
 *
 *  - makeDriveSaveFile     RunnerDeps.saveFile that keeps the original in this browser (IndexedDB,
 *                          so the viewer works offline) AND uploads it to Drive
 *                          "99 - Documents Awaiting Classification"; the Drive id/link end up on
 *                          the document row (drive_file_id / drive_file_url).
 *  - fileApprovedDocument  after a review is approved: moves/renames the Drive copy where
 *                          drive_path / stored_filename say; returns the deal folder id.
 *  - recordDriveFiling     writes that result back (documents.drive_file_*, deals.drive_folder_id).
 *  - gmailFileInput / isGmailMessageImported / importGmailMessages
 *                          the Gmail importer fed into the pipeline with the Gmail ids and the
 *                          direction (SENT label), skipping messages already in TradeDesk.
 *  - companyDomains        e-mail domains of the workspace's companies (extra Gmail search terms).
 *
 * Drive failures never lose a document: when the upload fails but the browser kept the original,
 * the document is recorded without a Drive copy (the job's step says why) and
 * fileApprovedDocument uploads it later from the browser copy.
 */
import type { Db, TradeDocument } from '../domain/schemas';
import { PipelineError } from '../pipeline/extractText';
import type { FileInput, SaveFileResult } from '../pipeline/runner';
import type { AppSettings } from '../settings';
import { putFile, type StoredFile } from '../store/persistence';
import type { TradeStore, WriteContext } from '../store/store';
import { fileToDrivePath, uploadFile, type DriveTree } from './drive';
import { companyDomains, importNewMessages, type GmailEml, type ImportArgs, type ImportResult } from './gmail';
import { describeGoogleError, GoogleApiError, isNeedsReconnect, type Bilingual, type GoogleClient } from './http';

export { companyDomains };

export const AWAITING_FOLDER = '99 - Documents Awaiting Classification' as const;

/** The Drive side of the pipeline: an authorised client and the TradeDesk folder tree. */
export type DriveTarget = { client: GoogleClient; tree: DriveTree };

function driveViewUrl(id: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}

// ---------------------------------------------------------------------------- saving originals

export type DriveSaveOptions = {
  /** Keeps the browser copy. Default: store/persistence putFile (IndexedDB). */
  saveLocal?: (file: StoredFile) => Promise<boolean>;
};

/**
 * A RunnerDeps.saveFile that keeps the original in this browser and uploads it (deduplicated by
 * SHA-256, so a retried job reuses the same Drive file) into "99 - Documents Awaiting
 * Classification". Returns { saved, driveFileId, driveFileUrl, note }.
 *
 * If the upload fails (offline, quota, expired connection), the document is still recorded when
 * the browser copy exists: `note` says the Drive copy is missing, and fileApprovedDocument uploads
 * it later. If neither copy could be made, the job is scheduled for a retry (PipelineError,
 * retryable) rather than recorded without its original.
 */
export function makeDriveSaveFile(client: GoogleClient, tree: DriveTree, opts: DriveSaveOptions = {}): (file: StoredFile) => Promise<SaveFileResult> {
  const saveLocal = opts.saveLocal ?? putFile;
  return async (file) => {
    let saved = false;
    try {
      saved = await saveLocal(file);
    } catch {
      saved = false;
    }
    try {
      const bytes = new Uint8Array(await file.data.arrayBuffer());
      const up = await uploadFile(client, {
        bytes,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        parentId: tree.sections[AWAITING_FOLDER],
        sha256: file.hash,
      });
      return {
        saved,
        driveFileId: up.id,
        driveFileUrl: up.webViewLink ?? driveViewUrl(up.id),
        note: up.duplicate ? `Already in Google Drive: the existing copy is used${saved ? ' (also kept in this browser)' : ''}` : null,
      };
    } catch (e) {
      const why = describeGoogleError(e).en;
      if (saved) return { saved: true, driveFileId: null, driveFileUrl: null, note: `Not uploaded to Google Drive (${why}). Kept in this browser; it is uploaded when the document is filed.` };
      throw new PipelineError(`The original could not be kept: this browser refused to store it and Google Drive failed (${why}).${isNeedsReconnect(e) ? ' Reconnect Google, then retry.' : ''}`, 'storage', true);
    }
  };
}

// ---------------------------------------------------------------------------- filing approved documents

/** The document columns fileApprovedDocument reads (a TradeDocument row fits). */
export type FilingDocument = Pick<TradeDocument, 'document_id' | 'deal_id' | 'drive_file_id' | 'drive_path' | 'stored_filename' | 'file_hash' | 'original_filename' | 'mime_type'>;

export type FiledDocument = {
  documentId: string;
  dealId: string | null;
  /** The Drive file, now in its folder and named stored_filename. */
  fileId: string;
  fileUrl: string;
  /** The folder the file is in (a deal sub-folder, or a section). */
  folderId: string;
  /** The deal's own folder (for deals.drive_folder_id), null when the path is not a deal folder. */
  dealFolderId: string | null;
  /** True when the file had no Drive copy (or it was deleted) and was uploaded now. */
  uploaded: boolean;
};

export class DriveFilingError extends Error {
  readonly messages: Bilingual;
  constructor(messages: Bilingual) {
    super(messages.en);
    this.name = 'DriveFilingError';
    this.messages = messages;
  }
}

export type OriginalBytes = { bytes: Uint8Array; name?: string | null; type?: string | null };

export type FileApprovedOptions = {
  /**
   * The original from this browser, used when the document has no Drive copy yet (or it was
   * deleted from Drive). E.g. () => loadOriginal(doc) from pipeline/originals.ts.
   */
  loadOriginal?: () => Promise<OriginalBytes | null>;
};

/**
 * Files an approved document in Drive where pipeline/apply.ts put it (drive_path, stored_filename):
 * the deal folder and its sub-folders are created if needed, the file is moved and renamed.
 * `dealReference` is the deal's reference (deals.deal_reference), used to find its Drive folder.
 * Call recordDriveFiling with the result.
 */
export async function fileApprovedDocument(client: GoogleClient, tree: DriveTree, doc: FilingDocument, dealReference: string | null, opts: FileApprovedOptions = {}): Promise<FiledDocument> {
  const drivePath = doc.drive_path || `TradeDesk/${AWAITING_FOLDER}`;

  const upload = async (): Promise<string> => {
    const original = opts.loadOriginal ? await opts.loadOriginal() : null;
    if (!original || !doc.file_hash) {
      throw new DriveFilingError({
        fr: 'Ce document n’a pas de copie dans Google Drive et son original n’est pas disponible dans ce navigateur. Importez-le de nouveau.',
        en: 'This document has no copy in Google Drive and its original is not available in this browser. Upload it again.',
      });
    }
    const up = await uploadFile(client, {
      bytes: original.bytes,
      name: original.name || doc.original_filename || doc.stored_filename || doc.document_id,
      mimeType: original.type || doc.mime_type || 'application/octet-stream',
      parentId: tree.sections[AWAITING_FOLDER],
      sha256: doc.file_hash,
    });
    return up.id;
  };

  let uploaded = false;
  let fileId = doc.drive_file_id;
  if (!fileId) {
    fileId = await upload();
    uploaded = true;
  }
  let res: Awaited<ReturnType<typeof fileToDrivePath>>;
  try {
    res = await fileToDrivePath(client, tree, { fileId, drivePath, storedFilename: doc.stored_filename, dealReference });
  } catch (e) {
    // The Drive copy was deleted (or is not TradeDesk's): upload the browser copy and file that.
    if (uploaded || !(e instanceof GoogleApiError) || e.status !== 404 || !opts.loadOriginal) throw e;
    fileId = await upload();
    uploaded = true;
    res = await fileToDrivePath(client, tree, { fileId, drivePath, storedFilename: doc.stored_filename, dealReference });
  }
  return {
    documentId: doc.document_id,
    dealId: doc.deal_id,
    fileId: res.file.id,
    fileUrl: res.file.webViewLink ?? driveViewUrl(res.file.id),
    folderId: res.folderId,
    dealFolderId: res.dealFolderId,
    uploaded,
  };
}

/**
 * Writes a filing back to the workspace: the document's drive_file_id / drive_file_url and, for a
 * deal folder, the deal's drive_folder_id. Only changed values are written (one Activity Log
 * entry per change); a document or deal that no longer exists is skipped.
 */
export function recordDriveFiling(store: TradeStore, filed: FiledDocument, ctx: WriteContext = { actor: 'system', source: 'google:drive' }): void {
  store.transaction((s) => {
    if (s.get('documents', filed.documentId)) s.update('documents', filed.documentId, { drive_file_id: filed.fileId, drive_file_url: filed.fileUrl }, ctx);
    if (filed.dealId && filed.dealFolderId && s.get('deals', filed.dealId)) s.update('deals', filed.dealId, { drive_folder_id: filed.dealFolderId }, ctx);
  });
}

// ---------------------------------------------------------------------------- Gmail

/** What processFile receives for one e-mail of importNewMessages: its bytes, Gmail ids and direction. */
export function gmailFileInput(eml: GmailEml, opts: { preassignedDealId?: string | null } = {}): FileInput {
  return {
    name: eml.name,
    type: eml.type,
    bytes: eml.bytes,
    sourceEmailId: eml.headers.source_email_id,
    sourceThreadId: eml.headers.source_thread_id,
    direction: eml.headers.direction,
    preassignedDealId: opts.preassignedDealId ?? null,
  };
}

/**
 * importNewMessages' alreadyImported: a document (the e-mail or one of its attachments) or a
 * Communications row already carries this Gmail message id. Archived records count too, so a
 * message removed from TradeDesk is not imported again.
 */
export function isGmailMessageImported(db: Db, gmailMessageId: string): boolean {
  return db.documents.some((d) => d.source_email_id === gmailMessageId) || db.communications.some((c) => c.gmail_message_id === gmailMessageId);
}

export type GmailImportArgs = Omit<ImportArgs, 'processEml' | 'alreadyImported' | 'extraDomains' | 'settings'> & {
  /** Read on every call, so messages recorded during the run are seen. */
  getDb: () => Db;
  settings: Pick<AppSettings, 'email'>;
  /** The pipeline (usePipeline().processInput, or processFile(input, deps)). */
  process: (input: FileInput) => Promise<unknown>;
  /** Also search the e-mail domains of the workspace's companies (default true). */
  includeCompanyDomains?: boolean;
};

/**
 * One "Importer mes e-mails" run: importNewMessages with the Gmail ids passed to the pipeline,
 * known messages skipped without being downloaded, and the companies' domains searched too.
 * Store result.newCursor in Ops.emailCursor afterwards (it is unchanged when the run was
 * incomplete). Rejects with NeedsReconnect when the Google connection must be renewed.
 */
export function importGmailMessages(args: GmailImportArgs): Promise<ImportResult> {
  const { getDb, process, includeCompanyDomains, ...rest } = args;
  return importNewMessages({
    ...rest,
    extraDomains: includeCompanyDomains === false ? [] : companyDomains(getDb()),
    alreadyImported: (id) => isGmailMessageImported(getDb(), id),
    processEml: (eml) => process(gmailFileInput(eml)),
  });
}
