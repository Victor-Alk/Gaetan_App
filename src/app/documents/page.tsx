'use client';
/**
 * Shipping documents.
 *  - "Checklist by shipment": one row per shipment, one column per required document type.
 *    Expected (not yet due) and missing (due, not received) are shown differently from received.
 *  - "All documents": every document received with its stage, version, status and key dates,
 *    plus the missing ones when filtered on "missing".
 * ?filter=awaiting_approval|corrections|missing|at_bank opens the "All documents" tab filtered.
 */
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { DOCUMENT_FILTERS, documentMatches, missingDocuments, type DocumentFilter, type MissingDoc } from '@/components/lists/data';
import { CountLine, DealRef, FilterChips, ListSearch, matchesText } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Card, cx, Dot, EmptyState, PageHeader, Tabs, TONE_CLASSES, type Tone } from '@/components/ui/ui';
import { DocumentStage, DocumentStatus, DocumentType, SHIPPING_DOCUMENT_TYPES, label, type DocumentType as DocumentTypeKey } from '@/lib/domain/enums';
import type { Label } from '@/lib/domain/enums';
import type { TradeDocument } from '@/lib/domain/schemas';
import { activeItems, hasDeparted, shipmentChecklists, type ChecklistItemStatus, type ShipmentChecklist } from '@/lib/engine/checklist';
import { companyName } from '@/lib/engine/dbIndex';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

type TabKey = 'checklist' | 'all';
const FILTER_KEYS = DOCUMENT_FILTERS.map((f) => f.key);
const L = (en: string, fr: string): Label => ({ en, fr });

/** How a checklist cell looks. "expected" = not due yet; "missing" = due and not received. */
type CellState = ChecklistItemStatus | 'expected' | 'not_required';
const CELL: Record<CellState, { tone: Tone; label: Label }> = {
  not_required: { tone: 'na', label: L('—', '—') },
  expected: { tone: 'na', label: L('Expected', 'Attendu') },
  missing: { tone: 'alert', label: L('Missing', 'Manquant') },
  waived: { tone: 'na', label: L('Waived', 'Dispensé') },
  draft_received: { tone: 'info', label: L('Draft received', 'Provisoire reçu') },
  sent_to_customer: { tone: 'wait', label: L('With customer', 'Chez le client') },
  corrections_requested: { tone: 'alert', label: L('Corrections', 'Corrections') },
  approved: { tone: 'ok', label: L('Approved', 'Approuvé') },
  final_received: { tone: 'ok', label: L('Final received', 'Définitif reçu') },
  sent_to_bank: { tone: 'info', label: L('Sent to bank', 'Envoyé banque') },
  received_by_bank: { tone: 'ok', label: L('At the bank', 'À la banque') },
  released: { tone: 'ok', label: L('Released', 'Libéré') },
};

type MatrixRow = { key: string; dealId: string; dealRef: string; cl: ShipmentChecklist; sref: string; parties: string; byType: Map<DocumentTypeKey, CellState>; received: number; total: number; missingDue: number; awaiting: number };

