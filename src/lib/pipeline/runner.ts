/**
 * The per-file pipeline with its processing job. Browser specifics (IndexedDB, pdf.js, the AI
 * client) are passed in as dependencies, so the same code runs in unit tests.
 *
 *  1 validate → 2 fingerprint (SHA-256) → 3 duplicate check → 4 save original → 5 read text →
 *  (AI reading) → 6–11 analyse → 12 write review or apply safe updates → 13 file the document.
 *  Reminders are reconciled by WorkspaceProvider after every change; every write is logged.
 *
 * Retries are idempotent: the file hash and the document created by the same job are checked
 * first, so a retried job never creates a second document.
 */
import type { DocumentType } from '../domain/enums';
import type { Db } from '../domain/schemas';
import type { JobStatus, JobStep, Ops, ProcessingJob } from '../ops';
import type { AppSettings } from '../settings';
import type { TradeStore } from '../store/store';
import type { StoredFile, WorkspaceKind } from '../store/persistence';
import type { AiOutcome, AiRequest } from '../ai/client';
import { analyse } from './analyse';
import { replaceAnalysis } from './apply';
import { detectFileKind, extractText, mimeOf, PipelineError, type EmailAttachment, type FileKind, type PdfReader } from './extractText';
import { ingest, type IngestResult } from './ingest';
import type { ExtractedText, SourceKind, SourceMeta } from './types';

export type RunnerDeps = {
  store: TradeStore;
  settings: AppSettings;
  today: string;
  workspace: WorkspaceKind;
  ops: () => Ops;
  updateOps: (fn: (o: Ops) => Ops) => void;
  hash: (bytes: Uint8Array) => Promise<string>;
  saveFile: (file: StoredFile) => Promise<boolean>;
  readPdf: PdfReader | null;
  /** Null when AI is not set up; the outcome says why it was skipped. */
  ai: ((req: AiRequest) => Promise<AiOutcome>) | null;
  /** Skip AI for this run ("continue without AI"). */
  skipAi?: boolean;
  now?: () => Date;
};

export type FileInput = { name: string; type: string; bytes: Uint8Array; preassignedDealId?: string | null; parentEmailId?: string | null; parentThreadId?: string | null; sourceKind?: SourceKind };

export type JobOutcome = {
  jobId: string;
  status: JobStatus;
  filename: string;
  documentId: string | null;
  extractionId: string | null;
  duplicateOf: { documentId: string; dealId: string | null } | null;
  message: string | null;
  autoApplied: boolean;
  children: JobOutcome[];
};

// ---------------------------------------------------------------- job bookkeeping

function nowIso(deps: RunnerDeps) {
  return (deps.now?.() ?? new Date()).toISOString();
}

function newJobId(): string {
  return `JB-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 46656).toString(36).toUpperCase().padStart(3, '0')}`;
}

function patchJob(deps: RunnerDeps, jobId: string, fn: (j: ProcessingJob) => ProcessingJob) {
  deps.updateOps((o) => ({ ...o, jobs: o.jobs.map((j) => (j.job_id === jobId ? { ...fn(j), updated_at: nowIso(deps) } : j)) }));
}

function step(deps: RunnerDeps, jobId: string, name: string, status: JobStep['status'], note?: string) {
  patchJob(deps, jobId, (j) => ({ ...j, steps: [...j.steps.filter((s) => s.name !== name), { name, status, at: nowIso(deps), ...(note ? { note } : {}) }] }));
}

function setStatus(deps: RunnerDeps, jobId: string, status: JobStatus, extra: Partial<ProcessingJob> = {}) {
  patchJob(deps, jobId, (j) => ({ ...j, ...extra, status }));
}

function backoffIso(deps: RunnerDeps, attempts: number): string {
  const seconds = Math.min(30 * 2 ** Math.max(0, attempts - 1), 30 * 60);
  return new Date((deps.now?.() ?? new Date()).getTime() + seconds * 1000).toISOString();
}

export function findDuplicate(db: Db, hash: string): { documentId: string; dealId: string | null } | null {
  const d = db.documents.find((x) => x.file_hash === hash && !x.archived);
  return d ? { documentId: d.document_id, dealId: d.deal_id } : null;
}

function startJob(deps: RunnerDeps, kind: ProcessingJob['kind'], filename: string, existing?: ProcessingJob): string {
  if (existing) {
    setStatus(deps, existing.job_id, 'processing', { attempts: existing.attempts + 1, last_error: null, next_retry_at: null });
    return existing.job_id;
  }
  const job: ProcessingJob = {
    job_id: newJobId(),
    kind,
    status: 'processing',
    filename,
    file_hash: null,
    document_id: null,
    extraction_id: null,
    attempts: 1,
    last_error: null,
    next_retry_at: null,
    created_at: nowIso(deps),
    updated_at: nowIso(deps),
    steps: [],
  };
  deps.updateOps((o) => ({ ...o, jobs: [job, ...o.jobs].slice(0, 200) }));
  return job.job_id;
}

