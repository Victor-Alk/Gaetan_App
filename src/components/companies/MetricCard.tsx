'use client';
/**
 * Performance figures: a value set on the page, its sample size, and a "?" that explains how it
 * is calculated (hover for the formula, tap to see the formula and every observation behind it).
 * n = 0 shows "Not enough data", never zero.
 */
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '@/components/ui/ui';
import type { Metric } from '@/lib/engine/analytics';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';

export function useMetricUnit() {
  const { t } = useT();
  return (m: Metric) => {
    if (m.unit === 'pct') return '%';
    // French keeps the singular below 2 ("1,5 jour"); English only for exactly 1.
    const one = m.value !== null && Math.abs(m.value) < 2;
    const exactlyOne = m.value !== null && Math.round(m.value * 10) === 10;
    return m.unit === 'working_days' ? t(exactlyOne ? 'working day' : 'working days', one ? 'jour ouvré' : 'jours ouvrés') : t(exactlyOne ? 'day' : 'days', one ? 'jour' : 'jours');
  };
}

/** "on 4 shipments", or "on 1 shipment". */
export function useSampleText() {
  const { t, l } = useT();
  return (m: Metric) => {
    const unit = l(m.nUnit);
    const u = m.n === 1 ? unit.replace(/s$/, '') : unit;
    return t(`on ${m.n} ${u}`, `sur ${m.n} ${u}`);
  };
}

/**
 * A small "?" button. Hovering shows `title`; clicking opens a panel with `children`.
 * The panel opens towards the side of the screen with more room, so it never leaves the page.
 */
export function InfoTip({ label, title, children, className }: { label: string; title?: string; children: ReactNode; className?: string }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const open = pos !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setPos(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPos(null);
    const close = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return; // scrolling the list inside the panel
      setPos(null);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const toggle = () => {
    if (open) return setPos(null);
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    // Fixed position, so a scrolling table never clips the panel; kept inside the window, and
    // opened upwards when the "?" sits in the lower part of the screen.
    const width = Math.min(296, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    setPos(r.bottom > window.innerHeight * 0.55 ? { bottom: window.innerHeight - r.top + 8, left } : { top: r.bottom + 8, left });
  };
  return (
    <span ref={ref} className={cx('relative inline-flex align-middle', className)}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={label}
        title={title}
        className={cx('inline-flex size-[18px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold leading-none ring-1 ring-inset transition-colors', open ? 'bg-accent text-white ring-accent' : 'text-muted ring-line-strong hover:text-accent hover:ring-accent/50')}
      >
        ?
      </button>
      {pos ? (
        <span role="dialog" aria-label={label} style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: 'min(296px, calc(100vw - 24px))', maxHeight: '60vh', overflowY: 'auto' }} className="fixed z-50 block whitespace-normal rounded-[var(--radius-card)] bg-surface p-3.5 text-left text-[12.5px] font-normal leading-snug text-ink-2 shadow-[0_8px_24px_rgba(19,38,42,0.14),0_0_0_1px_rgba(19,38,42,0.08)]">
          {children}
        </span>
      ) : null}
    </span>
  );
}

/** Formula, sample size, range and each observation of a metric. */
export function MetricExplain({ metric }: { metric: Metric }) {
  const { t, l, lang } = useT();
  const unit = useMetricUnit();
  return (
    <span className="block">
      <span className="block text-ink">{l(metric.formula)}</span>
      <span className="mt-1.5 block text-muted">
        {metric.n ? t(`Based on ${metric.n} ${l(metric.nUnit)}.`, `Calculé sur ${metric.n} ${l(metric.nUnit)}.`) : t('Nothing recorded yet.', 'Rien n’est encore enregistré.')}
        {metric.n > 1 && metric.min !== null && metric.max !== null && metric.min !== metric.max ? ` ${t(`From ${fmtNumber(metric.min, lang, 1)} to ${fmtNumber(metric.max, lang, 1)} ${unit(metric)}.`, `De ${fmtNumber(metric.min, lang, 1)} à ${fmtNumber(metric.max, lang, 1)} ${unit(metric)}.`)}` : ''}
      </span>
      {metric.samples.length ? (
        <span className="scroll-thin mt-2 block max-h-44 overflow-y-auto border-t border-line pt-2">
          {metric.samples.slice(0, 50).map((s, i) => (
            <span key={i} className="flex justify-between gap-3 py-0.5 text-[12px]">
              <span className="min-w-0 truncate">
                {s.dealId ? (
                  <Link className="text-ink-2 hover:text-accent hover:underline" href={routes.deal(s.dealId)}>
                    {s.ref}
                  </Link>
                ) : (
                  s.ref
                )}
              </span>
              <span className="shrink-0 text-muted">
                {s.from && s.to ? `${fmtDate(s.from, lang, { withYear: false })} – ${fmtDate(s.to, lang, { withYear: false })}, ` : ''}
                <span className="text-ink-2">{metric.unit === 'pct' ? (s.value ? t('yes', 'oui') : t('no', 'non')) : fmtNumber(s.value, lang, 1)}</span>
              </span>
            </span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/** Value and unit, or "Not enough data". Used in tables. */
export function MetricValue({ metric, className }: { metric: Metric; className?: string }) {
  const { t, lang } = useT();
  const unit = useMetricUnit();
  if (metric.value === null) return <span className={cx('text-faint', className)}>{t('Not enough data', 'Pas assez de données')}</span>;
  return (
    <span className={cx('font-tabular whitespace-nowrap', className)}>
      {fmtNumber(metric.value, lang, 1)} {unit(metric)}
    </span>
  );
}

/** A plain value with a label, the same shape as a metric figure (counts, amounts). */
export function StatFigure({ value, label, hint, tone }: { value: ReactNode; label: ReactNode; hint?: ReactNode; tone?: 'wait' | 'alert' }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className={cx('font-tabular text-[22px] font-semibold leading-tight tracking-[-0.01em]', tone === 'alert' ? 'text-alert' : tone === 'wait' ? 'text-wait' : 'text-ink')}>{value}</span>
      <span className="mt-1 text-[13px] text-ink-2">{label}</span>
      {hint ? <span className="text-[12px] text-muted">{hint}</span> : null}
    </div>
  );
}

/** One performance figure set on the page, with its "?" explanation. */
export function MetricFigure({ metric, extra }: { metric: Metric; extra?: ReactNode }) {
  const { t, l, lang } = useT();
  const unit = useMetricUnit();
  const sample = useSampleText();
  return (
    <div className="flex min-w-0 flex-col">
      {metric.value === null ? (
        <span className="flex min-h-[27.5px] items-end text-[14px] font-medium leading-tight text-faint">{t('Not enough data', 'Pas assez de données')}</span>
      ) : (
        <span className="flex items-baseline gap-1.5">
          <span className="font-tabular text-[22px] font-semibold leading-tight tracking-[-0.01em] text-ink">{fmtNumber(metric.value, lang, 1)}</span>
          <span className="text-[13px] text-muted">{unit(metric)}</span>
        </span>
      )}
      <span className="mt-1 text-[13px] leading-snug text-ink-2">
        {l(metric.label)}{' '}
        <InfoTip className="ml-0.5" label={t('How this is calculated', 'Mode de calcul')} title={`${l(metric.formula)} (n = ${metric.n})`}>
          <MetricExplain metric={metric} />
        </InfoTip>
      </span>
      <span className="text-[12px] text-muted">
        {metric.n ? sample(metric) : t('nothing recorded yet', 'rien d’enregistré')}
        {extra ? <>, {extra}</> : null}
      </span>
    </div>
  );
}
