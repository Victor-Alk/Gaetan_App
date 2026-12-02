import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import type { Db } from '@/lib/domain/schemas';
import {
  AWAITING_FOLDER,
  companyDomains,
  describeGoogleError,
  DriveFilingError,
  ensureFolderTree,
  fileApprovedDocument,
  isGmailMessageImported,
  makeDriveSaveFile,
  PROP,
  recordDriveFiling,
  uploadFile,
} from '@/lib/google';
import { emptyOps, type Ops } from '@/lib/ops';
import { applyReview } from '@/lib/pipeline/apply';
import { PipelineError } from '@/lib/pipeline/extractText';
import { normaliseSaveResult, processFile, type RunnerDeps } from '@/lib/pipeline/runner';
import { readSettings } from '@/lib/settings';
import type { StoredFile } from '@/lib/store/persistence';
import { TradeStore } from '@/lib/store/store';
import { pdfText, sampleDocuments, type SeedInfo } from '../fixtures/demo-documents';
import { setup, sha256Hex } from './fakeGoogle';

const TODAY = '2026-12-01';

function storedFile(bytes: Uint8Array, name = 'scan.pdf', type = 'application/pdf'): StoredFile {
  return { hash: sha256Hex(bytes), name, type, size: bytes.length, data: new Blob([bytes.slice()], { type }), workspace: 'local', addedAt: `${TODAY}T10:00:00.000Z` };
}

function seedInfo(db: Db): SeedInfo {
  const containersOf = (ref: string) => {
    const deal = db.deals.find((d) => d.deal_reference === ref)!;
    const shipment = db.shipments.find((s) => s.deal_id === deal.deal_id)!;
    return db.containers
      .filter((c) => c.shipment_id === shipment.shipment_id)
      .map((c) => ({ number: c.container_number, seal: c.seal_number!, packages: c.packages!, netKg: c.net_weight_kg!, grossKg: c.gross_weight_kg! }));
  };
  return { c43: containersOf('DEMO-2026-0043')[0], c38: containersOf('DEMO-2026-0038') };
}

const BOOKING_PDF = new Uint8Array(readFileSync(fileURLToPath(new URL('../../public/demo-docs/inbox/booking-confirmation-DMB-260034.pdf', import.meta.url))));
const BOOKING_SAMPLE = sampleDocuments(seedInfo(buildDemoDb(TODAY))).find((s) => s.path.includes('booking-confirmation-DMB-260034'))!;

function pipeline(saveFile: RunnerDeps['saveFile']) {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T10:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  const opsRef: { ops: Ops } = { ops: emptyOps() };
  const deps: RunnerDeps = {
    store,
    settings,
    today: TODAY,
    workspace: 'local',
    ops: () => opsRef.ops,
    updateOps: (fn) => {
      opsRef.ops = fn(opsRef.ops);
    },
    hash: async (b) => createHash('sha256').update(b).digest('hex'),
    saveFile,
    readPdf: async () => ({ pages: [pdfText(BOOKING_SAMPLE as never)], pageCount: 1 }),
    ai: null,
  };
  return { store, settings, opsRef, deps };
}