function ChecklistTab() {
  const { db, index } = useWorkspace();
  const { t, l, lang } = useT();
  const [show, setShow] = useState<'all' | 'missing' | 'customer' | 'complete'>('all');
  const [q, setQ] = useState('');

  const { rows, types } = useMemo(() => {
    const out: MatrixRow[] = [];
    const used = new Set<DocumentTypeKey>();
    for (const deal of db.deals) {
      if (deal.archived || deal.commercial_status === 'cancelled') continue;
      for (const cl of shipmentChecklists(index, deal.deal_id)) {
        const byType = new Map<DocumentTypeKey, CellState>();
        for (const i of cl.items) {
          used.add(i.type);
          byType.set(i.type, i.status === 'missing' && !cl.due ? 'expected' : i.status);
        }
        const items = activeItems(cl);
        out.push({
          key: `${deal.deal_id}:${cl.shipment?.shipment_id ?? '-'}`,
          dealId: deal.deal_id,
          dealRef: deal.deal_reference,
          cl,
          sref: cl.shipment?.shipment_reference ?? deal.deal_reference,
          parties: [companyName(index, cl.shipment?.supplier_id ?? deal.supplier_id), companyName(index, cl.shipment?.customer_id ?? deal.customer_id)].filter(Boolean).join(' → '),
          byType,
          received: items.filter((i) => i.latestDraft || i.latestFinal).length,
          total: items.length,
          missingDue: cl.due ? items.filter((i) => i.status === 'missing').length + items.filter((i) => i.status === 'corrections_requested').length : 0,
          awaiting: items.filter((i) => i.status === 'sent_to_customer').length,
        });
      }
    }
    const order = [...SHIPPING_DOCUMENT_TYPES, ...DocumentType.values.filter((v) => !SHIPPING_DOCUMENT_TYPES.includes(v))];
    return { rows: out.sort((a, b) => b.missingDue - a.missingDue || b.sref.localeCompare(a.sref)), types: order.filter((x) => used.has(x)) };
  }, [db.deals, index]);

  const counts = {
    all: rows.length,
    missing: rows.filter((r) => r.missingDue > 0).length,
    customer: rows.filter((r) => r.awaiting > 0).length,
    complete: rows.filter((r) => r.total > 0 && r.received === r.total).length,
  };
  const shown = rows.filter((r) => (show === 'all' ? true : show === 'missing' ? r.missingDue > 0 : show === 'customer' ? r.awaiting > 0 : r.total > 0 && r.received === r.total) && matchesText(q, r.sref, r.dealRef, r.parties));

  if (!rows.length) {
    return (
      <Card>
        <EmptyState title={t('No document checklist yet', 'Aucune liste de documents')}>{t('A checklist is created for each shipment from the documents the commodity and contract require.', 'Une liste est créée pour chaque expédition à partir des documents exigés par la marchandise et le contrat.')}</EmptyState>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <FilterChips
          value={show}
          onChange={setShow}
          options={[
            { key: 'all', label: t('All shipments', 'Toutes les expéditions'), count: counts.all },
            { key: 'missing', label: t('Something missing', 'Quelque chose manque'), count: counts.missing, tone: 'alert' },
            { key: 'customer', label: t('Waiting for customer', 'En attente du client'), count: counts.customer, tone: 'wait' },
            { key: 'complete', label: t('All received', 'Tout reçu'), count: counts.complete, tone: 'ok' },
          ]}
        />
        <ListSearch value={q} onChange={setQ} placeholder={t('Shipment, deal, company…', 'Expédition, affaire, société…')} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-3 w-5 rounded-sm border border-dashed border-line-strong" /> {t('Expected: goods not loaded yet', 'Attendu : marchandise pas encore chargée')}
        </span>
        <span className="inline-flex items-center gap-1">
          <Dot tone="alert" /> {t('Missing: should be here, not received', 'Manquant : devrait être là, non reçu')}
        </span>
        <span className="inline-flex items-center gap-1">
          <Dot tone="info" /> {t('Draft received', 'Provisoire reçu')}
        </span>
        <span className="inline-flex items-center gap-1">
          <Dot tone="wait" /> {t('With the customer', 'Chez le client')}
        </span>
        <span className="inline-flex items-center gap-1">
          <Dot tone="ok" /> {t('Approved / final', 'Approuvé / définitif')}
        </span>
      </div>
      <div className="scroll-thin overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
        <table className="w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-b border-line bg-canvas/70 text-left">
              <th scope="col" className="sticky left-0 z-10 min-w-[190px] bg-[#f8f9f7] px-2.5 py-1.5 text-[12px] font-medium text-muted">
                {t('Shipment', 'Expédition')}
              </th>
              <th scope="col" className="px-2 py-1.5 text-[12px] font-medium text-muted">
                {t('Received', 'Reçus')}
              </th>
              {types.map((ty) => (
                <th key={ty} scope="col" className="min-w-[92px] px-1.5 py-1.5 align-bottom text-[11.5px] font-medium leading-tight text-muted">
                  {label(DocumentType, ty, lang)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className="border-b border-line last:border-0 hover:bg-[#f8faf7]">
                <th scope="row" className="sticky left-0 z-[1] bg-surface px-2.5 py-1.5 text-left font-normal">
                  <Link href={routes.deal(r.dealId, 'documents')} className="block font-mono text-[12.5px] font-medium text-ink hover:text-accent hover:underline">
                    {r.sref}
                  </Link>
                  <span className="block max-w-[220px] truncate text-[11.5px] text-muted">{r.parties || r.dealRef}</span>
                  {!r.cl.due ? <span className="text-[11px] text-muted">{t('Before loading', 'Avant chargement')}</span> : r.cl.shipment && hasDeparted(r.cl.shipment) ? <span className="text-[11px] text-muted">{t('Vessel departed', 'Navire parti')}</span> : <span className="text-[11px] text-muted">{t('Loaded', 'Chargé')}</span>}
                </th>
                <td className="whitespace-nowrap px-2 py-1.5 font-tabular">
                  <span className={cx(r.missingDue ? 'font-semibold text-alert' : r.received === r.total ? 'text-ok' : 'text-ink-2')}>
                    {r.received}/{r.total}
                  </span>
                </td>
                {types.map((ty) => {
                  const st = r.byType.get(ty) ?? 'not_required';
                  const c = CELL[st];
                  return (
                    <td key={ty} className="px-1.5 py-1.5">
                      {st === 'not_required' ? (
                        <span className="block text-center text-faint" title={t('Not required for this shipment', 'Non requis pour cette expédition')}>
                          ·
                        </span>
                      ) : st === 'expected' ? (
                        <span className="block rounded border border-dashed border-line-strong px-1 py-0.5 text-center text-[11px] text-muted">{l(c.label)}</span>
                      ) : (
                        <Link href={routes.deal(r.dealId, 'documents')} className={cx('block truncate rounded px-1 py-0.5 text-center text-[11px] font-medium ring-1 ring-inset', TONE_CLASSES[c.tone])} title={`${label(DocumentType, ty, 'en')} — ${l(c.label)}`}>
                          {l(c.label)}
                        </Link>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!shown.length ? (
              <tr>
                <td colSpan={types.length + 2} className="px-4 py-8 text-center text-muted">
                  {t('No shipment matches this filter.', 'Aucune expédition ne correspond à ce filtre.')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type DocRow = { kind: 'doc'; doc: TradeDocument } | { kind: 'missing'; m: MissingDoc };

function statusTone(d: TradeDocument): Tone {
  switch (d.document_status) {
    case 'corrections_requested':
    case 'rejected':
      return 'alert';
    case 'sent_to_customer':
      return 'wait';
    case 'approved':
    case 'received_by_bank':
    case 'released':
      return 'ok';
    case 'superseded':
    case 'unrelated':
      return 'na';
    default:
      return 'info';
  }
}

function AllDocumentsTab({ filter, setFilter }: { filter: DocumentFilter; setFilter: (f: DocumentFilter) => void }) {
  const { db, index, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [q, setQ] = useState('');
  const docs = useMemo(() => db.documents.filter((d) => !d.archived), [db.documents]);
  const missing = useMemo(() => missingDocuments(index), [index]);
  const counts = useMemo(
    () => ({
      all: docs.length,
      awaiting_approval: docs.filter((d) => documentMatches(d, 'awaiting_approval', index)).length,
      corrections: docs.filter((d) => documentMatches(d, 'corrections', index)).length,
      missing: missing.length,
      at_bank: docs.filter((d) => documentMatches(d, 'at_bank', index)).length,
    }),
    [docs, missing, index],
  );
  const rows: DocRow[] = filter === 'missing' ? missing.map((m) => ({ kind: 'missing', m })) : docs.filter((d) => documentMatches(d, filter, index)).map((doc) => ({ kind: 'doc', doc }));
  const dealIdOf = (r: DocRow) => (r.kind === 'doc' ? r.doc.deal_id : r.m.deal.deal_id);
  const typeOf = (r: DocRow) => (r.kind === 'doc' ? r.doc.document_type : r.m.item.type);
  const shipmentRef = (r: DocRow) => (r.kind === 'doc' ? (r.doc.shipment_id ? index.shipments.get(r.doc.shipment_id)?.shipment_reference : null) : r.m.shipment?.shipment_reference) ?? null;
  const shown = rows.filter((r) => matchesText(q, label(DocumentType, typeOf(r), 'en'), label(DocumentType, typeOf(r), 'fr'), r.kind === 'doc' ? r.doc.document_reference : null, r.kind === 'doc' ? r.doc.original_filename : null, index.deals.get(dealIdOf(r) ?? '')?.deal_reference, shipmentRef(r)));
  const reviewOf = (d: TradeDocument) => index.reviewsByDocument.get(d.document_id)?.find((x) => x.review_status === 'pending');
  const d = (iso: string | null | undefined) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });

  const columns: Column<DocRow>[] = [
    {
      key: 'type',
      header: t('Document', 'Document'),
      fixed: true,
      sort: (r) => label(DocumentType, typeOf(r), lang),
      cell: (r) => (
        <span className="inline-flex flex-col leading-tight">
          <span>{r.kind === 'doc' && r.doc.document_type === 'unknown' ? (r.doc.original_filename ?? label(DocumentType, 'unknown', lang)) : label(DocumentType, typeOf(r), lang)}</span>
          {r.kind === 'doc' && r.doc.document_reference ? <span className="font-mono text-[11.5px] font-normal text-muted">{r.doc.document_reference}</span> : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (r) => (r.kind === 'doc' ? r.doc.document_status : 'expected'),
      cell: (r) =>
        r.kind === 'missing' ? (
          <Badge tone={r.m.overdue ? 'alert' : 'wait'}>{t('Expected — not received', 'Attendu — non reçu')}</Badge>
        ) : (
          <span className="inline-flex flex-col gap-0.5">
            <Badge tone={statusTone(r.doc)}>{label(DocumentStatus, r.doc.document_status, lang)}</Badge>
            {r.doc.document_status === 'corrections_requested' && r.doc.correction_details ? <span className="line-clamp-2 max-w-[260px] text-[11.5px] text-alert">{r.doc.correction_details}</span> : null}
          </span>
        ),
    },
    { key: 'stage', header: t('Stage', 'Étape'), sort: (r) => (r.kind === 'doc' ? r.doc.document_stage : ''), cell: (r) => (r.kind === 'doc' ? <Badge tone={r.doc.document_stage === 'final' || r.doc.document_stage === 'signed' ? 'accent' : 'neutral'}>{label(DocumentStage, r.doc.document_stage, lang)}</Badge> : <span className="text-faint">—</span>) },
    { key: 'version', header: t('Version', 'Version'), align: 'right', sort: (r) => (r.kind === 'doc' ? r.doc.document_version : 0), cell: (r) => (r.kind === 'doc' ? `v${r.doc.document_version}` : '—') },
    {
      key: 'deal',
      header: t('Deal', 'Affaire'),
      sort: (r) => index.deals.get(dealIdOf(r) ?? '')?.deal_reference ?? '',
      cell: (r) => {
        if (r.kind === 'doc' && !r.doc.deal_id) {
          const review = reviewOf(r.doc);
          return (
            <Link href={review ? routes.review(review.extraction_id) : routes.inbox()} onClick={(e) => e.stopPropagation()}>
              <Badge tone="wait">{t('To classify', 'À classer')}</Badge>
            </Link>
          );
        }
        return <DealRef id={dealIdOf(r)} tab="documents" />;
      },
    },
    { key: 'shipment', header: t('Shipment', 'Expédition'), sort: (r) => shipmentRef(r) ?? '', cell: (r) => (shipmentRef(r) ? <span className="font-mono text-[12px]">{shipmentRef(r)}</span> : <span className="text-faint">—</span>) },
    {
      key: 'dates',
      header: t('Key dates', 'Dates clés'),
      sort: (r) => (r.kind === 'doc' ? r.doc.received_date : null),
      cell: (r) => {
        if (r.kind === 'missing') return <span className="text-[12px] text-muted">{r.m.shipment?.actual_departure ? t(`Vessel departed ${d(r.m.shipment.actual_departure)}`, `Navire parti le ${d(r.m.shipment.actual_departure)}`) : t('Goods loaded', 'Marchandise chargée')}</span>;
        const x = r.doc;
        const bits = [
          x.received_date ? t(`received ${d(x.received_date)}`, `reçu ${d(x.received_date)}`) : null,
          x.sent_to_customer_date ? t(`sent ${d(x.sent_to_customer_date)}`, `envoyé ${d(x.sent_to_customer_date)}`) : null,
          x.corrections_requested_date ? t(`corrections ${d(x.corrections_requested_date)}`, `corrections ${d(x.corrections_requested_date)}`) : null,
          x.customer_approval_date ? t(`approved ${d(x.customer_approval_date)}`, `approuvé ${d(x.customer_approval_date)}`) : null,
          x.sent_to_bank_date ? t(`to bank ${d(x.sent_to_bank_date)}`, `banque ${d(x.sent_to_bank_date)}`) : null,
          x.original_document_released_date ? t(`released ${d(x.original_document_released_date)}`, `libéré ${d(x.original_document_released_date)}`) : null,
        ].filter(Boolean);
        return <span className="text-[12px] text-ink-2">{bits.join(' · ') || '—'}</span>;
      },
    },
    { key: 'file', header: t('File', 'Fichier'), defaultHidden: true, cell: (r) => (r.kind === 'doc' ? <span className="line-clamp-1 max-w-[240px] text-[12px] text-muted">{r.doc.original_filename ?? '—'}</span> : '—') },
  ];

  return (
    <div className="flex flex-col gap-3">
      <FilterChips value={filter} onChange={setFilter} options={DOCUMENT_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'missing' || f.key === 'corrections' ? 'alert' : f.key === 'awaiting_approval' ? 'wait' : undefined }))} />
      {filter === 'missing' ? <p className="text-[12.5px] text-muted">{t('Required documents for shipments already loaded that have not been received yet (neither draft nor final).', 'Documents requis pour des expéditions déjà chargées et pas encore reçus (ni provisoire ni définitif).')}</p> : null}
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(r) => (r.kind === 'doc' ? r.doc.document_id : r.m.key)}
        rowHref={(r) => {
          if (r.kind === 'missing') return routes.deal(r.m.deal.deal_id, 'documents');
          if (r.doc.deal_id) return routes.deal(r.doc.deal_id, 'documents');
          const review = reviewOf(r.doc);
          return review ? routes.review(review.extraction_id) : routes.inbox();
        }}
        rowClassName={(r) => (r.kind === 'doc' && r.doc.document_status === 'superseded' ? 'text-muted' : undefined)}
        initialSort={{ key: 'deal', dir: 'desc' }}
        storageKey="documents"
        toolbar={
          <>
            <ListSearch value={q} onChange={setQ} placeholder={t('Type, reference, deal, shipment…', 'Type, référence, affaire, expédition…')} />
            <CountLine shown={shown.length} total={rows.length} noun={filter === 'missing' ? t('missing documents', 'documents manquants') : t('documents', 'documents')} />
          </>
        }
        empty={filter === 'missing' ? t('Nothing missing: every required document of the loaded shipments has arrived.', 'Rien ne manque : tous les documents requis des expéditions chargées sont arrivés.') : docs.length ? t('No document matches this filter.', 'Aucun document ne correspond à ce filtre.') : t('No document received yet.', 'Aucun document reçu.')}
      />
    </div>
  );
}

function DocumentsContent() {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const rawFilter = params?.get('filter') ?? null;
  const rawTab = params?.get('tab') ?? null;
  const filter: DocumentFilter = rawFilter && (FILTER_KEYS as string[]).includes(rawFilter) ? (rawFilter as DocumentFilter) : 'all';
  // A ?filter= link (from the overview) opens the "All documents" tab.
  const tab: TabKey = rawTab === 'checklist' || rawTab === 'all' ? rawTab : rawFilter ? 'all' : 'checklist';
  const go = (next: { tab: TabKey; filter: DocumentFilter }) => {
    const q = new URLSearchParams();
    if (next.tab !== 'checklist') q.set('tab', next.tab);
    if (next.filter !== 'all') q.set('filter', next.filter);
    const qs = q.toString();
    router.replace(qs ? `${routes.documents()}?${qs}` : routes.documents(), { scroll: false });
  };
  const setTab = (k: TabKey) => go({ tab: k, filter });
  const setFilter = (f: DocumentFilter) => go({ tab: 'all', filter: f });
  return (
    <div>
      <PageHeader title={t('Shipping documents', "Documents d'expédition")} subtitle={t('What each shipment requires, what has arrived, what the customer still has to approve and what is missing.', "Ce que chaque expédition exige, ce qui est arrivé, ce que le client doit encore approuver et ce qui manque.")} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'checklist', label: t('Checklist by shipment', 'Liste par expédition') },
          { key: 'all', label: t('All documents', 'Tous les documents') },
        ]}
      />
      {tab === 'checklist' ? <ChecklistTab /> : <AllDocumentsTab filter={filter} setFilter={setFilter} />}
    </div>
  );
}

export default function DocumentsPage() {
  return (
    <Suspense>
      <DocumentsContent />
    </Suspense>
  );
}
