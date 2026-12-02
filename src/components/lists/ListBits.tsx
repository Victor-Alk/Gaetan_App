'use client';
/**
 * Small building blocks shared by the list screens: filter chips bound to the URL (?filter=),
 * deal reference links, dates with "in 3 days" hints, and company names.
 */
import { Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, type ReactNode } from 'react';
import { addDays } from '@/lib/dates';
import { fmtDate, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { companyName } from '@/lib/engine/dbIndex';
import { cx, type Tone } from '../ui/ui';

/** Reads and writes one query-string parameter (keeps the others). */
export function useQueryParam<K extends string>(key: string, allowed: readonly K[], fallback: K): [K, (v: K | null) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const raw = params?.get(key) ?? null;
  const value = raw && (allowed as readonly string[]).includes(raw) ? (raw as K) : fallback;
  const set = useCallback(
    (v: K | null) => {
      const next = new URLSearchParams(params?.toString() ?? '');
      if (v === null || v === fallback) next.delete(key);
      else next.set(key, v);
      const base = pathname.endsWith('/') ? pathname : `${pathname}/`;
      const qs = next.toString();
      router.replace(qs ? `${base}?${qs}` : base, { scroll: false });
    },
    [params, router, pathname, key, fallback],
  );
  return [value, set];
}

export type ChipOption<K extends string> = { key: K; label: ReactNode; count?: number; tone?: Tone };

const CHIP_TONE: Partial<Record<Tone, string>> = {
  alert: 'text-alert',
  wait: 'text-wait',
  ok: 'text-ok',
  info: 'text-info',
};

/**
 * One-of filter shown as quiet chips with counts: plain text, a soft accent when chosen (the dark
 * pills above belong to the section tabs). Scrolls sideways on narrow screens.
 */
export function FilterChips<K extends string>({ options, value, onChange, label }: { options: ChipOption<K>[]; value: K; onChange: (k: K) => void; label?: string }) {
  return (
    <div role="group" aria-label={label} className="scroll-thin -mx-1 flex max-w-full gap-0.5 overflow-x-auto px-1 pb-0.5">
      {options.map((o) => {
        const active = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.key)}
            className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] transition-colors', active ? 'bg-accent-soft font-medium text-accent' : 'text-ink-2 hover:bg-sunken')}
          >
            {o.label}
            {o.count !== undefined ? <span className={cx('font-tabular text-[13px]', active ? 'text-accent/80' : o.count && o.tone ? cx(CHIP_TONE[o.tone], 'font-medium') : 'text-muted')}>{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function DealRef({ id, tab, className }: { id: string | null | undefined; tab?: string; className?: string }) {
  const { index } = useWorkspace();
  const { t } = useT();
  if (!id) return <span className="text-faint">{t('No deal', 'Sans contrat')}</span>;
  const ref = index.deals.get(id)?.deal_reference ?? id;
  return (
    <Link href={routes.deal(id, tab)} onClick={(e) => e.stopPropagation()} className={cx('whitespace-nowrap text-ink hover:text-accent hover:underline', className)}>
      {ref}
    </Link>
  );
}

export function CompanyLink({ id, className }: { id: string | null | undefined; className?: string }) {
  const { index } = useWorkspace();
  const name = companyName(index, id);
  if (!id || !name) return <span className="text-faint">—</span>;
  return (
    <Link href={routes.company(id)} onClick={(e) => e.stopPropagation()} className={cx('hover:text-accent hover:underline', className)}>
      {name}
    </Link>
  );
}

/** A date with a relative hint; red when it is in the past and `late` is true, amber when close. */
export function DateCell({ iso, late, soonDays = 0, muted, actual }: { iso: string | null | undefined; late?: boolean; soonDays?: number; muted?: boolean; actual?: boolean }) {
  const { lang } = useT();
  const { today } = useWorkspace();
  if (!iso) return <span className="text-faint">—</span>;
  const past = iso < today;
  const soon = !past && soonDays > 0 && iso <= addDays(today, soonDays);
  return (
    <span className="inline-flex flex-col leading-tight">
      <span className={cx('whitespace-nowrap font-tabular', late && past ? 'font-medium text-alert' : soon ? 'font-medium text-wait' : muted ? 'text-muted' : 'text-ink')}>{fmtDate(iso, lang, { withYear: iso.slice(0, 4) !== today.slice(0, 4) })}</span>
      <span className="whitespace-nowrap text-[12.5px] text-muted">{actual ? (lang === 'fr' ? 'réel' : 'actual') : fmtRelative(iso, today, lang)}</span>
    </span>
  );
}

/** "12 shown of 30" line above a table. */
export function CountLine({ shown, total, noun }: { shown: number; total: number; noun: string }) {
  const { t } = useT();
  return (
    <span className="whitespace-nowrap text-[14px] text-muted">
      {shown === total ? `${total} ${noun}` : t(`${shown} of ${total} ${noun}`, `${shown} sur ${total} ${noun}`)}
    </span>
  );
}

/** Text search box used in list toolbars. */
export function ListSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-full min-w-0 sm:w-72">
      <span className="sr-only">{placeholder}</span>
      <Search size={15} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-10 w-full min-w-0 rounded-full border border-line-strong bg-surface pl-10 pr-4 text-[15px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 sm:h-9 sm:text-[14.5px]"
      />
    </label>
  );
}

/** Case- and accent-insensitive "contains" over several fields. */
export function matchesText(q: string, ...fields: (string | null | undefined)[]): boolean {
  const n = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const needle = n(q.trim());
  if (!needle) return true;
  return fields.some((f) => !!f && n(f).includes(needle));
}
