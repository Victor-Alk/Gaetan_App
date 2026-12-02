'use client';
/**
 * Contracts: every contract and amendment, including earlier versions, with signature status.
 * ?filter=unsigned|internal|counterparty|signed|purchase|sale (used by the overview tiles).
 */
import { Suspense, useMemo, useState } from 'react';
import { CONTRACT_FILTERS, contractMatches, currentContractIds, type ContractFilter } from '@/components/lists/data';
import { CompanyLink, CountLine, DateCell, DealRef, FilterChips, ListSearch, matchesText, useQueryParam } from '@/components/lists/ListBits';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Dot, PageHeader, type Tone } from '@/components/ui/ui';
import { ContractDirection, ContractStatus, ContractType, SignatureStatus, label, type ContractStatus as ContractStatusKey, type SignatureStatus as SignatureStatusKey } from '@/lib/domain/enums';
import type { Contract } from '@/lib/domain/schemas';
import { companyName } from '@/lib/engine/dbIndex';
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const KEYS = CONTRACT_FILTERS.map((f) => f.key);

function contractTone(s: ContractStatusKey): Tone {
  switch (s) {
    case 'signed':
      return 'ok';
    case 'awaiting_internal_approval':
    case 'awaiting_manager_signature':
    case 'sent_to_counterparty':
    case 'awaiting_counterparty_signature':
    case 'amendment_pending':
      return 'wait';
    case 'received':
    case 'being_prepared':
    case 'required':
      return 'info';
    default:
      return 'na';
  }
}

function sigTone(s: SignatureStatusKey): Tone {
  return s === 'signed' ? 'ok' : s === 'pending' ? 'wait' : 'na';
}

function counterparty(c: Contract): string | null {
  return c.contract_direction === 'purchase' ? c.supplier_id : c.customer_id;
}

