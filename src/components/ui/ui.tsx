'use client';
/**
 * Shared UI primitives. See docs/DESIGN.md ("Nuit au port"): dark night-blue ground, translucent
 * panels, light large type, one lagoon gradient for the primary action, colour otherwise only for
 * state, and one signature element (the voyage rail).
 */
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import type { TrackCell, TrackState } from '@/lib/engine/workflow';
import { TRACK_LABELS, TRACK_ORDER } from '@/lib/engine/workflow';
import type { TrackKey } from '@/lib/engine/reminders';
import { useT } from '@/lib/i18n';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- tones

export type Tone = 'ok' | 'wait' | 'alert' | 'na' | 'info' | 'neutral' | 'accent';

export const TONE_CLASSES: Record<Tone, string> = {
  ok: 'bg-ok-soft text-ok',
  wait: 'bg-wait-soft text-wait',
  alert: 'bg-alert-soft text-alert',
  na: 'bg-na-soft text-na',
  info: 'bg-info-soft text-info',
  neutral: 'bg-sunken text-ink-2',
  accent: 'bg-accent-soft text-accent',
};

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-ok',
  wait: 'text-wait',
  alert: 'text-alert',
  na: 'text-na',
  info: 'text-info',
  neutral: 'text-ink-2',
  accent: 'text-accent',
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
    <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-[1px] text-[13px] font-medium ring-1 ring-inset ring-current/10', TONE_CLASSES[tone], className)}>
      {children}
    </span>
  );
}

export function Dot({ tone, className }: { tone: Tone; className?: string }) {
  return <span aria-hidden className={cx('inline-block size-2 shrink-0 rounded-full', TONE_DOT[tone], className)} />;
}