function fail(deps: RunnerDeps, jobId: string, stepName: string, e: unknown, attempts: number): JobOutcome['status'] {
  const err = e instanceof PipelineError ? e : null;
  const message = e instanceof Error ? e.message : String(e);
  step(deps, jobId, stepName, 'failed', message);
  if (err?.retryable) {
    setStatus(deps, jobId, 'retry_scheduled', { last_error: message, next_retry_at: backoffIso(deps, attempts) });
    return 'retry_scheduled';
  }
  setStatus(deps, jobId, 'failed', { last_error: message });
  return 'failed';
}

// ---------------------------------------------------------------- main entry

export async function processFile(input: FileInput, deps: RunnerDeps, resume?: ProcessingJob): Promise<JobOutcome> {
  const kindGuess: ProcessingJob['kind'] = /\.eml$/i.test(input.name) || input.type === 'message/rfc822' ? 'email' : input.sourceKind === 'text' ? 'text' : 'document';
  const jobId = startJob(deps, kindGuess, input.name, resume);
  const attempts = (resume?.attempts ?? 0) + 1;
  const outcome: JobOutcome = { jobId, status: 'processing', filename: input.name, documentId: null, extractionId: null, duplicateOf: null, message: null, autoApplied: false, children: [] };
  let current = 'validate';
  try {
    // 1. validate
    const fileKind: FileKind = input.sourceKind === 'text' ? 'text' : detectFileKind(input.name, input.type, input.bytes.subarray(0, 8), input.bytes.length);
    step(deps, jobId, 'validate', 'ok', fileKind.toUpperCase());

    // 2. fingerprint
    current = 'fingerprint';
    const hash = await deps.hash(input.bytes);
    patchJob(deps, jobId, (j) => ({ ...j, file_hash: hash }));
    step(deps, jobId, 'fingerprint', 'ok');

    // 3. duplicate check (a retry of this same job resumes instead)
    current = 'duplicate_check';
    const dup = findDuplicate(deps.store.getDb(), hash);
    const ownDoc = resume?.document_id ?? deps.ops().jobs.find((j) => j.job_id === jobId)?.document_id ?? null;
    if (dup && dup.documentId !== ownDoc) {
      step(deps, jobId, 'duplicate_check', 'ok', 'Already in TradeDesk');
      setStatus(deps, jobId, 'completed', { document_id: dup.documentId });
      return { ...outcome, status: 'completed', documentId: dup.documentId, duplicateOf: dup, message: 'Already in TradeDesk: nothing was created.' };
    }
    if (dup && dup.documentId === ownDoc) {
      const review = deps.store.getDb().extractionReviews.find((r) => r.document_id === dup.documentId);
      step(deps, jobId, 'duplicate_check', 'ok', 'Resumed: the document was already recorded by this job');
      const status: JobStatus = review?.review_status === 'pending' ? 'awaiting_review' : 'completed';
      setStatus(deps, jobId, status);
      return { ...outcome, status, documentId: dup.documentId, extractionId: review?.extraction_id ?? null };
    }
    step(deps, jobId, 'duplicate_check', 'ok', 'New file');

    // 4. save the original
    current = 'save_original';
    if (deps.ops().simulateOutage.drive) throw new PipelineError('Simulated Google Drive outage (Settings → Reliability). Retry once the switch is off.', 'outage', true);
    const mime = fileKind === 'text' ? 'text/plain' : input.type || mimeOf(fileKind);
    const saved = await deps.saveFile({ hash, name: input.name, type: mime, size: input.bytes.length, data: new Blob([input.bytes.slice()], { type: mime }), workspace: deps.workspace, addedAt: nowIso(deps) });
    step(deps, jobId, 'save_original', saved ? 'ok' : 'skipped', saved ? undefined : 'This browser could not store the file; the record is kept without the original.');

    // 5. read the text
    current = 'extract_text';
    const { text, attachments } = await extractText(fileKind, input.bytes, deps.readPdf);
    step(deps, jobId, 'extract_text', text.hasText ? 'ok' : 'skipped', text.hasText ? `${text.pageCount ?? 1} page(s)` : 'No machine-readable text');
    setStatus(deps, jobId, 'extracted');

    const meta: SourceMeta = {
      kind: fileKind === 'eml' ? 'email' : input.sourceKind === 'text' ? 'text' : 'document',
      filename: input.name,
      mime,
      size: input.bytes.length,
      receivedDate: text.email?.date ?? deps.today,
      email: text.email,
      parentEmailId: input.parentEmailId ?? null,
      parentThreadId: input.parentThreadId ?? null,
    };
    const result = await analyseAndRecord({ deps, jobId, hash, fileKind, bytes: input.bytes, text, meta, preassignedDealId: input.preassignedDealId ?? null, outcome, attempts, setCurrent: (s) => (current = s) });
    if (result.stop) return result.outcome;

    // E-mail attachments: each becomes its own document, linked to the e-mail.
    for (const a of attachments) outcome.children.push(await processAttachment(a, text, deps, input.preassignedDealId ?? null));
    return outcome;
  } catch (e) {
    const status = fail(deps, jobId, current, e, attempts);
    return { ...outcome, status, message: e instanceof Error ? e.message : String(e) };
  }
}

