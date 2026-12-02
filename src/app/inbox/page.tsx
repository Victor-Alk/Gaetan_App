'use client';
/**
 * Documents → À traiter. One focal point: the drop zone (files, a pasted message, a photo on a
 * phone, or "Importer mes e-mails" once Google is connected). Below it, what is being read or
 * needs a retry, what waits for the trader's check, and what was filed recently. Demo samples sit
 * in a collapsible section at the end.
 *
 * In his own workspace with Google connected, originals also go to Google Drive (usePipeline with
 * the provider's DriveTarget); the e-mail import and its automatic run live in GoogleProvider.
 */
import { Camera, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, ClipboardPaste, Clock3, Copy as CopyIcon, Download, FileUp, Inbox as InboxIcon, Loader2, Play, RotateCw, ShieldAlert, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AiStatusLine, FileGlyph, JobProgress, MatchBadge } from '@/components/documents/parts';
import { EmailImportButton, EmailImportStatus } from '@/components/google/EmailImport';
import { useGoogle } from '@/components/google/GoogleProvider';
import { EVENT_LABELS, JOB_STATUS } from '@/components/documents/labels';
import { translateError } from '@/components/documents/translate';
import { TextArea, SelectField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, Section, cx } from '@/components/ui/ui';
import { DocumentType, label } from '@/lib/domain/enums';
import type { ExtractionReview } from '@/lib/domain/schemas';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { ProcessingJob } from '@/lib/ops';
import { SAMPLE_FILES } from '@/lib/pipeline/samples';
import { usePipeline } from '@/lib/pipeline/usePipeline';
import { routes } from '@/lib/routes';
import { publicUrl } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,.csv,.eml,application/pdf,image/jpeg,image/png,message/rfc822,text/csv';

/** Document types too generic to describe a document on their own: the event read says more. */
const GENERIC_TYPES = new Set(['correspondence', 'other', 'unknown', 'bank_document']);

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    setMatch(m.matches);
    const h = (e: MediaQueryListEvent) => setMatch(e.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [query]);
  return match;
}

const isRunning = (j: ProcessingJob) => j.status === 'processing' || j.status === 'extracted' || j.status === 'synchronising';
const needsRetry = (j: ProcessingJob) => j.status === 'failed' || j.status === 'retry_scheduled' || j.status === 'pending';
const isDuplicate = (j: ProcessingJob) => j.status === 'completed' && !j.extraction_id && j.steps.some((s) => s.name === 'duplicate_check' && s.note === 'Already in TradeDesk');

