/**
 * Operational records: processing jobs and AI usage. These are not business data and are not
 * written to Google Sheets; they live next to the workspace in the browser.
 */

export type JobStatus =
  | 'pending'
  | 'processing'
  | 'extracted'
  | 'awaiting_review'
  | 'synchronising'
  | 'completed'
  | 'failed'
  | 'retry_scheduled';

export type JobStep = { name: string; status: 'ok' | 'skipped' | 'failed'; at: string; note?: string };

export type ProcessingJob = {
  job_id: string;
  kind: 'document' | 'email' | 'text';
  status: JobStatus;
  filename: string | null;
  file_hash: string | null;
  document_id: string | null;
  extraction_id: string | null;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  created_at: string;
  updated_at: string;
  steps: JobStep[];
};

export type AiUsageRecord = {
  id: string;
  at: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  /** Estimate from the configured price table, in USD. */
  cost_usd: number;
  document_id: string | null;
  ok: boolean;
  error: string | null;
};

export type ServiceName = 'anthropic' | 'gmail' | 'sheets' | 'drive';

export type Ops = {
  jobs: ProcessingJob[];
  aiUsage: AiUsageRecord[];
  /** Cache of extraction results keyed by `${file_hash}:${model}:${schema_version}`. */
  extractionCache: Record<string, string>;
  /** Demo-only switches to rehearse outages (Settings → Reliability). */
  simulateOutage: Record<ServiceName, boolean>;
  /** Gmail history id of the last import (own workspace), so the next import only fetches new messages. */
  emailCursor: string | null;
};

export function emptyOps(): Ops {
  return {
    jobs: [],
    aiUsage: [],
    extractionCache: {},
    simulateOutage: { anthropic: false, gmail: false, sheets: false, drive: false },
    emailCursor: null,
  };
}

export function monthToDateUsd(ops: Ops, today: string): number {
  const month = today.slice(0, 7);
  return ops.aiUsage.filter((u) => u.at.slice(0, 7) === month).reduce((s, u) => s + u.cost_usd, 0);
}
