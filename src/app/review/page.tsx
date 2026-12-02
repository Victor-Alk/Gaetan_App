'use client';
/**
 * Review of one read document. The document on the left; on the right a short sequence:
 *  1. what it is (type, stage), 2. which deal (one sentence, reasons on demand, picker),
 *  3. what will change (grouped by record, read value against recorded value), and the decision
 *  bar kept at the bottom of the screen. On phones the document folds behind "Voir le document".
 *
 * In his own workspace with Google configured, an approved document is then filed in Google Drive
 * (GoogleProvider.fileDocument: now when connected, otherwise at the next connection). Drive
 * errors only show as a toast: they never undo or block the approval.
 */
import { ArrowLeft, Ban, Check, CheckCheck, ChevronDown, FilePlus2, FileText, Info, Pencil, RefreshCw, TextQuote, ShieldAlert, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { DocumentViewer } from '@/components/documents/DocumentViewer';
import { EVENT_LABELS, TARGET_LABELS, fieldLabel, isDateField, isEditableField } from '@/components/documents/labels';
import { AiStatusLine, MatchBadge, WarningList, useFieldDisplay } from '@/components/documents/parts';
import { useGoogle } from '@/components/google/GoogleProvider';
import { translateError, translateNote } from '@/components/documents/translate';
import { SelectField, TextArea } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, cx } from '@/components/ui/ui';
import { Actor, DocumentStage, DocumentType, ReviewStatus, label, type DocumentType as DocType } from '@/lib/domain/enums';
import type { ExtractionReview, ProposedField, TradeDocument } from '@/lib/domain/schemas';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { applyReview, isSafeField, markUnrelated, rejectReview } from '@/lib/pipeline/apply';
import { splitField } from '@/lib/pipeline/records';
import { usePipeline } from '@/lib/pipeline/usePipeline';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ReviewScreen />
    </Suspense>
  );
}

function ReviewScreen() {
  const { t } = useT();
  const params = useSearchParams();
  const id = params?.get('id') ?? '';
  const { db, index } = useWorkspace();
  const review = db.extractionReviews.find((r) => r.extraction_id === id) ?? null;
  const doc = review?.document_id ? (index.documents.get(review.document_id) ?? null) : null;
  if (!review) {
    return (
      <EmptyState title={<h1>{t('This review was not found', 'Cette vérification est introuvable')}</h1>} action={<Link href={routes.inbox()} className="text-[13px] font-medium text-accent hover:underline">{t('Back to the documents to check', 'Retour aux documents à traiter')}</Link>}>
        {t('It may belong to another workspace.', 'Elle appartient peut-être à un autre espace.')}
      </EmptyState>
    );
  }
  // Re-initialise the form whenever the proposals change (after "read again").
  return <Review key={`${review.extraction_id}|${review.extraction_date}|${review.review_status}`} review={review} doc={doc} />;
}

/** Name of the record a group of fields belongs to ("Réservation DMB-260034", "Paiement à créer"). */
function recordTitle(f: ProposedField, ctx: ReturnType<typeof useWorkspace>, t: (en: string, fr: string) => string, lang: 'en' | 'fr', reviewDocId: string | null): string | null {
  const { recordId, newKey } = splitField(f.field);
  const { index, db } = ctx;
  if (newKey) return t('to create', 'à créer');
  if (!recordId) return f.target === 'document' ? t('this document', 'ce document') : f.target === 'deal' ? null : t('to create', 'à créer');
  if (f.target === 'document' && recordId !== reviewDocId) {
    const d = index.documents.get(recordId);
    return d ? `${label(DocumentType, d.document_type, lang).toLowerCase()}${d.document_reference ? ` ${d.document_reference}` : ''}, version ${d.document_version}` : recordId;
  }
  if (f.target === 'booking') return index.bookings.get(recordId)?.booking_reference ?? t('requested', 'demandée');
  if (f.target === 'shipment') return index.shipments.get(recordId)?.shipment_reference ?? recordId;
  if (f.target === 'contract') {
    const c = index.contracts.get(recordId);
    return c ? `${c.contract_reference ?? ''}, version ${c.version_number}` : recordId;
  }
  if (f.target === 'container') return db.containers.find((c) => c.container_id === recordId)?.container_number ?? recordId;
  if (f.target === 'payment') {
    const p = index.payments.get(recordId);
    return p ? `${p.payment_direction === 'incoming' ? t('to receive', 'à recevoir') : t('to pay', 'à payer')}, ${p.currency ?? ''} ${p.amount_due ?? ''}` : recordId;
  }
  return null;
}

/** Deal names often start with the reference; keep what follows it. */
function dealSubtitle(ref: string, name: string | null | undefined): string {
  if (!name) return '';
  return name.startsWith(ref) ? name.slice(ref.length).replace(/^\s*[-–—:]\s*/, '') : name;
}

