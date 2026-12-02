'use client';
/**
 * Spreadsheet-style deals table: sortable headers, pinned first column, adjustable widths
 * (drag the edge of a header), scrolling inside its own container.
 */
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { DealView } from '@/lib/engine/workflow';
import { cx } from '../../ui/ui';
import type { CellCtx, DealColumn } from './columns';

export type SortState = { key: string; dir: 'asc' | 'desc' } | null;

export function DealsTable({
  rows,
  columns,
  widths,
  onWidth,
  onResizeEnd,
  sort,
  onSort,
  ctx,
}: {
  rows: DealView[];
  columns: DealColumn[];
  widths: Record<string, number>;
  onWidth: (key: string, width: number) => void;
  onResizeEnd: () => void;
  sort: SortState;
  onSort: (key: string) => void;
  ctx: CellCtx;
}) {
  const total = columns.reduce((s, c) => s + (widths[c.key] ?? c.width), 0);
  const pad = 'px-3 py-3';

  const startResize = (key: string, e: ReactPointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widths[key] ?? columns.find((c) => c.key === key)?.width ?? 120;
    const move = (ev: PointerEvent) => onWidth(key, Math.round(Math.max(64, Math.min(640, startW + ev.clientX - startX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      onResizeEnd();
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="scroll-thin overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
      <table className="border-collapse text-[13.5px]" style={{ width: total, tableLayout: 'fixed' }}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={{ width: widths[c.key] ?? c.width }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left">
            {columns.map((c, i) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                className={cx('relative select-none whitespace-nowrap px-3 py-2.5 text-[12.5px] font-normal text-muted', c.align === 'right' && 'text-right', i === 0 && 'sticky left-0 z-20 bg-surface shadow-[1px_0_0_var(--color-line)]')}
              >
                {c.sort ? (
                  <button type="button" onClick={() => onSort(c.key)} className={cx('inline-flex max-w-full items-center gap-1 hover:text-ink', c.align === 'right' && 'flex-row-reverse')}>
                    <span className="truncate">{ctx.l(c.label)}</span>
                    {sort?.key === c.key ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : null}
                  </button>
                ) : (
                  <span className="truncate">{ctx.l(c.label)}</span>
                )}
                <span
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={ctx.t('Resize column', 'Redimensionner la colonne')}
                  onPointerDown={(e) => startResize(c.key, e)}
                  className="absolute inset-y-1.5 right-0 z-10 w-1.5 cursor-col-resize touch-none rounded-full hover:bg-accent/25"
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-12 text-center text-muted">
                {ctx.t('No deal matches these filters.', 'Aucune affaire ne correspond à ces filtres.')}
              </td>
            </tr>
          ) : (
            rows.map((v) => (
              <tr key={v.deal.deal_id} className="group border-b border-line last:border-0 hover:bg-canvas/70">
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={cx(pad, 'overflow-hidden align-middle', c.align === 'right' && 'text-right font-tabular', i === 0 && 'sticky left-0 z-[1] bg-surface shadow-[1px_0_0_var(--color-line)] group-hover:bg-[#f4f6f5]')}
                  >
                    {c.cell(v, ctx)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
