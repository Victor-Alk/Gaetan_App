'use client';
/**
 * Shipping documents: the required-documents checklist of each lot, with draft and final
 * versions side by side, where each one stands (expected is never confused with received),
 * the actions that move them forward, and the cross-document consistency check.
 */
import { FileText, History, Plus, Upload } from 'lucide-react';
import { Fragment, useState } from 'react';
import { DocumentViewer } from '@/components/documents/DocumentViewer';
import { addRequirement, recordDocumentEvent, recordDocumentEvents, restoreRequirement, waiveRequirement, type DocumentEvent } from '@/lib/actions/deals';
import { DocumentStage, DocumentStatus, DocumentType, RequirementSource, SHIPPING_DOCUMENT_TYPES, label, type DocumentType as DocType } from '@/lib/domain/enums';
import type { RequiredDocument, TradeDocument } from '@/lib/domain/schemas';
import { isUsable, type ChecklistItem, type ChecklistItemStatus, type ShipmentChecklist } from '@/lib/engine/checklist';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Modal } from '../../ui/overlay';
import { ButtonLink, Card, Dot, EmptyState, Section, cx, type Tone } from '../../ui/ui';
import { ActionMenu, DateDialog, ReasonDialog, useQuickAction, type MenuItem } from '../common';
import { ConsistencyPanel } from '../ConsistencyPanel';
import { RecordFormModal, vocabOptions } from '../RecordForm';
import type { TabProps } from './types';

type EventRequest = { docs: TradeDocument[]; event: DocumentEvent };

function statusInfo(item: ChecklistItem, due: boolean, t: (en: string, fr: string) => string): { text: string; tone: Tone } {
  const map: Record<ChecklistItemStatus, { text: string; tone: Tone }> = {
    missing: due ? { text: t('Expected, not received', 'Attendu, pas encore reçu'), tone: 'wait' } : { text: t('Not expected yet', 'Pas encore attendu'), tone: 'na' },
    draft_received: { text: t('Draft received, to send to the customer', 'Provisoire reçu, à envoyer au client'), tone: 'info' },
    sent_to_customer: { text: t('Awaiting customer approval', 'Attente de l’approbation du client'), tone: 'wait' },
    corrections_requested: { text: t('Corrections requested', 'Corrections demandées'), tone: 'alert' },
    approved: { text: t('Approved, final to come', 'Approuvé, définitif à venir'), tone: 'info' },
    final_received: { text: t('Final received', 'Définitif reçu'), tone: 'info' },
    sent_to_bank: { text: t('Originals sent', 'Originaux envoyés'), tone: 'info' },
    received_by_bank: { text: t('At the bank', 'À la banque'), tone: 'info' },
    released: { text: t('Originals released', 'Originaux libérés'), tone: 'ok' },
    waived: { text: t('Waived', 'Dispensé'), tone: 'na' },
  };
  return map[item.status];
}

function DocCell({ doc, kind, onOpen }: { doc: TradeDocument | null; kind: 'draft' | 'final'; onOpen: (d: TradeDocument) => void }) {
  const { t, lang } = useT();
  if (!doc) return <span className="text-[13px] text-faint">{kind === 'draft' ? t('No draft yet', 'Pas encore de provisoire') : t('No final yet', 'Pas encore de définitif')}</span>;
  const dates: string[] = [];
  if (doc.received_date) dates.push(`${t('received', 'reçu le')} ${fmtDate(doc.received_date, lang, { withYear: false })}`);
  if (doc.sent_to_customer_date) dates.push(`${t('sent to the customer', 'envoyé au client le')} ${fmtDate(doc.sent_to_customer_date, lang, { withYear: false })}`);
  if (doc.corrections_requested_date) dates.push(`${t('corrections asked', 'corrections demandées le')} ${fmtDate(doc.corrections_requested_date, lang, { withYear: false })}`);
  if (doc.customer_approval_date) dates.push(`${t('approved', 'approuvé le')} ${fmtDate(doc.customer_approval_date, lang, { withYear: false })}`);
  if (doc.sent_to_bank_date) dates.push(`${t('sent to the bank', 'envoyé à la banque le')} ${fmtDate(doc.sent_to_bank_date, lang, { withYear: false })}`);
  if (doc.bank_receipt_date) dates.push(`${t('at the bank', 'reçu par la banque le')} ${fmtDate(doc.bank_receipt_date, lang, { withYear: false })}`);
  if (doc.original_document_released_date) dates.push(`${t('released', 'libéré le')} ${fmtDate(doc.original_document_released_date, lang, { withYear: false })}`);
  return (
    <div className="min-w-0">
      <button type="button" onClick={() => onOpen(doc)} className="inline-flex max-w-full items-center gap-1.5 text-left text-[13.5px] font-medium text-ink hover:text-accent hover:underline">
        <FileText size={14} className="shrink-0 text-muted" />
        <span className="truncate">
          v{doc.document_version}
          {doc.document_reference ? ` · ${doc.document_reference}` : ''}
        </span>
      </button>
      {doc.document_status !== 'received' ? <div className="mt-0.5 text-[12.5px] text-ink-2">{label(DocumentStatus, doc.document_status, lang)}</div> : null}
      {dates.length ? <div className="mt-0.5 text-[12.5px] text-muted">{dates.join(', ')}</div> : null}
      {doc.document_status === 'corrections_requested' && doc.correction_details ? <div className="mt-0.5 text-[12.5px] text-alert">{doc.correction_details}</div> : null}
    </div>
  );
}

