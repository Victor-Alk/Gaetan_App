'use client';
/**
 * A list of short values (names, currencies, domains, keywords) edited as removable chips.
 * Enter, comma or semicolon adds the typed value; duplicates are ignored.
 */
import { X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { FieldShell } from '@/components/ui/fields';
import { cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';

export function ChipsInput({
  label,
  values,
  onChange,
  placeholder,
  hint,
  suggestions,
  normalise = (s) => s.trim(),
  className,
  mono,
}: {
  label: ReactNode;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  hint?: ReactNode;
  suggestions?: readonly string[];
  normalise?: (s: string) => string;
  className?: string;
  mono?: boolean;
}) {
  const { t } = useT();
  const id = useId();
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const parts = raw
      .split(/[,;\n]/)
      .map(normalise)
      .filter(Boolean);
    const next = [...values];
    for (const p of parts) if (!next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p);
    if (next.length !== values.length) onChange(next);
    setText('');
  };
  const left = (suggestions ?? []).filter((s) => !values.includes(s));
  return (
    <FieldShell label={label} hint={hint} className={className} htmlFor={id}>
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-[var(--radius-control)] border border-line-strong bg-surface px-2 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
        {values.map((v) => (
          <span key={v} className={cx('inline-flex items-center gap-1 rounded-full bg-sunken py-0.5 pl-2.5 pr-1.5 text-[13px] text-ink', mono && 'font-mono text-[12.5px]')}>
            {v}
            <button type="button" aria-label={t(`Remove ${v}`, `Retirer ${v}`)} onClick={() => onChange(values.filter((x) => x !== v))} className="rounded text-muted hover:text-alert">
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          placeholder={values.length ? '' : placeholder}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;\n]/.test(v)) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (text.trim()) add(text);
            } else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
          className="min-w-[8rem] flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-faint"
          autoComplete="off"
        />
      </div>
      {left.length ? (
        <div className="flex flex-wrap gap-1">
          {left.map((s) => (
            <button key={s} type="button" onClick={() => onChange([...values, s])} className="rounded-full px-2 py-0.5 text-[12px] text-muted ring-1 ring-inset ring-line hover:bg-sunken hover:text-ink">
              + {s}
            </button>
          ))}
        </div>
      ) : null}
    </FieldShell>
  );
}
