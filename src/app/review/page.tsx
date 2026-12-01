'use client';
import { ArrowLeft, Check, CheckCheck, FilePlus2, Info, RefreshCw, ShieldAlert, Ban, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { DocumentViewer } from '@/components/documents/DocumentViewer';
import { EVENT_LABELS, TARGET_LABELS, fieldLabel, isDateField, isEditableField } from '@/components/documents/labels';
import { AiStatusLine, MatchBadge, WarningList, useFieldDisplay } from '@/components/documents/parts';
import { translateError, translateNote } from '@/components/documents/translate';
import { SelectField, TextArea } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Badge, Button, Card, EmptyState, PageHeader, SectionTitle, cx } from '@/components/ui/ui';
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
      <EmptyState title={t('This review was not found', 'Cette vérification est introuvable')} action={<Link href={routes.inbox()} className="text-[13px] font-medium text-accent hover:underline">{t('Back to the inbox', 'Retour à la boîte de réception')}</Link>}>
        {t('It may belong to another workspace.', 'Elle appartient peut-être à un autre espace.')}
      </EmptyState>
    );
  }
  // Re-initialise the form whenever the proposals change (after "read again").
  return <Review key={`${review.extraction_id}|${review.extraction_date}|${review.review_status}`} review={review} doc={doc} />;
}

function recordTitle(f: ProposedField, ctx: ReturnType<typeof useWorkspace>, lang: 'en' | 'fr', reviewDocId: string | null): string | null {
  const { recordId, newKey } = splitField(f.field);
  const { index, db } = ctx;
  if (newKey) return lang === 'fr' ? `nouveau${newKey !== 'payment' ? ` · ${newKey}` : ''}` : `new${newKey !== 'payment' ? ` · ${newKey}` : ''}`;
  if (!recordId) return f.target === 'document' ? (lang === 'fr' ? 'ce document' : 'this document') : f.target === 'deal' ? null : lang === 'fr' ? 'nouveau' : 'new';
  if (f.target === 'document' && recordId !== reviewDocId) {
    const d = index.documents.get(recordId);
    return d ? `${label(DocumentType, d.document_type, lang)}${d.document_reference ? ` ${d.document_reference}` : ''} · v${d.document_version}` : recordId;
  }
  if (f.target === 'booking') return index.bookings.get(recordId)?.booking_reference ?? (lang === 'fr' ? 'réservation demandée' : 'requested booking');
  if (f.target === 'shipment') return index.shipments.get(recordId)?.shipment_reference ?? recordId;
  if (f.target === 'contract') {
    const c = index.contracts.get(recordId);
    return c ? `${c.contract_reference ?? ''} v${c.version_number}` : recordId;
  }
  if (f.target === 'container') return db.containers.find((c) => c.container_id === recordId)?.container_number ?? recordId;
  if (f.target === 'payment') {
    const p = index.payments.get(recordId);
    return p ? `${p.payment_direction === 'incoming' ? (lang === 'fr' ? 'à recevoir' : 'incoming') : lang === 'fr' ? 'à payer' : 'outgoing'} · ${p.currency ?? ''} ${p.amount_due ?? ''}` : recordId;
  }
  return null;
}

