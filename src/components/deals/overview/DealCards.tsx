'use client';
/**
 * Deals as cards (phones): reference, counterparties, the voyage rail and the one thing that
 * matters now. The whole card opens the deal.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { DealView } from '@/lib/engine/workflow';
import { routes } from '@/lib/routes';
import { JourneyRail } from '../../ui/ui';
import { DealParties } from '../common';
import { NowCell, whatMattersNow } from '../status';
import { productLine, type CellCtx } from './columns';

export function DealCard({ v, ctx, animate = false }: { v: DealView; ctx: CellCtx; animate?: boolean }) {
  return (
    <article className="relative rounded-[var(--radius-card)] bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)] active:bg-canvas/70">
      <div className="flex items-baseline justify-between gap-3">
        <Link href={routes.deal(v.deal.deal_id)} className="text-[15px] font-semibold text-ink after:absolute after:inset-0 after:content-['']">
          {v.deal.deal_reference}
        </Link>
        <span className="shrink-0 text-[12.5px] text-muted">{productLine(v, ctx)}</span>
      </div>
      <div className="mt-0.5 line-clamp-2 text-[13px]">
        <DealParties supplierId={v.deal.supplier_id} customerId={v.deal.customer_id} links={false} />
      </div>
      <JourneyRail tracks={v.tracks} size="md" animate={animate} className="mt-3" />
      <NowCell info={whatMattersNow(v, ctx.index, ctx.settings, ctx.today, ctx.lang)} wrap className="mt-3 border-t border-line pt-3" />
    </article>
  );
}

export function DealCards({ rows, ctx, animate = false, empty }: { rows: DealView[]; ctx: CellCtx; animate?: boolean; empty?: ReactNode }) {
  if (!rows.length) return <div className="rounded-[var(--radius-card)] bg-surface">{empty}</div>;
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((v) => (
        <DealCard key={v.deal.deal_id} v={v} ctx={ctx} animate={animate} />
      ))}
    </div>
  );
}
