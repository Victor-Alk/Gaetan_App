'use client';
/**
 * Browser wiring of the pipeline: IndexedDB for originals, pdf.js for PDFs, the Claude client
 * when a session key and consent exist, and processing jobs kept in the workspace ops.
 *
 * With `drive` (an authorised Google client and the TradeDesk folder tree, see
 * google/integration.ts), originals are also uploaded to Google Drive and the document rows get
 * their drive_file_id / drive_file_url. Memoise the DriveTarget object (useMemo) in the caller.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { runAiExtraction } from '../ai/client';
import { makeDriveSaveFile, type DriveTarget } from '../google/integration';
import type { Ops, ProcessingJob } from '../ops';
import { getFile, putFile, sha256Hex, type StoredFile } from '../store/persistence';
import { useWorkspace } from '../store/WorkspaceProvider';
import type { DocumentType } from '../domain/enums';
import { loadOriginal, memoryOriginals as memory, rememberOriginal } from './originals';
import { readPdfInBrowser } from './pdfText';
import { processFile, processText, reprocessReview, retryJob, type FileInput, type JobOutcome, type RunnerDeps } from './runner';

export { loadOriginal, type OriginalFile } from './originals';

export function usePipeline(opts: { drive?: DriveTarget | null } = {}) {
  const drive = opts.drive ?? null;
  const { store, settings, today, workspace, ops, updateOps } = useWorkspace();
  const opsRef = useRef<Ops>(ops);
  useEffect(() => {
    opsRef.current = ops;
  }, [ops]);
  const update = useCallback(
    (fn: (o: Ops) => Ops) => {
      opsRef.current = fn(opsRef.current);
      updateOps(fn);
    },
    [updateOps],
  );

  const deps = useCallback(
    (opts: { skipAi?: boolean } = {}): RunnerDeps => {
      const saveLocal = async (file: StoredFile) => {
        const mem = memory.get(file.hash);
        if (mem) rememberOriginal(file.hash, { ...mem, name: file.name, type: file.type });
        return putFile(file);
      };
      return {
        store,
        settings,
        today,
        workspace,
        ops: () => opsRef.current,
        updateOps: update,
        hash: async (bytes) => {
          const h = await sha256Hex(bytes.slice().buffer);
          if (!memory.has(h)) rememberOriginal(h, { name: '', type: '', bytes });
          return h;
        },
        saveFile: drive ? makeDriveSaveFile(drive.client, drive.tree, { saveLocal }) : saveLocal,
        readPdf: readPdfInBrowser,
        ai: (req) => runAiExtraction(req, { settings, today, ops: () => opsRef.current, updateOps: update, simulateOutage: opsRef.current.simulateOutage.anthropic }),
        skipAi: opts.skipAi,
      };
    },
    [store, settings, today, workspace, update, drive],
  );

  const processFiles = useCallback(
    async (files: File[], dealId: string | null, onDone?: (o: JobOutcome) => void) => {
      const out: JobOutcome[] = [];
      for (const f of files) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const o = await processFile({ name: f.name, type: f.type, bytes, preassignedDealId: dealId }, deps());
        out.push(o);
        onDone?.(o);
      }
      return out;
    },
    [deps],
  );

  const processPasted = useCallback((text: string, label: string, dealId: string | null) => processText(text, deps(), { label, preassignedDealId: dealId }), [deps]);

  /** One file with its origin, e.g. a Gmail message: processInput(gmailFileInput(eml)). */
  const processInput = useCallback((input: FileInput) => processFile(input, deps()), [deps]);

  const retry = useCallback(
    (job: ProcessingJob, skipAi = false) =>
      retryJob(
        job,
        deps({ skipAi }),
        async (hash) => {
          const f = await getFile(hash);
          return f ? { name: f.name, type: f.type, bytes: new Uint8Array(await f.data.arrayBuffer()) } : null;
        },
        job.file_hash ? (memory.get(job.file_hash)?.name ? memory.get(job.file_hash)! : null) : null,
      ),
    [deps],
  );

  const reprocess = useCallback(
    async (extractionId: string, opts: { dealId?: string | null; documentType?: DocumentType | null; skipAi?: boolean } = {}) => {
      const db = store.getDb();
      const review = db.extractionReviews.find((r) => r.extraction_id === extractionId);
      const doc = review?.document_id ? db.documents.find((d) => d.document_id === review.document_id) : null;
      const file = doc ? await loadOriginal(doc) : null;
      await reprocessReview(extractionId, deps({ skipAi: opts.skipAi }), file, opts);
    },
    [deps, store],
  );

  const dismissJob = useCallback((jobId: string) => update((o) => ({ ...o, jobs: o.jobs.filter((j) => j.job_id !== jobId) })), [update]);

  return useMemo(() => ({ processFiles, processPasted, processInput, retry, reprocess, dismissJob }), [processFiles, processPasted, processInput, retry, reprocess, dismissJob]);
}