describe('makeDriveSaveFile', () => {
  it('keeps the browser copy and uploads to "99 - Documents Awaiting Classification" with the SHA-256; a second save reuses the Drive file', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const local: string[] = [];
    const save = makeDriveSaveFile(client, tree, { saveLocal: async (f) => (local.push(f.hash), true) });
    const bytes = new TextEncoder().encode('%PDF-1.4 booking confirmation');
    const file = storedFile(bytes);

    const res = normaliseSaveResult(await save(file));
    expect(res.saved).toBe(true);
    expect(local).toEqual([file.hash]);
    const up = g.files.get(res.driveFileId!)!;
    expect(up.parents).toEqual([tree.sections[AWAITING_FOLDER]]);
    expect(up.appProperties[PROP.sha256]).toBe(file.hash);
    expect([...up.content!]).toEqual([...bytes]);
    expect(res.driveFileUrl).toBe(`https://drive.google.com/file/d/${up.id}`);
    expect(res.note).toBeNull();

    const uploads = () => g.calls.filter((c) => c.url.pathname.startsWith('/upload/')).length;
    const before = uploads();
    const again = normaliseSaveResult(await save(file));
    expect(again.driveFileId).toBe(up.id);
    expect(again.note).toMatch(/Already in Google Drive/);
    expect(uploads()).toBe(before);
  });

  it('a Drive failure keeps the browser copy and says so; with no copy at all the job is retried', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    g.uploadError = { status: 403, reason: 'storageQuotaExceeded' };
    const file = storedFile(new TextEncoder().encode('%PDF-1.4 x'));

    const kept = normaliseSaveResult(await makeDriveSaveFile(client, tree, { saveLocal: async () => true })(file));
    expect(kept).toMatchObject({ saved: true, driveFileId: null, driveFileUrl: null });
    expect(kept.note).toMatch(/Not uploaded to Google Drive \(Your Google Drive storage is full/);

    const err = await makeDriveSaveFile(client, tree, { saveLocal: async () => false })(file).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
    expect((err as PipelineError).retryable).toBe(true);
  });

  it('through the pipeline: the document row gets drive_file_id / drive_file_url, and the job says where the original is', async () => {
    const { client } = setup();
    const tree = await ensureFolderTree(client);
    const { store, opsRef, deps } = pipeline(makeDriveSaveFile(client, tree, { saveLocal: async () => true }));
    const out = await processFile({ name: 'booking-confirmation-DMB-260034.pdf', type: 'application/pdf', bytes: BOOKING_PDF }, deps);
    expect(out.status).toBe('awaiting_review');
    const doc = store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    expect(doc.drive_file_id).toBeTruthy();
    expect(doc.drive_file_url).toBe(`https://drive.google.com/file/d/${doc.drive_file_id}`);
    expect(doc.file_hash).toBe(sha256Hex(BOOKING_PDF));
    const job = opsRef.ops.jobs.find((j) => j.job_id === out.jobId)!;
    expect(job.steps.find((s) => s.name === 'save_original')).toMatchObject({ status: 'ok', note: 'Kept in this browser and in Google Drive' });

    // Drive down: the document is still recorded, without a Drive copy, and the step explains why.
    const failing = setup();
    const tree2 = await ensureFolderTree(failing.client);
    failing.g.uploadError = { status: 403, reason: 'storageQuotaExceeded' };
    const p2 = pipeline(makeDriveSaveFile(failing.client, tree2, { saveLocal: async () => true }));
    const out2 = await processFile({ name: 'booking-confirmation-DMB-260034.pdf', type: 'application/pdf', bytes: BOOKING_PDF }, p2.deps);
    expect(out2.status).toBe('awaiting_review');
    expect(p2.store.getDb().documents.find((d) => d.document_id === out2.documentId)!.drive_file_id).toBeNull();
    expect(p2.opsRef.ops.jobs.find((j) => j.job_id === out2.jobId)!.steps.find((s) => s.name === 'save_original')?.note).toMatch(/Not uploaded to Google Drive/);
  });

  it('a saveFile returning a plain boolean still works (no Drive ids)', async () => {
    const { store, deps } = pipeline(async () => true);
    const out = await processFile({ name: 'booking-confirmation-DMB-260034.pdf', type: 'application/pdf', bytes: BOOKING_PDF }, deps);
    const doc = store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    expect(doc).toMatchObject({ drive_file_id: null, drive_file_url: null });
    expect(normaliseSaveResult(false)).toEqual({ saved: false, driveFileId: null, driveFileUrl: null, note: null });
  });
});

