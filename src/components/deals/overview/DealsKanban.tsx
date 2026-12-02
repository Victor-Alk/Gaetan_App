'use client';
/**
 * Deals by overall stage. Moving a card (drag, or "Move to" in its menu) sets the stage by hand,
 * only after a written reason; the manual stage can be cleared at any time to go back to the
 * stage worked out from the tracks.
 */
import { ArrowRightLeft, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { clearStageOverride, setStageOverride } from '@/lib/actions/deals';
import { ExecutionStage, label, type ExecutionStage as Stage } from '@/lib/domain/enums';
import type { DealView } from '@/lib/engine/workflow';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Dot, JourneyRail, cx } from '../../ui/ui';
import { ActionMenu, DealParties, PriorityBadge, ReasonDialog, stageTone, useQuickAction } from '../common';
import { NowCell, whatMattersNow } from '../status';
import { productLine, type CellCtx } from './columns';

const MAIN_STAGES: Stage[] = ['negotiation', 'contracts', 'booking', 'shipment', 'draft_documents', 'final_documents', 'payments', 'completion', 'completed'];

export function DealsKanban({ rows, ctx, animate = false }: { rows: DealView[]; ctx: CellCtx; animate?: boolean }) {
  const { store } = useWorkspace();
  const quick = useQuickAction();
  const [pending, setPending] = useState<{ view: DealView; stage: Stage } | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const stages = [...MAIN_STAGES, ...(['cancelled', 'disputed'] as Stage[]).filter((s) => rows.some((v) => v.stage === s))];

  const requestMove = (dealId: string, stage: Stage) => {
    const view = rows.find((v) => v.deal.deal_id === dealId);
    if (!view || view.stage === stage) return;
    setPending({ view, stage });
  };

  return (
    <>
      <div className="scroll-thin relative -mx-1 overflow-x-auto px-1 pb-3">
        <div className="flex gap-4" style={{ minWidth: stages.length * 276 }}>
          {stages.map((stage) => {
            const cards = rows.filter((v) => v.stage === stage);
            return (
              <section
                key={stage}
                aria-label={label(ExecutionStage, stage, ctx.lang)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(stage);
                }}
                onDragLeave={() => setOver((s) => (s === stage ? null : s))}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData('text/plain');
                  if (id) requestMove(id, stage);
                }}
                className={cx('flex w-[260px] shrink-0 flex-col rounded-[var(--radius-card)] transition-colors', over === stage ? 'bg-accent-soft/70' : cards.length ? 'bg-sunken/55' : 'bg-sunken/30')}
              >
                <header className="flex items-center gap-2 px-3 pb-1 pt-3">
                  <Dot tone={stageTone(stage)} />
                  <h3 className={cx('text-[13.5px] font-semibold', cards.length ? 'text-ink' : 'text-muted')}>{label(ExecutionStage, stage, ctx.lang)}</h3>
                  <span className="ml-auto font-tabular text-[12.5px] text-muted">{cards.length}</span>
                </header>
                <div className="flex min-h-[72px] flex-col gap-2 p-2">
                  {cards.map((v) => (
                    <article
                      key={v.deal.deal_id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', v.deal.deal_id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      className="relative cursor-grab rounded-[10px] bg-surface p-3 shadow-[0_1px_2px_rgba(19,38,42,0.06),0_0_0_1px_rgba(19,38,42,0.06)] active:cursor-grabbing"
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="min-w-0">
                          <Link href={routes.deal(v.deal.deal_id)} className="text-[13.5px] font-semibold text-ink hover:text-accent hover:underline">
                            {v.deal.deal_reference}
                          </Link>
                          <div className="line-clamp-2 text-[12.5px]">
                            <DealParties supplierId={v.deal.supplier_id} customerId={v.deal.customer_id} links={false} />
                          </div>
                        </div>
                        <ActionMenu
                          variant="ghost"
                          items={(Object.keys(ExecutionStage.labels) as Stage[])
                            .filter((s) => s !== v.stage)
                            .map((s) => ({ label: ctx.t(`Move to "${label(ExecutionStage, s, 'en')}"…`, `Déplacer vers « ${label(ExecutionStage, s, 'fr')} »…`), icon: <ArrowRightLeft size={14} />, onClick: () => requestMove(v.deal.deal_id, s) }))}
                        />
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[12.5px] text-muted">
                        <span className="truncate">{productLine(v, ctx)}</span>
                        <PriorityBadge priority={v.deal.priority} />
                      </div>
                      <JourneyRail tracks={v.tracks} size="md" animate={animate} className="mt-2.5" />
                      <NowCell info={whatMattersNow(v, ctx.index, ctx.settings, ctx.today, ctx.lang)} wrap className="mt-2.5" />
                      {v.stageIsOverride ? (
                        <div className="mt-2.5 rounded-lg bg-wait-soft px-2.5 py-1.5 text-[12px] text-ink-2">
                          <div className="line-clamp-2" title={v.deal.stage_override_reason ?? undefined}>
                            <span className="font-medium text-wait">{ctx.t('Set by hand', 'Défini à la main')}</span>
                            {v.deal.stage_override_reason ? ` : ${v.deal.stage_override_reason}` : ''}
                          </div>
                          <button
                            type="button"
                            className="mt-0.5 inline-flex items-center gap-1 font-medium text-wait underline-offset-2 hover:underline"
                            onClick={() => quick(() => clearStageOverride(store, v.deal, { source: 'deals-kanban' }), ctx.t('Back to the automatic stage', "Retour à l'étape automatique"))}
                          >
                            <RotateCcw size={11} /> {ctx.t('Back to the automatic stage', "Revenir à l'étape calculée")}
                          </button>
                        </div>
                      ) : null}
                    </article>
                  ))}
                  {!cards.length ? <div className="px-1 py-5 text-center text-[12.5px] text-faint">{ctx.t('No deal', 'Aucune affaire')}</div> : null}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      {pending ? (
        <ReasonDialog
          title={ctx.t(`Move ${pending.view.deal.deal_reference} to "${label(ExecutionStage, pending.stage, 'en')}"`, `Déplacer ${pending.view.deal.deal_reference} vers « ${label(ExecutionStage, pending.stage, 'fr')} »`)}
          description={ctx.t(
            'The stage is normally worked out from the contracts, bookings, shipments, documents and payments. Setting it by hand overrides that until you clear it. Explain why.',
            "L'étape est normalement déduite des contrats, réservations, expéditions, documents et paiements. La définir à la main remplace ce calcul jusqu'à ce que vous l'annuliez. Expliquez pourquoi.",
          )}
          confirmLabel={ctx.t('Set the stage', "Définir l'étape")}
          onConfirm={(reason) => setStageOverride(store, pending.view.deal, pending.stage, reason, { source: 'deals-kanban', expectedVersion: pending.view.deal.record_version })}
          onClose={() => setPending(null)}
        />
      ) : null}
    </>
  );
}
