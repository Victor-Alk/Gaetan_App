'use client';
/**
 * Shared UI primitives. Compact, neutral, built for dense daily use.
 */
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import type { TrackCell, TrackState } from '@/lib/engine/workflow';
import { useT } from '@/lib/i18n';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- tones

export type Tone = 'ok' | 'wait' | 'alert' | 'na' | 'info' | 'neutral' | 'accent';

export const TONE_CLASSES: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok ring-ok/20',
  wait: 'bg-wait-soft text-wait ring-wait/25',
  alert: 'bg-alert-soft text-alert ring-alert/25',
  na: 'bg-na-soft text-na ring-na/15',
  info: 'bg-info-soft text-info ring-info/20',
  neutral: 'bg-sunken text-ink-2 ring-line-strong/60',
  accent: 'bg-accent-soft text-accent ring-accent/20',
};

export const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-ok',
  wait: 'bg-wait',
  alert: 'bg-alert',
  na: 'bg-faint',
  info: 'bg-info',
  neutral: 'bg-muted',
  accent: 'bg-accent',
};

export function trackTone(state: TrackState): Tone {
  switch (state) {
    case 'done':
      return 'ok';
    case 'waiting':
      return 'wait';
    case 'attention':
      return 'alert';
    case 'progress':
      return 'info';
    default:
      return 'na';
  }
}

export function Badge({ tone = 'neutral', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ring-1 ring-inset', TONE_CLASSES[tone], className)}>
      {children}
    </span>
  );
}

export function Dot({ tone, className }: { tone: Tone; className?: string }) {
  return <span aria-hidden className={cx('inline-block size-2 shrink-0 rounded-full', TONE_DOT[tone], className)} />;
}

/** A status cell from the workflow engine: coloured dot + label, detail in the tooltip. */
export function TrackPill({ cell, compact = false }: { cell: TrackCell; compact?: boolean }) {
  const { l } = useT();
  const tone = trackTone(cell.state);
  const detail = cell.detail ? l(cell.detail) : undefined;
  return (
    <span title={detail ? `${l(cell.label)} — ${detail}` : l(cell.label)} className={cx('inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[12px] ring-1 ring-inset', TONE_CLASSES[tone])} data-state={cell.state}>
      <Dot tone={tone} />
      <span className="truncate">{l(cell.label)}</span>
      {!compact && detail ? <span className="hidden truncate opacity-75 xl:inline">· {detail}</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------- buttons

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-strong shadow-sm',
  secondary: 'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-sunken',
  ghost: 'text-ink-2 hover:bg-sunken',
  danger: 'bg-alert text-white hover:brightness-95',
  subtle: 'bg-accent-soft text-accent hover:bg-accent/15',
};

export function Button({ variant = 'secondary', size = 'md', className, icon, children, ...rest }: ComponentProps<'button'> & { variant?: ButtonVariant; size?: 'sm' | 'md'; icon?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13.5px]',
        BTN[variant],
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function ButtonLink({ href, variant = 'secondary', size = 'md', className, icon, children, external }: { href: string; variant?: ButtonVariant; size?: 'sm' | 'md'; className?: string; icon?: ReactNode; children: ReactNode; external?: boolean }) {
  const cls = cx('inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors', size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13.5px]', BTN[variant], className);
  if (external)
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
        {icon}
        {children}
      </a>
    );
  return (
    <Link href={href} className={cls}>
      {icon}
      {children}
    </Link>
  );
}

// ---------------------------------------------------------------- layout

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">{eyebrow}</div> : null}
        <h1 className="truncate text-[21px] font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-[13.5px] text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Card({ title, action, children, className, padded = true, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean; id?: string }) {
  return (
    <section id={id} className={cx('rounded-[var(--radius-card)] border border-line bg-surface shadow-[0_1px_0_rgba(16,37,31,0.03)]', className)}>
      {title || action ? (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h2 className="text-[13.5px] font-semibold text-ink">{title}</h2>
          {action}
        </header>
      ) : null}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

export function EmptyState({ title, children, icon, action }: { title: ReactNode; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ? <div className="text-faint">{icon}</div> : null}
      <div className="text-[14px] font-medium text-ink-2">{title}</div>
      {children ? <div className="max-w-md text-[13px] text-muted">{children}</div> : null}
      {action}
    </div>
  );
}

export function KpiTile({ label, value, hint, tone = 'neutral', href, icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: Tone; href?: string; icon?: ReactNode }) {
  const body = (
    <div className={cx('group flex h-full flex-col justify-between gap-2 rounded-[var(--radius-card)] border border-line bg-surface px-3.5 py-3 transition-colors', href && 'hover:border-line-strong hover:bg-[#fbfcfa]')}>
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-muted">
        <span className="truncate">{label}</span>
        {icon ? <span className={cx('shrink-0', tone === 'alert' ? 'text-alert' : tone === 'wait' ? 'text-wait' : tone === 'ok' ? 'text-ok' : tone === 'info' ? 'text-info' : 'text-faint')}>{icon}</span> : null}
      </div>
      <div className="flex items-baseline gap-2">
        <span className={cx('font-tabular text-[24px] font-semibold leading-none tracking-tight', tone === 'alert' ? 'text-alert' : tone === 'wait' ? 'text-wait' : 'text-ink')}>{value}</span>
        {hint ? <span className="truncate text-[12px] text-muted">{hint}</span> : null}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Tabs<K extends string>({ tabs, value, onChange, className }: { tabs: { key: K; label: ReactNode; count?: number }[]; value: K; onChange: (k: K) => void; className?: string }) {
  return (
    <div role="tablist" className={cx('scroll-thin -mx-1 flex gap-0.5 overflow-x-auto border-b border-line px-1', className)}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          type="button"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cx('relative -mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition-colors', value === t.key ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink-2')}
        >
          {t.label}
          {t.count !== undefined ? <span className={cx('rounded px-1 text-[11px] font-tabular', value === t.key ? 'bg-accent-soft text-accent' : 'bg-sunken text-muted')}>{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Segmented<K extends string>({ options, value, onChange, size = 'md' }: { options: { key: K; label: ReactNode; icon?: ReactNode }[]; value: K; onChange: (k: K) => void; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex rounded-lg bg-sunken p-0.5 ring-1 ring-inset ring-line">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={cx('inline-flex items-center gap-1.5 rounded-md font-medium transition-colors', size === 'sm' ? 'px-2 py-1 text-[12px]' : 'px-2.5 py-1.5 text-[12.5px]', value === o.key ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink-2')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Two-column definition list for record details. */
export function DetailList({ items, columns = 2 }: { items: { label: ReactNode; value: ReactNode; wide?: boolean }[]; columns?: 1 | 2 | 3 }) {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3', columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
      {items.map((it, i) => (
        <div key={i} className={cx('min-w-0', it.wide && 'sm:col-span-full')}>
          <dt className="text-[12px] text-muted">{it.label}</dt>
          <dd className="mt-0.5 break-words text-[13.5px] text-ink">{it.value === null || it.value === undefined || it.value === '' ? <span className="text-faint">—</span> : it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('font-mono text-[12.5px] tracking-tight', className)}>{children}</span>;
}

export function Notice({ tone = 'info', title, children, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cx('flex flex-col gap-2 rounded-lg px-3.5 py-2.5 text-[13px] ring-1 ring-inset sm:flex-row sm:items-center sm:justify-between', TONE_CLASSES[tone])}>
      <div className="min-w-0">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children ? <div className="text-ink-2">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-sunken', className)} />;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-1 flex items-center justify-between">
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">{children}</h3>
      {action}
    </div>
  );
}
