'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '@/components/ui/overlay';
import { Button } from '@/components/ui/ui';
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

/** Save / discard bar shown under a settings section while it has unsaved changes. */
export function SaveBar({ dirty, onSave, onReset, error, saveLabel }: { dirty: boolean; onSave: () => void; onReset: () => void; error?: string | null; saveLabel?: string }) {
  const { t } = useT();
  const toast = useToast();
  return (
    <div className="sticky bottom-16 z-20 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-line bg-surface/95 px-3 py-2 shadow-sm backdrop-blur lg:bottom-3">
      {error ? <span className="mr-auto text-[12.5px] text-alert">{error}</span> : dirty ? <span className="mr-auto text-[12.5px] text-wait">{t('Unsaved changes', 'Modifications non enregistrées')}</span> : <span className="mr-auto text-[12.5px] text-muted">{t('All changes saved', 'Tout est enregistré')}</span>}
      <Button size="sm" variant="ghost" onClick={onReset} disabled={!dirty}>
        {t('Discard', 'Annuler')}
      </Button>
      <Button
        size="sm"
        variant="primary"
        disabled={!dirty || !!error}
        onClick={() => {
          onSave();
          toast(t('Settings saved.', 'Paramètres enregistrés.'));
        }}
      >
        {saveLabel ?? t('Save', 'Enregistrer')}
      </Button>
    </div>
  );
}

export function Section({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-[12.5px] text-muted">{description}</p> : null}
      </header>
      <div className="p-4">{children}</div>
    </section>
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
      <span className="text-[13.5px]">
        <span className="text-ink">{label}</span>
        {hint ? <span className="block text-[12px] text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}