function Review({ review, doc }: { review: ExtractionReview; doc: TradeDocument | null }) {
  const { t, l, lang } = useT();
  const ws = useWorkspace();
  const { index, db, settings, store, today, views } = ws;
  const router = useRouter();
  const toast = useToast();
  const pipeline = usePipeline();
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
      for (const w of res.warnings) toast(w, 'wait');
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

  const decision = useMemo(() => {
    try {
      return review.reviewer_decision ? (JSON.parse(review.reviewer_decision) as { action?: string; applied?: unknown[]; created?: unknown[]; approved_documents?: { document_type: string; reference: string | null; version: number }[]; reason?: string }) : null;
    } catch {
      return null;
    }
  }, [review.reviewer_decision]);

  const safeCount = fields.filter((f) => isSafeField(f) && !(f.target === 'deal' && hasDealFields)).length;
  const openDeals = views.map((v) => v.deal).sort((a, b) => b.deal_reference.localeCompare(a.deal_reference));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href={routes.inbox()} className="mb-2 inline-flex items-center gap-1 text-[12.5px] font-medium text-muted hover:text-ink">
          <ArrowLeft size={14} />
          {t('Inbox', 'Boîte de réception')}
        </Link>
        <PageHeader
          eyebrow={t('Document review', 'Vérification du document')}
          title={doc?.original_filename ?? label(DocumentType, review.document_type, lang)}
          subtitle={
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <Badge tone={pending ? 'wait' : review.review_status === 'rejected' || review.review_status === 'unrelated' ? 'na' : 'ok'}>{label(ReviewStatus, review.review_status, lang)}</Badge>
              {review.commercial_event && EVENT_LABELS[review.commercial_event] ? <Badge tone="info">{l(EVENT_LABELS[review.commercial_event])}</Badge> : null}
              <span>{t('Read on', 'Lu le')} {fmtDateTime(review.extraction_date, lang)}</span>
              <span>· {review.model_version === 'deterministic' ? t('text reading', 'lecture du texte') : t(`text + AI (${review.model_version.replace('deterministic+', '')})`, `texte + IA (${review.model_version.replace('deterministic+', '')})`)}</span>
            </span>
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------------------------------------------------------- viewer */}
        <div className="lg:sticky lg:top-[72px] lg:self-start">
          {doc ? (
            <DocumentViewer document={doc} height="min(78vh, 900px)" />
          ) : (
            <Card>
              <p className="text-[13px] text-muted">{t('Demonstration record: no file attached', 'Enregistrement de démonstration : aucun fichier joint')}</p>
            </Card>
          )}
        </div>

        {/* ---------------------------------------------------------- proposals */}
        <div className="flex min-w-0 flex-col gap-4">
          {review.injection_warnings.length ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-alert">
                <ShieldAlert size={16} />
                {t('Suspicious instructions found in this document', 'Instructions suspectes trouvées dans ce document')}
              </div>
              <WarningList tone="alert" items={review.injection_warnings.map((w) => translateNote(w, lang))} />
              <p className="text-[12px] text-muted">{t('They were ignored: TradeDesk never follows instructions written inside documents. Nothing will be applied automatically.', 'Elles ont été ignorées : TradeDesk ne suit jamais les instructions écrites dans les documents. Rien ne sera appliqué automatiquement.')}</p>
            </div>
          ) : null}

          {/* ------------------------------------------------ document */}
          <Card title={t('Document', 'Document')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField
                label={t('Document type', 'Type de document')}
                value={docType}
                onChange={(v) => v && setDocType(v)}
                options={DocumentType.values.map((v) => ({ value: v, label: label(DocumentType, v, lang) }))}
                disabled={!pending}
              />
              <div className="flex flex-col gap-1">
                <span className="text-[12.5px] font-medium text-ink-2">{t('Stage', 'Étape')}</span>
                <div className="flex h-9 items-center gap-2 text-[13.5px]">
                  {doc ? <Badge tone={doc.document_stage === 'draft' ? 'wait' : doc.document_stage === 'unknown' ? 'na' : 'ok'}>{label(DocumentStage, doc.document_stage, lang)}</Badge> : '—'}
                  {doc?.received_date ? <span className="text-[12.5px] text-muted">{t('received', 'reçu le')} {fmtDate(doc.received_date, lang, { withYear: true })}</span> : null}
                </div>
              </div>
            </div>
            {pending && docType !== review.document_type ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                <Info size={14} />
                {t('The proposals were made for another type.', 'Les propositions ont été faites pour un autre type.')}
                <Button size="sm" variant="subtle" icon={<RefreshCw size={13} />} disabled={!!busy} onClick={() => void readAgain({ documentType: docType })}>
                  {t('Read again as this type', 'Relire avec ce type')}
                </Button>
              </div>
            ) : null}
          </Card>

          {/* ------------------------------------------------ deal */}
          <Card title={t('Deal', 'Affaire')} action={<MatchBadge level={review.match_level} />}>
            <div className="flex flex-col gap-3">
              {deal ? (
                <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
                  <span className="text-muted">{t('Proposed deal:', 'Affaire proposée :')}</span>
                  <Link href={routes.deal(deal.deal_id)} className="font-semibold text-accent hover:underline">
                    {deal.deal_reference}
                  </Link>
                  <span className="truncate text-muted">{deal.deal_name}</span>
                </div>
              ) : (
                <p className="text-[13px] text-ink-2">{hasDealFields ? t(`No existing deal matches. TradeDesk proposes a new deal ${proposedRef ?? ''}.`, `Aucune affaire existante ne correspond. TradeDesk propose une nouvelle affaire ${proposedRef ?? ''}.`) : t('Choose the deal this document belongs to.', 'Choisissez l’affaire de ce document.')}</p>
              )}
              {review.match_reasons.length ? (
                <ul className="flex flex-col gap-1 text-[12.5px] text-ink-2">
                  {review.match_reasons.map((r, i) => (
                    <li key={i} className="flex gap-1.5">
                      <Check size={13} className="mt-0.5 shrink-0 text-faint" />
                      {translateNote(r, lang)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {pending ? (
                <div className="flex flex-col gap-2 border-t border-line pt-3">
                  {candidates.length > 1 || (review.match_level !== 'strong' && candidates.length) ? (
                    <fieldset className="flex flex-col gap-1.5">
                      <legend className="mb-1 text-[12.5px] font-medium text-ink-2">{t('Possible deals', 'Affaires possibles')}</legend>
                      {candidates.map((c) => (
                        <label key={c.deal_id} className={cx('flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] ring-1 ring-inset', dealId === c.deal_id ? 'bg-accent-soft ring-accent/30' : 'ring-line hover:bg-sunken')}>
                          <input type="radio" name="deal" checked={dealId === c.deal_id} onChange={() => chooseDeal(c.deal_id)} className="accent-[var(--color-accent)]" />
                          <span className="font-semibold">{c.deal_reference}</span>
                          <span className="min-w-0 truncate text-muted">{c.deal_name}</span>
                        </label>
                      ))}
                    </fieldset>
                  ) : null}
                  <SelectField
                    label={t('Another deal', 'Une autre affaire')}
                    value={dealId && !candidates.some((c) => c.deal_id === dealId) ? dealId : null}
                    onChange={(v) => chooseDeal(v)}
                    placeholder={t('Choose…', 'Choisir…')}
                    options={openDeals.map((d) => ({ value: d.deal_id, label: `${d.deal_reference} — ${d.deal_name ?? ''}` }))}
                  />
                  {!deal || review.match_level === 'none' || review.match_level === 'multiple' ? (
                    <div>
                      <Button size="sm" icon={<FilePlus2 size={14} />} disabled={!!busy} onClick={() => setCreateOpen(true)}>
                        {hasDealFields ? t(`Create the new deal ${proposedRef ?? ''}`, `Créer la nouvelle affaire ${proposedRef ?? ''}`) : t('Create a new deal', 'Créer une nouvelle affaire')}
                      </Button>
                    </div>
                  ) : null}
                  {busy === 'reprocess' ? <p className="text-[12px] text-muted">{t('Reading the document again for this deal…', 'Nouvelle lecture du document pour cette affaire…')}</p> : null}
                </div>
              ) : null}
            </div>
          </Card>

          {review.ambiguities.length ? (
            <div className="flex flex-col gap-2">
              <SectionTitle>{t('Points to check', 'Points à vérifier')}</SectionTitle>
              <WarningList tone="wait" items={review.ambiguities.map((a) => translateNote(a, lang))} />
            </div>
          ) : null}

          {/* ------------------------------------------------ fields */}
          <Card
            title={t('What TradeDesk read', 'Ce que TradeDesk a lu')}
            padded={false}
            action={
              pending && fields.length ? (
                <span className="text-[12px] text-muted">
                  {selected.size} / {fields.length} {t('ticked', 'cochés')}
                </span>
              ) : null
            }
          >
            {fields.length ? (
              <div className="divide-y divide-line">
                {groups.map(([key, idxs]) => {
                  const first = fields[idxs[0]];
                  const rec = recordTitle(first, ws, lang, doc?.document_id ?? null);
                  return (
                    <div key={key}>
                      <div className="flex items-center gap-2 bg-canvas/70 px-3 py-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">
                        {l(TARGET_LABELS[first.target])}
                        {rec ? <span className="truncate font-normal normal-case tracking-normal">· {rec}</span> : null}
                      </div>
                      {idxs.map((i) => (
                        <FieldRow key={i} i={i} f={fields[i]} checked={selected.has(i)} onToggle={() => toggle(i)} override={overrides[i]} onEdit={(v) => setOverrides((o) => ({ ...o, [i]: v }))} pending={pending} show={show} />
                      ))}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="px-4 py-4 text-[13px] text-muted">{t('Nothing could be read automatically. Choose the deal and the type, or mark the document unrelated.', 'Rien n’a pu être lu automatiquement. Choisissez l’affaire et le type, ou marquez le document non pertinent.')}</p>
            )}
          </Card>

          {/* ------------------------------------------------ actions */}
          {pending ? (
            <Card>
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" icon={<Check size={15} />} disabled={!!busy || (!dealId && hasDealFields)} onClick={() => approve('selected')}>
                    {t('Approve ticked', 'Approuver la sélection')}
                  </Button>
                  <Button icon={<CheckCheck size={15} />} disabled={!!busy || !safeCount || !dealId} onClick={() => approve('all_safe')} title={t('Explicit values without conflict', 'Valeurs explicites sans conflit')}>
                    {t(`Approve all safe (${safeCount})`, `Approuver tout le sûr (${safeCount})`)}
                  </Button>
                  <Button variant="ghost" icon={<RefreshCw size={15} />} disabled={!!busy} onClick={() => void readAgain()}>
                    {t('Read again', 'Relire')}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                  <Button size="sm" variant="ghost" icon={<XCircle size={14} />} disabled={!!busy} onClick={() => setRejectOpen(true)}>
                    {t('Reject', 'Rejeter')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Ban size={14} />}
                    disabled={!!busy}
                    onClick={() => {
                      try {
                        markUnrelated(store, review.extraction_id, null, ctx);
                        toast(t('Marked unrelated.', 'Marqué non pertinent.'), 'ok');
                        router.push(routes.inbox());
                      } catch (e) {
                        fail(e);
                      }
                    }}
                  >
                    {t('Not related to my business', 'Sans rapport avec mon activité')}
                  </Button>
                </div>
                <p className="text-[12px] text-muted">{t('Nothing is saved until you approve. Unticked lines are not applied. Red lines contradict what is already recorded.', 'Rien n’est enregistré avant votre approbation. Les lignes non cochées ne sont pas appliquées. Les lignes rouges contredisent ce qui est déjà enregistré.')}</p>
                <AiStatusLine compact />
              </div>
            </Card>
          ) : decision ? (
            <Card title={t('Decision', 'Décision')}>
              <p className="text-[13px] text-ink-2">
                {decision.action === 'reject' ? t('Rejected', 'Rejeté') : decision.action === 'mark_unrelated' ? t('Marked unrelated', 'Marqué non pertinent') : t(`Approved: ${decision.applied?.length ?? 0} change(s), ${decision.created?.length ?? 0} record(s) created.`, `Approuvé : ${decision.applied?.length ?? 0} modification(s), ${decision.created?.length ?? 0} enregistrement(s) créé(s).`)}
                {review.reviewed_at ? ` · ${fmtDateTime(review.reviewed_at, lang)}` : ''}
              </p>
              {decision.approved_documents?.length ? (
                <p className="mt-1 text-[12.5px] text-muted">
                  {t('Approved versions:', 'Versions approuvées :')} {decision.approved_documents.map((d) => `${label(DocumentType, d.document_type as DocType, lang)} ${d.reference ?? ''} v${d.version}`).join(', ')}
                </p>
              ) : null}
              {review.proposed_deal_id ? (
                <Link href={routes.deal(review.proposed_deal_id)} className="mt-2 inline-block text-[13px] font-medium text-accent hover:underline">
                  {t('Open the deal', 'Ouvrir l’affaire')}
                </Link>
              ) : null}
            </Card>
          ) : null}

          {/* ------------------------------------------------ history */}
          <Card title={t('History', 'Historique')} padded={false}>
            {history.length ? (
              <ul className="scroll-thin max-h-72 divide-y divide-line overflow-y-auto">
                {history.map((h) => (
                  <li key={h.log_id} className="px-4 py-2 text-[12.5px]">
                    <div className="flex flex-wrap items-center gap-x-2 text-muted">
                      <span className="font-tabular">{fmtDateTime(h.timestamp, lang)}</span>
                      <span>· {label(Actor, h.actor, lang)}</span>
                    </div>
                    <div className="text-ink-2">
                      {h.action === 'created' ? t(`Created ${h.entity_type}`, `Création ${h.entity_type}`) : h.field ? `${l(fieldLabel(h.field))}: ${show(h.field, h.previous_value)} → ${show(h.field, h.new_value)}` : h.action}
                      {h.notes ? <span className="text-muted"> · {h.notes}</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-[12.5px] text-muted">{t('No change recorded yet.', 'Aucune modification enregistrée pour l’instant.')}</p>
            )}
          </Card>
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
        <div className="flex flex-col gap-3 text-[13px]">
          <p className="text-ink-2">{t('The deal is created from the values below, with the contract and the usual required documents of the commodity. You can edit everything afterwards on the deal page.', 'L’affaire est créée à partir des valeurs ci-dessous, avec le contrat et les documents habituellement requis pour la marchandise. Tout reste modifiable ensuite sur la page de l’affaire.')}</p>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
            {fields
              .filter((f) => f.target === 'deal')
              .map((f) => (
                <div key={f.field}>
                  <dt className="text-[12px] text-muted">{l(fieldLabel(f.field))}</dt>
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
  const unchanged = f.existing_value !== null && !f.conflict && show(name, f.existing_value) === show(name, f.value);
  return (
    <div className={cx('grid grid-cols-[22px_minmax(0,1fr)] gap-x-2 gap-y-1 px-3 py-2.5 sm:grid-cols-[22px_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)]', f.conflict && 'bg-alert-soft/70')}>
      <input type="checkbox" aria-label={l(fieldLabel(name))} checked={checked} disabled={!pending} onChange={onToggle} className="mt-1 size-4 accent-[var(--color-accent)]" id={`f-${i}`} />
      <label htmlFor={`f-${i}`} className="min-w-0 cursor-pointer">
        <div className="text-[13px] font-medium text-ink">{l(fieldLabel(name))}</div>
        <div className="mt-0.5 flex flex-wrap gap-1">
          <Badge tone={f.certainty === 'explicit' ? 'ok' : 'neutral'} title={f.certainty === 'explicit' ? t('Written in the document', 'Écrit dans le document') : t('Deduced, not written as such', 'Déduit, pas écrit tel quel')}>
            {f.certainty === 'explicit' ? t('Written', 'Écrit') : t('Deduced', 'Déduit')}
          </Badge>
          {f.confidence !== 'high' ? <Badge tone={f.confidence === 'low' ? 'alert' : 'wait'}>{f.confidence === 'low' ? t('Low confidence', 'Confiance faible') : t('Medium confidence', 'Confiance moyenne')}</Badge> : null}
          {f.conflict ? <Badge tone="alert">{t('Conflict', 'Conflit')}</Badge> : null}
        </div>
      </label>
      <div className="col-start-2 min-w-0 sm:col-start-3">
        {editable ? (
          isDateField(name) ? (
            <input type="date" value={(value as string | null) ?? ''} onChange={(e) => onEdit(e.target.value || null)} className="h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-[13px] font-tabular focus:border-accent focus:outline-none" />
          ) : name === 'correction_details' || name === 'quality_specifications' || String(value ?? '').length > 60 ? (
            <textarea value={String(value ?? '')} rows={3} onChange={(e) => onEdit(e.target.value === '' ? null : e.target.value)} className="w-full rounded-md border border-line-strong bg-surface px-2 py-1 text-[13px] focus:border-accent focus:outline-none" />
          ) : (
            <input value={String(value ?? '')} onChange={(e) => onEdit(e.target.value === '' ? null : e.target.value)} className={cx('h-8 w-full rounded-md border border-line-strong bg-surface px-2 text-[13px] focus:border-accent focus:outline-none', typeof f.value === 'number' && 'font-tabular')} />
          )
        ) : (
          <div className="text-[13px] font-medium text-ink">{show(name, value)}</div>
        )}
        {edited ? <div className="mt-0.5 text-[11px] text-info">{t(`Corrected (read: ${show(name, f.value)})`, `Corrigé (lu : ${show(name, f.value)})`)}</div> : null}
        {f.alternatives.length ? <div className="mt-0.5 text-[11px] text-wait">{t('Other reading', 'Autre lecture')}: {f.alternatives.join(' · ')}</div> : null}
      </div>
      <div className="col-start-2 text-[12px] text-muted sm:col-start-4">
        {f.existing_value === null || f.existing_value === undefined ? (
          <span className="text-faint">{t('Not recorded yet', 'Pas encore enregistré')}</span>
        ) : unchanged ? (
          <span className="text-ok">{t('Same as recorded', 'Identique à l’enregistré')}</span>
        ) : (
          <span className={f.conflict ? 'font-medium text-alert' : ''}>
            {t('Now', 'Actuellement')}: {show(name, f.existing_value)}
          </span>
        )}
      </div>
      {f.evidence ? (
        <div className="col-span-full text-[11.5px] text-muted sm:col-start-2">
          <span className="italic">“{f.evidence}”</span>
          {f.page ? <span className="ml-1 not-italic text-faint">· {t('page', 'page')} {f.page}</span> : null}
        </div>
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
