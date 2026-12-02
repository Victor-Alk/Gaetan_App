'use client';
/**
 * Small pieces shared by the stock screen: weights, quality figures, lot status and the keeper's
 * weight check. Unknown values are shown as "—" (or explained), never as 0.
 */
import { LotStatus, label } from '@/lib/domain/enums';
import type { Lot } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { DEFAULT_WEIGHT_TOLERANCE_PCT, weightGap } from '@/lib/engine/stock';
import { fmtNumber, type Lang } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Badge, Dot, cx, type Tone } from '../ui/ui';

export const TOLERANCE_PCT = DEFAULT_WEIGHT_TOLERANCE_PCT;
export const STOCK_CTX = { actor: 'user' as const, source: 'stock' };

/** "50 040 kg"; "—" when unknown. */
export function fmtKg(kg: number | null | undefined, lang: Lang): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '—';
  return `${fmtNumber(kg, lang, 1)} kg`;
}

/** Metric tonnes from kg, one decimal: "50,0 t" / "50.0 MT"; "—" when unknown. */
export function fmtMt(kg: number | null | undefined, lang: Lang, withUnit = true): string {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return '—';
  const n = new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(kg / 1000);
  return withUnit ? `${n} ${lang === 'fr' ? 't' : 'MT'}` : n;
}

/** Signed kg ("+60 kg", "−570 kg"). */
export function fmtSignedKg(kg: number, lang: Lang): string {
  const n = fmtNumber(Math.abs(kg), lang, 1);
  return `${kg > 0 ? '+' : kg < 0 ? '−' : ''}${n} kg`;
}

/** "%" in English, " %" (with a space) in French. */
export function pctSuffix(lang: Lang): string {
  return lang === 'fr' ? '\u00a0%' : '%';
}

export function fmtSignedPct(pct: number, lang: Lang): string {
  const n = new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(Math.abs(pct));
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${n}${pctSuffix(lang)}`;
}

export function commodityName(index: DbIndex, id: string | null | undefined, lang: Lang): string {
  if (!id) return '';
  const c = index.commodities.get(id);
  return c ? (lang === 'fr' ? c.name_fr : c.name_en) : id;
}

export const LOT_STATUS_TONE: Record<Lot['status'], Tone> = {
  in_warehouse: 'neutral',
  allocated: 'info',
  stuffed: 'info',
  shipped: 'ok',
  sold_locally: 'ok',
  written_off: 'na',
};

export function LotStatusText({ lot }: { lot: Lot }) {
  const { lang } = useT();
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-2">
      <Dot tone={LOT_STATUS_TONE[lot.status]} />
      {label(LotStatus, lot.status, lang)}
    </span>
  );
}

/** The keeper's weight against ours: a red badge beyond the tolerance, quiet text within it. */
export function WeightGapCell({ lot, compact = false }: { lot: Lot; compact?: boolean }) {
  const { t, lang } = useT();
  const gap = weightGap(lot, TOLERANCE_PCT);
  if (!gap) {
    if (lot.keeper_weight_kg === null) return <span className="whitespace-nowrap text-[12.5px] text-faint">{t('No report yet', 'Pas encore de rapport')}</span>;
    return <span className="whitespace-nowrap text-[12.5px] text-muted">{t('Our weight unknown', 'Notre poids inconnu')}</span>;
  }
  const pct = gap.gapPct === null ? '' : ` (${fmtSignedPct(gap.gapPct, lang)})`;
  if (gap.flagged)
    return (
      <Badge tone="alert" title={t(`Keeper ${fmtKg(gap.keeperKg, lang)}, ours ${fmtKg(gap.ourKg, lang)}`, `Magasinier ${fmtKg(gap.keeperKg, lang)}, nous ${fmtKg(gap.ourKg, lang)}`)}>
        {fmtSignedKg(gap.gapKg, lang)}
        {compact ? '' : pct}
      </Badge>
    );
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-muted font-tabular" title={t('Within the tolerance', 'Dans la tolérance')}>
      <Dot tone="ok" />
      {gap.gapKg === 0 ? t('Same weight', 'Même poids') : fmtSignedKg(gap.gapKg, lang)}
    </span>
  );
}

/** Fixed decimals ("8,0" rather than "8"), so a column of figures reads evenly. */
export function fmtFixed(n: number | null | undefined, lang: Lang, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

/** A figure that may be unknown. */
export function Num({ value, digits = 1, suffix, className }: { value: number | null | undefined; digits?: number; suffix?: string; className?: string }) {
  const { lang } = useT();
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className="text-faint">—</span>;
  return (
    <span className={cx('whitespace-nowrap font-tabular', className)}>
      {fmtFixed(value, lang, digits)}
      {suffix ? <span className="text-muted">{suffix}</span> : null}
    </span>
  );
}

/** Table cell classes, matching DataTable. */
export const TH = 'whitespace-nowrap px-3 py-2.5 text-left text-[12.5px] font-medium text-muted';
export const TD = 'px-3 py-2.5 align-middle';
