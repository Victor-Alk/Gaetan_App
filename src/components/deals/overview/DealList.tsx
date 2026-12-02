'use client';
/**
 * The default view of all deals: calm rows. Reference with the counterparties under it, product
 * and quantity, the voyage rail, and the one thing that matters now. The whole row opens the deal.
 */
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import Link from 'next/link';
import { AvatarPair } from '@/components/ui/Avatar';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import type { ReactNode } from 'react';
import type { DealView } from '@/lib/engine/workflow';
import { fmtQty } from '@/lib/format';
import { routes } from '@/lib/routes';
import { JourneyRail, cx } from '../../ui/ui';
import { DealParties } from '../common';
import { NowCell, whatMattersNow } from '../status';
import { productOf, progressKey, quantityOf, urgencyKey, type CellCtx } from './columns';
import type { SortState } from './DealsTable';

/** Sort keys of the calm list, by column. */
export const LIST_SORTS: Record<string, (v: DealView, ctx: CellCtx) => string | number | null> = {
  deal: (v) => v.deal.deal_reference,
  product: (v) => quantityOf(v),
  progress: (v) => progressKey(v),
  now: (v, ctx) => urgencyKey(v, ctx.today),
};

const GRID = 'grid grid-cols-[minmax(0,1.3fr)_auto_minmax(0,1.5fr)] gap-x-7 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,0.42fr)_auto_minmax(0,1.6fr)]';

function SortButton({ k, sort, onSort, children, className }: { k: string; sort: SortState; onSort: (k: string) => void; children: ReactNode; className?: string }) {
  const active = sort?.key === k;
  return (
    <button type="button" onClick={() => onSort(k)} aria-pressed={active} className={cx('group inline-flex items-center gap-1 text-left hover:text-ink', active && 'text-ink', className)}>
      {children}
      {active ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ChevronsUpDown size={12} className="opacity-0 transition-opacity group-hover:opacity-60" />}
    </button>
  );
}

export function DealList({ rows, ctx, sort, onSort, animate, empty }: { rows: DealView[]; ctx: CellCtx; sort: SortState; onSort: (k: string) => void; animate: boolean; empty: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] panel">
      <div className={cx(GRID, 'items-center border-b border-line px-5 py-2.5 text-[12.5px] text-muted')}>
        <SortButton k="deal" sort={sort} onSort={onSort}>
          {ctx.t('Deal', 'Affaire')}
        </SortButton>
        <SortButton k="product" sort={sort} onSort={onSort} className="hidden lg:inline-flex">
          {ctx.t('Product', 'Produit')}
        </SortButton>
        <SortButton k="progress" sort={sort} onSort={onSort} className="w-[118px]">
          {ctx.t('Progress', 'Avancement')}
        </SortButton>
        <SortButton k="now" sort={sort} onSort={onSort}>
          {ctx.t('What matters now', 'Ce qui compte maintenant')}
        </SortButton>
      </div>
      {rows.length === 0 ? (
        empty
      ) : (
        <ul>
          {rows.map((v) => {
            const q = quantityOf(v);
            return (
              <li key={v.deal.deal_id} className={cx(GRID, 'group relative items-center border-b border-line px-5 py-3.5 transition-colors last:border-0 hover:bg-raised/40')}>
                <div className="flex min-w-0 items-center gap-3">
                  <PartyFaces supplierId={v.deal.supplier_id} customerId={v.deal.customer_id} />
                  <div className="min-w-0">
                    <Link href={routes.deal(v.deal.deal_id)} className="text-[14px] font-medium text-ink after:absolute after:inset-0 after:content-[''] group-hover:text-accent">
                      {v.deal.deal_reference}
                    </Link>
                    <div className="mt-0.5 truncate text-[13px]">
                      <DealParties supplierId={v.deal.supplier_id} customerId={v.deal.customer_id} />
                    </div>
                  </div>
                </div>
                <div className="hidden min-w-0 lg:block">
                  <div className="truncate text-[13.5px] text-ink-2">{productOf(v, ctx.index, ctx.lang) ?? <span className="text-faint">—</span>}</div>
                  <div className="mt-0.5 text-[13px] text-muted">{q !== null ? fmtQty(q, v.deal.quantity_unit, ctx.lang) : ''}</div>
                </div>
                <div className="w-[118px]">
                  <JourneyRail tracks={v.tracks} size="sm" animate={animate} />
                </div>
                <NowCell info={whatMattersNow(v, ctx.index, ctx.settings, ctx.today, ctx.lang)} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Supplier and customer photos, overlapping (see docs/DESIGN.md: partners have faces). */
function PartyFaces({ supplierId, customerId }: { supplierId: string | null; customerId: string | null }) {
  const { index } = useWorkspace();
  const face = (id: string | null) => {
    const c = id ? index.companies.get(id) : undefined;
    return c ? { name: c.company_name, id: c.company_id, photoId: c.photo_id, driveId: c.photo_drive_id } : null;
  };
  return (
    <span className="hidden w-[52px] shrink-0 sm:inline-flex">
      <AvatarPair a={face(supplierId)} b={face(customerId)} size={30} />
    </span>
  );
}