async function processAttachment(a: EmailAttachment, parent: ExtractedText, deps: RunnerDeps, dealId: string | null): Promise<JobOutcome> {
  return processFile({ name: a.filename, type: a.mimeType, bytes: a.bytes, preassignedDealId: dealId, parentEmailId: parent.email?.messageId ?? null, parentThreadId: parent.email?.threadId ?? null }, deps);
}

async function analyseAndRecord(args: {
  deps: RunnerDeps;
  jobId: string;
  hash: string;
  fileKind: FileKind;
  bytes: Uint8Array;
  text: ExtractedText;
  meta: SourceMeta;
  preassignedDealId: string | null;
  outcome: JobOutcome;
  attempts: number;
  setCurrent: (s: string) => void;
}): Promise<{ stop: boolean; outcome: JobOutcome }> {
  const { deps, jobId, outcome } = args;
  const base = { text: args.text, meta: args.meta, db: deps.store.getDb(), settings: deps.settings, today: deps.today, preassignedDealId: args.preassignedDealId };

  // Optional AI reading — only for relevant content, never overriding the text-based reading.
  args.setCurrent('ai_extraction');
  let ai: { extraction: import('../ai/schema').AiExtraction; model: string } | null = null;
  const firstPass = analyse(base);
  if (deps.skipAi || !deps.ai) {
    step(deps, jobId, 'ai_extraction', 'skipped', deps.skipAi ? 'Continued without AI' : 'AI not set up');
  } else if (!firstPass.relevant) {
    step(deps, jobId, 'ai_extraction', 'skipped', 'Not sent: nothing in it relates to your trade');
  } else {
    const res = await deps.ai({ hash: args.hash, kind: args.meta.kind, fileKind: args.fileKind, filename: args.meta.filename, bytes: args.bytes, text: args.text });
    if (res.status === 'ok') {
      ai = { extraction: res.extraction, model: res.model };
      step(deps, jobId, 'ai_extraction', 'ok', res.cached ? 'From cache (no new cost)' : `≈ USD ${res.costUsd.toFixed(4)}`);
    } else if (res.status === 'skipped') {
      step(deps, jobId, 'ai_extraction', 'skipped', res.reason);
    } else if (res.status === 'budget') {
      step(deps, jobId, 'ai_extraction', 'skipped', res.message);
      setStatus(deps, jobId, 'pending', { last_error: res.message });
      return { stop: true, outcome: { ...outcome, status: 'pending', message: res.message } };
    } else {
      throw new PipelineError(res.message, 'outage', res.retry);
    }
  }

  // 6–11. analyse
  args.setCurrent('analyse');
  const analysis = ai ? analyse({ ...base, db: deps.store.getDb(), ai }) : firstPass;
  step(deps, jobId, 'analyse', 'ok', `${analysis.classification.type.replace(/_/g, ' ')} · match ${analysis.match.level}`);

  // 12–13. record (database write = the spreadsheet in the Google-connected version)
  args.setCurrent('write_review');
  if (deps.ops().simulateOutage.sheets) throw new PipelineError('Simulated Google Sheets outage (Settings → Reliability). Nothing was written; retry once the switch is off.', 'outage', true);
  setStatus(deps, jobId, 'synchronising');
  const res: IngestResult = ingest(deps.store, { analysis, meta: args.meta, fileHash: args.hash, pageCount: args.text.pageCount, today: deps.today, settings: deps.settings });
  step(deps, jobId, 'write_review', 'ok', res.autoApplied ? 'Safe updates applied automatically' : 'Waiting for your review');
  const status: JobStatus = res.autoApplied ? 'completed' : 'awaiting_review';
  setStatus(deps, jobId, status, { document_id: res.documentId, extraction_id: res.extractionId });
  Object.assign(outcome, { status, documentId: res.documentId, extractionId: res.extractionId, autoApplied: res.autoApplied });
  return { stop: false, outcome };
}

