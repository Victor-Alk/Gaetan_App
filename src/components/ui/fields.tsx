'use client';
/**
 * Form fields with labels and hints. Values are controlled; empty input means null (unknown),
 * never zero.
 */
import { useId as useReactId, type ReactNode } from 'react';
import { cx } from './ui';

const INPUT = 'h-10 w-full rounded-[var(--radius-control)] border border-line-strong bg-sunken px-3 text-[14px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60 disabled:text-muted';

export function FieldShell({ label, hint, error, children, className, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cx('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink-2">
        {label}
      </label>
      {children}
      {error ? <span className="text-[12px] text-alert">{error}</span> : hint ? <span className="text-[12px] text-muted">{hint}</span> : null}
    </div>
  );
}

function useId(name?: string): string {
  const rid = useReactId();
  return name ?? rid;
}

export function TextField({ label, value, onChange, placeholder, hint, error, className, name, type = 'text', disabled, mono }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; placeholder?: string; hint?: ReactNode; error?: ReactNode; className?: string; name?: string; type?: 'text' | 'email' | 'url' | 'tel' | 'password'; disabled?: boolean; mono?: boolean }) {
  const id = useId(name);
  return (
    <FieldShell label={label} hint={hint} error={error} className={className} htmlFor={id}>
      <input id={id} name={name} type={type} disabled={disabled} className={cx(INPUT, mono && 'font-mono text-[12.5px]')} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} autoComplete="off" />
    </FieldShell>
  );
}

export function NumberField({ label, value, onChange, hint, error, className, name, suffix, disabled, step }: { label: ReactNode; value: number | null | undefined; onChange: (v: number | null) => void; hint?: ReactNode; error?: ReactNode; className?: string; name?: string; suffix?: string; disabled?: boolean; step?: number }) {
  const id = useId(name);
  return (
    <FieldShell label={label} hint={hint} error={error} className={className} htmlFor={id}>
      <div className="relative">
        <input
          id={id}
          name={name}
          type="number"
          inputMode="decimal"
          step={step ?? 'any'}
          disabled={disabled}
          className={cx(INPUT, 'font-tabular', suffix && 'pr-12')}
          value={value ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') return onChange(null);
            const n = Number(v);
            onChange(Number.isFinite(n) ? n : null);
          }}
        />
        {suffix ? <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[12px] text-muted">{suffix}</span> : null}
      </div>
    </FieldShell>
  );
}

export function DateField({ label, value, onChange, hint, error, className, name, disabled }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; hint?: ReactNode; error?: ReactNode; className?: string; name?: string; disabled?: boolean }) {
  const id = useId(name);
  return (
    <FieldShell label={label} hint={hint} error={error} className={className} htmlFor={id}>
      <input id={id} name={name} type="date" disabled={disabled} className={cx(INPUT, 'font-tabular')} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />
    </FieldShell>
  );
}

export function SelectField<V extends string>({ label, value, onChange, options, hint, error, className, name, placeholder, disabled }: { label: ReactNode; value: V | null | undefined; onChange: (v: V | null) => void; options: { value: V; label: string }[]; hint?: ReactNode; error?: ReactNode; className?: string; name?: string; placeholder?: string; disabled?: boolean }) {
  const id = useId(name);
  return (
    <FieldShell label={label} hint={hint} error={error} className={className} htmlFor={id}>
      <select id={id} name={name} disabled={disabled} className={cx(INPUT, 'pr-8')} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as V | null)}>
        <option value="">{placeholder ?? '—'}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export function TextArea({ label, value, onChange, hint, error, className, name, rows = 3, placeholder, mono }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; hint?: ReactNode; error?: ReactNode; className?: string; name?: string; rows?: number; placeholder?: string; mono?: boolean }) {
  const id = useId(name);
  return (
    <FieldShell label={label} hint={hint} error={error} className={className} htmlFor={id}>
      <textarea id={id} name={name} rows={rows} placeholder={placeholder} className={cx(INPUT, 'h-auto py-2 leading-snug', mono && 'font-mono text-[12.5px]')} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} />
    </FieldShell>
  );
}

export function Checkbox({ label, checked, onChange, hint, name }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode; name?: string }) {
  const id = useId(name);
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-[13.5px]">
      <input id={id} name={name} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 rounded border-line-strong accent-[var(--color-accent)]" />
      <span>
        <span className="text-ink">{label}</span>
        {hint ? <span className="block text-[12px] text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

export function SearchInput({ value, onChange, placeholder, className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  return <input type="search" autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cx(INPUT, 'h-9 rounded-full px-4', className)} />;
}
