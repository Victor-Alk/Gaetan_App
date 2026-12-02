'use client';
/**
 * Shipping documents.
 *  - "By shipment": a calm grid, one row per shipment, one column per required document type,
 *    each cell a small state mark (legend above). Expected (not yet due) and missing (due, not
 *    received) look different from received.
 *  - "All documents": every document received with its status, stage, version and latest date,
 *    plus the missing ones when filtered on "missing".
 * ?filter=awaiting_approval|corrections|missing|at_bank opens "All documents" filtered.
 */
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState } from 'react';
import { DOCUMENT_FILTERS, documentMatches, missingDocuments, type DocumentFilter, type MissingDoc } from '@/components/lists/data';
import { CountLine, FilterChips, ListSearch, matchesText } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Card, cx, Dot, EmptyState, PageHeader, Segmented, TONE_TEXT, type Tone } from '@/components/ui/ui';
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
type MarkKind = 'done' | 'progress' | 'waiting' | 'attention' | 'expected' | 'waived' | 'none';
const CELL: Record<CellState, { mark: MarkKind; label: Label }> = {
  not_required: { mark: 'none', label: L('Not required', 'Non requis') },
  expected: { mark: 'expected', label: L('Expected: goods not loaded yet', 'Attendu : marchandise pas encore chargée') },
  missing: { mark: 'attention', label: L('Missing', 'Manquant') },
  waived: { mark: 'waived', label: L('Waived', 'Dispensé') },
  draft_received: { mark: 'progress', label: L('Draft received', 'Provisoire reçu') },
  sent_to_customer: { mark: 'waiting', label: L('With the customer', 'Chez le client') },
  corrections_requested: { mark: 'attention', label: L('Corrections requested', 'Corrections demandées') },
  approved: { mark: 'done', label: L('Approved', 'Approuvé') },
  final_received: { mark: 'done', label: L('Final received', 'Définitif reçu') },
  sent_to_bank: { mark: 'progress', label: L('Sent to the bank', 'Envoyé à la banque') },
  received_by_bank: { mark: 'done', label: L('At the bank', 'À la banque') },
  released: { mark: 'done', label: L('Released', 'Libéré') },
};

/** Short column headings for the grid; the full name is in the tooltip. */
const SHORT: Partial<Record<DocumentTypeKey, Label>> = {
  commercial_invoice: L('Invoice', 'Facture'),
  packing_list: L('Packing list', 'Colisage'),
  bill_of_lading: L('B/L', 'Connaissement'),
  certificate_of_origin: L('Origin', 'Origine'),
  phytosanitary_certificate: L('Phyto', 'Phyto'),
  fumigation_certificate: L('Fumigation', 'Fumigation'),
  weight_certificate: L('Weight', 'Poids'),
  quality_certificate: L('Quality', 'Qualité'),
  certificate_of_analysis: L('Analysis', 'Analyse'),
  inspection_certificate: L('Inspection', 'Inspection'),
  insurance_certificate: L('Insurance', 'Assurance'),
  export_declaration: L('Export', 'Export'),
  safety_data_sheet: L('Safety sheet', 'Fiche sécurité'),
};

