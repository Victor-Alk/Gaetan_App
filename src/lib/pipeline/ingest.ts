/**
 * Steps 12–13: write the document row and its pending review in one transaction, or apply safe
 * updates automatically when — and only when — the match is strong, nothing conflicts, nothing is
 * ambiguous, no injection was detected and Settings allow automatic application.
 */
import { storedFilename } from '../domain/catalog';
import { blankRow } from '../domain/fields';
import type { ProposedField } from '../domain/schemas';
import type { AppSettings } from '../settings';
import type { NewRow, TradeStore } from '../store/store';
import { applyReview, isSafeField, type ApplyResult } from './apply';
import { PIPELINE_SCHEMA_VERSION, type Analysis, type Mailbox, type SourceMeta } from './types';

export type IngestArgs = {
  analysis: Analysis;
  meta: SourceMeta;
  fileHash: string | null;
  pageCount: number | null;
  /** The copy of the original in Google Drive, when it was uploaded (RunnerDeps.saveFile). */
  driveFileId?: string | null;
  driveFileUrl?: string | null;
  today: string;
  settings: AppSettings;
};

export type IngestResult = { documentId: string; extractionId: string; autoApplied: boolean; apply: ApplyResult | null };

export function canAutoApply(a: Analysis, settings: AppSettings): boolean {
  return (
    settings.ai.auto_extract === true &&
    a.relevant &&
    a.match.level === 'strong' &&
    a.fields.length > 0 &&
    !a.fields.some((f) => f.conflict) &&
    a.ambiguities.length === 0 &&
    a.injectionWarnings.length === 0 &&
    a.fields.some(isSafeField)
  );
}

function mailbox(m: Mailbox): string {
  return [m.name, m.address ? `<${m.address}>` : null].filter(Boolean).join(' ');
}

/** The recipients of an e-mail as one line ("Name <a@b>, c@d"). */
export function recipientsOf(meta: SourceMeta): string {
  return (meta.email?.to ?? [])
    .map((m) => (m.name && m.address ? `${m.name} <${m.address}>` : (m.address ?? m.name ?? '')))
    .filter(Boolean)
    .join(', ');
}

/**
 * The trader sent this e-mail himself. Only the message itself: an e-mail attached to a sent
 * message (e.g. a forwarded one) inherits the direction of its parent but was not sent by him.
 */
export function sentByTrader(meta: SourceMeta): boolean {
  return meta.direction === 'outgoing' && !!meta.email && !meta.parentEmailId;
}

/**
 * Information about the e-mail itself, shown on the review and kept when it is reprocessed (every
 * field starts with "email_"). A message the trader SENT also carries email_direction = 'outgoing'
 * and its recipients (email_to), which apply.ts uses for the Communications row.
 */
function emailInfo(meta: SourceMeta): ProposedField[] {
  if (!meta.email) return [];
  const base = { target: 'document' as const, page: null, certainty: 'explicit' as const, confidence: 'high' as const, alternatives: [], existing_value: null, conflict: false };
  const from = mailbox(meta.email.from);
  const to = recipientsOf(meta);
  const outgoing = sentByTrader(meta);
  return [
    ...(from ? [{ ...base, field: 'email_from', value: from, evidence: `From: ${from}` }] : []),
    ...(outgoing && to ? [{ ...base, field: 'email_to', value: to, evidence: `To: ${to}` }] : []),
    ...(meta.email.subject ? [{ ...base, field: 'email_subject', value: meta.email.subject, evidence: `Subject: ${meta.email.subject}` }] : []),
    ...(outgoing ? [{ ...base, field: 'email_direction', value: 'outgoing', evidence: 'Sent from your mailbox' }] : []),
  ];
}