function Inbox() {
  const { t, lang } = useT();
  const { db, ops, index, workspace } = useWorkspace();
  const toast = useToast();
  const { drive } = useGoogle();
  const pipeline = usePipeline({ drive });
  const params = useSearchParams();
  const presetDeal = params?.get('deal') ?? null;
  const deal = presetDeal ? (index.deals.get(presetDeal) ?? null) : null;
  const [busy, setBusy] = useState(0);
  const [paste, setPaste] = useState(false);
  // Phones and tablets get a camera button (a second file input that opens the back camera).
  const phone = useMediaQuery('(max-width: 639px), (pointer: coarse)');

  const run = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      setBusy((n) => n + files.length);
      try {
        await pipeline.processFiles(files, deal?.deal_id ?? null, (o) => {
          setBusy((n) => Math.max(0, n - 1));
          if (o.duplicateOf) toast(t(`“${o.filename}” is already in TradeDesk: nothing was created.`, `« ${o.filename} » est déjà dans TradeDesk : rien n’a été créé.`), 'info');
          else if (o.status === 'failed') toast(translateError(o.message ?? '', lang), 'alert');
          else if (o.status === 'retry_scheduled') toast(t(`“${o.filename}” will be retried.`, `« ${o.filename} » sera retraité.`), 'wait');
          else if (o.autoApplied) toast(t(`“${o.filename}” filed and safe updates applied.`, `« ${o.filename} » classé et mises à jour sûres appliquées.`), 'ok');
          else if (o.status === 'awaiting_review') toast(t(`“${o.filename}” is ready for your review.`, `« ${o.filename} » est prêt à vérifier.`), 'ok');
        });
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'alert');
      } finally {
        setBusy(0);
      }
    },
    [pipeline, deal, toast, t, lang],
  );

  const trySample = async (file: string) => {
    try {
      const res = await fetch(publicUrl(`demo-docs/samples/${file}`));
      if (!res.ok) throw new Error(`${res.status}`);
      const blob = await res.blob();
      await run([new File([blob], file, { type: file.endsWith('.eml') ? 'message/rfc822' : 'application/pdf' })]);
    } catch {
      toast(t('The sample file could not be loaded.', 'Le fichier d’exemple n’a pas pu être chargé.'), 'alert');
    }
  };

  // Automatic retries with back-off, while this page is open.
  const retrying = useRef(false);
  useEffect(() => {
    const id = setInterval(() => {
      if (retrying.current) return;
      const due = ops.jobs.find((j) => j.status === 'retry_scheduled' && j.next_retry_at && j.next_retry_at <= new Date().toISOString() && j.attempts < 6);
      if (!due) return;
      retrying.current = true;
      void pipeline.retry(due).finally(() => {
        retrying.current = false;
      });
    }, 15_000);
    return () => clearInterval(id);
  }, [ops.jobs, pipeline]);

  const pending = useMemo(
    () => db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).sort((a, b) => b.extraction_date.localeCompare(a.extraction_date)),
    [db.extractionReviews],
  );
  // What happened to recent uploads that is not already listed below: reading in progress,
  // failures to retry, and files that were already in TradeDesk.
  const activity = useMemo(() => {
    const live = ops.jobs.filter((j) => isRunning(j) || needsRetry(j));
    const dups = ops.jobs.filter(isDuplicate).slice(0, 4);
    return ops.jobs.filter((j) => live.includes(j) || dups.includes(j));
  }, [ops.jobs]);
  const filed = useMemo(
    () =>
      db.extractionReviews
        .filter((r) => (r.review_status === 'approved' || r.review_status === 'partially_approved') && r.reviewed_at && r.document_id)
        .sort((a, b) => (b.reviewed_at ?? '').localeCompare(a.reviewed_at ?? ''))
        .slice(0, 8),
    [db.extractionReviews],
  );

  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-3">
        <DropZone busy={busy} phone={phone} onFiles={(f) => void run(f)} onPaste={() => setPaste(true)} presetDeal={presetDeal} dealRef={deal?.deal_reference ?? null} />
        <div className="flex flex-col gap-1.5 px-1">
          <EmailImportStatus />
          <AiStatusLine />
        </div>
      </div>

      {activity.length ? (
        <Section title={t('Latest uploads', 'Derniers dépôts')}>
          <Card padded={false}>
            <ul className="divide-y divide-line">
              {activity.map((j) => (
                <ActivityRow key={j.job_id} job={j} />
              ))}
            </ul>
          </Card>
        </Section>
      ) : null}

      <div className="grid grid-cols-1 gap-9 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] lg:gap-10">
        <Section
          title={
            <span className="inline-flex items-center gap-2">
              {t('To check', 'À vérifier')}
              {pending.length ? <Badge tone="wait">{pending.length}</Badge> : null}
            </span>
          }
          description={t('Nothing is saved before you approve it.', 'Rien n’est enregistré avant votre accord.')}
        >
          <Card padded={false}>
            {pending.length ? (
              <ul className="divide-y divide-line">
                {pending.map((r) => (
                  <ReviewRow key={r.extraction_id} review={r} />
                ))}
              </ul>
            ) : (
              <EmptyState icon={<InboxIcon size={26} strokeWidth={1.6} />} title={t('Nothing to check', 'Rien à vérifier')}>
                {t('Documents you drop above appear here once they are read.', 'Les documents déposés ci-dessus apparaissent ici une fois lus.')}
              </EmptyState>
            )}
          </Card>
        </Section>

        <Section title={t('Recently filed', 'Classés récemment')}>
          {filed.length ? (
            <ul className="flex flex-col">
              {filed.map((r) => {
                const doc = r.document_id ? index.documents.get(r.document_id) : null;
                const d = doc?.deal_id ? index.deals.get(doc.deal_id) : null;
                return (
                  <li key={r.extraction_id} className="flex items-start gap-2.5 border-b border-line/80 py-2.5 last:border-0">
                    <CheckCircle2 size={16} strokeWidth={1.8} className="mt-[2px] shrink-0 text-ok" />
                    <div className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-[14.5px] text-ink">{doc?.original_filename ?? label(DocumentType, r.document_type, lang)}</div>
                        <div className="text-[13.5px] text-muted">
                          {label(DocumentType, r.document_type, lang)}, {fmtDate(r.reviewed_at, lang)}
                        </div>
                      </div>
                      {d ? (
                        <Link href={routes.deal(d.deal_id, 'documents')} className="shrink-0 text-[14px] font-medium text-accent hover:underline sm:pt-[1px]">
                          {d.deal_reference}
                        </Link>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-[14px] text-muted">{t('Approved documents will be listed here.', 'Les documents approuvés seront listés ici.')}</p>
          )}
        </Section>
      </div>

      {workspace === 'demo' ? <Samples busy={busy > 0} onTry={(f) => void trySample(f)} /> : null}

      <PasteModal open={paste} onClose={() => setPaste(false)} dealId={deal?.deal_id ?? null} />
    </div>
  );
}

// ---------------------------------------------------------------- drop zone

function DropZone({ busy, phone, onFiles, onPaste, presetDeal, dealRef }: { busy: number; phone: boolean; onFiles: (files: File[]) => void; onPaste: () => void; presetDeal: string | null; dealRef: string | null }) {
  const { t } = useT();
  const { drive } = useGoogle();
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const take = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    onFiles(files);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    onFiles([...e.dataTransfer.files]);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={onDrop}
      className={cx(
        'relative flex flex-col items-center rounded-[16px] border-[1.5px] border-dashed px-5 pb-8 pt-9 text-center transition-colors sm:px-10 sm:pb-11 sm:pt-12',
        drag ? 'border-accent bg-accent-soft/70' : 'border-line-strong bg-surface',
      )}
    >
      <span className={cx('mb-5 inline-flex size-14 items-center justify-center rounded-full transition-colors', drag ? 'bg-accent text-on-solid' : 'bg-accent-soft text-accent')}>
        {busy ? <Loader2 size={24} className="animate-spin" /> : <FileUp size={24} strokeWidth={1.8} />}
      </span>
      <h1 className="max-w-[30ch] text-[19px] font-semibold leading-snug tracking-[-0.01em] text-ink sm:text-title">
        {drag ? t('Let go to add the files', 'Relâchez pour ajouter les fichiers') : t('Drop a contract, a booking, a bill of lading or an e-mail', 'Déposez un contrat, une réservation, un connaissement ou un e-mail')}
      </h1>
      <p className="mt-2 max-w-[56ch] text-[15px] text-muted">
        {t('TradeDesk reads it, finds the deal and prepares the updates for you to check.', 'TradeDesk le lit, retrouve le contrat et prépare les mises à jour que vous vérifiez.')}
      </p>

      {presetDeal ? (
        dealRef ? (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full bg-accent-soft px-4 py-1.5 text-[14px] text-accent">
            <span>{t(`Files dropped here will be linked to deal ${dealRef}`, `Les fichiers déposés ici seront rattachés au contrat ${dealRef}`)}</span>
            <Link href={routes.inbox()} className="font-semibold underline-offset-2 hover:underline">
              {t('Do not pre-assign', 'Ne pas pré-affecter')}
            </Link>
          </div>
        ) : (
          <div className="mt-4 rounded-full bg-wait-soft px-4 py-1.5 text-[14px] text-wait">{t('The deal in the link was not found; files will be matched automatically.', 'Le contrat du lien est introuvable ; les fichiers seront rattachés automatiquement.')}</div>
        )
      ) : null}

      {busy ? (
        <div role="status" className="mt-6 inline-flex items-center gap-2 text-[15px] font-medium text-info">
          {t(`Reading ${busy} file(s)…`, `Lecture de ${busy} fichier(s)…`)}
        </div>
      ) : null}

      <div className={cx('mt-6 flex w-full flex-col items-stretch gap-2.5 sm:w-auto sm:flex-row sm:items-center sm:justify-center', busy > 0 && 'opacity-60')}>
        {phone ? (
          <Button variant="primary" className="h-12 text-[16px] sm:h-10 sm:text-[15px]" icon={<Camera size={18} />} disabled={!!busy} onClick={() => cameraRef.current?.click()}>
            {t('Photograph a document', 'Photographier un document')}
          </Button>
        ) : null}
        <Button variant={phone ? 'secondary' : 'primary'} className={phone ? 'h-11 sm:h-10' : undefined} icon={<FileUp size={16} />} disabled={!!busy} onClick={() => inputRef.current?.click()}>
          {phone ? t('Choose a file', 'Choisir un fichier') : t('Choose files', 'Choisir des fichiers')}
        </Button>
        <Button variant={phone ? 'ghost' : 'secondary'} className={phone ? 'h-11 sm:h-10' : undefined} icon={<ClipboardPaste size={16} />} onClick={onPaste}>
          {t('Paste a message', 'Coller un message')}
        </Button>
        <EmailImportButton className={phone ? 'h-11 sm:h-10' : undefined} />
      </div>
      <p className="mt-5 text-[13.5px] text-muted">{t('PDF, JPEG, PNG, Word, Excel, CSV or e-mail (EML), up to 25 MB each', 'PDF, JPEG, PNG, Word, Excel, CSV ou e-mail (EML), 25 Mo maximum par fichier')}</p>
      {drive ? <p className="mt-1 text-[13.5px] text-muted">{t('Originals are also kept in your Google Drive.', 'Les originaux sont aussi gardés dans votre Google Drive.')}</p> : null}

      <input ref={inputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => take(e.target)} />
      {phone ? <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" aria-label={t('Photograph a document', 'Photographier un document')} onChange={(e) => take(e.target)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------- rows

function ReviewRow({ review: r }: { review: ExtractionReview }) {
  const { t, l, lang } = useT();
  const { index, today } = useWorkspace();
  const doc = r.document_id ? index.documents.get(r.document_id) : null;
  const dealRef = r.proposed_deal_id ? index.deals.get(r.proposed_deal_id)?.deal_reference : null;
  const event = r.commercial_event && EVENT_LABELS[r.commercial_event] ? l(EVENT_LABELS[r.commercial_event]) : null;
  const what = GENERIC_TYPES.has(r.document_type) && event ? event : label(DocumentType, r.document_type, lang);
  return (
    <li>
      <Link href={routes.review(r.extraction_id)} className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3.5 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-canvas/60 sm:items-center sm:px-5">
        <FileGlyph name={doc?.original_filename ?? null} />
        <div className="min-w-0">
          <div className="break-words text-[15px] font-medium leading-snug text-ink">{doc?.original_filename ?? t('Message', 'Message')}</div>
          <div className="mt-0.5 text-[13.5px] text-muted">
            {what}, {fmtRelative(r.extraction_date.slice(0, 10), today, lang)}
          </div>
          {r.injection_warnings.length ? (
            <div className="mt-1 inline-flex items-center gap-1 text-[13.5px] font-medium text-alert">
              <ShieldAlert size={13} />
              {t('Suspicious instructions found', 'Instructions suspectes trouvées')}
            </div>
          ) : null}
        </div>
        <ChevronRight size={18} aria-hidden className="col-start-3 row-start-1 mt-2 text-faint sm:hidden" />
        <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 sm:col-span-1 sm:col-start-3 sm:row-start-1 sm:flex-nowrap sm:justify-end">
          <MatchBadge level={r.match_level} />
          {dealRef ? <span className="whitespace-nowrap text-[14px] font-medium text-ink-2">{dealRef}</span> : r.match_level === 'multiple' && r.candidate_deal_ids.length > 1 ? <span className="whitespace-nowrap text-[14px] text-muted">{t(`${r.candidate_deal_ids.length} deals`, `${r.candidate_deal_ids.length} contrats`)}</span> : null}
          <span className="sr-only sm:hidden">{t('Review', 'Vérifier')}</span>
          <span className="ml-2 hidden h-8 items-center rounded-[var(--radius-control)] bg-accent-soft px-3 text-[14px] font-semibold text-accent transition-colors group-hover:bg-accent group-hover:text-on-solid sm:inline-flex">
            {t('Review', 'Vérifier')}
          </span>
        </div>
      </Link>
    </li>
  );
}

function ActivityRow({ job }: { job: ProcessingJob }) {
  const { t, l, lang } = useT();
  const { index, db } = useWorkspace();
  const { drive } = useGoogle();
  const pipeline = usePipeline({ drive });
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const doc = job.document_id ? index.documents.get(job.document_id) : null;
  const duplicate = isDuplicate(job);
  const running = isRunning(job);
  const retry = needsRetry(job);
  const dealRef = doc?.deal_id ? index.deals.get(doc.deal_id)?.deal_reference : null;
  const st = JOB_STATUS[job.status];
  const aiStep = job.steps.find((s) => s.name === 'ai_extraction' && s.status === 'failed') || job.status === 'pending';
  const go = async (skipAi: boolean) => {
    setBusy(true);
    try {
      const o = await pipeline.retry(job, skipAi);
      if (o.status === 'failed' || o.status === 'retry_scheduled') toast(translateError(o.message ?? '', lang), 'alert');
      else toast(t('Processed.', 'Traité.'), 'ok');
    } finally {
      setBusy(false);
    }
  };
  const icon = running ? <Loader2 size={17} className="animate-spin text-info" /> : duplicate ? <CopyIcon size={16} className="text-info" /> : job.status === 'failed' ? <CircleAlert size={17} className="text-alert" /> : <Clock3 size={17} className="text-wait" />;
  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-start sm:gap-3.5 sm:px-5">
      <span aria-hidden className="hidden size-9 shrink-0 items-center justify-center rounded-[10px] bg-sunken sm:inline-flex">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="min-w-0 break-words text-[15px] font-medium text-ink">{job.filename ?? t('Message', 'Message')}</span>
          {duplicate ? <Badge tone="info">{t('Already in TradeDesk', 'Déjà dans TradeDesk')}</Badge> : running ? null : <Badge tone={st.tone}>{l(st.label)}</Badge>}
        </div>
        <div className="mt-1">
          {running ? (
            <JobProgress steps={job.steps} running />
          ) : duplicate ? (
            <div className="text-[14px] text-muted">
              {t('Nothing was created. ', 'Rien n’a été créé. ')}
              {doc?.deal_id ? (
                <Link href={routes.deal(doc.deal_id, 'documents')} className="font-medium text-accent hover:underline">
                  {t(`See it in ${dealRef ?? 'the deal'}`, `Le voir dans ${dealRef ?? 'le contrat'}`)}
                </Link>
              ) : doc ? (
                (() => {
                  const r = db.extractionReviews.find((x) => x.document_id === doc.document_id);
                  return r ? (
                    <Link href={routes.review(r.extraction_id)} className="font-medium text-accent hover:underline">
                      {t('Open the existing document', 'Ouvrir le document existant')}
                    </Link>
                  ) : null;
                })()
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {job.last_error ? <p className="text-[14px] text-ink-2">{translateError(job.last_error, lang)}</p> : null}
              {job.steps.some((s) => s.status === 'failed') ? <JobProgress steps={job.steps} running={false} /> : null}
              {job.status === 'retry_scheduled' && job.next_retry_at ? (
                <p className="text-[13.5px] text-muted">
                  {t(
                    `Next automatic try at ${new Date(job.next_retry_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, attempt ${job.attempts}`,
                    `Prochain essai automatique à ${new Date(job.next_retry_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}, essai ${job.attempts}`,
                  )}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {retry ? (
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <Button size="sm" variant="primary" icon={<RotateCw size={13} />} disabled={busy} onClick={() => void go(false)}>
            {t('Retry now', 'Réessayer')}
          </Button>
          {aiStep ? (
            <Button size="sm" disabled={busy} onClick={() => void go(true)}>
              {t('Continue without AI', 'Continuer sans IA')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={busy} onClick={() => pipeline.dismissJob(job.job_id)}>
            {t('Remove', 'Retirer')}
          </Button>
        </div>
      ) : duplicate ? (
        <button type="button" onClick={() => pipeline.dismissJob(job.job_id)} aria-label={t('Hide this line', 'Masquer cette ligne')} className="hidden size-8 shrink-0 items-center justify-center self-center rounded-md text-faint hover:bg-sunken hover:text-ink-2 sm:inline-flex">
          <X size={15} />
        </button>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------- demo samples

function Samples({ busy, onTry }: { busy: boolean; onTry: (file: string) => void }) {
  const { t, lang } = useT();
  return (
    <details className="group rounded-[var(--radius-card)] bg-surface/55 ring-1 ring-inset ring-line open:bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <div className="text-heading font-semibold text-ink">{t('Sample documents (fictional)', 'Documents d’exemple (fictifs)')}</div>
          <div className="text-[14px] text-muted">{t(`${SAMPLE_FILES.length} scenarios to see each automation`, `${SAMPLE_FILES.length} scénarios pour voir chaque automatisme`)}</div>
        </div>
        <ChevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-line px-4 pb-3 pt-3 sm:px-5">
        <p className="mb-2 max-w-[75ch] text-[14px] text-muted">
          {t('Try them in this order. “Try” reads the file straight away; you can also download it and drop it above.', 'Essayez-les dans cet ordre. « Essayer » lit le fichier tout de suite ; vous pouvez aussi le télécharger puis le déposer ci-dessus.')}
        </p>
        <ol className="divide-y divide-line">
          {SAMPLE_FILES.map((s) => (
            <li key={`${s.order}-${s.file}`} className="flex items-start gap-3 py-3 sm:items-center">
              <span className="mt-[1px] w-5 shrink-0 text-right text-[13.5px] font-medium text-faint font-tabular sm:mt-0">{s.order}</span>
              <div className="min-w-0 flex-1">
                <div className="break-all text-[14.5px] font-medium text-ink-2">{s.file}</div>
                <div className="text-[14px] text-muted">{s.scenario[lang]}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button size="sm" variant="subtle" icon={<Play size={13} />} disabled={busy} onClick={() => onTry(s.file)}>
                  {t('Try', 'Essayer')}
                </Button>
                <a href={publicUrl(`demo-docs/samples/${s.file}`)} download aria-label={t(`Download ${s.file}`, `Télécharger ${s.file}`)} title={t('Download', 'Télécharger')} className="inline-flex size-8 items-center justify-center rounded-[var(--radius-control)] text-muted hover:bg-sunken hover:text-ink">
                  <Download size={15} />
                </a>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- paste

function PasteModal({ open, onClose, dealId }: { open: boolean; onClose: () => void; dealId: string | null }) {
  const { t, lang } = useT();
  const { drive } = useGoogle();
  const pipeline = usePipeline({ drive });
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [kind, setKind] = useState<'email' | 'whatsapp' | 'message'>('email');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!text?.trim()) return;
    setBusy(true);
    try {
      const o = await pipeline.processPasted(text, kind, dealId);
      if (o.duplicateOf) toast(t('This text is already in TradeDesk.', 'Ce texte est déjà dans TradeDesk.'), 'info');
      else if (o.status === 'failed' || o.status === 'retry_scheduled') toast(translateError(o.message ?? '', lang), 'alert');
      else toast(t('Message read. Check it in “To check”.', 'Message lu. Vérifiez-le dans « À vérifier ».'), 'ok');
      setText(null);
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Paste an e-mail or WhatsApp message', 'Coller un e-mail ou un message WhatsApp')}
      width="lg"
      footer={
        <>
          <Button variant="ghost" icon={<X size={14} />} onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" disabled={busy || !text?.trim()} onClick={() => void submit()}>
            {busy ? t('Reading…', 'Lecture…') : t('Read the message', 'Lire le message')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <SelectField
          label={t('Where does it come from?', 'D’où vient-il ?')}
          value={kind}
          onChange={(v) => setKind((v ?? 'email') as typeof kind)}
          options={[
            { value: 'email', label: t('E-mail', 'E-mail') },
            { value: 'whatsapp', label: 'WhatsApp' },
            { value: 'message', label: t('Other message', 'Autre message') },
          ]}
        />
        <TextArea
          label={t('Message text', 'Texte du message')}
          value={text}
          onChange={setText}
          rows={12}
          placeholder={t('Paste the whole message, including the sender and the subject if you have them.', 'Collez le message entier, avec l’expéditeur et l’objet si vous les avez.')}
          hint={t('The text goes through the same checks as a document: nothing is changed before you approve it.', 'Le texte passe par les mêmes contrôles qu’un document : rien n’est modifié avant votre approbation.')}
        />
      </div>
    </Modal>
  );
}