export function DocumentsTab({ view }: TabProps) {
  const { index, store } = useWorkspace();
  const { t, lang } = useT();
  const quick = useQuickAction();
  const deal = view.deal;
  const [open, setOpen] = useState<TradeDocument | null>(null);
  const [event, setEvent] = useState<EventRequest | null>(null);
  const [waive, setWaive] = useState<RequiredDocument | null>(null);
  const [adding, setAdding] = useState<ShipmentChecklist | null>(null);
  const [history, setHistory] = useState<Set<string>>(new Set());
  const docs = (index.documentsByDeal.get(deal.deal_id) ?? []).filter(isUsable);
  const inChecklist = new Set(view.checklists.flatMap((c) => c.items.flatMap((i) => i.versions.map((v) => v.document_id))));
  const others = docs.filter((d) => !inChecklist.has(d.document_id)).sort((a, b) => (b.received_date ?? '').localeCompare(a.received_date ?? ''));

  const eventTitle: Record<DocumentEvent, string> = {
    sent_to_customer: t('Mark sent to customer', 'Marquer envoyé au client'),
    customer_approved: t('Record customer approval', "Enregistrer l'approbation du client"),
    corrections_requested: t('Record corrections requested', 'Enregistrer une demande de corrections'),
    final_received: t('Final version received', 'Version définitive reçue'),
    sent_to_bank: t('Mark sent to bank', 'Marquer envoyé à la banque'),
    received_by_bank: t('Mark received by bank', 'Marquer reçu par la banque'),
    released: t('Mark originals released', 'Marquer originaux libérés'),
  };

  const itemMenu = (item: ChecklistItem): (MenuItem | false)[] => {
    const d = item.latestDraft;
    const f = item.latestFinal;
    const waived = item.status === 'waived';
    return [
      !waived && !!d && !f && ['draft_received', 'corrections_requested'].includes(item.status) && { label: eventTitle.sent_to_customer, onClick: () => setEvent({ docs: [d], event: 'sent_to_customer' }) },
      !waived && !!d && !f && ['draft_received', 'sent_to_customer'].includes(item.status) && { label: eventTitle.customer_approved, onClick: () => setEvent({ docs: [d], event: 'customer_approved' }) },
      !waived && !!d && !f && ['draft_received', 'sent_to_customer', 'approved'].includes(item.status) && { label: eventTitle.corrections_requested, onClick: () => setEvent({ docs: [d], event: 'corrections_requested' }) },
      !waived && !!f && !f.sent_to_bank_date && { label: eventTitle.sent_to_bank, onClick: () => setEvent({ docs: [f], event: 'sent_to_bank' }) },
      !waived && !!f && !!f.sent_to_bank_date && !f.bank_receipt_date && { label: eventTitle.received_by_bank, onClick: () => setEvent({ docs: [f], event: 'received_by_bank' }) },
      !waived && !!f && !f.original_document_released_date && { label: eventTitle.released, onClick: () => setEvent({ docs: [f], event: 'released' }) },
      item.versions.length > 0 && { label: t('Version history', 'Historique des versions'), icon: <History size={14} />, onClick: () => setHistory((h) => new Set(h).add(item.requirement.required_document_id)) },
      waived
        ? { label: t('Require it again', 'Le rendre de nouveau obligatoire'), onClick: () => quick(() => restoreRequirement(store, item.requirement, { source: 'deal-documents' }), t('Requirement restored', 'Exigence rétablie')) }
        : { label: t('Waive this requirement…', 'Dispenser de ce document…'), tone: 'danger' as const, onClick: () => setWaive(item.requirement) },
    ];
  };

  return (
    <div className="flex flex-col gap-12">
      <Section
        id="deal-documents"
        title={t('Documents', 'Documents')}
        description={t('Drafts and finals of each required document. A customer approval counts only once you confirm it.', 'Provisoires et définitifs de chaque document requis. Une approbation du client ne compte que confirmée par vous.')}
        action={
          <ButtonLink size="sm" variant="ghost" href={`/inbox/?deal=${encodeURIComponent(deal.deal_id)}`} icon={<Upload size={14} />}>
            {t('Add a document', 'Ajouter un document')}
          </ButtonLink>
        }
      >
      <div className="flex flex-col gap-4">
      {view.checklists.length === 0 ? (
        <Card>
          <EmptyState title={t('No required documents', 'Aucun document requis')}>{t('This deal has no document checklist.', "Cette affaire n'a pas de liste de documents.")}</EmptyState>
        </Card>
      ) : null}

      {view.checklists.map((cl) => {
        const items = cl.items;
        const toSend = items.filter((i) => i.latestDraft && !i.latestFinal && i.status === 'draft_received').map((i) => i.latestDraft!);
        const toApprove = items.filter((i) => i.latestDraft && !i.latestFinal && i.status === 'sent_to_customer').map((i) => i.latestDraft!);
        const toBank = items.filter((i) => i.latestFinal && !i.latestFinal.sent_to_bank_date && i.status !== 'waived').map((i) => i.latestFinal!);
        const counts = { received: items.filter((i) => i.latestDraft || i.latestFinal).length, active: items.filter((i) => i.status !== 'waived').length };
        return (
          <Card
            key={cl.shipment?.shipment_id ?? 'deal'}
            title={
              <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                {cl.shipment ? `${t('Lot', 'Lot')} ${cl.shipment.shipment_reference ?? ''}` : t('Deal documents', "Documents de l'affaire")}
                <span className="text-[13px] font-normal text-muted">
                  {t(`${counts.received} of ${counts.active} received`, `${counts.received} sur ${counts.active} reçus`)}
                  {cl.due ? '' : t(', not expected before loading', ', pas attendus avant le chargement')}
                </span>
              </span>
            }
            action={
              <ActionMenu
                variant="ghost"
                label={t('All documents', 'Tous les documents')}
                items={[
                  toSend.length > 0 && { label: t(`Mark ${toSend.length} draft(s) sent to customer…`, `Marquer ${toSend.length} provisoire(s) envoyé(s) au client…`), onClick: () => setEvent({ docs: toSend, event: 'sent_to_customer' }) },
                  toApprove.length > 0 && { label: t(`Record approval of ${toApprove.length} draft(s)…`, `Enregistrer l'approbation de ${toApprove.length} provisoire(s)…`), onClick: () => setEvent({ docs: toApprove, event: 'customer_approved' }) },
                  toBank.length > 0 && { label: t(`Mark ${toBank.length} final(s) sent to bank…`, `Marquer ${toBank.length} définitif(s) envoyé(s) à la banque…`), onClick: () => setEvent({ docs: toBank, event: 'sent_to_bank' }) },
                  { label: t('Add a required document…', 'Ajouter un document requis…'), icon: <Plus size={14} />, onClick: () => setAdding(cl) },
                ]}
              />
            }
            padded={false}
          >
            <div className="mt-2 hidden grid-cols-[minmax(170px,1.1fr)_1fr_1fr_minmax(170px,0.9fr)] gap-4 border-y border-line px-4 py-2 text-[12.5px] text-muted md:grid">
              <span>{t('Document', 'Document')}</span>
              <span>{t('Draft', 'Provisoire')}</span>
              <span>{t('Final', 'Définitif')}</span>
              <span>{t('Where it stands', 'Où en est-il')}</span>
            </div>
            {items.map((item) => {
              const info = statusInfo(item, cl.due, t);
              const req = item.requirement;
              const showHistory = history.has(req.required_document_id);
              return (
                <Fragment key={req.required_document_id}>
                  <div className={cx('grid grid-cols-1 gap-2 border-b border-line px-4 py-3 last:border-0 md:grid-cols-[minmax(170px,1.1fr)_1fr_1fr_minmax(170px,0.9fr)] md:gap-4', item.status === 'waived' && 'opacity-70')}>
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium text-ink">{label(DocumentType, item.type, lang)}</div>
                      <div className="text-[12.5px] text-muted">
                        {[
                          label(RequirementSource, req.requirement_source, lang),
                          req.required_for !== 'other' ? t(`for the ${req.required_for}`, req.required_for === 'customer' ? 'pour le client' : req.required_for === 'bank' ? 'pour la banque' : 'pour la douane') : null,
                          req.originals_required !== null ? t(`${req.originals_required} original(s)`, `${req.originals_required} original(aux)`) : null,
                          req.copies_required !== null ? t(`${req.copies_required} copies`, `${req.copies_required} copies`) : null,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </div>
                      {req.waived_reason ? <div className="text-[12.5px] text-muted">{t('Waived:', 'Dispensé :')} {req.waived_reason}</div> : null}
                    </div>
                    <div className="min-w-0">
                      <span className="mb-0.5 block text-[12px] text-muted md:hidden">{t('Draft', 'Provisoire')}</span>
                      <DocCell doc={item.latestDraft} kind="draft" onOpen={setOpen} />
                    </div>
                    <div className="min-w-0">
                      <span className="mb-0.5 block text-[12px] text-muted md:hidden">{t('Final', 'Définitif')}</span>
                      <DocCell doc={item.latestFinal} kind="final" onOpen={setOpen} />
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <span className={cx('inline-flex items-start gap-2 text-[13.5px]', info.tone === 'alert' ? 'font-medium text-alert' : info.tone === 'na' ? 'text-muted' : 'text-ink-2')}>
                        <Dot tone={info.tone} className="mt-[6px]" />
                        {info.text}
                      </span>
                      <ActionMenu variant="ghost" items={itemMenu(item)} />
                    </div>
                  </div>
                  {showHistory ? (
                    <div className="border-b border-line bg-canvas/50 px-4 py-3">
                      <div className="mb-1.5 flex items-center justify-between">
                        <span className="text-[13px] font-medium text-ink-2">{t('Versions', 'Versions')}</span>
                        <button type="button" className="text-[13px] text-accent hover:underline" onClick={() => setHistory((h) => { const n = new Set(h); n.delete(req.required_document_id); return n; })}>
                          {t('Hide', 'Masquer')}
                        </button>
                      </div>
                      <ul className="flex flex-col gap-1">
                        {[...item.versions]
                          .sort((a, b) => b.document_version - a.document_version)
                          .map((d) => (
                            <li key={d.document_id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                              <button type="button" className="font-medium text-ink hover:text-accent hover:underline" onClick={() => setOpen(d)}>
                                {t(`Version ${d.document_version}`, `Version ${d.document_version}`)}
                              </button>
                              <span className="text-muted">
                                {[label(DocumentStage, d.document_stage, lang).toLowerCase(), label(DocumentStatus, d.document_status, lang).toLowerCase(), `${t('received', 'reçu le')} ${fmtDate(d.received_date, lang)}`].join(', ')}
                              </span>
                              {d.stored_filename ? <span className="truncate text-[12.5px] text-faint">{d.stored_filename}</span> : null}
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null}
                </Fragment>
              );
            })}
          </Card>
        );
      })}

      </div>
      </Section>

      {others.length ? (
        <Section title={t('Other documents of this deal', 'Autres documents de l’affaire')}>
          <Card padded={false}>
            <ul className="divide-y divide-line">
              {others.map((d) => (
                <li key={d.document_id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-3 text-[13.5px]">
                  <button type="button" className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-accent hover:underline" onClick={() => setOpen(d)}>
                    <FileText size={14} className="text-muted" />
                    {label(DocumentType, d.document_type, lang)}
                  </button>
                  <span className="text-muted">{[d.document_reference, `${label(DocumentStage, d.document_stage, lang).toLowerCase()} v${d.document_version}`, label(DocumentStatus, d.document_status, lang).toLowerCase()].filter(Boolean).join(', ')}</span>
                  <span className="ml-auto text-[13px] text-muted">{fmtDate(d.received_date, lang)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      ) : null}

      <ConsistencyPanel dealId={deal.deal_id} onOpenDocument={setOpen} />

      {open ? (
        <Modal open onClose={() => setOpen(null)} width="xl" title={`${label(DocumentType, open.document_type, lang)}${open.document_reference ? ` ${open.document_reference}` : ''}, version ${open.document_version}`}>
          <DocumentViewer document={open} />
        </Modal>
      ) : null}
      {event ? (
        <DateDialog
          title={eventTitle[event.event]}
          description={
            <div className="flex flex-col gap-1">
              <span>
                {event.docs.length === 1
                  ? `${label(DocumentType, event.docs[0].document_type, lang)} v${event.docs[0].document_version}${event.docs[0].document_reference ? ` (${event.docs[0].document_reference})` : ''}`
                  : event.docs.map((d) => `${label(DocumentType, d.document_type, lang)} v${d.document_version}`).join(', ')}
              </span>
            </div>
          }
          confirmLabel={t('Record', 'Enregistrer')}
          detailsLabel={event.event === 'corrections_requested' ? t('What must be corrected', 'Ce qui doit être corrigé') : event.event === 'customer_approved' ? t('How the approval was given (optional)', "Comment l'approbation a été donnée (facultatif)") : undefined}
          detailsRequired={event.event === 'corrections_requested'}
          requireCheck={
            event.event === 'customer_approved'
              ? t(
                  `The customer explicitly approved ${event.docs.length === 1 ? `version ${event.docs[0].document_version}` : 'these versions'} (in writing or by email).`,
                  `Le client a explicitement approuvé ${event.docs.length === 1 ? `la version ${event.docs[0].document_version}` : 'ces versions'} (par écrit ou par e-mail).`,
                )
              : undefined
          }
          onConfirm={(date, details) => {
            if (event.docs.length === 1) recordDocumentEvent(store, event.docs[0], event.event, date, details, { source: 'deal-documents', expectedVersion: event.docs[0].record_version });
            else recordDocumentEvents(store, event.docs, event.event, date, details, { source: 'deal-documents' });
          }}
          onClose={() => setEvent(null)}
        />
      ) : null}
      {waive ? (
        <ReasonDialog
          title={t(`Waive "${label(DocumentType, waive.document_type, 'en')}"`, `Dispenser de « ${label(DocumentType, waive.document_type, 'fr')} »`)}
          description={t('The document will no longer be expected or chased for this lot. You can require it again later.', "Le document ne sera plus attendu ni relancé pour ce lot. Vous pourrez de nouveau l'exiger plus tard.")}
          confirmLabel={t('Waive', 'Dispenser')}
          danger
          onConfirm={(reason) => waiveRequirement(store, waive, reason, { source: 'deal-documents', expectedVersion: waive.record_version })}
          onClose={() => setWaive(null)}
        />
      ) : null}
      {adding ? (
        <RecordFormModal
          table="requiredDocuments"
          record={null}
          width="md"
          title={t('Add a required document', 'Ajouter un document requis')}
          initial={{ required_for: deal.customer_id ? 'customer' : 'other' }}
          fields={[
            { key: 'document_type', en: 'Document', fr: 'Document', kind: 'select', required: true, options: vocabOptions(DocumentType, SHIPPING_DOCUMENT_TYPES as DocType[]) },
            { key: 'required_for', en: 'Required for', fr: 'Exigé pour', kind: 'select', required: true, options: [
              { value: 'customer', label: { en: 'Customer', fr: 'Client' } },
              { value: 'bank', label: { en: 'Bank', fr: 'Banque' } },
              { value: 'customs', label: { en: 'Customs', fr: 'Douane' } },
              { value: 'other', label: { en: 'Other', fr: 'Autre' } },
            ] },
            { key: 'originals_required', en: 'Originals', fr: 'Originaux', kind: 'number' },
            { key: 'copies_required', en: 'Copies', fr: 'Copies', kind: 'number' },
            { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea', rows: 2 },
          ]}
          onSubmit={(v) =>
            addRequirement(
              store,
              {
                deal_id: deal.deal_id,
                shipment_id: adding.shipment?.shipment_id ?? null,
                document_type: v.document_type as DocType,
                required_for: (v.required_for as RequiredDocument['required_for']) ?? 'other',
                originals_required: (v.originals_required as number | null) ?? null,
                copies_required: (v.copies_required as number | null) ?? null,
                notes: (v.notes as string | null) ?? null,
              },
              { source: 'deal-documents' },
            )
          }
          onClose={() => setAdding(null)}
        />
      ) : null}
    </div>
  );
}