/** Pasted e-mail or WhatsApp text: same pipeline, source kind "text". */
export async function processText(text: string, deps: RunnerDeps, opts: { label?: string; preassignedDealId?: string | null } = {}): Promise<JobOutcome> {
  const bytes = new TextEncoder().encode(text);
  return processFile({ name: `${opts.label ?? 'pasted-message'}-${deps.today}.txt`, type: 'text/plain', bytes, sourceKind: 'text', preassignedDealId: opts.preassignedDealId ?? null }, deps);
}

/** Retry a job from the inbox. The original comes from this tab's memory or from IndexedDB. */
export async function retryJob(job: ProcessingJob, deps: RunnerDeps, load: (hash: string) => Promise<{ name: string; type: string; bytes: Uint8Array } | null>, memory?: { name: string; type: string; bytes: Uint8Array } | null): Promise<JobOutcome> {
  const file = memory ?? (job.file_hash ? await load(job.file_hash) : null);
  if (!file) {
    setStatus(deps, job.job_id, 'failed', { last_error: 'The original file is no longer available in this browser. Upload it again.' });
    return { jobId: job.job_id, status: 'failed', filename: job.filename ?? '', documentId: null, extractionId: null, duplicateOf: null, message: 'The original file is no longer available in this browser. Upload it again.', autoApplied: false, children: [] };
  }
  return processFile({ name: file.name, type: file.type, bytes: file.bytes, sourceKind: job.kind === 'text' ? 'text' : undefined }, deps, job);
}

/**
 * Reprocess a pending review (after choosing another deal, correcting the type, or to add the AI
 * reading). Replaces the proposals; writes nothing else.
 */
export async function reprocessReview(
  extractionId: string,
  deps: RunnerDeps,
  file: { name: string; type: string; bytes: Uint8Array } | null,
  opts: { dealId?: string | null; documentType?: DocumentType | null } = {},
): Promise<void> {
  const db = deps.store.getDb();
  const review = db.extractionReviews.find((r) => r.extraction_id === extractionId);
  if (!review) throw new Error('This review no longer exists.');
  if (!file) throw new Error('The original file is not available in this browser, so it cannot be read again.');
  const doc = review.document_id ? db.documents.find((d) => d.document_id === review.document_id) : null;
  const fileKind: FileKind = review.source_kind === 'text' ? 'text' : detectFileKind(file.name, file.type, file.bytes.subarray(0, 8), file.bytes.length);
  const { text } = await extractText(fileKind, file.bytes, deps.readPdf);
  const hash = doc?.file_hash ?? (await deps.hash(file.bytes));
  const meta: SourceMeta = {
    kind: review.source_kind,
    filename: doc?.original_filename ?? file.name,
    mime: doc?.mime_type ?? file.type,
    size: file.bytes.length,
    receivedDate: text.email?.date ?? doc?.received_date ?? deps.today,
    email: text.email,
    parentEmailId: doc?.source_email_id ?? null,
    parentThreadId: doc?.source_thread_id ?? null,
  };
  const base = { text, meta, db, settings: deps.settings, today: deps.today, preassignedDealId: opts.dealId ?? null, forcedType: opts.documentType ?? null };
  let ai: { extraction: import('../ai/schema').AiExtraction; model: string } | null = null;
  if (deps.ai && !deps.skipAi && analyse(base).relevant) {
    const res = await deps.ai({ hash, kind: meta.kind, fileKind, filename: meta.filename, bytes: file.bytes, text, documentId: doc?.document_id ?? null });
    if (res.status === 'ok') ai = { extraction: res.extraction, model: res.model };
    else if (res.status === 'error' || res.status === 'budget') throw new Error(res.message);
  }
  const a = analyse({ ...base, ai });
  const reasons = [...a.match.reasons, ...(a.contractRelation ? [a.contractRelation.note] : []), ...(a.proposedNewDealReference ? [`New deal proposed: ${a.proposedNewDealReference}`] : [])];
  const emailInfo = review.proposed_fields.filter((f) => f.target === 'document' && f.field.startsWith('email_'));
  replaceAnalysis(
    deps.store,
    extractionId,
    {
      documentType: a.classification.type,
      stage: a.classification.stage,
      dealId: a.match.level === 'strong' || a.match.level === 'probable' ? a.match.dealId : null,
      level: a.match.level,
      candidates: a.match.candidates,
      reasons,
      event: a.primaryEvent,
      fields: [...emailInfo, ...a.fields],
      ambiguities: a.ambiguities,
      injection: a.injectionWarnings,
      modelVersion: a.modelVersion,
    },
    { today: deps.today, settings: deps.settings, actor: 'user' },
  );
}
