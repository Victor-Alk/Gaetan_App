'use client';
/** Small building blocks shared by the tracking screen and the voyage detail. */
import { Badge, cx, type Tone } from '@/components/ui/ui';
import type { Lang } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { RouteIssue } from '@/lib/tracking/searoute';
import { VOYAGE_STATUS_LABEL, VOYAGE_STATUS_TONE, type VoyageInfo } from '@/lib/tracking/voyages';

const BAR: Record<string, string> = { info: 'bg-info', wait: 'bg-wait', ok: 'bg-ok', na: 'bg-faint', alert: 'bg-alert' };

export function ProgressBar({ value, tone = 'info', showLabel = true, className }: { value: number | null; tone?: Tone; showLabel?: boolean; className?: string }) {
  const { lang } = useT();
  if (value === null) return <span className="text-faint">—</span>;
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <span className={cx('inline-flex min-w-[96px] items-center gap-2', className)} title={`${pct} %`}>
      <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-sunken ring-1 ring-inset ring-line">
        <span className={cx('absolute inset-y-0 left-0 rounded-full', BAR[tone] ?? 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      {showLabel ? <span className="w-9 text-right font-tabular text-[12px] text-ink-2">{lang === 'fr' ? `${pct} %` : `${pct}%`}</span> : null}
    </span>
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
