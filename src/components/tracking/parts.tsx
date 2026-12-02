'use client';
/** Small building blocks shared by the tracking screen and the voyage detail. */
import type { ReactNode } from 'react';
import { Badge, cx, TONE_TEXT, type Tone } from '@/components/ui/ui';
import type { Lang } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { RouteIssue } from '@/lib/tracking/searoute';
import { VOYAGE_STATUS_LABEL, VOYAGE_STATUS_TONE, shortPortName, type VoyageInfo } from '@/lib/tracking/voyages';
import { STATUS_COLOR, isAtSea } from './mapGeometry';

const BAR: Record<string, string> = { info: 'bg-info', wait: 'bg-wait', ok: 'bg-ok', na: 'bg-faint', alert: 'bg-alert' };

export function ProgressBar({ value, tone = 'info', showLabel = true, className }: { value: number | null; tone?: Tone; showLabel?: boolean; className?: string }) {
  const { lang } = useT();
  if (value === null) return <span className="text-faint">—</span>;
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <span className={cx('inline-flex min-w-[96px] items-center gap-2', className)} title={`${pct} %`}>
      <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
        <span className={cx('absolute inset-y-0 left-0 rounded-full', BAR[tone] ?? 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      {showLabel ? <span className="w-9 text-right font-tabular text-[12px] text-ink-2">{lang === 'fr' ? `${pct} %` : `${pct}%`}</span> : null}
    </span>
  );
}

/** Port names of a voyage: loading, transhipment, discharge. */
export function voyagePorts(v: VoyageInfo): { from: string; to: string; via: string | null } {
  const r = v.routing.route;
  const from = r?.from.name ?? v.routing.pol?.name ?? v.effective.port_of_loading ?? '—';
  const to = r?.to.name ?? v.routing.pod?.name ?? v.effective.port_of_discharge ?? '—';
  return { from: shortPortName(from), to: shortPortName(to), via: r?.transhipment ? shortPortName(r.transhipment.name) : (v.effective.transhipment_port ?? null) };
}

/**
 * A voyage as a thin line from port to port: sailed part in the lagoon accent, the rest dotted,
 * and the vessel's estimated position as a small marker in its status colour.
 */
export function RouteProgress({ info, size = 'sm', className }: { info: VoyageInfo; size?: 'sm' | 'md'; className?: string }) {
  const { t, lang } = useT();
  const value = info.arrived ? 1 : info.estimate ? info.estimate.progress : info.departed ? null : 0;
  const pct = value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100);
  const color = STATUS_COLOR[info.status];
  const label = pct === null ? t('Position unknown', 'Position inconnue') : t(`Estimated progress ${pct}%`, `Avancement estimé ${pct} %`);
  const dot = size === 'md' ? 'size-3.5' : 'size-[11px]';
  return (
    <div className={cx('relative', size === 'md' ? 'h-4' : 'h-3', className)} role="img" aria-label={label} title={lang === 'fr' ? `${label}, d'après le calendrier` : `${label}, from the schedule`}>
      <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-[1.5px] border-dotted border-line-strong" />
      {pct !== null && pct > 0 ? <span className={cx('absolute left-0 top-1/2 -translate-y-1/2 rounded-full bg-accent', size === 'md' ? 'h-[3px]' : 'h-[2px]')} style={{ width: `${pct}%` }} /> : null}
      <span className="absolute left-0 top-1/2 size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink-2" />
      <span className="absolute right-0 top-1/2 size-[5px] -translate-y-1/2 translate-x-1/2 rounded-full bg-ink-2" />
      {pct !== null ? (
        <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${pct}%` }}>
          <span className={cx('block rounded-full', dot)} style={{ background: color, boxShadow: `0 0 0 2px #fff${isAtSea(info.status) ? `, 0 0 0 6px ${color}29` : ''}` }} />
        </span>
      ) : null}
    </div>
  );
}

/** A headline number that also filters the list (pressed state underlined in the accent). */
export function FigureButton({ value, label, hint, tone = 'neutral', pressed, onClick }: { value: ReactNode; label: ReactNode; hint?: ReactNode; tone?: Tone; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} className="group relative flex min-w-0 flex-col items-start rounded-md pb-2 text-left focus-visible:outline-offset-4">
      <span className={cx('text-display font-semibold tracking-[-0.02em] font-tabular', tone === 'neutral' ? 'text-ink' : TONE_TEXT[tone])}>{value}</span>
      <span className={cx('text-[13.5px] transition-colors', pressed ? 'font-medium text-accent' : 'text-ink-2 group-hover:text-accent')}>{label}</span>
      {hint ? <span className="text-[12.5px] text-muted">{hint}</span> : null}
      <span aria-hidden className={cx('absolute bottom-0 left-0 h-[2px] rounded-full bg-accent transition-all', pressed ? 'w-8 opacity-100' : 'w-0 opacity-0')} />
    </button>
  );
}

export function StatusBadge({ info }: { info: VoyageInfo }) {
  const { l } = useT();
  return <Badge tone={VOYAGE_STATUS_TONE[info.status]}>{l(VOYAGE_STATUS_LABEL[info.status])}</Badge>;
}

/** "+3 d" badge: amber from the alert threshold, neutral below, green when the ETA moved earlier. */
export function SlipBadge({ days, alertDays }: { days: number | null; alertDays: number }) {
  const { t } = useT();
  if (days === null || days === 0) return null;
  const tone: Tone = days < 0 ? 'ok' : days >= alertDays ? 'wait' : 'neutral';
  const text = days > 0 ? t(`+${days} d`, `+${days} j`) : t(`${days} d`, `${days} j`);
  return (
    <Badge tone={tone} title={days > 0 ? t(`ETA moved ${days} day(s) later than first announced`, `ETA repoussée de ${days} jour(s) par rapport à l'annonce initiale`) : t(`ETA moved ${-days} day(s) earlier`, `ETA avancée de ${-days} jour(s)`)}>
      {text}
    </Badge>
  );
}

/** "in 5 days", "today", "3 days ago". */
export function daysText(n: number | null, lang: Lang): string {
  if (n === null) return '—';
  if (n === 0) return lang === 'fr' ? "aujourd'hui" : 'today';
  if (n === 1) return lang === 'fr' ? 'demain' : 'tomorrow';
  if (n > 0) return lang === 'fr' ? `dans ${n} j` : `in ${n} days`;
  if (n === -1) return lang === 'fr' ? 'hier' : 'yesterday';
  return lang === 'fr' ? `il y a ${-n} j` : `${-n} days ago`;
}

export function routeIssueText(issue: RouteIssue, info: VoyageInfo, t: (en: string, fr: string) => string): string {
  const s = info.effective;
  switch (issue) {
    case 'pol_missing':
      return t('Route unknown: the port of loading is not entered yet.', "Route inconnue : le port de chargement n'est pas encore saisi.");
    case 'pod_missing':
      return t('Route unknown: the port of discharge is not entered yet.', "Route inconnue : le port de déchargement n'est pas encore saisi.");
    case 'pol_unknown':
      return t(`Route unknown: port not in the catalogue (${s.port_of_loading}).`, `Route inconnue : port absent du catalogue (${s.port_of_loading}).`);
    case 'pod_unknown':
      return t(`Route unknown: port not in the catalogue (${s.port_of_discharge}).`, `Route inconnue : port absent du catalogue (${s.port_of_discharge}).`);
    default:
      return t('Route unknown: no sea route between these ports in the catalogue.', 'Route inconnue : pas de route maritime entre ces ports dans le catalogue.');
  }
}
