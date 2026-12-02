'use client';
/**
 * The cash forecast as a chart: money in above the line, money out below, the cumulative net as a
 * line. Colours come from the theme tokens (CSS variables), so both themes work. A bucket holding
 * amounts that could not be converted is marked under its label: its bars are a floor, not the total.
 */
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CashBucket, CashForecast } from '@/lib/engine/treasury';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { fmtAxis, fmtSignedMoney } from './bits';

type Datum = { key: string; label: string; in: number; out: number; cum: number; bucket: CashBucket };

export function CashChart({ fc }: { fc: CashForecast }) {
  const { t, lang } = useT();
  const data: Datum[] = fc.buckets.map((b) => ({
    key: b.key,
    label: b.kind === 'overdue' ? t('Overdue', 'Retard') : fmtDate(b.start, lang, { withYear: false }),
    in: b.inBase,
    out: -b.outBase,
    cum: b.cumulativeNetBase,
    bucket: b,
  }));
  const summary = t(
    `Weekly cash forecast in ${fc.base}: ${fmtSignedMoney(fc.totals.netBase, fc.base, 'en')} net over the overdue bucket and ${fc.weeks} weeks.`,
    `Prévision de trésorerie hebdomadaire en ${fc.base} : solde ${fmtSignedMoney(fc.totals.netBase, fc.base, 'fr')} sur le retard et ${fc.weeks} semaines.`,
  );

  const renderTick = (p: { x?: number | string; y?: number | string; payload?: { value: string; index: number } }) => {
    const d = p.payload ? data[p.payload.index] : undefined;
    const x = Number(p.x ?? 0);
    const y = Number(p.y ?? 0);
    return (
      <g transform={`translate(${x},${y})`}>
        <text dy={12} textAnchor="middle" fontSize={12} fill={d?.bucket.kind === 'overdue' ? 'var(--color-alert)' : 'var(--color-muted)'}>
          {p.payload?.value}
        </text>
        {d && !d.bucket.complete ? <circle cx={0} cy={22} r={2.5} fill="var(--color-wait)" /> : null}
      </g>
    );
  };

  return (
    <figure className="m-0">
      <div className="h-[260px] sm:h-[300px]" role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} stackOffset="sign" margin={{ top: 8, right: 4, bottom: 4, left: 0 }} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="var(--color-line)" />
            <XAxis dataKey="label" tick={renderTick} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={6} height={32} />
            <YAxis tick={{ fontSize: 12.5, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} width={46} tickCount={5} tickFormatter={(v: number) => fmtAxis(v, lang)} />
            <ReferenceLine y={0} stroke="var(--color-line-strong)" />
            <Tooltip
              cursor={{ fill: 'var(--color-accent-soft)' }}
              content={({ active, payload }) => {
                const d = active ? (payload?.[0]?.payload as Datum | undefined) : undefined;
                if (!d) return null;
                const b = d.bucket;
                const unconv = Object.entries(b.unconverted);
                return (
                  <div className="min-w-[190px] rounded-[var(--radius-control)] bg-raised px-3 py-2 text-[13.5px] text-ink-2 shadow-lg ring-1 ring-inset ring-line-strong">
                    <div className="mb-1 font-medium text-ink">{b.kind === 'overdue' ? t('Overdue (dated before today)', "En retard (daté d'avant aujourd'hui)") : t(`Week of ${fmtDate(b.start, lang, { withYear: false })} to ${fmtDate(b.end, lang, { withYear: false })}`, `Semaine du ${fmtDate(b.start, lang, { withYear: false })} au ${fmtDate(b.end, lang, { withYear: false })}`)}</div>
                    <div className="flex justify-between gap-4">
                      <span>{t('In', 'Entrées')}</span>
                      <span className="font-tabular text-ok">{fmtMoney(b.inBase, fc.base, lang)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>{t('Out', 'Sorties')}</span>
                      <span className="font-tabular text-alert">{fmtMoney(b.outBase, fc.base, lang)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>{t('Cumulative net', 'Solde cumulé')}</span>
                      <span className="font-tabular text-ink">{fmtSignedMoney(b.cumulativeNetBase, fc.base, lang)}</span>
                    </div>
                    {unconv.length ? (
                      <div className="mt-1 border-t border-line pt-1 text-wait">
                        {t('Not converted:', 'Non converti :')}{' '}
                        {unconv.map(([c, f]) => [f.in ? `+${fmtMoney(f.in, c === '?' ? '' : c, lang)}` : null, f.out ? `−${fmtMoney(f.out, c === '?' ? '' : c, lang)}` : null].filter(Boolean).join(' ')).join(', ')}
                      </div>
                    ) : null}
                  </div>
                );
              }}
            />
            <Bar dataKey="in" stackId="flow" fill="var(--color-ok)" fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={false} name={t('In', 'Entrées')} />
            <Bar dataKey="out" stackId="flow" fill="var(--color-alert)" fillOpacity={0.8} radius={[0, 0, 4, 4]} maxBarSize={30} isAnimationActive={false} name={t('Out', 'Sorties')} />
            <Line dataKey="cum" type="monotone" stroke="var(--color-accent)" strokeWidth={2} dot={{ r: 2.5, fill: 'var(--color-accent)', strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} name={t('Cumulative net', 'Solde cumulé')} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px] bg-ok" />
          {t('Money in', 'Entrées')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-2.5 rounded-[3px] bg-alert" />
          {t('Money out', 'Sorties')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-4 rounded-full bg-accent" />
          {t('Cumulative net', 'Solde cumulé')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-1.5 rounded-full bg-wait" />
          {t(`Week with amounts not converted to ${fc.base}`, `Semaine avec des montants non convertis en ${fc.base}`)}
        </span>
      </figcaption>
    </figure>
  );
}