export function ingest(store: TradeStore, args: IngestArgs): IngestResult {
  const { analysis: a, meta, settings } = args;
  const documentId = store.newId('DC');
  const extractionId = store.newId('EX');
  const w = { actor: 'system' as const, source: `extraction:${extractionId}` };
  const reasons = [...a.match.reasons];
  if (a.contractRelation) reasons.push(a.contractRelation.note);
  if (a.proposedNewDealReference) reasons.push(`New deal proposed: ${a.proposedNewDealReference}`);
  const fields = [...emailInfo(meta), ...a.fields];
  const name = meta.filename ?? (meta.email?.subject ? `${meta.email.subject}.eml` : `message-${args.today}.txt`);
  // Mailbox ids (Gmail) win over the RFC Message-ID: the Gmail importer looks documents up by them.
  const sourceEmailId = meta.sourceEmailId ?? meta.email?.messageId ?? meta.parentEmailId ?? null;
  const sourceThreadId = meta.sourceThreadId ?? meta.email?.threadId ?? meta.parentThreadId ?? null;
  // ...and the RFC Message-ID is then kept in the notes, so the message can still be found.
  const rfcId = meta.email ? meta.email.messageId : (meta.parentEmailId ?? null);
  const subject = meta.email?.subject ? ` — “${meta.email.subject}”` : '';
  const noteParts = [
    a.classification.reason ? `Classified: ${a.classification.reason}` : null,
    meta.email
      ? sentByTrader(meta)
        ? `E-mail sent to ${meta.email.to.map((m) => m.address ?? m.name).filter(Boolean).join(', ') || 'unknown recipients'}${subject}`
        : `E-mail from ${meta.email.from.address ?? meta.email.from.name ?? 'unknown sender'}${subject}`
      : null,
    meta.parentEmailId ? 'Attachment of an e-mail' : null,
    rfcId && sourceEmailId !== rfcId ? `Message-ID: ${rfcId}` : null,
  ].filter(Boolean);

  const result = store.transaction((s) => {
    s.insert(
      'documents',
      blankRow('documents', {
        document_id: documentId,
        document_type: a.classification.type,
        document_stage: a.classification.stage,
        document_status: 'received',
        document_version: 1,
        document_reference: a.fields.find((f) => f.target === 'document' && f.field === 'document_reference')?.value as string | null ?? null,
        original_filename: name,
        stored_filename: storedFilename({ dealReference: null, type: a.classification.type, stage: a.classification.stage, version: 1, date: meta.receivedDate, originalFilename: name }),
        received_date: meta.receivedDate,
        source_email_id: sourceEmailId,
        source_thread_id: sourceThreadId,
        drive_file_id: args.driveFileId ?? null,
        drive_file_url: args.driveFileUrl ?? null,
        file_hash: args.fileHash,
        extraction_status: a.relevant || a.fields.length ? 'extracted' : 'skipped',
        review_status: 'pending',
        drive_path: 'TradeDesk/99 - Documents Awaiting Classification',
        mime_type: meta.mime,
        size_bytes: meta.size,
        page_count: args.pageCount,
        notes: noteParts.length ? noteParts.join('\n') : null,
      }) as unknown as NewRow<'documents'>,
      w,
    );
    s.insert(
      'extractionReviews',
      blankRow('extractionReviews', {
        extraction_id: extractionId,
        document_id: documentId,
        source_kind: meta.kind,
        proposed_deal_id: a.match.level === 'strong' || a.match.level === 'probable' ? a.match.dealId : null,
        match_level: a.match.level,
        candidate_deal_ids: a.match.candidates,
        match_reasons: reasons,
        document_type: a.classification.type,
        commercial_event: a.primaryEvent,
        proposed_fields: fields,
        ambiguities: a.ambiguities,
        injection_warnings: a.injectionWarnings,
        extraction_date: new Date().toISOString(),
        model_version: a.modelVersion,
        schema_version: PIPELINE_SCHEMA_VERSION,
        review_status: 'pending',
      }) as unknown as NewRow<'extractionReviews'>,
      w,
    );
    if (!canAutoApply(a, settings)) return { autoApplied: false, apply: null };
    const apply = applyReview(s, { extractionId, mode: 'all_safe', note: 'Applied automatically (Settings → AI: apply safe updates automatically)' }, { today: args.today, settings, actor: a.modelVersion === 'deterministic' ? 'system' : 'ai_extraction' });
    return { autoApplied: true, apply };
  });
  return { documentId, extractionId, ...result };
}
