'use client';
import { Check } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '@/components/ui/overlay';
import { cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';

/**
 * Local copy of a settings value being edited. Follows outside changes while nothing has been
 * typed; `dirty` tells whether there is something to save.
 */
export function useDraft<T>(value: T) {
  const json = JSON.stringify(value);
  const [draft, setDraft] = useState<T>(value);
  const last = useRef(json);
  useEffect(() => {
    setDraft((d) => (JSON.stringify(d) === last.current ? (JSON.parse(json) as T) : d));
    last.current = json;
  }, [json]);
  const dirty = JSON.stringify(draft) !== json;
  return { draft, setDraft, dirty, reset: () => setDraft(JSON.parse(json) as T) };
}

/**
 * Save / discard bar. While there is nothing to save it is a quiet line; once something changes
 * it rises as a bar that stays in view at the bottom of the screen until saved or discarded.
 */
export function SaveBar({ dirty, onSave, onReset, error, saveLabel }: { dirty: boolean; onSave: () => void; onReset: () => void; error?: string | null; saveLabel?: string }) {
  const { t } = useT();
  const toast = useToast();
  if (!dirty && !error)
    return (
      <div className="flex items-center justify-end gap-1.5 text-[12.5px] text-muted">
        <Check size={14} className="text-ok" />
        {t('All changes saved', 'Tout est enregistré')}
      </div>
    );
  return (
    <div className="sticky bottom-[72px] z-20 flex flex-wrap items-center justify-end gap-2 rounded-[var(--radius-card)] bg-ink px-4 py-2.5 text-white shadow-[0_8px_24px_rgba(19,38,42,0.22)] lg:bottom-4">
      <span className={cx('mr-auto text-[13px]', error ? 'text-[#f4b4a9]' : 'text-white/80')}>{error ?? t('Unsaved changes', 'Modifications non enregistrées')}</span>
      <button type="button" onClick={onReset} disabled={!dirty} className="h-8 rounded-[var(--radius-control)] px-3 text-[13px] font-medium text-white/80 hover:bg-white/10 hover:text-white disabled:opacity-40">
        {t('Discard', 'Annuler')}
      </button>
      <button
        type="button"
        disabled={!dirty || !!error}
        className="h-8 rounded-[var(--radius-control)] bg-white px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
        onClick={() => {
          onSave();
          toast(t('Settings saved.', 'Paramètres enregistrés.'));
        }}
      >
        {saveLabel ?? t('Save', 'Enregistrer')}
      </button>
    </div>
  );
}

/** A titled group of settings: heading and a short explanation on the page, the fields on a card. */
export function Section({ title, description, children, action, bare }: { title: ReactNode; description?: ReactNode; children: ReactNode; action?: ReactNode; bare?: boolean }) {
  return (
    <section className="min-w-0">
      <header className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-heading font-semibold text-ink">{title}</h3>
          {description ? <p className="mt-0.5 max-w-[68ch] text-[13px] leading-snug text-muted">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>
      {bare ? children : <div className="rounded-[var(--radius-card)] bg-surface p-5 shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]">{children}</div>}
    </section>
  );
}

/** One setting on a line: what it is and what it does on the left, the control on the right. */
export function SettingRow({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <div className="text-[14px] text-ink">{title}</div>
        {hint ? <div className="text-[12.5px] leading-snug text-muted">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** An on/off switch with a label and an explanation. */
export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-3 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-line-strong'}`}
      >
        <span className={`inline-block size-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
      </button>
      <span className="text-[14px]">
        <span className="text-ink">{label}</span>
        {hint ? <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}
