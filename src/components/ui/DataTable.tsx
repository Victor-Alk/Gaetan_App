'use client';
/**
 * Generic dense data table: sorting, column visibility, sticky first column, pagination,
 * row links. Used by every list screen.
 */
import { ArrowDown, ArrowUp, Columns3 } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { cx } from './ui';

export type Column<R> = {
  key: string;
  header: ReactNode;
  cell: (row: R) => ReactNode;
  /** Value used for sorting; omit to make the column unsortable. */
  sort?: (row: R) => string | number | null | undefined;
  align?: 'left' | 'right' | 'center';
  width?: number;
  /** Hidden unless the user turns it on in the column menu. */
  defaultHidden?: boolean;
  /** Cannot be hidden. */
  fixed?: boolean;
  /** Plain-text label for the column menu when the header is not a string. */
  label?: string;
};

export function DataTable<R>({
  rows,
  columns,
  rowKey,
  rowHref,
  onRowClick,
  pageSize = 50,
  initialSort,
  stickyFirst = true,
  empty,
  density = 'compact',
  storageKey,
  toolbar,
  rowClassName,
}: {
  rows: R[];
  columns: Column<R>[];
  rowKey: (r: R) => string;
  rowHref?: (r: R) => string | null;
  onRowClick?: (r: R) => void;
  pageSize?: number;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  stickyFirst?: boolean;
  empty?: ReactNode;
  density?: 'compact' | 'comfortable';
  /** Remembers hidden columns per browser (convenience only). */
  storageKey?: string;
  toolbar?: ReactNode;
  rowClassName?: (r: R) => string | undefined;
}) {
  const { t } = useT();
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [menu, setMenu] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => {
    const fallback = new Set(columns.filter((c) => c.defaultHidden).map((c) => c.key));
    if (!storageKey) return fallback;
    try {
      const raw = localStorage.getItem(`tradedesk.cols.${storageKey}`);
      return raw ? new Set(JSON.parse(raw) as string[]) : fallback;
    } catch {
      return fallback;
    }
  });
  const toggle = (k: string) => {
    const next = new Set(hidden);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setHidden(next);
    if (storageKey) {
      try {
        localStorage.setItem(`tradedesk.cols.${storageKey}`, JSON.stringify([...next]));
      } catch {
        /* convenience only */
      }
    }
  };

  const visible = columns.filter((c) => !hidden.has(c.key));
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.sort!(a);
      const vb = col.sort!(b);
      if (va === vb) return 0;
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      return (va < vb ? -1 : 1) * dir;
    });
  }, [rows, columns, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages - 1);
  const slice = sorted.slice(current * pageSize, current * pageSize + pageSize);
  const pad = density === 'compact' ? 'px-3 py-2.5' : 'px-4 py-3.5';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2">{toolbar}</div>
        <div className="relative">
          <button type="button" onClick={() => setMenu((m) => !m)} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-muted hover:bg-sunken hover:text-ink" aria-expanded={menu}>
            <Columns3 size={14} /> {t('Columns', 'Colonnes')}
          </button>
          {menu ? (
            <div className="absolute right-0 z-30 mt-1 w-56 rounded-lg border border-line bg-surface p-1.5 shadow-lg" onMouseLeave={() => setMenu(false)}>
              {columns
                .filter((c) => !c.fixed)
                .map((c) => (
                  <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-sunken">
                    <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggle(c.key)} className="accent-[var(--color-accent)]" />
                    {c.label ?? (typeof c.header === 'string' ? c.header : c.key)}
                  </label>
                ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="scroll-thin overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-line text-left">
              {visible.map((c, i) => (
                <th
                  key={c.key}
                  scope="col"
                  style={c.width ? { minWidth: c.width } : undefined}
                  className={cx(pad, 'whitespace-nowrap text-[12.5px] font-medium text-muted', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', stickyFirst && i === 0 && 'sticky left-0 z-10 bg-surface')}
                >
                  {c.sort ? (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-ink"
                      onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }))}
                    >
                      {c.header}
                      {sort?.key === c.key ? sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : null}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.length === 0 ? (
              <tr>
                <td colSpan={visible.length} className="px-4 py-8 text-center text-muted">
                  {empty ?? t('Nothing to show.', 'Rien à afficher.')}
                </td>
              </tr>
            ) : (
              slice.map((r) => {
                const href = rowHref?.(r) ?? null;
                return (
                  <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('group border-b border-line last:border-0 hover:bg-canvas/50', (href || onRowClick) && 'cursor-pointer', rowClassName?.(r))}>
                    {visible.map((c, i) => (
                      <td key={c.key} className={cx(pad, 'align-middle', c.align === 'right' && 'text-right font-tabular', c.align === 'center' && 'text-center', stickyFirst && i === 0 && 'sticky left-0 z-[1] bg-surface group-hover:bg-canvas/50')}>
                        {i === 0 && href ? (
                          <Link href={href} className="font-medium text-ink hover:text-accent hover:underline">
                            {c.cell(r)}
                          </Link>
                        ) : (
                          c.cell(r)
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 ? (
        <div className="flex items-center justify-between text-[12.5px] text-muted">
          <span>
            {current * pageSize + 1}–{Math.min(sorted.length, (current + 1) * pageSize)} / {sorted.length}
          </span>
          <div className="flex gap-1">
            <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded px-2 py-1 ring-1 ring-line disabled:opacity-40">
              {t('Previous', 'Précédent')}
            </button>
            <button type="button" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="rounded px-2 py-1 ring-1 ring-line disabled:opacity-40">
              {t('Next', 'Suivant')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