/** A single track state as quiet text with a dot (used where one track matters, e.g. a column). */
export function TrackPill({ cell, compact = false }: { cell: TrackCell; compact?: boolean }) {
  const { l } = useT();
  const tone = trackTone(cell.state);
  const detail = cell.detail ? l(cell.detail) : undefined;
  return (
    <span title={detail ? `${l(cell.label)} — ${detail}` : l(cell.label)} className={cx('inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-[14px]', tone === 'na' ? 'text-faint' : tone === 'alert' ? 'font-medium text-alert' : 'text-ink-2')} data-state={cell.state}>
      <Dot tone={tone} />
      <span className="truncate">{l(cell.label)}</span>
      {!compact && detail ? <span className="hidden truncate text-muted xl:inline">({detail})</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------- the voyage rail

const SHORT: Record<TrackKey, { en: string; fr: string }> = {
  contract: { en: 'Contract', fr: 'Contrat' },
  booking: { en: 'Booking', fr: 'Réserv.' },
  shipment: { en: 'Vessel', fr: 'Navire' },
  drafts: { en: 'Drafts', fr: 'Provis.' },
  approval: { en: 'Approval', fr: 'Accord' },
  finals: { en: 'Originals', fr: 'Originaux' },
  payment: { en: 'Payment', fr: 'Paiement' },
};

const STATION_FILL: Record<TrackState, string> = {
  done: 'var(--color-ok)',
  progress: 'var(--color-info)',
  waiting: 'var(--color-wait)',
  attention: 'var(--color-alert)',
  not_started: 'var(--color-surface)',
  na: 'var(--color-surface)',
};

/**
 * The voyage rail: a deal drawn as a route from contract to payment, seven stations coloured by
 * the state of each independent track. Replaces seven separate pills.
 *  - sm: inline in lists (no labels);  md: cards;  lg: deal header with labels under stations.
 */
export function JourneyRail({ tracks, size = 'sm', className, animate = false }: { tracks: Record<TrackKey, TrackCell>; size?: 'sm' | 'md' | 'lg'; className?: string; animate?: boolean }) {
  const { l, lang } = useT();
  const n = TRACK_ORDER.length;
  const r = size === 'lg' ? 7 : size === 'md' ? 5.5 : 4.5;
  const gap = size === 'lg' ? 64 : size === 'md' ? 26 : 17;
  const pad = r + 2;
  const width = pad * 2 + gap * (n - 1);
  const height = r * 2 + 4;
  const cy = height / 2;
  const cells = TRACK_ORDER.map((k) => tracks[k]);
  const summary = cells.map((c, i) => `${l(TRACK_LABELS[TRACK_ORDER[i]])}: ${l(c.label)}`).join('; ');
  // The route is "sailed" up to the last consecutive settled station.
  let reached = -1;
  for (let i = 0; i < n; i++) {
    if (cells[i].state === 'done' || cells[i].state === 'na') reached = i;
    else break;
  }
  return (
    <div className={cx('inline-flex flex-col', className)}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary} className="shrink-0 overflow-visible">
        <title>{summary}</title>
        <line x1={pad} y1={cy} x2={pad + gap * (n - 1)} y2={cy} stroke="var(--color-line-strong)" strokeWidth={size === 'lg' ? 2 : 1.5} strokeDasharray={size === 'sm' ? '2 3' : '3 4'} />
        {reached > 0 ? <line x1={pad} y1={cy} x2={pad + gap * reached} y2={cy} stroke="var(--color-ok)" strokeWidth={size === 'lg' ? 2.5 : 2} className={animate ? 'animate-rail' : undefined} /> : null}
        {cells.map((c, i) => {
          const x = pad + gap * i;
          const hollow = c.state === 'na' || c.state === 'not_started';
          return (
            <g key={c.key}>
              <title>{`${l(TRACK_LABELS[c.key])} — ${l(c.label)}${c.detail ? ` (${l(c.detail)})` : ''}`}</title>
              {c.state === 'attention' && size !== 'sm' ? <circle cx={x} cy={cy} r={r + 3} fill="var(--color-alert-soft)" /> : null}
              <circle
                cx={x}
                cy={cy}
                r={c.state === 'na' ? r * 0.55 : r}
                fill={STATION_FILL[c.state]}
                stroke={hollow ? 'var(--color-line-strong)' : STATION_FILL[c.state]}
                strokeWidth={hollow ? 1.5 : 0}
                strokeDasharray={c.state === 'na' ? '1.5 1.5' : undefined}
              />
              {c.state === 'progress' ? <circle cx={x} cy={cy} r={r * 0.4} fill="var(--color-surface)" /> : null}
            </g>
          );
        })}
      </svg>
      {size === 'lg' ? (
        <div className="relative mt-1.5 text-[12.5px]" style={{ width }}>
          {cells.map((c, i) => (
            <span key={c.key} className={cx('absolute -translate-x-1/2 whitespace-nowrap', c.state === 'attention' ? 'font-semibold text-alert' : c.state === 'na' ? 'text-faint' : 'text-muted')} style={{ left: pad + gap * i }}>
              {SHORT[c.key][lang]}
            </span>
          ))}
          <span className="invisible">.</span>
        </div>
      ) : null}
    </div>
  );
}

/** The most urgent track of a deal, for a one-line status next to the rail. */
export function worstTrack(tracks: Record<TrackKey, TrackCell>): TrackCell {
  const rank: Record<TrackState, number> = { attention: 0, waiting: 1, progress: 2, not_started: 3, done: 4, na: 5 };
  return TRACK_ORDER.map((k) => tracks[k]).sort((a, b) => rank[a.state] - rank[b.state])[0];
}

// ---------------------------------------------------------------- buttons

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-lagoon text-on-solid font-semibold shadow-[0_10px_28px_-14px_var(--color-accent)] hover:brightness-110',
  secondary: 'bg-raised/70 text-ink ring-1 ring-inset ring-line-strong hover:bg-raised hover:ring-accent/40',
  ghost: 'text-ink-2 hover:bg-raised hover:text-ink',
  danger: 'bg-alert text-on-solid hover:brightness-110',
  subtle: 'bg-accent-soft text-accent hover:bg-accent/20',
};

export function Button({ variant = 'secondary', size = 'md', className, icon, children, ...rest }: ComponentProps<'button'> & { variant?: ButtonVariant; size?: 'sm' | 'md'; icon?: ReactNode }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-[color,background-color,box-shadow,filter] disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-8 px-3 text-[14px]' : 'h-10 px-4.5 text-[15px]',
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
  const cls = cx('inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-[color,background-color,box-shadow,filter]', size === 'sm' ? 'h-8 px-3 text-[14px]' : 'h-10 px-4.5 text-[15px]', BTN[variant], className);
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

/** Page title. `eyebrow` is kept for compatibility and shown as a quiet line above, never in capitals. */
export function PageHeader({ title, subtitle, actions, eyebrow }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1.5 text-[14px] text-muted">{eyebrow}</div> : null}
        <h1 className="text-title font-medium tracking-[-0.025em] text-ink">{title}</h1>
        {subtitle ? <p className="mt-1.5 max-w-[70ch] text-[15px] text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** A titled region without a box: spacing does the separating. */
export function Section({ title, action, children, className, id, description }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string; description?: ReactNode }) {
  return (
    <section id={id} className={cx('min-w-0', className)}>
      {title || action ? (
        <header className="mb-3 flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{title}</h2>
            {description ? <p className="mt-0.5 text-[14px] text-muted">{description}</p> : null}
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** A surface for interactive groups (lists you act on, forms). Use Section for plain content. */
export function Card({ title, action, children, className, padded = true, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean; id?: string }) {
  return (
    <section id={id} className={cx('panel rounded-[var(--radius-card)]', className)}>
      {title || action ? (
        <header className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h2 className="text-heading font-medium tracking-[-0.01em] text-ink">{title}</h2>
          {action}
        </header>
      ) : null}
      <div className={padded ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

export function EmptyState({ title, children, icon, action }: { title: ReactNode; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon ? <div className="text-faint">{icon}</div> : null}
      <div className="text-[16px] font-medium text-ink-2">{title}</div>
      {children ? <div className="max-w-md text-[14.5px] text-muted">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * A headline figure: a number with its meaning, set large on a quiet panel, with an
 * optional trend line of its recent values.
 */
export function Figure({ value, label, tone = 'neutral', href, hint, spark, highlight = false }: { value: ReactNode; label: ReactNode; tone?: Tone; href?: string; hint?: ReactNode; spark?: number[]; highlight?: boolean }) {
  const body = (
    <div className={cx('group panel flex h-full min-w-0 flex-col rounded-[var(--radius-card)] px-5 pb-4 pt-4 transition-shadow', href && 'hover:ring-lagoon', highlight && 'ring-lagoon')}>
      <span className="text-[14px] text-muted">{label}</span>
      <span className={cx('mt-1 font-medium tracking-[-0.035em] font-tabular', typeof value === 'string' && value.length > 10 ? 'text-[22px] leading-[1.15] sm:text-[26px]' : 'text-display', highlight ? 'text-lagoon' : tone === 'neutral' ? 'text-ink' : TONE_TEXT[tone])}>{value}</span>
      <div className="mt-auto flex items-end justify-between gap-x-3 gap-y-1.5 pt-1 max-sm:flex-wrap">
        {hint ? <span className="text-[13.5px] text-muted">{hint}</span> : <span />}
        {spark && spark.length > 1 ? <Sparkline values={spark} tone={tone === 'neutral' ? 'accent' : tone} /> : null}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block min-w-0 rounded-md focus-visible:outline-offset-4">
      {body}
    </Link>
  ) : (
    body
  );
}

/** Kept for screens not yet redesigned: a quieter tile. */
export function KpiTile({ label, value, hint, tone = 'neutral', href, icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: Tone; href?: string; icon?: ReactNode }) {
  const body = (
    <div className={cx('panel flex h-full flex-col justify-between gap-1.5 rounded-[var(--radius-card)] px-4 py-3 transition-shadow', href && 'hover:ring-lagoon')}>
      <div className="flex items-center justify-between gap-2 text-[14px] text-muted">
        <span className="min-w-0">{label}</span>
        {icon ? <span className={cx('shrink-0', tone === 'neutral' ? 'text-faint' : TONE_TEXT[tone])}>{icon}</span> : null}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={cx('font-tabular font-medium leading-tight tracking-[-0.03em]', typeof value === 'string' && value.length > 12 ? 'text-[21px]' : 'text-[26px]', tone === 'alert' ? 'text-alert' : tone === 'wait' ? 'text-wait' : 'text-ink')}>{value}</span>
        {hint ? <span className="text-[13.5px] text-muted">{hint}</span> : null}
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
    <div role="tablist" className={cx('scroll-thin -mx-1 flex gap-1 overflow-x-auto border-b border-line px-1', className)}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          type="button"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={cx('relative -mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-[15px] transition-colors', value === t.key ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink-2')}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 ? <span className={cx('rounded-full px-1.5 text-[12.5px] font-tabular', value === t.key ? 'bg-accent-soft text-accent' : 'bg-sunken text-muted')}>{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Segmented<K extends string>({ options, value, onChange, size = 'md' }: { options: { key: K; label: ReactNode; icon?: ReactNode }[]; value: K; onChange: (k: K) => void; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex rounded-full bg-sunken p-0.5 ring-1 ring-inset ring-line">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={cx('inline-flex items-center gap-1.5 rounded-full font-medium transition-colors', size === 'sm' ? 'px-2.5 py-1 text-[13.5px]' : 'px-3.5 py-1.5 text-[14px]', value === o.key ? 'bg-raised text-ink shadow-sm ring-1 ring-inset ring-line-strong' : 'text-muted hover:text-ink-2')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Label / value pairs for record details. */
export function DetailList({ items, columns = 2 }: { items: { label: ReactNode; value: ReactNode; wide?: boolean }[]; columns?: 1 | 2 | 3 }) {
  return (
    <dl className={cx('grid gap-x-8 gap-y-3.5', columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
      {items.map((it, i) => (
        <div key={i} className={cx('min-w-0', it.wide && 'sm:col-span-full')}>
          <dt className="text-[13.5px] text-muted">{it.label}</dt>
          <dd className="mt-0.5 break-words text-[15px] text-ink">{it.value === null || it.value === undefined || it.value === '' ? <span className="text-faint">—</span> : it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Codes that must be read character by character (containers, IMO). References use the body face. */
export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('font-mono text-[13.5px]', className)}>{children}</span>;
}

export function Notice({ tone = 'info', title, children, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cx('flex flex-col gap-2 rounded-[var(--radius-card)] px-4 py-3 text-[14.5px] ring-1 ring-inset ring-current/15 sm:flex-row sm:items-center sm:justify-between', TONE_CLASSES[tone])}>
      <div className="min-w-0">
        {title ? <div className="font-semibold">{title}</div> : null}
        {children ? <div className="text-ink-2">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-raised', className)} />;
}

/** Sub-heading inside a region. Sentence case, never capitals. */
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-1 flex items-center justify-between">
      <h3 className="text-[14.5px] font-semibold text-ink-2">{children}</h3>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------- trend lines

const SPARK_STROKE: Record<Tone, string> = {
  ok: 'var(--color-ok)',
  wait: 'var(--color-wait)',
  alert: 'var(--color-alert)',
  na: 'var(--color-na)',
  info: 'var(--color-info)',
  neutral: 'var(--color-muted)',
  accent: 'var(--color-accent)',
};

/** A small trend line of recent values (oldest first). Decorative: the figure next to it carries the meaning. */
export function Sparkline({ values, tone = 'accent', width = 84, height = 26, className }: { values: number[]; tone?: Tone; width?: number; height?: number; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - 3 - ((v - min) / span) * (height - 6)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${d} L${width} ${height} L0 ${height} Z`;
  const id = `spark-${tone}`;
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className={cx('shrink-0 overflow-visible', className)}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={SPARK_STROKE[tone]} stopOpacity="0.28" />
          <stop offset="1" stopColor={SPARK_STROKE[tone]} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={SPARK_STROKE[tone]} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.4} fill={SPARK_STROKE[tone]} />
    </svg>
  );
}

/** Change since the previous value: "▲ 2,1 %" in green or "▼ 0,8 %" in red (or the reverse when lower is better). */
export function Delta({ pct, lowerIsBetter = false, className }: { pct: number | null; lowerIsBetter?: boolean; className?: string }) {
  const { lang } = useT();
  if (pct === null || !Number.isFinite(pct)) return null;
  const up = pct > 0;
  const flat = Math.abs(pct) < 0.05;
  const good = flat ? null : lowerIsBetter ? !up : up;
  const n = new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 }).format(Math.abs(pct));
  return (
    <span className={cx('inline-flex items-center gap-0.5 whitespace-nowrap text-[13px] font-medium font-tabular', good === null ? 'text-muted' : good ? 'text-ok' : 'text-alert', className)}>
      {flat ? '=' : up ? '▲' : '▼'} {n} %
    </span>
  );
}
