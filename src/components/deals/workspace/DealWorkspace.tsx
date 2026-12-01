'use client';
/**
 * The deal workspace: everything about one deal on one page. Header with quick actions, the
 * seven status tracks, and tabs for each part of the deal.
 */
import { Archive, ArrowLeft, CheckCircle2, Edit3, ExternalLink, FolderOpen, Gavel, MessageSquare, RotateCcw, Upload, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { FollowUpComposer } from '@/components/shared/FollowUpComposer';
import { archiveDeal, clearStageOverride, completeDeal, restoreDeal, setCommercialStatus, setStageOverride } from '@/lib/actions/deals';
import { CommercialStatus, DealType, ExecutionStage, label, type ExecutionStage as Stage, type Label } from '@/lib/domain/enums';
import { isUsable } from '@/lib/engine/checklist';
import { TRACK_LABELS, TRACK_ORDER, canComplete, type DealView } from '@/lib/engine/workflow';
import type { TrackKey } from '@/lib/engine/reminders';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SelectField, TextArea } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, ButtonLink, EmptyState, Notice, Tabs, TrackPill, cx } from '../../ui/ui';
import { ActionMenu, CompanyLink, ErrorNotice, Fact, PriorityBadge, ReasonDialog, StageBadge, useQuickAction, useSaver } from '../common';
import { DealForm } from '../DealForm';
import { ActivityTab } from './ActivityTab';
import { BookingTab } from './BookingTab';
import { CommunicationsTab } from './CommunicationsTab';
import { ContractsTab } from './ContractsTab';
import { DocumentsTab } from './DocumentsTab';
import { OverviewTab } from './OverviewTab';
import { PaymentsTab } from './PaymentsTab';
import { ShipmentsTab } from './ShipmentsTab';
import { TasksTab } from './TasksTab';
import { DEAL_TABS, type ComposerRequest, type DealTab } from './types';

const TRACK_TAB: Record<TrackKey, DealTab> = {
  contract: 'contracts',
  booking: 'booking',
  shipment: 'shipments',
  drafts: 'documents',
  approval: 'documents',
  finals: 'documents',
  payment: 'payments',
};

