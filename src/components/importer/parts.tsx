'use client';
/**
 * The sequence of the import (a numbered stepper that becomes "Étape 3 sur 6" on phones), the
 * navigation bar under each step, and the confidence badge of a column suggestion.
 */
import { ArrowLeft, Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, Button, cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { STEPS, type StepKey } from './helpers';

export function Stepper({ step, reached, locked, onGo }: { step: StepKey; reached: StepKey; locked: boolean; onGo: (s: StepKey) => void }) {
  const { t, l } = useT();
  const current = STEPS.find((s) => s.key === step)!;
  return (
    <nav aria-label={t('Import steps', 'Étapes de l’import')}>
      <ol className="hidden items-center gap-2 md:flex">
        {STEPS.map((s, i) => {
          const done = s.key < step;
          const active = s.key === step;
          const canGo = !locked && !active && s.key <= reached;
          return (
            <li key={s.key} className="flex min-w-0 items-center gap-2 [&:not(:last-child)]:flex-auto">
              <button
                type="button"
                disabled={!canGo}
                onClick={() => onGo(s.key)}
                aria-current={active ? 'step' : undefined}
                className={cx('group flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-2.5 text-[13.5px] transition-colors', canGo ? 'hover:bg-sunken' : 'cursor-default')}
              >
                <span
                  aria-hidden
                  className={cx(
                    'inline-flex size-6 items-center justify-center rounded-full text-[12px] font-semibold font-tabular',
                    active ? 'bg-ink text-white' : done ? 'bg-accent-soft text-accent' : 'text-faint ring-1 ring-inset ring-line-strong',
                  )}
                >
                  {done ? <Check size={13} strokeWidth={2.5} /> : s.key}
                </span>
                <span className={cx('whitespace-nowrap', active ? 'font-semibold text-ink' : done ? 'text-ink-2' : 'text-muted')}>{l(s.label)}</span>
              </button>
              {i < STEPS.length - 1 ? <span aria-hidden className={cx('h-px min-w-3 flex-1', s.key < step ? 'bg-accent/40' : 'bg-line-strong')} /> : null}
            </li>
          );
        })}
      </ol>
      <div className="md:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold text-ink">{l(current.label)}</span>
          <span className="text-[13px] text-muted font-tabular">{t(`Step ${step} of ${STEPS.length}`, `Étape ${step} sur ${STEPS.length}`)}</span>
        </div>
        <div aria-hidden className="mt-2 flex gap-1">
          {STEPS.map((s) => (
            <span key={s.key} className={cx('h-1 flex-1 rounded-full', s.key < step ? 'bg-accent/50' : s.key === step ? 'bg-ink' : 'bg-line-strong/70')} />
          ))}
        </div>
      </div>
    </nav>
  );
}

/** Back / continue under a step. Stays in view at the bottom of long steps. */
export function StepNav({ onBack, onNext, nextLabel, nextDisabled, note, sticky = false }: { onBack?: () => void; onNext?: () => void; nextLabel?: ReactNode; nextDisabled?: boolean; note?: ReactNode; sticky?: boolean }) {
  const { t } = useT();
  return (
    <div
      className={cx(
        'flex flex-wrap items-center gap-x-3 gap-y-2',
        sticky ? 'sticky bottom-[76px] z-20 rounded-[var(--radius-card)] bg-surface/95 px-4 py-3 shadow-[0_6px_24px_rgba(19,38,42,0.12),0_0_0_1px_rgba(19,38,42,0.06)] backdrop-blur lg:bottom-4' : 'pt-1',
      )}
    >
      {onBack ? (
        <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={onBack}>
          {t('Back', 'Retour')}
        </Button>
      ) : null}
      {note ? <span className={cx('text-[12.5px] text-muted sm:flex-1', sticky ? 'hidden sm:block' : 'order-last w-full sm:order-none sm:w-auto')}>{note}</span> : <span className="hidden flex-1 sm:block" />}
      {onNext ? (
        <Button variant="primary" className="ml-auto sm:ml-0" disabled={nextDisabled} onClick={onNext}>
          {nextLabel ?? t('Continue', 'Continuer')}
        </Button>
      ) : null}
    </div>
  );
}

export function ConfidenceBadge({ confidence }: { confidence: 'high' | 'medium' | 'low' }) {
  const { t } = useT();
  if (confidence === 'high') return <Badge tone="ok">{t('Sure', 'Sûr')}</Badge>;
  if (confidence === 'medium') return <Badge tone="info">{t('Probable', 'Probable')}</Badge>;
  return <Badge tone="wait">{t('Check', 'À vérifier')}</Badge>;
}
