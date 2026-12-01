'use client';
/**
 * Contracts: purchase and sales separately, every version with its supersedes chain, the
 * signature status on both sides, and the contract generator / clause check.
 */
import { FileCheck2, FilePlus2, FileText, PenLine, Plus, Send, Signature } from 'lucide-react';
import { useState } from 'react';
import { markContractSent, markContractSigned, newContractVersion } from '@/lib/actions/deals';
import { ContractStatus, ContractType, OriginatingParty, SignatureStatus, label, type ContractDirection as Direction, type ContractStatus as CStatus, type SignatureStatus as SStatus } from '@/lib/domain/enums';
import type { Contract, TradeDocument } from '@/lib/domain/schemas';
import { generatedTextOf } from '@/lib/engine/contractTemplates';
import { currentContracts } from '@/lib/engine/workflow';
import { fmtDate, fmtMoney, fmtNumber, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { DocumentViewer } from '@/components/documents/DocumentViewer';
import { Checkbox } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, Card, EmptyState, Mono, cx, type Tone } from '../../ui/ui';
import { ActionMenu, DateDialog, ErrorNotice, Fact, useSaver } from '../common';
import { ContractForm } from '../forms';
import { ClauseCheck, ContractGenerator } from './ContractGenerator';
import type { TabProps } from './types';

export function contractTone(s: CStatus): Tone {
  if (s === 'signed') return 'ok';
  if (s === 'superseded' || s === 'cancelled') return 'na';
  if (s === 'being_prepared' || s === 'received' || s === 'required') return 'info';
  return 'wait';
}

export function signatureTone(s: SStatus): Tone {
  return s === 'signed' ? 'ok' : s === 'pending' ? 'wait' : s === 'not_required' ? 'na' : 'neutral';
}

type Pending = { kind: 'sent' | 'signed' | 'version'; contract: Contract } | null;

