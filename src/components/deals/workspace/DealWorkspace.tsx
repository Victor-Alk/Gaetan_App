'use client';
/**
 * The deal page: everything about one deal. The header says what it is (reference, counterparties,
 * product) and where it stands (the voyage rail and the next action); five tabs hold the rest.
 * Secondary actions live in a quiet toolbar and a "…" menu.
 */
import { Archive, ArrowLeft, CheckCircle2, Edit3, ExternalLink, Flag, FolderOpen, Gavel, MessageSquare, RotateCcw, Upload, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FollowUpComposer } from '@/components/shared/FollowUpComposer';
import { AvatarPair } from '@/components/ui/Avatar';
import { archiveDeal, clearStageOverride, completeDeal, restoreDeal, setCommercialStatus, setStageOverride } from '@/lib/actions/deals';
import { CommercialStatus, ExecutionStage, label, type ExecutionStage as Stage, type Label } from '@/lib/domain/enums';
import type { TrackKey } from '@/lib/engine/reminders';
import { canComplete, type DealView } from '@/lib/engine/workflow';
import { fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SelectField, TextArea } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, ButtonLink, Dot, EmptyState, Notice, Tabs } from '../../ui/ui';
import { ActionMenu, CompanyLink, ErrorNotice, PriorityBadge, ReasonDialog, StageBadge, useQuickAction, useSaver } from '../common';
import { DealForm } from '../DealForm';
import { BookingTab } from './BookingTab';
import { ContractsTab } from './ContractsTab';
import { DealRoute, NextActionCard } from './DealHeader';
import { DocumentsTab } from './DocumentsTab';
import { HistoryTab } from './HistoryTab';
import { MoneyTab } from './MoneyTab';
import { OverviewTab } from './OverviewTab';
import { ShipmentsTab } from './ShipmentsTab';
import { TRACK_TAB, resolveTab, type AnyTab, type ComposerRequest, type DealTab } from './types';

type Dialog = 'edit' | 'stage' | 'complete' | 'cancel' | 'dispute' | 'archive' | null;

const TAB_TRACKS: Record<DealTab, TrackKey[]> = {
  overview: [],
  contracts: ['contract', 'booking'],
  shipping: ['shipment', 'drafts', 'approval', 'finals'],
  money: ['payment'],
  history: [],
};

