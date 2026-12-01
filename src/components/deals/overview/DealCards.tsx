'use client';
/**
 * Deals as cards (phones). Every card shows what is not finished yet, so nobody has to open
 * a deal to know where it stands.
 */
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { TRACK_LABELS, TRACK_ORDER, type DealView } from '@/lib/engine/workflow';
import { fmtQty } from '@/lib/format';
import { routes } from '@/lib/routes';
import { TrackPill } from '../../ui/ui';
import { CompanyLink, PriorityBadge, StageBadge } from '../common';
import { NextAction, productOf, quantityOf, type CellCtx } from './columns';
import { needsAttention } from './views';

export function DealCard({ v, ctx }: { v: DealView; ctx: CellCtx }) {
  const open = TRACK_ORDER.filter((k) => v.tracks[k].state !== 'done' && v.tracks[k].state !== 'na');
  const done = TRACK_ORDER.filter((k) => v.tracks[k].state === 'done').length;
  return (
    <article className="rounded-[var(--radius-card)] border border-line bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={routes.deal(v.deal.deal_id)} className="font-mono text-[13px] font-semibold text-ink hover:text-accent">
            {v.deal.deal_reference}
          </Link>
          <div className="truncate text-[12.5px] text-muted">{v.deal.deal_name}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <StageBadge stage={v.stage} override={v.stageIsOverride} reason={v.deal.stage_override_reason} />
          <PriorityBadge priority={v.deal.priority} />
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px]">
        <CompanyLink id={v.deal.supplier_id} />
        <span className="text-faint">→</span>
        <CompanyLink id={v.deal.customer_id} />
      </div>
      <div className="mt-0.5 text-[12.5px] text-ink-2">
        {[productOf(v, ctx.index, ctx.lang), quantityOf(v) !== null ? fmtQty(quantityOf(v), v.deal.quantity_unit, ctx.lang) : null].filter(Boolean).join(' · ')}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {open.map((k) => (
          <span key={k} className="inline-flex items-center gap-1 text-[11.5px] text-muted">
            {ctx.l(TRACK_LABELS[k])}
            <TrackPill cell={v.tracks[k]} compact />
          </span>
        ))}
        {done ? <span className="text-[11.5px] text-ok">✓ {done} {ctx.t('done', 'terminé(s)')}</span> : null}
      </div>
      <div className="mt-2 flex items-start gap-1.5 border-t border-line pt-2">
        {needsAttention(v) ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-alert" /> : null}
        <div className="min-w-0 flex-1">
          <NextAction v={v} ctx={ctx} wrap />
        </div>
      </div>
    </article>
  );
}

export function DealCards({ rows, ctx }: { rows: DealView[]; ctx: CellCtx }) {
  if (!rows.length) return <div className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-[13px] text-muted">{ctx.t('No deal matches these filters.', 'Aucune affaire ne correspond à ces filtres.')}</div>;
  return (
    <div className="flex flex-col gap-2">
      {rows.map((v) => (
        <DealCard key={v.deal.deal_id} v={v} ctx={ctx} />
      ))}
    </div>
  );
}