function ContractsContent() {
  const { db, index } = useWorkspace();
  const { t, l, lang } = useT();
  const [filter, setFilter] = useQueryParam<ContractFilter>('filter', KEYS, 'all');
  const [q, setQ] = useState('');
  const current = useMemo(() => currentContractIds(index), [index]);
  const rows = useMemo(() => db.contracts.filter((c) => !c.archived), [db.contracts]);
  const counts = useMemo(() => Object.fromEntries(KEYS.map((k) => [k, rows.filter((c) => contractMatches(c, k, current, index)).length])) as Record<ContractFilter, number>, [rows, current, index]);
  const shown = rows.filter((c) => contractMatches(c, filter, current, index) && matchesText(q, c.contract_reference, index.deals.get(c.deal_id ?? '')?.deal_reference, companyName(index, counterparty(c)), c.commodity, c.notes));

  const columns: Column<Contract>[] = [
    {
      key: 'ref',
      header: t('Contract', 'Contrat'),
      fixed: true,
      sort: (c) => c.contract_reference ?? '',
      cell: (c) => (
        <span className="flex flex-col">
          <span className="whitespace-nowrap font-medium">{c.contract_reference ?? t('(no reference)', '(sans référence)')}</span>
          {c.version_number > 1 || !current.has(c.contract_id) ? (
            <span className="text-[12.5px] font-normal text-muted">
              {[c.version_number > 1 ? t(`version ${c.version_number}`, `version ${c.version_number}`) : null, !current.has(c.contract_id) && c.contract_status !== 'cancelled' ? t('earlier version', 'version antérieure') : null].filter(Boolean).join(', ')}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'deal', header: t('Deal', 'Affaire'), sort: (c) => index.deals.get(c.deal_id ?? '')?.deal_reference ?? '', cell: (c) => <DealRef id={c.deal_id} tab="contracts" /> },
    {
      key: 'cp',
      header: t('Counterparty', 'Contrepartie'),
      sort: (c) => companyName(index, counterparty(c)),
      cell: (c) => (
        <span className="flex max-w-[240px] flex-col">
          <CompanyLink id={counterparty(c)} className="truncate" />
          <span className="text-[12.5px] text-muted">{c.contract_direction === 'purchase' ? t('purchase', 'achat') : t('sale', 'vente')}</span>
        </span>
      ),
    },
    { key: 'dir', header: t('Direction', 'Sens'), defaultHidden: true, sort: (c) => c.contract_direction, cell: (c) => label(ContractDirection, c.contract_direction, lang) },
    { key: 'type', header: t('Type', 'Type'), defaultHidden: true, sort: (c) => c.contract_type, cell: (c) => label(ContractType, c.contract_type, lang) },
    { key: 'commodity', header: t('Commodity', 'Marchandise'), defaultHidden: true, cell: (c) => <span className="line-clamp-1 max-w-[220px]">{c.commodity ?? '—'}</span> },
    { key: 'qty', header: t('Quantity', 'Quantité'), align: 'right', sort: (c) => c.quantity, cell: (c) => <span className="whitespace-nowrap">{fmtQty(c.quantity, c.quantity_unit, lang)}</span> },
    { key: 'value', header: t('Value', 'Valeur'), align: 'right', sort: (c) => c.total_value, cell: (c) => <span className="whitespace-nowrap">{fmtMoney(c.total_value, c.currency, lang)}</span> },
    {
      key: 'status',
      header: t('Status', 'Statut'),
      sort: (c) => c.contract_status,
      cell: (c) =>
        c.contract_status === 'signed' || c.contract_status === 'superseded' || c.contract_status === 'cancelled' ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            <Dot tone={contractTone(c.contract_status)} />
            {label(ContractStatus, c.contract_status, lang)}
          </span>
        ) : (
          <Badge tone={contractTone(c.contract_status)}>{label(ContractStatus, c.contract_status, lang)}</Badge>
        ),
    },
    {
      key: 'sigs',
      header: t('Signatures', 'Signatures'),
      label: t('Signatures', 'Signatures'),
      cell: (c) =>
        c.internal_signature_status === 'signed' && c.counterparty_signature_status === 'signed' ? (
          <span className="text-muted">{t('both sides', 'des deux côtés')}</span>
        ) : (
        <span className="flex flex-col gap-0.5 whitespace-nowrap text-[13px] text-ink-2">
          <span className="inline-flex items-center gap-1.5" title={t('Our signature', 'Notre signature')}>
            <Dot tone={sigTone(c.internal_signature_status)} />
            {t('Us:', 'Nous :')} {label(SignatureStatus, c.internal_signature_status, lang).toLowerCase()}
          </span>
          <span className="inline-flex items-center gap-1.5" title={t('Counterparty signature', 'Signature de la contrepartie')}>
            <Dot tone={sigTone(c.counterparty_signature_status)} />
            {t('Them:', 'Eux :')} {label(SignatureStatus, c.counterparty_signature_status, lang).toLowerCase()}
          </span>
        </span>
        ),
    },
    { key: 'date', header: t('Contract date', 'Date du contrat'), defaultHidden: true, sort: (c) => c.contract_date, cell: (c) => <DateCell iso={c.contract_date} muted /> },
    { key: 'sent', header: t('Sent', 'Envoyé'), defaultHidden: true, sort: (c) => c.sent_date, cell: (c) => <DateCell iso={c.sent_date} muted /> },
    { key: 'signed', header: t('Signed', 'Signé'), sort: (c) => c.signed_date, cell: (c) => <DateCell iso={c.signed_date} muted /> },
    { key: 'period', header: t('Shipment period', "Période d'expédition"), defaultHidden: true, cell: (c) => (c.shipment_period_start || c.shipment_period_end ? `${c.shipment_period_start ? fmtDate(c.shipment_period_start, lang) : '…'} – ${c.shipment_period_end ? fmtDate(c.shipment_period_end, lang) : '…'}` : '—') },
  ];

  return (
    <div>
      <PageHeader title={t('Contracts', 'Contrats')} subtitle={t('Purchase and sales contracts with their signatures. Earlier versions stay visible, in grey.', "Contrats d'achat et de vente avec leurs signatures. Les versions antérieures restent visibles, en gris.")} />
      <div className="mb-4">
        <FilterChips value={filter} onChange={setFilter} options={CONTRACT_FILTERS.map((f) => ({ key: f.key, label: l(f.label), count: counts[f.key], tone: f.key === 'unsigned' || f.key === 'internal' || f.key === 'counterparty' ? 'wait' : undefined }))} />
      </div>
      <DataTable
        rows={shown}
        columns={columns}
        rowKey={(c) => c.contract_id}
        rowHref={(c) => (c.deal_id ? routes.deal(c.deal_id, 'contracts') : null)}
        rowClassName={(c) => (!current.has(c.contract_id) ? 'text-muted' : undefined)}
        initialSort={{ key: 'deal', dir: 'desc' }}
        storageKey="contracts.v2"
        toolbar={
          <>
            <ListSearch value={q} onChange={setQ} placeholder={t('Reference, deal, counterparty…', 'Référence, affaire, contrepartie…')} />
            <CountLine shown={shown.length} total={rows.length} noun={t('contracts', 'contrats')} />
          </>
        }
        empty={rows.length ? t('No contract matches this filter.', 'Aucun contrat ne correspond à ce filtre.') : t('No contract recorded yet. Contracts are added from a deal or from a received document.', "Aucun contrat enregistré. Les contrats s'ajoutent depuis une affaire ou un document reçu.")}
      />
    </div>
  );
}

export default function ContractsPage() {
  return (
    <Suspense>
      <ContractsContent />
    </Suspense>
  );
}
