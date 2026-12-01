'use client';
/**
 * One performance figure: value, sample size n, and how it is calculated (tooltip on hover, and a
 * tap-to-open panel listing the formula and every observation, for phones).
 * n = 0 shows "Not enough data", never zero.
 */
import { Info } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { cx } from '@/components/ui/ui';
import type { Metric } from '@/lib/engine/analytics';
import { fmtDate, fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';

export function useMetricUnit() {
  const { t } = useT();
  return (m: Metric) => (m.unit === 'pct' ? '%' : m.unit === 'working_days' ? t('working days', 'jours ouvrés') : t('days', 'jours'));
}

export function MetricValue({ metric, className }: { metric: Metric; className?: string }) {
  const { t, lang } = useT();
  const unit = useMetricUnit();
  if (metric.value === null) return <span className={cx('text-faint', className)}>{t('Not enough data', 'Pas assez de données')}</span>;
  return (
    <span className={cx('font-tabular', className)} title={undefined}>
      {fmtNumber(metric.value, lang, 1)} {unit(metric)}
    </span>
  );
}

export function MetricCard({ metric, extra }: { metric: Metric; extra?: ReactNode }) {
  const { t, l, lang } = useT();
  const unit = useMetricUnit();
  const [open, setOpen] = useState(false);
  const range = metric.n > 1 && metric.min !== null && metric.max !== null ? ` · ${t('range', 'étendue')} ${fmtNumber(metric.min, lang, 1)} → ${fmtNumber(metric.max, lang, 1)}` : '';
  return (
    <div className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface px-3.5 py-3" title={l(metric.formula)}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12.5px] leading-snug text-muted">{l(metric.label)}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={t('How this is calculated', 'Mode de calcul')} className="shrink-0 rounded p-0.5 text-faint hover:bg-sunken hover:text-ink">
          <Info size={14} />
        </button>
      </div>
      <div className="mt-1.5">
        {metric.value === null ? (
          <span className="text-[14px] font-medium text-faint">{t('Not enough data', 'Pas assez de données')}</span>
        ) : (
          <span className="flex items-baseline gap-1.5">
            <span className="font-tabular text-[22px] font-semibold leading-none tracking-tight text-ink">{fmtNumber(metric.value, lang, 1)}</span>
            <span className="text-[12px] text-muted">{unit(metric)}</span>
          </span>
        )}
      </div>
      <div className="mt-1.5 text-[11.5px] text-muted">
        n = {metric.n} {l(metric.nUnit)}
        {range}
      </div>
      {extra ? <div className="mt-1 text-[11.5px] text-muted">{extra}</div> : null}
      {open ? (
        <div className="mt-2 border-t border-line pt-2 text-[12px] text-ink-2">
          <p>{l(metric.formula)}</p>
          {metric.samples.length ? (
            <ul className="mt-1.5 max-h-48 space-y-0.5 overflow-y-auto text-[11.5px] text-muted">
              {metric.samples.slice(0, 50).map((s, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="truncate">{s.dealId ? <Link className="hover:text-accent hover:underline" href={routes.deal(s.dealId)}>{s.ref}</Link> : s.ref}</span>
                  <span className="shrink-0 font-tabular">
                    {s.from && s.to ? `${fmtDate(s.from, lang, { withYear: false })} → ${fmtDate(s.to, lang, { withYear: false })} · ` : ''}
                    {metric.unit === 'pct' ? (s.value ? t('yes', 'oui') : t('no', 'non')) : fmtNumber(s.value, lang, 1)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