describe('fileApprovedDocument', () => {
  async function approved() {
    const google = setup();
    const tree = await ensureFolderTree(google.client);
    const p = pipeline(makeDriveSaveFile(google.client, tree, { saveLocal: async () => true }));
    const out = await processFile({ name: 'booking-confirmation-DMB-260034.pdf', type: 'application/pdf', bytes: BOOKING_PDF }, p.deps);
    applyReview(p.store, { extractionId: out.extractionId!, mode: 'all_safe' }, { today: TODAY, settings: p.settings, actor: 'user' });
    const doc = p.store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    const deal = p.store.getDb().deals.find((d) => d.deal_id === doc.deal_id)!;
    return { ...google, tree, ...p, doc, deal };
  }

  it('moves and renames the Drive copy where drive_path says, returns the deal folder, and records it', async () => {
    const { g, client, tree, store, doc, deal } = await approved();
    expect(deal.deal_reference).toBe('DEMO-2026-0034');
    expect(doc.drive_path).toContain('/03 - Bookings');
    const filed = await fileApprovedDocument(client, tree, doc, deal.deal_reference);
    expect(filed).toMatchObject({ documentId: doc.document_id, dealId: deal.deal_id, fileId: doc.drive_file_id, uploaded: false });
    const file = g.files.get(filed.fileId)!;
    expect(file.name).toBe(doc.stored_filename);
    expect(file.parents).toEqual([filed.folderId]);
    expect(g.files.get(filed.folderId)!.name).toBe('03 - Bookings');
    const dealFolder = g.files.get(filed.dealFolderId!)!;
    expect(dealFolder.parents).toEqual([tree.sections['01 - Active Deals']]);
    expect(dealFolder.appProperties[PROP.deal]).toBe('DEMO-2026-0034');

    recordDriveFiling(store, filed);
    expect(store.getDb().deals.find((d) => d.deal_id === deal.deal_id)!.drive_folder_id).toBe(filed.dealFolderId);
    expect(store.getDb().documents.find((d) => d.document_id === doc.document_id)!).toMatchObject({ drive_file_id: filed.fileId, drive_file_url: filed.fileUrl });
    const log = store.getDb().activityLog.filter((l) => l.entity_id === deal.deal_id && l.field === 'drive_folder_id');
    expect(log.at(-1)).toMatchObject({ actor: 'system', source: 'google:drive' });
  });

  it('uploads the browser copy when there is no Drive copy, or when it was deleted from Drive', async () => {
    const { g, client, tree, doc, deal } = await approved();
    const loadOriginal = async () => ({ bytes: BOOKING_PDF, name: 'booking.pdf', type: 'application/pdf' });

    // No Drive copy yet (the upload had failed when the document arrived).
    const g2 = setup();
    const tree2 = await ensureFolderTree(g2.client);
    const fresh = await fileApprovedDocument(g2.client, tree2, { ...doc, drive_file_id: null }, deal.deal_reference, { loadOriginal });
    expect(fresh.uploaded).toBe(true);
    expect(g2.g.files.get(fresh.fileId)).toMatchObject({ name: doc.stored_filename, parents: [fresh.folderId] });

    // The Drive copy was deleted by hand: 404 → uploaded again from the browser copy.
    g.files.delete(doc.drive_file_id!);
    const again = await fileApprovedDocument(client, tree, doc, deal.deal_reference, { loadOriginal });
    expect(again.uploaded).toBe(true);
    expect(again.fileId).not.toBe(doc.drive_file_id);
    expect(g.files.get(again.fileId)!.parents).toEqual([again.folderId]);

    // Neither copy: a plain bilingual error.
    const err = await fileApprovedDocument(g2.client, tree2, { ...doc, drive_file_id: null }, deal.deal_reference).catch((e) => e);
    expect(err).toBeInstanceOf(DriveFilingError);
    expect(describeGoogleError(err).fr).toMatch(/n’a pas de copie dans Google Drive/);
  });

  it('an unfiled document goes to "99 - Documents Awaiting Classification"', async () => {
    const { client, tree } = await setupTree();
    const bytes = new TextEncoder().encode('%PDF-1.4 unfiled');
    const up = await uploadFile(client, { bytes, name: 'x.pdf', mimeType: 'application/pdf', parentId: tree.rootId, sha256: sha256Hex(bytes) });
    const filed = await fileApprovedDocument(client, tree, { document_id: 'DC-1', deal_id: null, drive_file_id: up.id, drive_path: null, stored_filename: null, file_hash: sha256Hex(bytes), original_filename: 'x.pdf', mime_type: 'application/pdf' }, null);
    expect(filed).toMatchObject({ folderId: tree.sections[AWAITING_FOLDER], dealFolderId: null, uploaded: false });
  });
});

async function setupTree() {
  const s = setup();
  return { ...s, tree: await ensureFolderTree(s.client) };
}

describe('Gmail helpers on the workspace', () => {
  it('companyDomains and isGmailMessageImported read the database', () => {
    const db = buildDemoDb(TODAY);
    expect(companyDomains(db)).toContain('ebrie-logistics.example');
    expect(isGmailMessageImported(db, 'nope')).toBe(false);
    const withDoc = { ...db, documents: [...db.documents, { ...db.documents[0], document_id: 'DC-X', source_email_id: '18c2f0a1b2' }] };
    expect(isGmailMessageImported(withDoc, '18c2f0a1b2')).toBe(true);
    const withComm = { ...db, communications: [...db.communications, { ...db.communications[0], communication_id: 'CM-X', gmail_message_id: '18c2f0a1b3' }] };
    expect(isGmailMessageImported(withComm, '18c2f0a1b3')).toBe(true);
  });
});