/** A small state mark, in the same language as the voyage rail. */
function Mark({ kind, size = 18 }: { kind: MarkKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-9 -9 18 18" aria-hidden className="shrink-0 overflow-visible">
      {kind === 'done' ? (
        <>
          <circle r={6} fill="var(--color-ok)" />
          <path d="M -2.6 0.1 L -0.7 2 L 2.8 -1.7" fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : kind === 'progress' ? (
        <>
          <circle r={6} fill="var(--color-info)" />
          <circle r={2.3} fill="#fff" />
        </>
      ) : kind === 'waiting' ? (
        <circle r={6} fill="var(--color-wait)" />
      ) : kind === 'attention' ? (
        <>
          <circle r={8.5} fill="var(--color-alert-soft)" />
          <circle r={5.5} fill="var(--color-alert)" />
        </>
      ) : kind === 'expected' ? (
        <circle r={5.2} fill="var(--color-surface)" stroke="var(--color-line-strong)" strokeWidth={1.5} strokeDasharray="2.2 2" />
      ) : kind === 'waived' ? (
        <line x1={-4} y1={0} x2={4} y2={0} stroke="var(--color-faint)" strokeWidth={1.6} strokeLinecap="round" />
      ) : (
        <circle r={1.6} fill="var(--color-line-strong)" />
      )}
    </svg>
  );
}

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

  const legend: { kind: MarkKind; text: string }[] = [
    { kind: 'done', text: t('Approved or final', 'Approuvé ou définitif') },
    { kind: 'progress', text: t('Draft received or sent to the bank', 'Provisoire reçu ou envoyé à la banque') },
    { kind: 'waiting', text: t('With the customer', 'Chez le client') },
    { kind: 'attention', text: t('Missing or corrections', 'Manquant ou corrections') },
    { kind: 'expected', text: t('Expected, goods not loaded', 'Attendu, marchandise non chargée') },
    { kind: 'none', text: t('Not required', 'Non requis') },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
        <FilterChips
          value={show}
          onChange={setShow}
          options={[
            { key: 'all', label: t('All shipments', 'Toutes les expéditions'), count: counts.all },
            { key: 'missing', label: t('Something missing', 'Quelque chose manque'), count: counts.missing, tone: 'alert' },
            { key: 'customer', label: t('Waiting for the customer', 'En attente du client'), count: counts.customer, tone: 'wait' },
            { key: 'complete', label: t('All received', 'Tout reçu'), count: counts.complete, tone: 'ok' },
          ]}
        />
        <ListSearch value={q} onChange={setQ} placeholder={t('Shipment, deal, company…', 'Expédition, affaire, société…')} />
      </div>
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12.5px] text-muted" aria-label={t('Legend', 'Légende')}>
        {legend.map((x) => (
          <li key={x.kind} className="inline-flex items-center gap-1.5">
            <Mark kind={x.kind} size={15} />
            {x.text}
          </li>
        ))}
      </ul>
      <div className="scroll-thin relative overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="sticky left-0 z-10 min-w-[150px] bg-surface px-4 py-3 text-left align-bottom text-[12.5px] font-medium text-muted sm:min-w-[236px]">
                {t('Shipment', 'Expédition')}
              </th>
              <th scope="col" className="hidden px-3 py-3 text-left align-bottom text-[12.5px] font-medium text-muted sm:table-cell">
                {t('Received', 'Reçus')}
              </th>
              {types.map((ty) => (
                <th key={ty} scope="col" className="w-[74px] min-w-[68px] px-1 py-3 text-center align-bottom text-[12px] font-medium leading-tight text-muted">
                  <span title={label(DocumentType, ty, lang)}>{SHORT[ty] ? l(SHORT[ty]) : label(DocumentType, ty, lang)}</span>
                </th>
              ))}
              <th aria-hidden className="w-2 px-0" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const complete = r.total > 0 && r.received === r.total;
              const tone: Tone = r.missingDue ? 'alert' : complete ? 'ok' : 'info';
              const stage = !r.cl.due ? t('Before loading', 'Avant chargement') : r.cl.shipment && hasDeparted(r.cl.shipment) ? t('Vessel departed', 'Navire parti') : t('Loaded', 'Chargé');
              return (
                <tr key={r.key} className="group border-b border-line last:border-0">
                  <th scope="row" className="sticky left-0 z-[1] bg-surface px-4 py-3 text-left font-normal group-hover:bg-[#f8faf9]">
                    <Link href={routes.deal(r.dealId, 'documents')} className="block text-[13.5px] font-medium text-ink hover:text-accent hover:underline">
                      {r.sref}
                    </Link>
                    <span className="block max-w-[130px] truncate text-[12.5px] text-muted sm:max-w-[280px]">{r.parties || r.dealRef}</span>
                    <span className="block text-[12px] text-faint">{stage}</span>
                    <span className={cx('block text-[12px] sm:hidden', r.missingDue ? 'font-medium text-alert' : complete ? 'text-ok' : 'text-muted')}>{t(`${r.received} of ${r.total} received`, `${r.received} sur ${r.total} reçus`)}</span>
                  </th>
                  <td className="hidden whitespace-nowrap px-3 py-3 align-middle group-hover:bg-[#f8faf9] sm:table-cell">
                    <span className={cx('font-tabular text-[13px]', r.missingDue ? 'font-semibold text-alert' : complete ? 'text-ok' : 'text-ink-2')}>{t(`${r.received} of ${r.total}`, `${r.received} sur ${r.total}`)}</span>
                    <span className="mt-1.5 block h-[3px] w-14 overflow-hidden rounded-full bg-sunken">
                      <span className={cx('block h-full rounded-full', tone === 'alert' ? 'bg-alert' : tone === 'ok' ? 'bg-ok' : 'bg-info')} style={{ width: `${r.total ? Math.round((r.received / r.total) * 100) : 0}%` }} />
                    </span>
                  </td>
                  {types.map((ty) => {
                    const st = r.byType.get(ty) ?? 'not_required';
                    const c = CELL[st];
                    const name = `${label(DocumentType, ty, lang)} : ${l(c.label)}`;
                    return (
                      <td key={ty} className="px-1 py-3 text-center align-middle group-hover:bg-[#f8faf9]">
                        {st === 'not_required' ? (
                          <span className="inline-flex size-8 items-center justify-center" title={name}>
                            <Mark kind="none" />
                            <span className="sr-only">{name}</span>
                          </span>
                        ) : (
                          <Link href={routes.deal(r.dealId, 'documents')} title={name} aria-label={name} className="inline-flex size-8 items-center justify-center rounded-full transition-colors hover:bg-sunken">
                            <Mark kind={c.mark} />
                          </Link>
                        )}
                      </td>
                    );
                  })}
                  <td aria-hidden className="px-0 group-hover:bg-[#f8faf9]" />
                </tr>
              );
            })}
            {!shown.length ? (
              <tr>
                <td colSpan={types.length + 3} className="px-4 py-10 text-center text-muted">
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

function StatusText({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-2 whitespace-nowrap text-[13px]', tone === 'alert' ? cx('font-medium', TONE_TEXT.alert) : tone === 'na' ? 'text-muted' : 'text-ink-2')}>
      <Dot tone={tone} />
      {children}
    </span>
  );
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

  /** The latest thing that happened to a document, and when it was received. */
  const latest = (x: TradeDocument): { last: string | null; received: string | null } => {
    const events: [string | null | undefined, string][] = [
      [x.sent_to_customer_date, t('Sent to the customer', 'Envoyé au client')],
      [x.corrections_requested_date, t('Corrections requested', 'Corrections demandées')],
      [x.customer_approval_date, t('Approved', 'Approuvé')],
      [x.sent_to_bank_date, t('Sent to the bank', 'Envoyé à la banque')],
      [x.original_document_released_date, t('Released', 'Libéré')],
    ];
    const done = events.filter((e): e is [string, string] => !!e[0]).sort((a, b) => a[0].localeCompare(b[0]));
    const last = done.length ? done[done.length - 1] : null;
    return { last: last ? t(`${last[1]} ${d(last[0])}`, `${last[1]} le ${d(last[0])}`) : null, received: x.received_date ? t(`received ${d(x.received_date)}`, `reçu le ${d(x.received_date)}`) : null };
  };

  const columns: Column<DocRow>[] = [
    {
      key: 'type',
      header: t('Document', 'Document'),
      fixed: true,
      sort: (r) => label(DocumentType, typeOf(r), lang),
      cell: (r) => (
        <span className="inline-flex flex-col leading-snug">
          <span className="font-medium text-ink">{r.kind === 'doc' && r.doc.document_type === 'unknown' ? (r.doc.original_filename ?? label(DocumentType, 'unknown', lang)) : label(DocumentType, typeOf(r), lang)}</span>
          {r.kind === 'doc' && r.doc.document_reference ? <span className="text-[12.5px] text-muted">{r.doc.document_reference}</span> : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (r) => (r.kind === 'doc' ? r.doc.document_status : 'expected'),
      cell: (r) =>
        r.kind === 'missing' ? (
          <StatusText tone={r.m.overdue ? 'alert' : 'wait'}>{t('Expected, not received', 'Attendu, non reçu')}</StatusText>
        ) : (
          <span className="inline-flex flex-col gap-0.5">
            <StatusText tone={statusTone(r.doc)}>{label(DocumentStatus, r.doc.document_status, lang)}</StatusText>
            {r.doc.document_status === 'corrections_requested' && r.doc.correction_details ? <span className="line-clamp-2 max-w-[280px] pl-4 text-[12.5px] text-alert">{r.doc.correction_details}</span> : null}
          </span>
        ),
    },
    {
      key: 'stage',
      header: t('Stage', 'Étape'),
      sort: (r) => (r.kind === 'doc' ? r.doc.document_stage : ''),
      cell: (r) => (r.kind === 'doc' ? <span className="whitespace-nowrap text-ink-2">{label(DocumentStage, r.doc.document_stage, lang)}</span> : <span className="text-faint">—</span>),
    },
    { key: 'version', header: t('Version', 'Version'), align: 'right', sort: (r) => (r.kind === 'doc' ? r.doc.document_version : 0), cell: (r) => (r.kind === 'doc' ? <span className="text-muted">v{r.doc.document_version}</span> : <span className="text-faint">—</span>) },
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
        const id = dealIdOf(r);
        const ref = id ? (index.deals.get(id)?.deal_reference ?? id) : null;
        return ref && id ? (
          <Link href={routes.deal(id, 'documents')} onClick={(e) => e.stopPropagation()} className="whitespace-nowrap text-ink hover:text-accent hover:underline">
            {ref}
          </Link>
        ) : (
          <span className="text-faint">—</span>
        );
      },
    },
    { key: 'shipment', header: t('Shipment', 'Expédition'), sort: (r) => shipmentRef(r) ?? '', cell: (r) => (shipmentRef(r) ? <span className="whitespace-nowrap text-ink-2">{shipmentRef(r)}</span> : <span className="text-faint">—</span>) },
    {
      key: 'dates',
      header: t('Latest', 'Dernière étape'),
      label: t('Latest step', 'Dernière étape'),
      sort: (r) => (r.kind === 'doc' ? r.doc.received_date : null),
      cell: (r) => {
        if (r.kind === 'missing') return <span className="text-[12.5px] text-muted">{r.m.shipment?.actual_departure ? t(`Vessel departed ${d(r.m.shipment.actual_departure)}`, `Navire parti le ${d(r.m.shipment.actual_departure)}`) : t('Goods loaded', 'Marchandise chargée')}</span>;
        const { last, received } = latest(r.doc);
        return (
          <span className="inline-flex flex-col leading-snug">
            <span className="whitespace-nowrap text-ink-2">{last ?? (received ? received.charAt(0).toUpperCase() + received.slice(1) : '—')}</span>
            {last && received ? <span className="whitespace-nowrap text-[12.5px] text-muted">{received}</span> : null}
          </span>
        );
      },
    },
    { key: 'file', header: t('File', 'Fichier'), defaultHidden: true, cell: (r) => (r.kind === 'doc' ? <span className="line-clamp-1 max-w-[240px] text-[12.5px] text-muted">{r.doc.original_filename ?? '—'}</span> : '—') },
  ];

  return (
    <div className="flex flex-col gap-4">
      <FilterChips value={filter} onChange={setFilter} options={DOCUMENT_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'missing' || f.key === 'corrections' ? 'alert' : f.key === 'awaiting_approval' ? 'wait' : undefined }))} />
      {filter === 'missing' ? <p className="text-[13px] text-muted">{t('Required documents for shipments already loaded that have not been received yet (neither draft nor final).', 'Documents requis pour des expéditions déjà chargées et pas encore reçus (ni provisoire ni définitif).')}</p> : null}
      <DataTable
        rows={shown}
        columns={columns}
        density="comfortable"
        rowKey={(r) => (r.kind === 'doc' ? r.doc.document_id : r.m.key)}
        rowHref={(r) => {
          if (r.kind === 'missing') return routes.deal(r.m.deal.deal_id, 'documents');
          if (r.doc.deal_id) return routes.deal(r.doc.deal_id, 'documents');
          const review = reviewOf(r.doc);
          return review ? routes.review(review.extraction_id) : routes.inbox();
        }}
        rowClassName={(r) => (r.kind === 'doc' && r.doc.document_status === 'superseded' ? 'opacity-60' : undefined)}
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
  // A ?filter= link (from the overview) opens the "All documents" view.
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
      <PageHeader
        title={t('Shipping documents', "Documents d'expédition")}
        subtitle={t('What each shipment requires, what has arrived and what is still missing.', 'Ce que chaque expédition exige, ce qui est arrivé et ce qui manque encore.')}
        actions={
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { key: 'checklist', label: t('By shipment', 'Par expédition') },
              { key: 'all', label: t('All documents', 'Tous les documents') },
            ]}
          />
        }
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