type Dialog = 'edit' | 'stage' | 'complete' | 'cancel' | 'dispute' | 'archive' | null;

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
  const { allViews, index, store, workspace, today } = useWorkspace();
  const { t, l, lang } = useT();
  const quick = useQuickAction();
  const [composer, setComposer] = useState<ComposerRequest | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);

  const id = params?.get('id') ?? null;
  const tabParam = params?.get('tab') as DealTab | null;
  const tab: DealTab = tabParam && DEAL_TABS.includes(tabParam) ? tabParam : 'overview';
  const view = id ? (allViews.find((v) => v.deal.deal_id === id) ?? null) : null;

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
  const goTo = (k: DealTab) => router.replace(routes.deal(deal.deal_id, k === 'overview' ? undefined : k), { scroll: false });
  const openComposer = (req: ComposerRequest) => setComposer(req);
  const commodity = index.commodities.get(deal.commodity_id ?? '');
  const driveOk = !!deal.drive_folder_url && /^https?:\/\//i.test(deal.drive_folder_url);
  const completion = canComplete(view);
  const closed = deal.commercial_status === 'cancelled' || deal.commercial_status === 'disputed';
  const closedReason = closed
    ? ([...index.db.activityLog].reverse().find((x) => x.deal_id === deal.deal_id && x.entity_id === deal.deal_id && x.field === 'commercial_status' && x.new_value === deal.commercial_status)?.notes ?? null)
    : null;
  const docCount = (index.documentsByDeal.get(deal.deal_id) ?? []).filter(isUsable).length;
  const payCount = (index.paymentsByDeal.get(deal.deal_id) ?? []).filter((p) => !p.archived).length;
  const commCount = (index.commsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived).length;
  const nextDue = view.nextTask?.due_date ?? null;
  const etd = view.shipments.map((s) => s.actual_departure ?? s.estimated_departure).filter(Boolean).sort()[0] ?? null;

  const tabs: { key: DealTab; label: string; count?: number }[] = [
    { key: 'overview', label: t('Overview', "Vue d'ensemble") },
    { key: 'contracts', label: t('Contracts', 'Contrats'), count: view.contracts.length },
    { key: 'booking', label: t('Booking', 'Réservation'), count: view.bookings.length },
    { key: 'shipments', label: t('Shipments', 'Expéditions'), count: view.shipments.length },
    { key: 'documents', label: t('Documents', 'Documents'), count: docCount },
    { key: 'payments', label: t('Payments', 'Paiements'), count: payCount },
    { key: 'communications', label: t('Communications', 'Échanges'), count: commCount },
    { key: 'tasks', label: t('Tasks', 'Tâches'), count: view.openTasks.length },
    { key: 'activity', label: t('Activity', 'Historique') },
  ];

  const props = { view, openComposer, goTo };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted">
          <Link href={routes.deals()} className="inline-flex items-center gap-1 hover:text-accent">
            <ArrowLeft size={13} /> {t('All deals', 'Toutes les affaires')}
          </Link>
          <span className="text-faint">·</span>
          <span>{commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : t('Commodity not set', 'Marchandise non définie')}</span>
          <span className="text-faint">·</span>
          <span>{label(DealType, deal.deal_type, lang)}</span>
        </div>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-[20px] font-semibold tracking-tight text-ink">{deal.deal_reference}</h1>
              <StageBadge stage={view.stage} override={view.stageIsOverride} reason={deal.stage_override_reason} />
              <PriorityBadge priority={deal.priority} />
              {deal.archived ? <Badge tone="na">{t('Archived', 'Archivée')}</Badge> : null}
              {deal.commercial_status !== 'agreement_reached' && !closed ? <Badge tone="neutral">{label(CommercialStatus, deal.commercial_status, lang)}</Badge> : null}
            </div>
            {deal.deal_name ? <div className="mt-0.5 text-[14px] text-ink-2">{deal.deal_name}</div> : null}
            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]">
              <span className="text-muted">{t('Supplier', 'Fournisseur')}</span>
              <CompanyLink id={deal.supplier_id} className="font-medium" />
              <span className="px-1 text-faint">→</span>
              <span className="text-muted">{t('Customer', 'Client')}</span>
              <CompanyLink id={deal.customer_id} className="font-medium" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={<MessageSquare size={15} />} onClick={() => openComposer({ task: view.nextTask, kind: (view.nextTask?.message_kind as never) ?? null })}>
              {t('Prepare follow-up', 'Préparer une relance')}
            </Button>
            <ButtonLink href={`/inbox/?deal=${encodeURIComponent(deal.deal_id)}`} icon={<Upload size={15} />}>
              {t('Upload document', 'Ajouter un document')}
            </ButtonLink>
            {driveOk ? (
              <ButtonLink href={deal.drive_folder_url!} external icon={<FolderOpen size={15} />}>
                {t('Drive folder', 'Dossier Drive')} <ExternalLink size={12} />
              </ButtonLink>
            ) : (
              <span title={workspace === 'demo' ? t('Demo: no Drive folder', 'Démo : pas de dossier Drive') : t('No Drive folder linked yet. Add the link in Edit deal.', "Aucun dossier Drive lié. Ajoutez le lien dans Modifier l'affaire.")}>
                <Button disabled icon={<FolderOpen size={15} />}>
                  {t('Drive folder', 'Dossier Drive')}
                </Button>
              </span>
            )}
            <Button icon={<Edit3 size={15} />} onClick={() => setDialog('edit')}>
              {t('Edit deal', "Modifier l'affaire")}
            </Button>
            {!deal.archived && completion.ok ? (
              <Button variant="subtle" icon={<CheckCircle2 size={15} />} onClick={() => setDialog('complete')}>
                {t('Complete', 'Terminer')}
              </Button>
            ) : null}
            <ActionMenu
              size="md"
              items={[
                { label: t('Set the stage by hand…', "Définir l'étape à la main…"), onClick: () => setDialog('stage') },
                view.stageIsOverride && { label: t('Clear the manual stage', "Annuler l'étape manuelle"), icon: <RotateCcw size={14} />, onClick: () => quick(() => clearStageOverride(store, deal, { source: 'deal-workspace' }), t('Back to the automatic stage', "Retour à l'étape automatique")) },
                !deal.archived && !completion.ok && { label: t('Complete with waivers…', 'Terminer avec dispenses…'), icon: <CheckCircle2 size={14} />, onClick: () => setDialog('complete') },
                deal.commercial_status !== 'disputed' && { label: t('Mark disputed…', 'Marquer en litige…'), icon: <Gavel size={14} />, onClick: () => setDialog('dispute') },
                deal.commercial_status !== 'cancelled' && { label: t('Cancel the deal…', "Annuler l'affaire…"), icon: <XCircle size={14} />, tone: 'danger' as const, onClick: () => setDialog('cancel') },
                closed && { label: t('Back to "agreement reached"', 'Revenir à « accord conclu »'), icon: <RotateCcw size={14} />, onClick: () => quick(() => setCommercialStatus(store, deal, 'agreement_reached', 'Reopened', { source: 'deal-workspace' }), t('Deal reopened', 'Affaire rouverte')) },
                deal.archived
                  ? { label: t('Restore from archive', "Restaurer depuis l'archive"), icon: <RotateCcw size={14} />, onClick: () => quick(() => restoreDeal(store, deal, { source: 'deal-workspace' }), t('Deal restored', 'Affaire restaurée')) }
                  : { label: t('Archive…', 'Archiver…'), icon: <Archive size={14} />, onClick: () => setDialog('archive') },
              ]}
            />
          </div>
        </div>
        {view.stageIsOverride ? (
          <Notice
            tone="wait"
            title={t(`Stage set by hand: ${label(ExecutionStage, view.stage, 'en')}`, `Étape définie à la main : ${label(ExecutionStage, view.stage, 'fr')}`)}
            action={
              <Button size="sm" icon={<RotateCcw size={13} />} onClick={() => quick(() => clearStageOverride(store, deal, { source: 'deal-workspace' }), t('Back to the automatic stage', "Retour à l'étape automatique"))}>
                {t('Clear', 'Annuler')}
              </Button>
            }
          >
            {deal.stage_override_reason}
          </Notice>
        ) : null}
        {closed ? (
          <Notice tone={deal.commercial_status === 'disputed' ? 'alert' : 'na'} title={label(CommercialStatus, deal.commercial_status, lang)}>
            {closedReason ?? t('No reason recorded.', 'Aucun motif enregistré.')}
          </Notice>
        ) : null}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-line bg-surface px-3.5 py-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <Fact label={t('Agreement', 'Accord')}>{deal.agreement_date ? fmtDate(deal.agreement_date, lang) : null}</Fact>
          <Fact label={t('Expected shipment', 'Expédition prévue')}>{deal.expected_shipment_date ? fmtDate(deal.expected_shipment_date, lang) : null}</Fact>
          <Fact label={t('ETD', 'ETD')}>{etd ? fmtDate(etd, lang) : null}</Fact>
          <Fact label={t('ETA', 'ETA')}>{view.latestEta ? `${fmtDate(view.latestEta, lang)} · ${fmtRelative(view.latestEta, today, lang)}` : null}</Fact>
          <Fact label={t('Next deadline', 'Prochaine échéance')}>
            {nextDue ? (
              <span className={cx(view.overdueTasks ? 'font-medium text-alert' : '')}>
                {fmtDate(nextDue, lang)} · {fmtRelative(nextDue, today, lang)}
              </span>
            ) : null}
          </Fact>
          <Fact label={t('Last activity', 'Dernière activité')}>{view.lastActivity ? fmtRelative(view.lastActivity, today, lang) : null}</Fact>
        </div>
      </div>

      {/* Tracks */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {TRACK_ORDER.map((k) => {
          const c = view.tracks[k];
          const extra = [l(c.detail), c.date && !l(c.label).includes(c.date) ? fmtDate(c.date, lang, { withYear: false }) : null].filter(Boolean).join(' · ');
          return (
            <button
              key={k}
              type="button"
              onClick={() => goTo(TRACK_TAB[k])}
              className={cx('flex min-w-0 flex-col items-start gap-1 rounded-lg border bg-surface px-2.5 py-2 text-left transition-colors hover:border-line-strong', c.state === 'attention' ? 'border-alert/40' : 'border-line')}
            >
              <span className="text-[11.5px] font-medium text-muted">{l(TRACK_LABELS[k])}</span>
              <TrackPill cell={c} compact />
              {extra ? <span className="line-clamp-2 text-[11.5px] text-muted">{extra}</span> : null}
            </button>
          );
        })}
      </div>

      <Tabs tabs={tabs} value={tab} onChange={goTo} />

      <div className="min-w-0">
        {tab === 'overview' ? <OverviewTab {...props} /> : null}
        {tab === 'contracts' ? <ContractsTab {...props} /> : null}
        {tab === 'booking' ? <BookingTab {...props} /> : null}
        {tab === 'shipments' ? <ShipmentsTab {...props} /> : null}
        {tab === 'documents' ? <DocumentsTab {...props} /> : null}
        {tab === 'payments' ? <PaymentsTab {...props} /> : null}
        {tab === 'communications' ? <CommunicationsTab {...props} /> : null}
        {tab === 'tasks' ? <TasksTab {...props} /> : null}
        {tab === 'activity' ? <ActivityTab {...props} /> : null}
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