function SignDialog({ contract, onClose }: { contract: Contract; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const [internal, setInternal] = useState(contract.internal_signature_status !== 'signed' && contract.internal_signature_status !== 'not_required');
  const [counterparty, setCounterparty] = useState(contract.counterparty_signature_status !== 'signed' && contract.counterparty_signature_status !== 'not_required');
  return (
    <DateDialog
      title={t(`Record signatures — ${contract.contract_reference ?? ''} v${contract.version_number}`, `Enregistrer les signatures — ${contract.contract_reference ?? ''} v${contract.version_number}`)}
      description={t('Record only signatures you have actually received. TradeDesk never signs anything.', 'N’enregistrez que des signatures réellement obtenues. TradeDesk ne signe jamais rien.')}
      confirmLabel={t('Record', 'Enregistrer')}
      onConfirm={(date) => markContractSigned(store, contract, { date, internal, counterparty }, { source: 'deal-contracts', expectedVersion: contract.record_version })}
      onClose={onClose}
    >
      <div className="flex flex-col gap-1.5">
        <Checkbox label={t('Signed by us (manager)', 'Signé par nous (responsable)')} checked={internal} onChange={setInternal} />
        <Checkbox label={t('Signed by the counterparty', 'Signé par la contrepartie')} checked={counterparty} onChange={setCounterparty} />
      </div>
    </DateDialog>
  );
}

function VersionDialog({ contract, onClose, onCreated }: { contract: Contract; onClose: () => void; onCreated: (c: Contract) => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const [supersede, setSupersede] = useState(true);
  const { error, run } = useSaver();
  return (
    <Modal
      open
      onClose={onClose}
      width="sm"
      title={t('New version of the contract', 'Nouvelle version du contrat')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              let created: Contract | null = null;
              if (run(() => (created = newContractVersion(store, contract, { contract_type: 'amendment' }, supersede, { source: 'deal-contracts' }))) && created) {
                onClose();
                onCreated(created);
              }
            }}
          >
            {t('Create the new version', 'Créer la nouvelle version')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] text-ink-2">
        <p>
          {t(
            `A copy of ${contract.contract_reference ?? 'this contract'} v${contract.version_number} is created as v${contract.version_number + 1}, "being prepared", linked to the previous one. You can then edit it.`,
            `Une copie de ${contract.contract_reference ?? 'ce contrat'} v${contract.version_number} est créée en v${contract.version_number + 1}, « en préparation », liée à la précédente. Vous pourrez ensuite la modifier.`,
          )}
        </p>
        <ErrorNotice error={error} />
        <Checkbox label={t(`Mark v${contract.version_number} as superseded now`, `Marquer la v${contract.version_number} comme remplacée dès maintenant`)} checked={supersede} onChange={setSupersede} hint={t('Untick if the previous version stays in force until the new one is signed.', 'Décochez si la version précédente reste en vigueur jusqu’à la signature de la nouvelle.')} />
      </div>
    </Modal>
  );
}

export function ContractsTab({ view }: TabProps) {
  const { index, store } = useWorkspace();
  const { t, lang } = useT();
  const deal = view.deal;
  const [editing, setEditing] = useState<{ record: Contract | null; direction: Direction } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [generator, setGenerator] = useState<Direction | null>(null);
  const [checking, setChecking] = useState<{ text: string | null } | null>(null);
  const [openDoc, setOpenDoc] = useState<TradeDocument | null>(null);
  const contracts = view.contracts;
  const current = currentContracts(contracts);
  const directions: Direction[] = [];
  if (deal.deal_type !== 'sale' || contracts.some((c) => c.contract_direction === 'purchase')) directions.push('purchase');
  if (deal.deal_type !== 'purchase' || contracts.some((c) => c.contract_direction === 'sale')) directions.push('sale');

  const card = (c: Contract) => {
    const isCurrent = current.some((x) => x.contract_id === c.contract_id);
    const supersededBy = contracts.find((x) => x.supersedes_contract_id === c.contract_id);
    const replaces = c.supersedes_contract_id ? contracts.find((x) => x.contract_id === c.supersedes_contract_id) : null;
    const doc = c.document_id ? index.documents.get(c.document_id) : undefined;
    const generated = generatedTextOf(c.notes);
    const period = c.shipment_period_start || c.shipment_period_end ? `${fmtDate(c.shipment_period_start, lang)} – ${fmtDate(c.shipment_period_end, lang)}` : null;
    return (
      <article key={c.contract_id} className={cx('rounded-lg border p-3', isCurrent ? 'border-line-strong bg-surface' : 'border-line bg-canvas/60')}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Mono className="text-[13px] font-semibold text-ink">{c.contract_reference ?? t('(no reference)', '(sans référence)')}</Mono>
              <Badge tone="neutral">v{c.version_number}</Badge>
              {c.contract_type !== 'contract' ? <Badge tone="accent">{label(ContractType, c.contract_type, lang)}</Badge> : null}
              <Badge tone={contractTone(c.contract_status)}>{label(ContractStatus, c.contract_status, lang)}</Badge>
              {isCurrent ? <Badge tone="info">{t('Current', 'En vigueur')}</Badge> : null}
            </div>
            <div className="mt-0.5 text-[12px] text-muted">
              {c.originating_party ? label(OriginatingParty, c.originating_party, lang) : t('Origin not stated', 'Origine non précisée')}
              {replaces ? ` · ${t(`replaces v${replaces.version_number}`, `remplace la v${replaces.version_number}`)}` : ''}
              {supersededBy ? ` · ${t(`superseded by v${supersededBy.version_number}`, `remplacé par la v${supersededBy.version_number}`)}` : ''}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {c.contract_status !== 'signed' && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled' ? (
              <>
                <Button size="sm" icon={<Send size={13} />} onClick={() => setPending({ kind: 'sent', contract: c })}>
                  {t('Mark sent', 'Marquer envoyé')}
                </Button>
                <Button size="sm" variant="subtle" icon={<Signature size={13} />} onClick={() => setPending({ kind: 'signed', contract: c })}>
                  {t('Mark signed', 'Marquer signé')}
                </Button>
              </>
            ) : null}
            <ActionMenu
              items={[
                { label: t('Edit', 'Modifier'), icon: <PenLine size={14} />, onClick: () => setEditing({ record: c, direction: c.contract_direction }) },
                { label: t('New version (amendment)', 'Nouvelle version (avenant)'), icon: <FilePlus2 size={14} />, onClick: () => setPending({ kind: 'version', contract: c }) },
                doc ? { label: t('Open the document', 'Ouvrir le document'), icon: <FileText size={14} />, onClick: () => setOpenDoc(doc) } : null,
                { label: t('Check against the template', 'Vérifier par rapport au modèle'), icon: <FileCheck2 size={14} />, onClick: () => setChecking({ text: generated }) },
              ]}
            />
          </div>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Fact label={t('Contract date', 'Date du contrat')}>{c.contract_date ? fmtDate(c.contract_date, lang) : null}</Fact>
          <Fact label={t('Quantity', 'Quantité')}>{c.quantity !== null ? `${fmtQty(c.quantity, c.quantity_unit, lang)}${c.quantity_tolerance_pct !== null ? ` ± ${fmtNumber(c.quantity_tolerance_pct, lang)} %` : ''}` : null}</Fact>
          <Fact label={t('Unit price', 'Prix unitaire')}>{c.unit_price !== null ? fmtMoney(c.unit_price, c.currency, lang) : null}</Fact>
          <Fact label={t('Total value', 'Valeur totale')}>{c.total_value !== null ? fmtMoney(c.total_value, c.currency, lang) : null}</Fact>
          <Fact label="Incoterm">{c.incoterm ? `${c.incoterm} ${c.incoterm_named_place ?? ''}` : null}</Fact>
          <Fact label={t('Shipment period', 'Période d’expédition')}>{period}</Fact>
          <Fact label={t('Sent', 'Envoyé')}>{c.sent_date ? fmtDate(c.sent_date, lang) : null}</Fact>
          <Fact label={t('Signed', 'Signé')}>{c.signed_date ? fmtDate(c.signed_date, lang) : null}</Fact>
          <Fact label={t('Payment terms', 'Conditions de paiement')} className="col-span-2">
            {c.payment_terms}
          </Fact>
          <div className="col-span-2 flex flex-wrap items-end gap-3">
            <div>
              <div className="text-[11.5px] text-muted">{t('Our signature', 'Notre signature')}</div>
              <Badge tone={signatureTone(c.internal_signature_status)}>{label(SignatureStatus, c.internal_signature_status, lang)}</Badge>
            </div>
            <div>
              <div className="text-[11.5px] text-muted">{t('Counterparty', 'Contrepartie')}</div>
              <Badge tone={signatureTone(c.counterparty_signature_status)}>{label(SignatureStatus, c.counterparty_signature_status, lang)}</Badge>
            </div>
          </div>
        </div>
        {c.quality_specifications ? <div className="mt-2 text-[12.5px] text-ink-2"><span className="text-muted">{t('Specifications', 'Spécifications')}: </span>{c.quality_specifications}</div> : null}
        {generated ? <div className="mt-2 text-[12px] text-muted">{t('Prepared with the contract generator (text kept in the notes).', 'Préparé avec le générateur (texte conservé dans les notes).')}</div> : c.notes ? <div className="mt-2 text-[12.5px] text-ink-2">{c.notes}</div> : null}
      </article>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {directions.map((dir) => {
        const list = contracts.filter((c) => c.contract_direction === dir).sort((a, b) => Number(current.includes(b)) - Number(current.includes(a)) || b.version_number - a.version_number);
        return (
          <Card
            key={dir}
            title={dir === 'purchase' ? t('Purchase contract (with the supplier)', "Contrat d'achat (avec le fournisseur)") : t('Sales contract (with the customer)', 'Contrat de vente (avec le client)')}
            action={
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" icon={<FilePlus2 size={14} />} onClick={() => setGenerator(dir)}>
                  <span className="hidden sm:inline">{t('From template', 'Depuis un modèle')}</span>
                </Button>
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setEditing({ record: null, direction: dir })}>
                  {t('Add', 'Ajouter')}
                </Button>
              </div>
            }
          >
            {list.length ? (
              <div className="flex flex-col gap-2">{list.map(card)}</div>
            ) : (
              <EmptyState title={t('No contract recorded yet', 'Aucun contrat enregistré')}>
                {t('Add the contract you received, or prepare one from a template.', 'Ajoutez le contrat reçu, ou préparez-en un à partir d’un modèle.')}
              </EmptyState>
            )}
          </Card>
        );
      })}
      <Card title={t('Contract generator and clause check', 'Générateur de contrat et vérification des clauses')}>
        <div className="flex flex-col gap-2 text-[13px] text-ink-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl">
            {t(
              'Prepare a contract from your approved template (Settings) with the deal values filled in, or check a contract received from a counterparty clause by clause. Unknown values stay marked [MISSING]. Legal wording is never changed automatically.',
              'Préparez un contrat à partir de votre modèle approuvé (Paramètres) avec les valeurs de l’affaire, ou vérifiez clause par clause un contrat reçu d’une contrepartie. Les valeurs inconnues restent marquées [MISSING]. La rédaction juridique n’est jamais modifiée automatiquement.',
            )}
          </p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button icon={<FilePlus2 size={15} />} onClick={() => setGenerator(deal.deal_type === 'purchase' ? 'purchase' : 'sale')}>
              {t('Prepare a contract', 'Préparer un contrat')}
            </Button>
            <Button icon={<FileCheck2 size={15} />} onClick={() => setChecking({ text: null })}>
              {t('Check a contract', 'Vérifier un contrat')}
            </Button>
          </div>
        </div>
      </Card>

      {editing ? <ContractForm deal={deal} record={editing.record} initial={{ contract_direction: editing.direction }} onClose={() => setEditing(null)} /> : null}
      {pending?.kind === 'sent' ? (
        <DateDialog
          title={t(`Mark ${pending.contract.contract_reference ?? 'contract'} as sent`, `Marquer ${pending.contract.contract_reference ?? 'le contrat'} comme envoyé`)}
          description={t('The date you sent it to the counterparty for signature. Reminders count from this date.', 'La date d’envoi à la contrepartie pour signature. Les rappels partent de cette date.')}
          confirmLabel={t('Mark sent', 'Marquer envoyé')}
          onConfirm={(date) => markContractSent(store, pending.contract, date, { source: 'deal-contracts', expectedVersion: pending.contract.record_version })}
          onClose={() => setPending(null)}
        />
      ) : null}
      {pending?.kind === 'signed' ? <SignDialog contract={pending.contract} onClose={() => setPending(null)} /> : null}
      {pending?.kind === 'version' ? <VersionDialog contract={pending.contract} onClose={() => setPending(null)} onCreated={(c) => setEditing({ record: c, direction: c.contract_direction })} /> : null}
      {generator ? <ContractGenerator deal={deal} contracts={contracts} initialDirection={generator} onClose={() => setGenerator(null)} /> : null}
      {checking ? <ClauseCheck deal={deal} contracts={contracts} initialText={checking.text} onClose={() => setChecking(null)} /> : null}
      {openDoc ? (
        <Modal open onClose={() => setOpenDoc(null)} width="xl" title={openDoc.document_reference ?? openDoc.original_filename ?? t('Document', 'Document')}>
          <DocumentViewer document={openDoc} />
        </Modal>
      ) : null}
    </div>
  );

}
