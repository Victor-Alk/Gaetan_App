'use client';
/**
 * Small pieces shared by the treasury screens.
 */
import type { ReactNode } from 'react';
import type { Lang } from '@/lib/format';
import { fmtMoney } from '@/lib/format';
import { cx } from '../ui/ui';

export const FINANCE_CTX = { actor: 'user' as const, source: 'finance' };

/** "+USD 365 000" / "−USD 58 750". */
export function fmtSignedMoney(n: number, currency: string, lang: Lang, compact = false): string {
  const s = fmtMoney(Math.abs(n), currency, lang, { compact });
  return n > 0 ? `+${s}` : n < 0 ? `−${s}` : s;
}

/** Compact axis label: "1,4 M", "350 k". */
export function fmtAxis(n: number, lang: Lang): string {
  return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

/** A small label / value pair used inside a panel. */
export function Stat({ label, value, hint, tone, className }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: 'alert' | 'wait' | 'ok'; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="text-[13.5px] text-muted">{label}</div>
      <div className={cx('mt-0.5 break-words text-[18px] font-medium leading-tight tracking-[-0.02em] font-tabular sm:text-[20px]', tone === 'alert' ? 'text-alert' : tone === 'wait' ? 'text-wait' : tone === 'ok' ? 'text-ok' : 'text-ink')}>{value}</div>
      {hint ? <div className="mt-0.5 text-[13px] text-muted">{hint}</div> : null}
    </div>
  );
}