function Step({ n, title, aside, children }: { n: number; title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <header className="mb-3 flex items-center gap-3">
        <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-[12px] font-semibold text-white font-tabular">
          {n}
        </span>
        <h2 className="min-w-0 flex-1 text-heading font-semibold text-ink">{title}</h2>
        {aside ? <div className="shrink-0">{aside}</div> : null}
      </header>
      <div className="sm:pl-9">{children}</div>
    </section>
  );
}

function Review({ review, doc }: { review: ExtractionReview; doc: TradeDocument | null }) {
  const { t, l, lang } = useT();
  const ws = useWorkspace();
  const { index, db, settings, store, today, views } = ws;
  const router = useRouter();
  const toast = useToast();
  const google = useGoogle();
  const pipeline = usePipeline({ drive: google.drive });
  const show = useFieldDisplay();
  const pending = review.review_status === 'pending';
  const fields = review.proposed_fields;

  const [selected, setSelected] = useState<Set<number>>(() => new Set(fields.map((f, i) => (isSafeField(f) && !(f.target === 'deal' && fields.some((x) => x.target === 'deal' && x.field === 'deal_reference')) ? i : -1)).filter((i) => i >= 0)));
  const [overrides, setOverrides] = useState<Record<number, string | null>>({});
  const [dealId, setDealId] = useState<string | null>(review.proposed_deal_id);
  const [docType, setDocType] = useState<DocType>(review.document_type);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [showDoc, setShowDoc] = useState(false);
  const [changeDeal, setChangeDeal] = useState(false);
  // When the match is not sure, the reasons help the choice: show them from the start.
  const [reasonsOpen] = useState(review.match_level !== 'strong');

  const hasDealFields = fields.some((f) => f.target === 'deal' && f.field === 'deal_reference');
  const proposedRef = fields.find((f) => f.target === 'deal' && f.field === 'deal_reference')?.value as string | undefined;
  const candidates = review.candidate_deal_ids.map((x) => index.deals.get(x)).filter((d): d is NonNullable<typeof d> => !!d);
  const deal = dealId ? (index.deals.get(dealId) ?? null) : null;

  const groups = useMemo(() => {
    const m = new Map<string, number[]>();
    fields.forEach((f, i) => {
      if (f.target === 'deal' && hasDealFields && !dealId) return; // shown in "Create a new deal"
      const { recordId, newKey } = splitField(f.field);
      const k = `${f.target}|${recordId ?? newKey ?? ''}`;
      m.set(k, [...(m.get(k) ?? []), i]);
    });
    return [...m.entries()];
  }, [fields, dealId, hasDealFields]);

  const history = useMemo(
    () => db.activityLog.filter((g) => g.source === `extraction:${review.extraction_id}` || (doc && g.entity_id === doc.document_id)).slice(-60).reverse(),
    [db.activityLog, review.extraction_id, doc],
  );

  const ctx = { today, settings, actor: 'user' as const };
  const fail = (e: unknown) => toast(translateError(e instanceof Error ? e.message : String(e), lang), 'alert');

  const approve = (mode: 'selected' | 'all_safe', createDeal = false) => {
    setBusy(mode);
    try {
      const res = applyReview(
        store,
        {
          extractionId: review.extraction_id,
          mode,
          selected: [...selected],
          overrides: Object.fromEntries(Object.entries(overrides).map(([k, v]) => [Number(k), v])),
          dealId: createDeal ? null : dealId,
          createDeal,
          documentType: docType !== review.document_type ? docType : null,
        },
        ctx,
      );
      const n = res.applied.length + res.created.length;
      toast(t(`Saved: ${n} change(s) recorded.`, `Enregistré : ${n} modification(s).`), 'ok');
      for (const w of res.warnings) toast(translateNote(w, lang), 'wait');
      // Filing in Drive runs after the approval is saved; its errors never undo it.
      if (res.documentId) google.fileDocument(res.documentId);
      if (res.dealId) router.push(routes.deal(res.dealId));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const readAgain = async (opts: { dealId?: string | null; documentType?: DocType | null } = {}) => {
    setBusy('reprocess');
    try {
      await pipeline.reprocess(review.extraction_id, { dealId: opts.dealId ?? dealId, documentType: opts.documentType ?? (docType !== review.document_type ? docType : null) });
      toast(t('Read again: the proposals were updated.', 'Relu : les propositions ont été mises à jour.'), 'ok');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const chooseDeal = (id: string | null) => {
    setDealId(id);
    if (id && id !== review.proposed_deal_id && pending) void readAgain({ dealId: id });
  };

  const toggle = (i: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  const unrelated = () => {
    try {
      markUnrelated(store, review.extraction_id, null, ctx);
      toast(t('Marked unrelated.', 'Marqué non pertinent.'), 'ok');
      router.push(routes.inbox());
    } catch (e) {
      fail(e);
    }
  };

  const decision = useMemo(() => {
    try {
      return review.reviewer_decision ? (JSON.parse(review.reviewer_decision) as { action?: string; applied?: unknown[]; created?: unknown[]; approved_documents?: { document_type: string; reference: string | null; version: number }[]; reason?: string }) : null;
    } catch {
      return null;
    }
  }, [review.reviewer_decision]);

  const safeCount = fields.filter((f) => isSafeField(f) && !(f.target === 'deal' && hasDealFields)).length;
  const openDeals = views.map((v) => v.deal).sort((a, b) => b.deal_reference.localeCompare(a.deal_reference));
  const event = review.commercial_event && EVENT_LABELS[review.commercial_event] ? l(EVENT_LABELS[review.commercial_event]) : null;
  const statusTone = pending ? 'wait' : review.review_status === 'rejected' || review.review_status === 'unrelated' ? 'na' : 'ok';
  const reading = review.model_version === 'deterministic' ? t('text reading', 'lecture du texte') : t(`text and AI reading (${review.model_version.replace('deterministic+', '')})`, `lecture du texte et IA (${review.model_version.replace('deterministic+', '')})`);

  // One sentence that explains the match.
  const choseOther = !!dealId && dealId !== review.proposed_deal_id;
  const matchSentence = choseOther
    ? t('You chose this deal. TradeDesk reads the document again for it.', 'Vous avez choisi cette affaire. TradeDesk relit le document pour elle.')
    : review.match_level === 'strong' && deal
      ? t('A reference written in the document identifies this deal.', 'Une référence écrite dans le document identifie cette affaire.')
      : review.match_level === 'probable' && deal
        ? t('Chosen from company and quantity clues only: confirm it is the right deal.', 'Choisie d’après la société et la quantité seulement : confirmez que c’est la bonne affaire.')
        : review.match_level === 'multiple'
          ? t(`Choose the deal: the document could belong to ${candidates.length || 'several'} deals.`, `Choisissez l’affaire : le document peut appartenir à ${candidates.length || 'plusieurs'} affaires.`)
          : hasDealFields
            ? t(`No existing deal matches. TradeDesk proposes a new deal ${proposedRef ?? ''}.`, `Aucune affaire existante ne correspond. TradeDesk propose une nouvelle affaire ${proposedRef ?? ''}.`)
            : t('Choose the deal this document belongs to, or create one.', 'Choisissez l’affaire de ce document, ou créez-en une.');
  const showCandidates = pending && (candidates.length > 1 || (review.match_level !== 'strong' && candidates.length > 0));
  const showPicker = pending && (review.match_level !== 'strong' || !deal || changeDeal);
  const canCreate = pending && (!deal || review.match_level === 'none' || review.match_level === 'multiple');

  const secondary = (
    <>
      <Button size="sm" variant="ghost" icon={<XCircle size={14} />} disabled={!!busy} onClick={() => setRejectOpen(true)}>
        {t('Reject', 'Rejeter')}
      </Button>
      <Button size="sm" variant="ghost" icon={<Ban size={14} />} disabled={!!busy} onClick={unrelated} title={t('Not related to my business', 'Sans rapport avec mon activité')}>
        {t('Unrelated', 'Sans rapport')}
      </Button>
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <header className="min-w-0">
        <Link href={routes.inbox()} className="mb-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink">
          <ArrowLeft size={15} />
          {t('Documents to check', 'Documents à traiter')}
        </Link>
        <h1 className="break-words text-title font-semibold tracking-[-0.01em] text-ink">{doc?.original_filename ?? label(DocumentType, review.document_type, lang)}</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
          <Badge tone={statusTone}>{label(ReviewStatus, review.review_status, lang)}</Badge>
          <span>{t(`Read on ${fmtDateTime(review.extraction_date, lang)}, ${reading}`, `Lu le ${fmtDateTime(review.extraction_date, lang)}, ${reading}`)}</span>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1fr)]">
        {/* ---------------------------------------------------------- the document */}
        <div className="min-w-0 lg:sticky lg:top-[80px] lg:self-start">
          <button
            type="button"
            onClick={() => setShowDoc((v) => !v)}
            aria-expanded={showDoc}
            className="flex w-full items-center gap-3 rounded-[var(--radius-card)] bg-surface px-4 py-3 text-left shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)] lg:hidden"
          >
            <FileText size={18} className="shrink-0 text-accent" />
            <span className="flex-1 text-[14px] font-medium text-ink">{showDoc ? t('Hide the document', 'Masquer le document') : t('See the document', 'Voir le document')}</span>
            <ChevronDown size={18} className={cx('shrink-0 text-muted transition-transform', showDoc && 'rotate-180')} />
          </button>
          <div className={cx(showDoc ? 'mt-3 block' : 'hidden', 'lg:mt-0 lg:block')}>
            {doc ? (
              <DocumentViewer document={doc} height="min(calc(100vh - 112px), 960px)" />
            ) : (
              <div className="rounded-[var(--radius-card)] bg-sunken/70 px-4 py-6 text-center text-[13px] text-muted">{t('Demonstration record: no file attached', 'Enregistrement de démonstration : aucun fichier joint')}</div>
            )}
          </div>
        </div>

        {/* ---------------------------------------------------------- the sequence */}
        <div className="flex min-w-0 flex-col gap-9">
          {review.injection_warnings.length ? (
            <div className="flex flex-col gap-2.5 rounded-[var(--radius-card)] bg-alert-soft px-4 py-3.5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-alert">
                <ShieldAlert size={17} />
                {t('Suspicious instructions found in this document', 'Instructions suspectes trouvées dans ce document')}
              </div>
              <ul className="flex flex-col gap-1 pl-[25px] text-[13px] text-ink-2">
                {review.injection_warnings.map((w, i) => (
                  <li key={i} className="list-disc">
                    {translateNote(w, lang)}
                  </li>
                ))}
              </ul>
              <p className="pl-[25px] text-[12.5px] text-ink-2">{t('They were ignored: TradeDesk never follows instructions written inside documents. Nothing will be applied automatically.', 'Elles ont été ignorées : TradeDesk ne suit jamais les instructions écrites dans les documents. Rien ne sera appliqué automatiquement.')}</p>
            </div>
          ) : null}

          {/* ------------------------------------------------ 1. what it is */}
          <Step n={1} title={t('What it is', 'Ce que c’est')}>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <SelectField
                label={t('Document type', 'Type de document')}
                value={docType}
                onChange={(v) => v && setDocType(v)}
                options={DocumentType.values.map((v) => ({ value: v, label: label(DocumentType, v, lang) }))}
                disabled={!pending}
              />
              <div className="flex flex-col gap-1">
                <span className="text-[12.5px] font-medium text-ink-2">{t('Stage', 'Étape')}</span>
                <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px]">
                  {doc ? <Badge tone={doc.document_stage === 'draft' ? 'wait' : doc.document_stage === 'unknown' ? 'na' : 'ok'}>{label(DocumentStage, doc.document_stage, lang)}</Badge> : <span className="text-faint">—</span>}
                  {doc?.received_date ? <span className="text-[13px] text-muted">{t(`received ${fmtDate(doc.received_date, lang, { withYear: true })}`, `reçu le ${fmtDate(doc.received_date, lang, { withYear: true })}`)}</span> : null}
                </div>
              </div>
            </div>
            {event ? <p className="mt-3 text-[13.5px] text-ink-2">{t(`TradeDesk reads in it: ${event.toLowerCase()}.`, `TradeDesk y lit : ${event.toLowerCase()}.`)}</p> : null}
            {pending && docType !== review.document_type ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                <Info size={14} />
                {t('The proposals were made for another type.', 'Les propositions ont été faites pour un autre type.')}
                <Button size="sm" variant="subtle" icon={<RefreshCw size={13} />} disabled={!!busy} onClick={() => void readAgain({ documentType: docType })}>
                  {t('Read again as this type', 'Relire avec ce type')}
                </Button>
              </div>
            ) : null}
          </Step>

          {/* ------------------------------------------------ 2. which deal */}
          <Step n={2} title={t('Which deal', 'Quelle affaire')} aside={<MatchBadge level={review.match_level} />}>
            <div className="flex flex-col gap-3">
              <p className="max-w-[62ch] text-[14px] text-ink-2">{matchSentence}</p>
              {deal ? (
                <div className="flex items-center gap-3 rounded-[var(--radius-card)] bg-surface px-4 py-3 shadow-[0_0_0_1px_rgba(19,38,42,0.07)]">
                  <div className="min-w-0 flex-1">
                    <Link href={routes.deal(deal.deal_id)} className="text-[14.5px] font-semibold text-accent hover:underline">
                      {deal.deal_reference}
                    </Link>
                    {dealSubtitle(deal.deal_reference, deal.deal_name) ? <div className="truncate text-[13px] text-muted">{dealSubtitle(deal.deal_reference, deal.deal_name)}</div> : null}
                  </div>
                  {pending && review.match_level === 'strong' && !changeDeal ? (
                    <Button size="sm" variant="ghost" onClick={() => setChangeDeal(true)}>
                      {t('Change', 'Changer')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {review.match_reasons.length ? (
                <details className="group" open={reasonsOpen}>
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
                    {review.match_level === 'strong' ? t('Why this match?', 'Pourquoi ce rattachement ?') : t('What TradeDesk found', 'Ce que TradeDesk a trouvé')}
                    <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
                  </summary>
                  <ul className="mt-2 flex flex-col gap-1.5 text-[13px] text-ink-2">
                    {review.match_reasons.map((r, i) => (
                      <li key={i} className="flex gap-2">
                        <Check size={14} className="mt-[2px] shrink-0 text-faint" />
                        {translateNote(r, lang)}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {showCandidates ? (
                <fieldset className="mt-1 flex flex-col gap-2">
                  <legend className="mb-2 text-[12.5px] font-medium text-ink-2">{t('Possible deals', 'Affaires possibles')}</legend>
                  {candidates.map((c) => (
                    <label
                      key={c.deal_id}
                      className={cx(
                        'flex cursor-pointer items-center gap-3 rounded-[var(--radius-card)] px-4 py-3 text-[13.5px] transition-colors',
                        dealId === c.deal_id ? 'bg-accent-soft shadow-[0_0_0_1.5px_var(--color-accent)]' : 'bg-surface shadow-[0_0_0_1px_rgba(19,38,42,0.08)] hover:shadow-[0_0_0_1px_rgba(19,38,42,0.2)]',
                      )}
                    >
                      <input type="radio" name="deal" checked={dealId === c.deal_id} onChange={() => chooseDeal(c.deal_id)} className="size-4 accent-[var(--color-accent)]" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-ink">{c.deal_reference}</span>
                        <span className="block truncate text-[12.5px] text-muted">{dealSubtitle(c.deal_reference, c.deal_name)}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {showPicker ? (
                <SelectField
                  label={showCandidates ? t('Another deal', 'Une autre affaire') : t('Deal', 'Affaire')}
                  value={dealId && !candidates.some((c) => c.deal_id === dealId) ? dealId : null}
                  onChange={(v) => chooseDeal(v)}
                  placeholder={t('Choose…', 'Choisir…')}
                  options={openDeals.map((d) => ({ value: d.deal_id, label: `${d.deal_reference} — ${dealSubtitle(d.deal_reference, d.deal_name)}` }))}
                />
              ) : null}
              {canCreate ? (
                <div>
                  <Button size="sm" icon={<FilePlus2 size={14} />} disabled={!!busy} onClick={() => setCreateOpen(true)}>
                    {hasDealFields ? t(`Create the new deal ${proposedRef ?? ''}`, `Créer la nouvelle affaire ${proposedRef ?? ''}`) : t('Create a new deal', 'Créer une nouvelle affaire')}
                  </Button>
                </div>
              ) : null}
              {busy === 'reprocess' ? <p className="text-[12.5px] text-info">{t('Reading the document again for this deal…', 'Nouvelle lecture du document pour cette affaire…')}</p> : null}
            </div>
          </Step>

          {review.ambiguities.length ? (
            <div className="flex flex-col gap-2 sm:pl-9">
              <h3 className="text-[13.5px] font-semibold text-ink-2">{t('Points to check', 'Points à vérifier')}</h3>
              <WarningList tone="wait" items={review.ambiguities.map((a) => translateNote(a, lang))} />
            </div>
          ) : null}

          {/* ------------------------------------------------ 3. what will change */}
          <Step
            n={3}
            title={t('What will change', 'Ce qui va changer')}
            aside={
              pending && fields.length ? (
                <span className="text-[12.5px] text-muted font-tabular">
                  {t(`${selected.size} of ${fields.length} ticked`, `${selected.size} sur ${fields.length} cochées`)}
                </span>
              ) : null
            }
          >
            <Card padded={false} className="overflow-hidden">
              {fields.length ? (
                <>
                  <div className="hidden grid-cols-[18px_minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_52px] gap-x-3 border-b border-line bg-canvas/50 px-4 py-2 text-[12px] text-muted sm:grid">
                    <span />
                    <span>{t('Field', 'Champ')}</span>
                    <span>{t('Read in the document', 'Lu dans le document')}</span>
                    <span>{t('In TradeDesk now', 'Dans TradeDesk')}</span>
                    <span />
                  </div>
                  {groups.map(([key, idxs], gi) => {
                    const first = fields[idxs[0]];
                    const rec = recordTitle(first, ws, t, lang, doc?.document_id ?? null);
                    return (
                      <div key={key} className={cx(gi > 0 && 'border-t border-line')}>
                        <div className="px-4 pb-1 pt-3 text-[13px] font-semibold text-ink-2">
                          {l(TARGET_LABELS[first.target])}
                          {rec ? <span className="font-normal text-muted"> {rec}</span> : null}
                        </div>
                        {idxs.map((i) => (
                          <FieldRow key={i} i={i} f={fields[i]} checked={selected.has(i)} onToggle={() => toggle(i)} override={overrides[i]} onEdit={(v) => setOverrides((o) => ({ ...o, [i]: v }))} pending={pending} show={show} />
                        ))}
                      </div>
                    );
                  })}
                </>
              ) : (
                <p className="px-4 py-4 text-[13.5px] text-muted">{t('Nothing could be read automatically. Choose the deal and the type, or mark the document unrelated.', 'Rien n’a pu être lu automatiquement. Choisissez l’affaire et le type, ou marquez le document non pertinent.')}</p>
              )}
            </Card>
            {pending ? (
              <div className="mt-3 flex flex-col gap-1.5 text-[12.5px] text-muted">
                <p>{t('Nothing is saved until you approve. Unticked lines are not applied. Red lines contradict what is already recorded.', 'Rien n’est enregistré avant votre approbation. Les lignes non cochées ne sont pas appliquées. Les lignes rouges contredisent ce qui est déjà enregistré.')}</p>
                <AiStatusLine compact />
              </div>
            ) : null}
          </Step>

          {/* ------------------------------------------------ decision: kept at the bottom of the screen */}
          {pending ? (
            <div className="sticky bottom-[calc(62px+env(safe-area-inset-bottom))] z-20 -mt-4 lg:bottom-4">
              <div className="flex flex-col gap-2 rounded-[14px] bg-surface/95 p-2.5 shadow-[0_10px_30px_rgba(19,38,42,0.14),0_0_0_1px_rgba(19,38,42,0.08)] backdrop-blur sm:flex-row sm:flex-wrap sm:items-center">
                <Button variant="primary" className="h-11 sm:h-10" icon={<Check size={16} />} disabled={!!busy || (!dealId && hasDealFields)} onClick={() => approve('selected')}>
                  {t('Approve ticked', 'Approuver la sélection')}
                </Button>
                <div className="flex gap-2">
                  <Button className="flex-1 sm:flex-none" icon={<CheckCheck size={15} />} disabled={!!busy || !safeCount || !dealId} onClick={() => approve('all_safe')} title={t('Explicit values without conflict', 'Valeurs explicites sans conflit')}>
                    {t(`Approve all safe (${safeCount})`, `Approuver tout le sûr (${safeCount})`)}
                  </Button>
                  <Button variant="ghost" icon={<RefreshCw size={15} />} disabled={!!busy} onClick={() => void readAgain()}>
                    {t('Read again', 'Relire')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
          {pending ? <div className="-mt-7 flex flex-wrap justify-end gap-1">{secondary}</div> : null}
          {pending ? null : decision ? (
            <section className="rounded-[var(--radius-card)] bg-surface px-4 py-3.5 shadow-[0_0_0_1px_rgba(19,38,42,0.07)]">
              <h2 className="text-heading font-semibold text-ink">{t('Decision', 'Décision')}</h2>
              <p className="mt-1 text-[13.5px] text-ink-2">
                {decision.action === 'reject' ? t('Rejected', 'Rejeté') : decision.action === 'mark_unrelated' ? t('Marked unrelated', 'Marqué non pertinent') : t(`Approved: ${decision.applied?.length ?? 0} change(s), ${decision.created?.length ?? 0} record(s) created.`, `Approuvé : ${decision.applied?.length ?? 0} modification(s), ${decision.created?.length ?? 0} enregistrement(s) créé(s).`)}
                {review.reviewed_at ? ` ${t('On', 'Le')} ${fmtDateTime(review.reviewed_at, lang)}.` : ''}
              </p>
              {decision.approved_documents?.length ? (
                <p className="mt-1 text-[13px] text-muted">
                  {t('Approved versions:', 'Versions approuvées :')} {decision.approved_documents.map((d) => `${label(DocumentType, d.document_type as DocType, lang)} ${d.reference ?? ''} v${d.version}`).join(', ')}
                </p>
              ) : null}
              {review.proposed_deal_id ? (
                <Link href={routes.deal(review.proposed_deal_id)} className="mt-2 inline-block text-[13.5px] font-medium text-accent hover:underline">
                  {t('Open the deal', 'Ouvrir l’affaire')}
                </Link>
              ) : null}
            </section>
          ) : null}

          {/* ------------------------------------------------ history */}
          <details className="group sm:pl-9">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-[13.5px] font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
              {t(`History (${history.length})`, `Historique (${history.length})`)}
              <ChevronDown size={15} className="transition-transform group-open:rotate-180" />
            </summary>
            {history.length ? (
              <ol className="scroll-thin mt-3 flex max-h-80 flex-col gap-3 overflow-y-auto border-l border-line pl-4">
                {history.map((h) => (
                  <li key={h.log_id} className="text-[13px]">
                    <div className="text-[12px] text-muted">
                      {fmtDateTime(h.timestamp, lang)}, {label(Actor, h.actor, lang).toLowerCase()}
                    </div>
                    <div className="text-ink-2">
                      {h.action === 'created' ? t(`Created ${h.entity_type}`, `Création ${h.entity_type}`) : h.field ? `${l(fieldLabel(h.field))} : ${show(h.field, h.previous_value)} → ${show(h.field, h.new_value)}` : h.action}
                      {h.notes ? <span className="text-muted"> ({h.notes})</span> : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-[13px] text-muted">{t('No change recorded yet.', 'Aucune modification enregistrée pour l’instant.')}</p>
            )}
          </details>
        </div>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('Create a new deal', 'Créer une nouvelle affaire')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              {t('Cancel', 'Annuler')}
            </Button>
            <Button
              variant="primary"
              disabled={!!busy}
              onClick={() => {
                setCreateOpen(false);
                approve('selected', true);
              }}
            >
              {t('Create the deal and apply the ticked lines', 'Créer l’affaire et appliquer les lignes cochées')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 text-[13.5px]">
          <p className="text-ink-2">{t('The deal is created from the values below, with the contract and the usual required documents of the commodity. You can edit everything afterwards on the deal page.', 'L’affaire est créée à partir des valeurs ci-dessous, avec le contrat et les documents habituellement requis pour la marchandise. Tout reste modifiable ensuite sur la page de l’affaire.')}</p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {fields
              .filter((f) => f.target === 'deal')
              .map((f) => (
                <div key={f.field}>
                  <dt className="text-[12.5px] text-muted">{l(fieldLabel(f.field))}</dt>
                  <dd className="text-ink">{show(f.field, f.value)}</dd>
                </div>
              ))}
          </dl>
          {!fields.some((f) => f.target === 'deal') ? <p className="text-muted">{t('No deal details were read: a deal with the next reference will be created; complete it on the deal page.', 'Aucune information d’affaire lue : une affaire avec la prochaine référence sera créée ; complétez-la sur la page de l’affaire.')}</p> : null}
        </div>
      </Modal>

      <RejectModal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        onConfirm={(reason) => {
          try {
            rejectReview(store, review.extraction_id, reason, ctx);
            toast(t('Rejected.', 'Rejeté.'), 'ok');
            router.push(routes.inbox());
          } catch (e) {
            fail(e);
          }
        }}
      />
    </div>
  );
}

function FieldRow({
  i,
  f,
  checked,
  onToggle,
  override,
  onEdit,
  pending,
  show,
}: {
  i: number;
  f: ProposedField;
  checked: boolean;
  onToggle: () => void;
  override: string | null | undefined;
  onEdit: (v: string | null) => void;
  pending: boolean;
  show: (name: string, v: unknown) => string;
}) {
  const { t, l } = useT();
  const { name } = splitField(f.field);
  const edited = override !== undefined;
  const value = edited ? override : f.value;
  const editable = pending && isEditableField(name);
  const [editing, setEditing] = useState(false);
  const [evidence, setEvidence] = useState(false);
  const unchanged = f.existing_value !== null && !f.conflict && show(name, f.existing_value) === show(name, f.value);
  const fieldName = l(fieldLabel(name));
  const inputCls = 'w-full rounded-[var(--radius-control)] border border-line-strong bg-surface px-2.5 text-[13.5px] focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';
  const notRecorded = f.existing_value === null || f.existing_value === undefined;
  const recorded = notRecorded ? (
    <span className="text-faint" title={t('Not recorded yet', 'Pas encore enregistré')}>
      —
    </span>
  ) : unchanged ? (
    <span className="text-ok">{t('Same', 'Identique')}</span>
  ) : (
    <span className={f.conflict ? 'font-medium text-alert' : 'text-ink-2'}>{show(name, f.existing_value)}</span>
  );
  const iconBtn = 'inline-flex size-6 shrink-0 sm:size-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-sunken hover:text-ink-2';
  const tools = (
    <>
      {editable ? (
        <button type="button" onClick={() => setEditing(true)} aria-label={t(`Correct ${fieldName}`, `Corriger ${fieldName}`)} title={t('Correct the value', 'Corriger la valeur')} className={cx(iconBtn, '-my-1')}>
          <Pencil size={13} />
        </button>
      ) : null}
      {f.evidence ? (
        <button type="button" onClick={() => setEvidence((v) => !v)} aria-expanded={evidence} aria-label={t(`Show where ${fieldName} was read`, `Voir où « ${fieldName} » a été lu`)} title={t('Show the excerpt', 'Voir l’extrait')} className={cx(iconBtn, '-my-1', evidence && 'bg-sunken text-ink-2')}>
          <TextQuote size={13} />
        </button>
      ) : null}
    </>
  );
  return (
    <div className={cx('grid grid-cols-[18px_minmax(0,0.85fr)_minmax(0,1.15fr)] gap-x-3 gap-y-1 px-4 py-2.5 sm:grid-cols-[18px_minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_52px]', f.conflict && 'bg-alert-soft/70 shadow-[inset_3px_0_0_var(--color-alert)]')}>
      <input type="checkbox" aria-label={fieldName} checked={checked} disabled={!pending} onChange={onToggle} className="mt-[3px] size-4 accent-[var(--color-accent)]" id={`f-${i}`} />
      <label htmlFor={`f-${i}`} className="min-w-0 cursor-pointer">
        <div className={cx('text-[13.5px]', checked || !pending ? 'text-ink' : 'text-muted')}>{fieldName}</div>
        {f.certainty !== 'explicit' || f.confidence !== 'high' || f.conflict ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {f.conflict ? <Badge tone="alert">{t('Conflict', 'Conflit')}</Badge> : null}
            {f.certainty !== 'explicit' ? (
              <Badge tone="neutral" title={t('Deduced, not written as such', 'Déduit, pas écrit tel quel')}>
                {t('Deduced', 'Déduit')}
              </Badge>
            ) : null}
            {f.confidence !== 'high' ? <Badge tone={f.confidence === 'low' ? 'alert' : 'wait'}>{f.confidence === 'low' ? t('Low confidence', 'Confiance faible') : t('Medium confidence', 'Confiance moyenne')}</Badge> : null}
          </div>
        ) : null}
      </label>
      <div className="min-w-0">
        {editable && editing ? (
          isDateField(name) ? (
            <input type="date" autoFocus aria-label={fieldName} value={(value as string | null) ?? ''} onChange={(e) => onEdit(e.target.value || null)} onBlur={() => setEditing(false)} className={cx(inputCls, 'h-8 font-tabular')} />
          ) : name === 'correction_details' || name === 'quality_specifications' || String(value ?? '').length > 60 ? (
            <textarea autoFocus aria-label={fieldName} value={String(value ?? '')} rows={3} onChange={(e) => onEdit(e.target.value === '' ? null : e.target.value)} onBlur={() => setEditing(false)} className={cx(inputCls, 'py-1.5')} />
          ) : (
            <input autoFocus aria-label={fieldName} value={String(value ?? '')} onChange={(e) => onEdit(e.target.value === '' ? null : e.target.value)} onBlur={() => setEditing(false)} onKeyDown={(e) => e.key === 'Enter' && setEditing(false)} className={cx(inputCls, 'h-8', typeof f.value === 'number' && 'font-tabular')} />
          )
        ) : (
          <div className="flex items-start gap-0.5">
            <span className={cx('min-w-0 break-words pr-1 text-[13.5px] font-medium', checked || !pending ? 'text-ink' : 'text-muted')}>{show(name, value)}</span>
            <span className="flex sm:hidden">{tools}</span>
          </div>
        )}
        {edited ? <div className="mt-0.5 text-[12px] text-info">{t(`Corrected (read: ${show(name, f.value)})`, `Corrigé (lu : ${show(name, f.value)})`)}</div> : null}
        {f.alternatives.length ? <div className="mt-0.5 text-[12px] text-wait">{t('Other reading', 'Autre lecture')} : {f.alternatives.join(', ')}</div> : null}
      </div>
      <div className={cx('col-span-2 col-start-2 text-[13px] sm:col-span-1 sm:col-start-4', notRecorded && 'hidden sm:block')}>
        <span className="text-muted sm:hidden">{t('In TradeDesk:', 'Dans TradeDesk :')} </span>
        {recorded}
      </div>
      <div className="hidden items-start justify-end gap-0.5 sm:col-start-5 sm:row-start-1 sm:flex">{editable && editing ? null : tools}</div>
      {f.evidence && evidence ? (
        <blockquote className="col-span-2 col-start-2 mt-1 rounded-md bg-canvas px-3 py-2 text-[12.5px] text-ink-2 sm:col-span-4">
          <span className="italic">« {f.evidence} »</span>
          {f.page ? <span className="ml-1.5 text-muted">{t(`page ${f.page}`, `page ${f.page}`)}</span> : null}
        </blockquote>
      ) : null}
    </div>
  );
}

function RejectModal({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (reason: string | null) => void }) {
  const { t } = useT();
  const [reason, setReason] = useState<string | null>(null);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Reject this document', 'Rejeter ce document')}
      width="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onConfirm(reason);
              onClose();
            }}
          >
            {t('Reject', 'Rejeter')}
          </Button>
        </>
      }
    >
      <TextArea label={t('Why? (optional)', 'Pourquoi ? (facultatif)')} value={reason} onChange={setReason} rows={3} hint={t('The document is kept, marked rejected; nothing else changes.', 'Le document est conservé et marqué rejeté ; rien d’autre ne change.')} />
    </Modal>
  );
}
