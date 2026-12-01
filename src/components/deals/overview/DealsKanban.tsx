'use client';
/**
 * Kanban by overall stage. Moving a card sets the stage by hand, only after a written reason;
 * the manual stage can be cleared at any time to go back to the stage derived from the tracks.
 */
import { GripVertical, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { clearStageOverride, setStageOverride } from '@/lib/actions/deals';
import { ExecutionStage, label, type ExecutionStage as Stage } from '@/lib/domain/enums';
import { TRACK_LABELS, type DealView } from '@/lib/engine/workflow';
import { fmtQty } from '@/lib/format';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge, TrackPill, cx } from '../../ui/ui';
import { PriorityBadge, ReasonDialog, stageTone, useQuickAction } from '../common';
import { NextAction, productOf, quantityOf, worstTrack, type CellCtx } from './columns';

const MAIN_STAGES: Stage[] = ['negotiation', 'contracts', 'booking', 'shipment', 'draft_documents', 'final_documents', 'payments', 'completion', 'completed'];

export function DealsKanban({ rows, ctx }: { rows: DealView[]; ctx: CellCtx }) {
  const { store, index } = useWorkspace();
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
      <div className="scroll-thin -mx-1 overflow-x-auto px-1 pb-2">
        <div className="flex gap-3" style={{ minWidth: stages.length * 268 }}>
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
                className={cx('flex w-[256px] shrink-0 flex-col rounded-[var(--radius-card)] border bg-sunken/60', over === stage ? 'border-accent bg-accent-soft/50' : 'border-line')}
              >
                <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <Badge tone={stageTone(stage)}>{label(ExecutionStage, stage, ctx.lang)}</Badge>
                  <span className="font-tabular text-[12px] text-muted">{cards.length}</span>
                </header>
                <div className="flex min-h-[80px] flex-col gap-2 p-2">
                  {cards.map((v) => {
                    const worst = worstTrack(v);
                    return (
                      <article
                        key={v.deal.deal_id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', v.deal.deal_id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        className="rounded-lg border border-line bg-surface p-2.5 shadow-[0_1px_0_rgba(16,37,31,0.04)]"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <Link href={routes.deal(v.deal.deal_id)} className="font-mono text-[12.5px] font-semibold text-ink hover:text-accent hover:underline">
                            {v.deal.deal_reference}
                          </Link>
                          <span className="flex items-center gap-1">
                            <PriorityBadge priority={v.deal.priority} />
                            <GripVertical size={14} className="cursor-grab text-faint" aria-hidden />
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[12px] text-ink-2">
                          {index.companies.get(v.deal.supplier_id ?? '')?.company_name ?? '—'} → {index.companies.get(v.deal.customer_id ?? '')?.company_name ?? '—'}
                        </div>
                        <div className="text-[12px] text-muted">{[productOf(v, ctx.index, ctx.lang), quantityOf(v) !== null ? fmtQty(quantityOf(v), v.deal.quantity_unit, ctx.lang) : null].filter(Boolean).join(' · ')}</div>
                        {worst ? (
                          <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted">
                            <span>{ctx.l(TRACK_LABELS[worst.key])}</span>
                            <TrackPill cell={worst.cell} compact />
                          </div>
                        ) : null}
                        <div className="mt-1.5 border-t border-line pt-1.5">
                          <NextAction v={v} ctx={ctx} />
                        </div>
                        {v.stageIsOverride ? (
                          <div className="mt-1.5 rounded-md bg-wait-soft px-2 py-1 text-[11.5px] text-wait">
                            <div className="line-clamp-2" title={v.deal.stage_override_reason ?? undefined}>
                              {ctx.t('Set by hand', 'Défini à la main')}: {v.deal.stage_override_reason ?? '—'}
                            </div>
                            <button
                              type="button"
                              className="mt-0.5 inline-flex items-center gap-1 font-medium underline-offset-2 hover:underline"
                              onClick={() => quick(() => clearStageOverride(store, v.deal, { source: 'deals-kanban' }), ctx.t('Back to the automatic stage', "Retour à l'étape automatique"))}
                            >
                              <RotateCcw size={11} /> {ctx.t('Clear override', 'Annuler le forçage')}
                            </button>
                          </div>
                        ) : null}
                        <label className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted">
                          <span className="shrink-0">{ctx.t('Move to', 'Déplacer vers')}</span>
                          <select
                            value=""
                            onChange={(e) => e.target.value && requestMove(v.deal.deal_id, e.target.value as Stage)}
                            className="h-6 min-w-0 flex-1 rounded border border-line bg-surface px-1 text-[11.5px] text-ink"
                          >
                            <option value="">…</option>
                            {(Object.keys(ExecutionStage.labels) as Stage[])
                              .filter((s) => s !== v.stage)
                              .map((s) => (
                                <option key={s} value={s}>
                                  {label(ExecutionStage, s, ctx.lang)}
                                </option>
                              ))}
                          </select>
                        </label>
                      </article>
                    );
                  })}
                  {!cards.length ? <div className="px-1 py-4 text-center text-[12px] text-faint">{ctx.t('No deal', 'Aucune affaire')}</div> : null}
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
