'use client';
import { AlertTriangle, ArrowRight, ClipboardPaste, Download, FileCheck2, FileUp, Inbox as InboxIcon, Play, RotateCw, ShieldAlert, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AiStatusLine, MatchBadge, StepList } from '@/components/documents/parts';
import { EVENT_LABELS, JOB_STATUS } from '@/components/documents/labels';
import { translateError } from '@/components/documents/translate';
import { TextArea, SelectField } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, Notice, PageHeader, cx } from '@/components/ui/ui';
import { DocumentType, label } from '@/lib/domain/enums';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { ProcessingJob } from '@/lib/ops';
import { SAMPLE_FILES } from '@/lib/pipeline/samples';
import { usePipeline } from '@/lib/pipeline/usePipeline';
import { routes } from '@/lib/routes';
import { publicUrl } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,.csv,.eml,application/pdf,image/jpeg,image/png,message/rfc822,text/csv';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Inbox />
    </Suspense>
  );
}

function Inbox() {
  const { t, lang } = useT();
  const { db, ops, index, workspace, today } = useWorkspace();
  const toast = useToast();
  const pipeline = usePipeline();
  const params = useSearchParams();
  const presetDeal = params?.get('deal') ?? null;
  const deal = presetDeal ? (index.deals.get(presetDeal) ?? null) : null;
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const [paste, setPaste] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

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

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    void run([...e.dataTransfer.files]);
  };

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
  const recentJobs = ops.jobs.slice(0, 8);
  const toRetry = ops.jobs.filter((j) => j.status === 'failed' || j.status === 'retry_scheduled' || j.status === 'pending');
  const filed = useMemo(
    () =>
      db.extractionReviews
        .filter((r) => (r.review_status === 'approved' || r.review_status === 'partially_approved') && r.reviewed_at && r.document_id)
        .sort((a, b) => (b.reviewed_at ?? '').localeCompare(a.reviewed_at ?? ''))
        .slice(0, 8),
    [db.extractionReviews],
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Document inbox', 'Boîte de réception')}
        subtitle={t('Drop contracts, bookings, shipping documents or e-mails. TradeDesk reads them, finds the deal and prepares the updates for you to check.', 'Déposez contrats, réservations, documents d’expédition ou e-mails. TradeDesk les lit, retrouve l’affaire et prépare les mises à jour que vous vérifiez.')}
        actions={
          <Button icon={<ClipboardPaste size={15} />} onClick={() => setPaste(true)}>
            {t('Paste a message', 'Coller un message')}
          </Button>
        }
      />
      <AiStatusLine />

      {presetDeal ? (
        deal ? (
          <Notice
            tone="accent"
            title={t(`Files dropped here will be linked to deal ${deal.deal_reference}`, `Les fichiers déposés ici seront rattachés à l’affaire ${deal.deal_reference}`)}
            action={
              <Link href={routes.inbox()} className="text-[12.5px] font-semibold text-accent underline-offset-2 hover:underline">
                {t('Do not pre-assign', 'Ne pas pré-affecter')}
              </Link>
            }
          >
            {t('You will still check every update before it is saved.', 'Vous vérifiez quand même chaque mise à jour avant son enregistrement.')}
          </Notice>
        ) : (
          <Notice tone="wait">{t('The deal in the link was not found; files will be matched automatically.', 'L’affaire du lien est introuvable ; les fichiers seront rattachés automatiquement.')}</Notice>
        )
      ) : null}

      {/* ------------------------------------------------ drop zone */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        className={cx(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed px-4 py-8 text-center transition-colors',
          drag ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface hover:border-accent/60 hover:bg-[#fbfcfa]',
        )}
      >
        <FileUp size={28} className={drag ? 'text-accent' : 'text-faint'} />
        <div className="text-[14.5px] font-semibold text-ink">{busy ? t(`Processing ${busy} file(s)…`, `Traitement de ${busy} fichier(s)…`) : t('Drop files here or click to choose', 'Déposez les fichiers ici ou cliquez pour choisir')}</div>
        <div className="text-[12.5px] text-muted">{t('PDF, JPEG, PNG, Word (DOCX), Excel (XLSX), CSV, e-mail (EML) · up to 25 MB each', 'PDF, JPEG, PNG, Word (DOCX), Excel (XLSX), CSV, e-mail (EML) · 25 Mo maximum par fichier')}</div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void run(files);
          }}
        />
      </div>

      {/* ------------------------------------------------ recent processing */}
      {recentJobs.length ? (
        <Card title={t('Recent processing', 'Traitements récents')} padded={false}>
          <ul className="divide-y divide-line">
            {recentJobs.map((j) => (
              <JobRow key={j.job_id} job={j} />
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* ---------------------------------------------- waiting for review */}
        <Card title={<span className="inline-flex items-center gap-2">{t('Waiting for your review', 'À vérifier')}<Badge tone={pending.length ? 'wait' : 'neutral'}>{pending.length}</Badge></span>} padded={false}>
          {pending.length ? (
            <ul className="divide-y divide-line">
              {pending.map((r) => {
                const doc = r.document_id ? index.documents.get(r.document_id) : null;
                const dealRef = r.proposed_deal_id ? index.deals.get(r.proposed_deal_id)?.deal_reference : null;
                return (
                  <li key={r.extraction_id} className="@container">
                    <Link href={routes.review(r.extraction_id)} className="flex flex-col gap-1.5 px-4 py-3 hover:bg-[#fbfcfa] @[34rem]:flex-row @[34rem]:items-center @[34rem]:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-[13.5px] font-medium text-ink">{doc?.original_filename ?? t('Message', 'Message')}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                          <span>{label(DocumentType, r.document_type, lang)}</span>
                          {r.commercial_event && EVENT_LABELS[r.commercial_event] ? <span>· {EVENT_LABELS[r.commercial_event][lang]}</span> : null}
                          <span>· {fmtRelative(r.extraction_date.slice(0, 10), today, lang)}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.injection_warnings.length ? (
                          <Badge tone="alert" title={t('Suspicious instructions found in the document', 'Instructions suspectes trouvées dans le document')}>
                            <ShieldAlert size={12} />
                            {r.injection_warnings.length}
                          </Badge>
                        ) : null}
                        {r.ambiguities.length ? (
                          <Badge tone="wait" title={t('Points to check', 'Points à vérifier')}>
                            <AlertTriangle size={12} />
                            {r.ambiguities.length}
                          </Badge>
                        ) : null}
                        <MatchBadge level={r.match_level} />
                        {dealRef ? <Badge tone="neutral">{dealRef}</Badge> : r.candidate_deal_ids.length > 1 && r.match_level === 'multiple' ? <Badge tone="neutral">{t(`${r.candidate_deal_ids.length} deals`, `${r.candidate_deal_ids.length} affaires`)}</Badge> : null}
                        <ArrowRight size={15} className="hidden text-faint @[34rem]:block" />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState icon={<InboxIcon size={26} />} title={t('Nothing to review', 'Rien à vérifier')}>
              {t('New documents appear here after they are read.', 'Les nouveaux documents apparaissent ici une fois lus.')}
            </EmptyState>
          )}
        </Card>

        <div className="flex flex-col gap-5">
          {/* -------------------------------------------- jobs to retry */}
          {toRetry.length ? (
            <Card title={t('Needs attention', 'À reprendre')} padded={false}>
              <ul className="divide-y divide-line">
                {toRetry.map((j) => (
                  <RetryRow key={j.job_id} job={j} />
                ))}
              </ul>
            </Card>
          ) : null}

          {/* -------------------------------------------- recently filed */}
          <Card title={t('Recently filed', 'Classés récemment')} padded={false}>
            {filed.length ? (
              <ul className="divide-y divide-line">
                {filed.map((r) => {
                  const doc = r.document_id ? index.documents.get(r.document_id) : null;
                  const d = doc?.deal_id ? index.deals.get(doc.deal_id) : null;
                  return (
                    <li key={r.extraction_id} className="flex items-center gap-2 px-4 py-2.5">
                      <FileCheck2 size={15} className="shrink-0 text-ok" />
                      <div className="min-w-0 flex-1">
                        <div className="break-words text-[13px] text-ink">{doc?.original_filename ?? label(DocumentType, r.document_type, lang)}</div>
                        <div className="text-[11.5px] text-muted">
                          {label(DocumentType, r.document_type, lang)} · {fmtDate(r.reviewed_at, lang)}
                        </div>
                      </div>
                      {d ? (
                        <Link href={routes.deal(d.deal_id, 'documents')} className="shrink-0 text-[12.5px] font-medium text-accent hover:underline">
                          {d.deal_reference}
                        </Link>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-4 py-4 text-[13px] text-muted">{t('Approved documents will be listed here.', 'Les documents approuvés seront listés ici.')}</p>
            )}
          </Card>
        </div>
      </div>

      {/* ------------------------------------------------ demo samples */}
      {workspace === 'demo' ? (
        <Card title={t('Sample documents (fictional)', 'Documents d’exemple (fictifs)')} padded={false}>
          <p className="border-b border-line px-4 py-2.5 text-[12.5px] text-muted">
            {t('Try them in this order to see each automation. “Try” processes the file directly; you can also download it and drop it above.', 'Essayez-les dans cet ordre pour voir chaque automatisme. « Essayer » traite le fichier directement ; vous pouvez aussi le télécharger puis le déposer ci-dessus.')}
          </p>
          <ol className="divide-y divide-line">
            {SAMPLE_FILES.map((s) => (
              <li key={`${s.order}-${s.file}`} className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center">
                <span className="w-6 shrink-0 text-[12px] font-semibold text-faint">{s.order}.</span>
                <div className="min-w-0 flex-1">
                  <div className="break-all font-mono text-[12px] text-ink-2">{s.file}</div>
                  <div className="text-[12.5px] text-muted">{s.scenario[lang]}</div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" variant="subtle" icon={<Play size={13} />} disabled={busy > 0} onClick={() => void trySample(s.file)}>
                    {t('Try', 'Essayer')}
                  </Button>
                  <a href={publicUrl(`demo-docs/samples/${s.file}`)} download className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium text-ink-2 ring-1 ring-inset ring-line-strong hover:bg-sunken">
                    <Download size={13} />
                    <span className="sr-only sm:not-sr-only">{t('Download', 'Télécharger')}</span>
                  </a>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      <PasteModal open={paste} onClose={() => setPaste(false)} dealId={deal?.deal_id ?? null} />
    </div>
  );
}

function JobRow({ job }: { job: ProcessingJob }) {
  const { t, l, lang } = useT();
  const { index, db } = useWorkspace();
  const review = job.extraction_id ? db.extractionReviews.find((r) => r.extraction_id === job.extraction_id) : null;
  const doc = job.document_id ? index.documents.get(job.document_id) : null;
  const duplicate = job.status === 'completed' && !job.extraction_id && job.steps.some((s) => s.name === 'duplicate_check' && s.note === 'Already in TradeDesk');
  const dealRef = review?.proposed_deal_id ? index.deals.get(review.proposed_deal_id)?.deal_reference : doc?.deal_id ? index.deals.get(doc.deal_id)?.deal_reference : null;
  const st = JOB_STATUS[job.status];
  const running = job.status === 'processing' || job.status === 'extracted' || job.status === 'synchronising';
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 break-words text-[13.5px] font-medium text-ink">{job.filename ?? t('Message', 'Message')}</span>
        {duplicate ? <Badge tone="info">{t('Already in TradeDesk', 'Déjà dans TradeDesk')}</Badge> : <Badge tone={st.tone}>{l(st.label)}</Badge>}
      </div>
      <StepList steps={job.steps} running={running} />
      {duplicate && doc ? (
        <div className="text-[12.5px] text-muted">
          {t('Nothing was created. ', 'Rien n’a été créé. ')}
          {doc.deal_id ? (
            <Link href={routes.deal(doc.deal_id, 'documents')} className="font-medium text-accent hover:underline">
              {t(`See it in ${dealRef ?? 'the deal'}`, `Le voir dans ${dealRef ?? 'l’affaire'}`)}
            </Link>
          ) : (
            (() => {
              const r = db.extractionReviews.find((x) => x.document_id === doc.document_id);
              return r ? (
                <Link href={routes.review(r.extraction_id)} className="font-medium text-accent hover:underline">
                  {t('Open the existing document', 'Ouvrir le document existant')}
                </Link>
              ) : null;
            })()
          )}
        </div>
      ) : review ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
          <span className="text-ink-2">{label(DocumentType, review.document_type, lang)}</span>
          <MatchBadge level={review.match_level} />
          {dealRef ? <span className="font-medium text-ink-2">{dealRef}</span> : null}
          {review.review_status === 'pending' ? (
            <Link href={routes.review(review.extraction_id)} className="ml-auto inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              {t('Review', 'Vérifier')}
              <ArrowRight size={13} />
            </Link>
          ) : doc?.deal_id ? (
            <Link href={routes.deal(doc.deal_id, 'documents')} className="ml-auto font-medium text-accent hover:underline">
              {t('Open the deal', 'Ouvrir l’affaire')}
            </Link>
          ) : null}
        </div>
      ) : job.last_error ? (
        <div className="text-[12.5px] text-alert">{translateError(job.last_error, lang)}</div>
      ) : null}
    </li>
  );
}

function RetryRow({ job }: { job: ProcessingJob }) {
  const { t, l, lang } = useT();
  const pipeline = usePipeline();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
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
  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-words text-[13px] font-medium text-ink">{job.filename}</span>
        <Badge tone={st.tone}>{l(st.label)}</Badge>
      </div>
      {job.last_error ? <p className="text-[12.5px] text-ink-2">{translateError(job.last_error, lang)}</p> : null}
      {job.status === 'retry_scheduled' && job.next_retry_at ? (
        <p className="text-[11.5px] text-muted">
          {t('Next automatic try', 'Prochain essai automatique')}: {new Date(job.next_retry_at).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })} · {t(`attempt ${job.attempts}`, `essai ${job.attempts}`)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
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
    </li>
  );
}

function PasteModal({ open, onClose, dealId }: { open: boolean; onClose: () => void; dealId: string | null }) {
  const { t, lang } = useT();
  const pipeline = usePipeline();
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
      else toast(t('Message read. Check it in “Waiting for your review”.', 'Message lu. Vérifiez-le dans « À vérifier ».'), 'ok');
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