function CompleteDialog({ view, onClose }: { view: DealView; onClose: () => void }) {
  const { store, today } = useWorkspace();
  const { t, l } = useT();
  const { blockers, ok } = canComplete(view);
  const [reasons, setReasons] = useState<Record<string, string | null>>({});
  const { error, run } = useSaver();
  const allGiven = blockers.every((b) => (reasons[b.en] ?? '').trim());
  const confirm = () => {
    if (
      run(() =>
        completeDeal(
          store,
          view.deal,
          blockers.map((b) => ({ blocker: b, reason: (reasons[b.en] ?? '').trim() })),
          blockers,
          today,
          { source: 'deal-workspace', expectedVersion: view.deal.record_version },
        ),
      )
    )
      onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={t(`Complete ${view.deal.deal_reference}`, `Terminer ${view.deal.deal_reference}`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" disabled={!ok && !allGiven} onClick={confirm} icon={<CheckCircle2 size={15} />}>
            {ok ? t('Complete and archive', 'Terminer et archiver') : t('Complete with these waivers', 'Terminer avec ces dispenses')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {ok ? (
          <Notice tone="ok">{t('Every track is done. The deal will be marked completed and moved to the archived deals (nothing is deleted).', "Tous les suivis sont terminés. L'affaire sera marquée terminée et rangée dans les affaires archivées (rien n'est supprimé).")}</Notice>
        ) : (
          <>
            <Notice tone="wait" title={t('Some things are not finished', 'Certains points ne sont pas terminés')}>
              {t('To complete the deal anyway, write why each one can be waived. The reasons are kept in the history.', "Pour terminer l'affaire malgré tout, indiquez pour chacun pourquoi il peut être dispensé. Les motifs sont conservés dans l'historique.")}
            </Notice>
            {blockers.map((b: Label) => (
              <TextArea key={b.en} label={l(b)} value={reasons[b.en] ?? null} onChange={(v) => setReasons((r) => ({ ...r, [b.en]: v }))} rows={2} placeholder={t('Why this can be waived', 'Pourquoi cela peut être dispensé')} />
            ))}
          </>
        )}
        <ErrorNotice error={error} />
      </div>
    </Modal>
  );
}

function StageDialog({ view, onClose }: { view: DealView; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t, lang } = useT();
  const [stage, setStage] = useState<Stage | null>(view.deal.stage_override ?? null);
  return (
    <ReasonDialog
      title={t('Set the stage by hand', "Définir l'étape à la main")}
      description={t(
        'The stage is normally worked out from the tracks. A manual stage replaces it until you clear it.',
        "L'étape est normalement déduite des suivis. Une étape manuelle la remplace jusqu'à ce que vous l'annuliez.",
      )}
      confirmLabel={t('Set the stage', "Définir l'étape")}
      onConfirm={(reason) => {
        if (!stage) throw new Error(t('Choose a stage.', 'Choisissez une étape.'));
        setStageOverride(store, view.deal, stage, reason, { source: 'deal-workspace', expectedVersion: view.deal.record_version });
      }}
      onClose={onClose}
    >
      <SelectField label={t('Stage', 'Étape')} value={stage} onChange={setStage} options={(Object.keys(ExecutionStage.labels) as Stage[]).map((s) => ({ value: s, label: label(ExecutionStage, s, lang) }))} />
    </ReasonDialog>
  );
}

export function DealWorkspace() {
  const params = useSearchParams();
  const router = useRouter();
  const { allViews, index, store, workspace } = useWorkspace();
  const { t, lang } = useT();
  const quick = useQuickAction();
  const [composer, setComposer] = useState<ComposerRequest | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const firstScroll = useRef(true);
  const faceOf = (cid: string | null) => {
    const c = cid ? index.companies.get(cid) : undefined;
    return c ? { name: c.company_name, id: c.company_id, photoId: c.photo_id, driveId: c.photo_drive_id } : null;
  };

  const id = params?.get('id') ?? null;
  const resolved = resolveTab(params?.get('tab'));
  const tab = resolved.tab;
  const view = id ? (allViews.find((v) => v.deal.deal_id === id) ?? null) : null;

  // Old links (?tab=booking, ?tab=documents…) open the merged tab at the right section.
  const wanted = anchor ?? resolved.anchor ?? null;
  useEffect(() => {
    if (!wanted) return;
    const el = document.getElementById(wanted);
    if (!el) return;
    const id = window.setTimeout(() => el.scrollIntoView({ behavior: firstScroll.current ? 'auto' : 'smooth', block: 'start' }), 60);
    firstScroll.current = false;
    return () => window.clearTimeout(id);
  }, [wanted, tab]);

  if (!view) {
    return (
      <EmptyState
        title={t('Deal not found', 'Affaire introuvable')}
        action={
          <ButtonLink href={routes.deals()} icon={<ArrowLeft size={15} />}>
            {t('All deals', 'Toutes les affaires')}
          </ButtonLink>
        }
      >
        {t('This link does not match a deal in this workspace.', 'Ce lien ne correspond à aucune affaire de cet espace.')}
      </EmptyState>
    );
  }

  const deal = view.deal;
  const goTo = (k: AnyTab) => {
    const r = resolveTab(k);
    setAnchor(r.anchor ?? null);
    router.replace(routes.deal(deal.deal_id, r.tab === 'overview' ? undefined : r.tab), { scroll: false });
  };
  const openComposer = (req: ComposerRequest) => setComposer(req);
  const commodity = index.commodities.get(deal.commodity_id ?? '');
  const driveOk = !!deal.drive_folder_url && /^https?:\/\//i.test(deal.drive_folder_url);
  const completion = canComplete(view);
  const closed = deal.commercial_status === 'cancelled' || deal.commercial_status === 'disputed';
  const closedReason = closed
    ? ([...index.db.activityLog].reverse().find((x) => x.deal_id === deal.deal_id && x.entity_id === deal.deal_id && x.field === 'commercial_status' && x.new_value === deal.commercial_status)?.notes ?? null)
    : null;

  // "Amandes de cajou, 15,876 MT, achat FCA Abidjan, vente CFR Hamburg"
  const qty = deal.contracted_sales_quantity ?? deal.contracted_purchase_quantity;
  const buy = deal.purchase_incoterm && deal.deal_type !== 'sale' ? `${t('buying', 'achat')} ${deal.purchase_incoterm} ${deal.purchase_named_place ?? ''}`.trim() : null;
  const sell = deal.sales_incoterm && deal.deal_type !== 'purchase' ? `${t('selling', 'vente')} ${deal.sales_incoterm} ${deal.sales_named_place ?? ''}`.trim() : null;
  const productLine = [commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : deal.product_description || t('commodity not set', 'marchandise non définie'), qty !== null ? fmtQty(qty, deal.quantity_unit, lang) : null, buy, sell].filter(Boolean).join(', ');

  const tabLabel = (k: DealTab, text: string) =>
    TAB_TRACKS[k].some((tk) => view.tracks[tk].state === 'attention') ? (
      <span className="inline-flex items-center gap-2">
        {text}
        <Dot tone="alert" />
        <span className="sr-only">{t('(needs attention)', '(à traiter)')}</span>
      </span>
    ) : (
      text
    );
  const tabs: { key: DealTab; label: ReactNode }[] = [
    { key: 'overview', label: t('Overview', "Vue d'ensemble") },
    { key: 'contracts', label: tabLabel('contracts', t('Contracts and booking', 'Contrats et réservation')) },
    { key: 'shipping', label: tabLabel('shipping', t('Shipping and documents', 'Expédition et documents')) },
    { key: 'money', label: tabLabel('money', t('Money', 'Argent')) },
    { key: 'history', label: t('History', 'Historique') },
  ];

  const props = { view, openComposer, goTo };

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <header className="flex flex-col gap-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <Link href={routes.deals()} className="mb-2 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-accent">
              <ArrowLeft size={14} /> {t('Deals', 'Affaires')}
            </Link>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h1 className="text-title font-semibold tracking-[-0.01em] text-ink">{deal.deal_reference}</h1>
              <StageBadge stage={view.stage} override={view.stageIsOverride} reason={deal.stage_override_reason} />
              <PriorityBadge priority={deal.priority} />
              {deal.archived ? <Badge tone="na">{t('Archived', 'Archivée')}</Badge> : null}
              {deal.commercial_status !== 'agreement_reached' && !closed ? <Badge tone="neutral">{label(CommercialStatus, deal.commercial_status, lang)}</Badge> : null}
            </div>
            <p className="mt-1.5 flex flex-wrap items-center text-[15px]">
              <span className="mr-2.5 inline-flex">
                <AvatarPair a={faceOf(deal.supplier_id)} b={faceOf(deal.customer_id)} size={28} />
              </span>
              <CompanyLink id={deal.supplier_id} fallback={t('no supplier', 'sans fournisseur')} className="font-medium" />
              <span aria-hidden className="px-2 text-faint">
                →
              </span>
              <span className="sr-only">{t(' to ', ' vers ')}</span>
              <CompanyLink id={deal.customer_id} fallback={t('no customer', 'sans client')} className="font-medium" />
            </p>
            <p className="mt-0.5 text-[13.5px] text-muted">{productLine}</p>
            {view.stageIsOverride ? (
              <p className="mt-2 max-w-[75ch] text-[13px] text-ink-2">
                <span className="font-medium text-wait">{t('Stage set by hand', 'Étape définie à la main')}</span>
                {deal.stage_override_reason ? ` : ${deal.stage_override_reason}` : ''}{' '}
                <button type="button" className="font-medium text-accent hover:underline" onClick={() => quick(() => clearStageOverride(store, deal, { source: 'deal-workspace' }), t('Back to the automatic stage', "Retour à l'étape automatique"))}>
                  {t('Back to the automatic stage', "Revenir à l'étape calculée")}
                </button>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1 lg:pt-7">
            <Button variant="ghost" size="sm" icon={<Edit3 size={15} />} onClick={() => setDialog('edit')} aria-label={t('Edit the deal', "Modifier l'affaire")} className="max-sm:h-11 max-sm:w-11 max-sm:px-0">
              <span className="max-sm:sr-only">{t('Edit', 'Modifier')}</span>
            </Button>
            <ButtonLink variant="ghost" size="sm" href={`/inbox/?deal=${encodeURIComponent(deal.deal_id)}`} icon={<Upload size={15} />} className="max-sm:h-11 max-sm:w-11 max-sm:px-0">
              <span className="max-sm:sr-only">{t('Document', 'Document')}</span>
            </ButtonLink>
            {driveOk ? (
              <ButtonLink variant="ghost" size="sm" href={deal.drive_folder_url!} external icon={<FolderOpen size={15} />} className="max-sm:h-11 max-sm:w-11 max-sm:px-0">
                <span className="max-sm:sr-only">{t('Drive folder', 'Dossier Drive')}</span> <ExternalLink size={12} className="text-muted max-sm:hidden" />
              </ButtonLink>
            ) : (
              <span title={workspace === 'demo' ? t('Demo: no Drive folder', 'Démo : pas de dossier Drive') : t('No Drive folder linked yet. Add the link in Edit.', 'Aucun dossier Drive lié. Ajoutez le lien dans Modifier.')}>
                <Button variant="ghost" size="sm" disabled icon={<FolderOpen size={15} />} className="max-sm:h-11 max-sm:w-11 max-sm:px-0">
                  <span className="max-sm:sr-only">{t('Drive folder', 'Dossier Drive')}</span>
                </Button>
              </span>
            )}
            <ActionMenu
              variant="ghost"
              items={[
                !deal.archived && { label: completion.ok ? t('Complete the deal…', "Terminer l'affaire…") : t('Complete with waivers…', 'Terminer avec dispenses…'), icon: <CheckCircle2 size={14} />, onClick: () => setDialog('complete') },
                { label: t('Set the stage by hand…', "Définir l'étape à la main…"), icon: <Flag size={14} />, onClick: () => setDialog('stage') },
                view.stageIsOverride && { label: t('Back to the automatic stage', "Revenir à l'étape calculée"), icon: <RotateCcw size={14} />, onClick: () => quick(() => clearStageOverride(store, deal, { source: 'deal-workspace' }), t('Back to the automatic stage', "Retour à l'étape automatique")) },
                deal.commercial_status !== 'disputed' && { label: t('Mark disputed…', 'Marquer en litige…'), icon: <Gavel size={14} />, onClick: () => setDialog('dispute') },
                closed && { label: t('Back to "agreement reached"', 'Revenir à « accord conclu »'), icon: <RotateCcw size={14} />, onClick: () => quick(() => setCommercialStatus(store, deal, 'agreement_reached', 'Reopened', { source: 'deal-workspace' }), t('Deal reopened', 'Affaire rouverte')) },
                deal.archived
                  ? { label: t('Restore from archive', "Restaurer depuis l'archive"), icon: <RotateCcw size={14} />, onClick: () => quick(() => restoreDeal(store, deal, { source: 'deal-workspace' }), t('Deal restored', 'Affaire restaurée')) }
                  : { label: t('Archive…', 'Archiver…'), icon: <Archive size={14} />, onClick: () => setDialog('archive') },
                deal.commercial_status !== 'cancelled' && { label: t('Cancel the deal…', "Annuler l'affaire…"), icon: <XCircle size={14} />, tone: 'danger' as const, onClick: () => setDialog('cancel') },
              ]}
            />
            <Button variant="primary" className="max-sm:order-first max-sm:mb-1 max-sm:h-11 max-sm:w-full sm:ml-2" icon={<MessageSquare size={15} />} onClick={() => openComposer({ task: view.nextTask, kind: (view.nextTask?.message_kind as never) ?? null })}>
              {t('Prepare follow-up', 'Préparer une relance')}
            </Button>
          </div>
        </div>

        {closed ? (
          <Notice tone={deal.commercial_status === 'disputed' ? 'alert' : 'na'} title={label(CommercialStatus, deal.commercial_status, lang)}>
            {closedReason ?? t('No reason recorded.', 'Aucun motif enregistré.')}
          </Notice>
        ) : null}

        <div className="grid grid-cols-1 items-stretch gap-x-12 gap-y-6 lg:grid-cols-[auto_minmax(0,1fr)]">
          <div className="flex flex-col lg:pt-5">
            <h2 className="mb-5 text-[13px] font-medium text-muted">{t('Where the deal stands', "Où en est l'affaire")}</h2>
            <DealRoute view={view} onOpen={(k) => goTo(TRACK_TAB[k])} />
          </div>
          <NextActionCard view={view} openComposer={openComposer} onOthers={() => goTo('tasks')} onComplete={() => setDialog('complete')} />
        </div>
      </header>

      <div className="flex min-w-0 flex-col gap-7">
        <Tabs tabs={tabs} value={tab} onChange={goTo} />
        <div className="min-w-0">
          {tab === 'overview' ? <OverviewTab {...props} /> : null}
          {tab === 'contracts' ? (
            <div className="flex flex-col gap-12">
              <ContractsTab {...props} />
              <BookingTab {...props} />
            </div>
          ) : null}
          {tab === 'shipping' ? (
            <div className="flex flex-col gap-12">
              <ShipmentsTab {...props} />
              <DocumentsTab {...props} />
            </div>
          ) : null}
          {tab === 'money' ? <MoneyTab {...props} /> : null}
          {tab === 'history' ? <HistoryTab {...props} initialFilter={resolved.history ?? 'all'} /> : null}
        </div>
      </div>

      {composer ? <FollowUpComposer open onClose={() => setComposer(null)} deal={deal} task={composer.task ?? null} kind={composer.kind ?? null} companyId={composer.companyId ?? null} /> : null}
      {dialog === 'edit' ? <DealForm deal={deal} onClose={() => setDialog(null)} /> : null}
      {dialog === 'stage' ? <StageDialog view={view} onClose={() => setDialog(null)} /> : null}
      {dialog === 'complete' ? <CompleteDialog view={view} onClose={() => setDialog(null)} /> : null}
      {dialog === 'cancel' || dialog === 'dispute' ? (
        <ReasonDialog
          danger={dialog === 'cancel'}
          title={dialog === 'cancel' ? t(`Cancel ${deal.deal_reference}`, `Annuler ${deal.deal_reference}`) : t(`Mark ${deal.deal_reference} as disputed`, `Marquer ${deal.deal_reference} en litige`)}
          description={
            dialog === 'cancel'
              ? t('The deal stays in the records with the status "Cancelled". Its reminders stop.', "L'affaire reste enregistrée avec le statut « Annulé ». Ses rappels s'arrêtent.")
              : t('The deal is flagged as disputed. Reminders continue so nothing is forgotten.', "L'affaire est signalée en litige. Les rappels continuent pour ne rien oublier.")
          }
          confirmLabel={dialog === 'cancel' ? t('Cancel the deal', "Annuler l'affaire") : t('Mark disputed', 'Marquer en litige')}
          onConfirm={(reason) => setCommercialStatus(store, deal, dialog === 'cancel' ? 'cancelled' : 'disputed', reason, { source: 'deal-workspace', expectedVersion: deal.record_version })}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'archive' ? (
        <Modal
          open
          onClose={() => setDialog(null)}
          width="sm"
          title={t(`Archive ${deal.deal_reference}?`, `Archiver ${deal.deal_reference} ?`)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(null)}>
                {t('Cancel', 'Annuler')}
              </Button>
              <Button
                variant="primary"
                icon={<Archive size={15} />}
                onClick={() => {
                  quick(() => archiveDeal(store, deal, { source: 'deal-workspace' }), t('Deal archived', 'Affaire archivée'));
                  setDialog(null);
                }}
              >
                {t('Archive', 'Archiver')}
              </Button>
            </>
          }
        >
          <p className="text-[13.5px] text-ink-2">
            {t('The deal moves to "Archived deals". Nothing is deleted and you can restore it at any time. Its reminders stop.', "L'affaire passe dans « Affaires archivées ». Rien n'est supprimé et vous pouvez la restaurer à tout moment. Ses rappels s'arrêtent.")}
            {!completion.ok ? ` ${t('Some tracks are not finished: consider "Complete with waivers" instead.', 'Certains suivis ne sont pas terminés : envisagez plutôt « Terminer avec dispenses ».')}` : ''}
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
