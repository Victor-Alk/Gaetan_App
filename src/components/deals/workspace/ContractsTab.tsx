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
import { Badge, Button, Card, Dot, EmptyState, Section, cx, type Tone } from '../../ui/ui';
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
      title={t(`Record signatures, ${contract.contract_reference ?? ''} version ${contract.version_number}`, `Enregistrer les signatures, ${contract.contract_reference ?? ''} version ${contract.version_number}`)}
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
      <div className="flex flex-col gap-3 text-[14px] text-ink-2">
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

  const sigText = (st: Contract['internal_signature_status']) => label(SignatureStatus, st, lang);
  const block = (c: Contract, many: boolean) => {
    const isCurrent = current.some((x) => x.contract_id === c.contract_id);
    const supersededBy = contracts.find((x) => x.supersedes_contract_id === c.contract_id);
    const replaces = c.supersedes_contract_id ? contracts.find((x) => x.contract_id === c.supersedes_contract_id) : null;
    const doc = c.document_id ? index.documents.get(c.document_id) : undefined;
    const generated = generatedTextOf(c.notes);
    const period = c.shipment_period_start || c.shipment_period_end ? `${fmtDate(c.shipment_period_start, lang)} – ${fmtDate(c.shipment_period_end, lang)}` : null;
    const meta = [
      c.originating_party ? label(OriginatingParty, c.originating_party, lang) : null,
      replaces ? t(`replaces version ${replaces.version_number}`, `remplace la version ${replaces.version_number}`) : null,
      supersededBy ? t(`replaced by version ${supersededBy.version_number}`, `remplacée par la version ${supersededBy.version_number}`) : null,
    ].filter(Boolean);
    return (
      <article key={c.contract_id} className={cx('border-b border-line px-5 py-4 last:border-0', !isCurrent && 'bg-canvas/40')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h3 className={cx('text-[15.5px] font-semibold', isCurrent ? 'text-ink' : 'text-muted')}>{c.contract_reference ?? t('(no reference)', '(sans référence)')}</h3>
              <span className="text-[14px] text-muted">{t(`version ${c.version_number}`, `version ${c.version_number}`)}</span>
              {c.contract_type !== 'contract' ? <Badge tone="neutral">{label(ContractType, c.contract_type, lang)}</Badge> : null}
              <Badge tone={contractTone(c.contract_status)}>{label(ContractStatus, c.contract_status, lang)}</Badge>
              {isCurrent && many ? <span className="text-[13.5px] font-medium text-accent">{t('in force', 'en vigueur')}</span> : null}
            </div>
            {meta.length ? <div className="mt-0.5 text-[14px] text-muted">{meta.join(', ')}</div> : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {c.contract_status !== 'signed' && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled' ? (
              <>
                <Button size="sm" variant="ghost" icon={<Send size={14} />} onClick={() => setPending({ kind: 'sent', contract: c })}>
                  {t('Mark sent', 'Marquer envoyé')}
                </Button>
                <Button size="sm" icon={<Signature size={14} />} onClick={() => setPending({ kind: 'signed', contract: c })}>
                  {t('Mark signed', 'Marquer signé')}
                </Button>
              </>
            ) : null}
            <ActionMenu
              variant="ghost"
              items={[
                { label: t('Edit', 'Modifier'), icon: <PenLine size={14} />, onClick: () => setEditing({ record: c, direction: c.contract_direction }) },
                { label: t('New version (amendment)', 'Nouvelle version (avenant)'), icon: <FilePlus2 size={14} />, onClick: () => setPending({ kind: 'version', contract: c }) },
                doc ? { label: t('Open the document', 'Ouvrir le document'), icon: <FileText size={14} />, onClick: () => setOpenDoc(doc) } : null,
                { label: t('Check against the template', 'Vérifier par rapport au modèle'), icon: <FileCheck2 size={14} />, onClick: () => setChecking({ text: generated }) },
              ]}
            />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-4">
          <Fact label={t('Quantity', 'Quantité')}>{c.quantity !== null ? `${fmtQty(c.quantity, c.quantity_unit, lang)}${c.quantity_tolerance_pct !== null ? ` ± ${fmtNumber(c.quantity_tolerance_pct, lang)} %` : ''}` : null}</Fact>
          <Fact label={t('Unit price', 'Prix unitaire')}>{c.unit_price !== null ? fmtMoney(c.unit_price, c.currency, lang) : null}</Fact>
          <Fact label={t('Total value', 'Valeur totale')}>{c.total_value !== null ? fmtMoney(c.total_value, c.currency, lang) : null}</Fact>
          <Fact label="Incoterm">{c.incoterm ? `${c.incoterm} ${c.incoterm_named_place ?? ''}` : null}</Fact>
          <Fact label={t('Contract date', 'Date du contrat')}>{c.contract_date ? fmtDate(c.contract_date, lang) : null}</Fact>
          <Fact label={t('Shipment period', 'Période d’expédition')}>{period}</Fact>
          <Fact label={t('Sent', 'Envoyé')}>{c.sent_date ? fmtDate(c.sent_date, lang) : null}</Fact>
          <Fact label={t('Signed', 'Signé')}>{c.signed_date ? fmtDate(c.signed_date, lang) : null}</Fact>
          <Fact label={t('Our signature', 'Notre signature')}>
            <span className="inline-flex items-center gap-1.5">
              <Dot tone={signatureTone(c.internal_signature_status)} />
              {sigText(c.internal_signature_status)}
            </span>
          </Fact>
          <Fact label={t('Counterparty signature', 'Signature de la contrepartie')}>
            <span className="inline-flex items-center gap-1.5">
              <Dot tone={signatureTone(c.counterparty_signature_status)} />
              {sigText(c.counterparty_signature_status)}
            </span>
          </Fact>
          <Fact label={t('Payment terms', 'Conditions de paiement')} className="col-span-2">
            {c.payment_terms}
          </Fact>
        </div>
        {c.quality_specifications ? (
          <p className="mt-3 max-w-[75ch] text-[14.5px] text-ink-2">
            <span className="text-muted">{t('Specifications:', 'Spécifications :')} </span>
            {c.quality_specifications}
          </p>
        ) : null}
        {generated ? <p className="mt-2 text-[14px] text-muted">{t('Prepared with the contract generator (text kept in the notes).', 'Préparé avec le générateur (texte conservé dans les notes).')}</p> : c.notes ? <p className="mt-2 max-w-[75ch] whitespace-pre-line text-[14.5px] text-ink-2">{c.notes}</p> : null}
      </article>
    );
  };

  return (
    <div className="flex flex-col gap-12">
      {directions.map((dir) => {
        const list = contracts.filter((c) => c.contract_direction === dir).sort((a, b) => Number(current.includes(b)) - Number(current.includes(a)) || b.version_number - a.version_number);
        const cp = dir === 'purchase' ? deal.supplier_id : deal.customer_id;
        const cpName = cp ? index.companies.get(cp)?.company_name : null;
        return (
          <Section
            key={dir}
            title={dir === 'purchase' ? t('Purchase contract', "Contrat d'achat") : t('Sales contract', 'Contrat de vente')}
            description={cpName ? (dir === 'purchase' ? t(`With the supplier, ${cpName}`, `Avec le fournisseur, ${cpName}`) : t(`With the customer, ${cpName}`, `Avec le client, ${cpName}`)) : undefined}
            action={
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" icon={<FilePlus2 size={14} />} onClick={() => setGenerator(dir)}>
                  <span className="hidden sm:inline">{t('From template', 'Depuis un modèle')}</span>
                </Button>
                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEditing({ record: null, direction: dir })}>
                  {t('Add', 'Ajouter')}
                </Button>
              </div>
            }
          >
            {list.length ? (
              <Card padded={false}>{list.map((c) => block(c, list.length > 1))}</Card>
            ) : (
              <Card>
                <EmptyState title={t('No contract recorded yet', 'Aucun contrat enregistré')}>{t('Add the contract you received, or prepare one from a template.', 'Ajoutez le contrat reçu, ou préparez-en un à partir d’un modèle.')}</EmptyState>
              </Card>
            )}
          </Section>
        );
      })}
      <Section title={t('Prepare or check a contract', 'Préparer ou vérifier un contrat')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
          <p className="max-w-[70ch] text-[14.5px] text-muted">
            {t(
              'Prepare a contract from your approved template (Settings) with the deal values filled in, or check a contract received from a counterparty clause by clause. Unknown values stay marked [MISSING]. Legal wording is never changed automatically.',
              'Préparez un contrat à partir de votre modèle approuvé (Paramètres) avec les valeurs de l’affaire, ou vérifiez clause par clause un contrat reçu. Les valeurs inconnues restent marquées [MISSING]. La rédaction juridique n’est jamais modifiée automatiquement.',
            )}
          </p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" icon={<FilePlus2 size={14} />} onClick={() => setGenerator(deal.deal_type === 'purchase' ? 'purchase' : 'sale')}>
              {t('Prepare a contract', 'Préparer un contrat')}
            </Button>
            <Button size="sm" icon={<FileCheck2 size={14} />} onClick={() => setChecking({ text: null })}>
              {t('Check a contract', 'Vérifier un contrat')}
            </Button>
          </div>
        </div>
      </Section>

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
