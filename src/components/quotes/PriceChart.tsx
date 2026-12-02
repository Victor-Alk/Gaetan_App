'use client';
/**
 * Price history of one commodity: one line per partner, in the partner's avatar colour, purchase
 * offers solid and selling prices dashed, all per `unit` in the base currency (engine/quotes.ts).
 * Quotes that cannot be compared (no rate, unknown unit) are not plotted and are counted below.
 */
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Series } from '@/lib/engine/quotes';
import { avatarTint } from '@/lib/photos';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

export function PriceChart({ series, unit, base, height = 260 }: { series: Series[]; unit: string; base: string; height?: number }) {
  const { index } = useWorkspace();
  const { t, lang } = useT();
  const keyOf = (s: Series) => `${s.side}:${s.company_id ?? '?'}`;
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort();
  const rows = dates.map((date) => {
    const row: Record<string, number | string> = { date };
    for (const s of series) {
      const p = [...s.points].reverse().find((x) => x.date === date);
      if (p) row[keyOf(s)] = Math.round(p.value * 100) / 100;
    }
    return row;
  });
  const nameOf = (s: Series) => (s.company_id ? (index.companies.get(s.company_id)?.company_name ?? s.company_id) : t('Unknown', 'Inconnu')).replace(/\s*\(Demo\)$/, '');
  const fmt = (v: number) => new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: unit === 'MT' ? 0 : 2 }).format(v);
  if (!rows.length) return null;
  return (
    <div>
      <div style={{ height }} className="-ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
            <CartesianGrid vertical={false} stroke="var(--color-line)" />
            <XAxis dataKey="date" tickFormatter={(d: string) => fmtDate(d, lang)} tick={{ fontSize: 11.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis tickFormatter={fmt} tick={{ fontSize: 11.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} width={56} domain={['auto', 'auto']} />
            <Tooltip
              cursor={{ stroke: 'var(--color-line-strong)' }}
              contentStyle={{ background: 'var(--color-raised)', border: '1px solid var(--color-line-strong)', borderRadius: 12, fontSize: 12.5, color: 'var(--color-ink)' }}
              labelFormatter={(d) => fmtDate(String(d), lang, { withYear: true })}
              formatter={(value, key) => {
                const s = series.find((x) => keyOf(x) === key);
                return [`${fmt(Number(value))} ${base}/${unit}`, s ? `${nameOf(s)} (${s.side === 'buy' ? t('offer', 'offre') : t('bid', 'prix client')})` : String(key)];
              }}
            />
            {series.map((s) => (
              <Line
                key={keyOf(s)}
                dataKey={keyOf(s)}
                type="monotone"
                connectNulls
                stroke={`var(--color-tint-${avatarTint(s.company_id ?? '?')})`}
                strokeWidth={2}
                strokeDasharray={s.side === 'sell' ? '5 4' : undefined}
                dot={{ r: 3, strokeWidth: 0, fill: `var(--color-tint-${avatarTint(s.company_id ?? '?')})` }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px] text-ink-2">
        {series.map((s) => (
          <li key={keyOf(s)} className="inline-flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden>
              <line x1="0" y1="3" x2="18" y2="3" stroke={`var(--color-tint-${avatarTint(s.company_id ?? '?')})`} strokeWidth="2.5" strokeDasharray={s.side === 'sell' ? '4 3' : undefined} />
            </svg>
            {nameOf(s)}
            <span className="text-muted">{s.side === 'buy' ? t('offer', 'offre') : t('bid', 'prix client')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
