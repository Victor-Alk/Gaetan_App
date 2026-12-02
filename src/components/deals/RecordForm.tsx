'use client';
/**
 * Declarative record forms: a list of field definitions rendered as a responsive grid, saved
 * through the actions layer with optimistic locking. A version conflict offers to reload the
 * current values.
 */
import { useId, useMemo, useState, type ReactNode } from 'react';
import { COMMON_CURRENCIES, INCOTERMS, type CompanyRole, type Label } from '@/lib/domain/enums';
import { TABLES, type RowOf, type VersionedTable } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { PORTS, portLabel } from '@/lib/tracking/ports';
import { Checkbox, DateField, FieldShell, NumberField, SelectField, TextArea, TextField } from '../ui/fields';
import { Modal, useToast } from '../ui/overlay';
import { Button, cx } from '../ui/ui';
import { ErrorNotice, useSaver } from './common';

export type FieldKind = 'text' | 'number' | 'date' | 'datetime' | 'select' | 'checkbox' | 'textarea' | 'company' | 'contact' | 'port' | 'currency' | 'incoterm';

export type FieldDef = {
  key: string;
  en: string;
  fr: string;
  kind: FieldKind;
  options?: { value: string; label: Label }[];
  /** Company roles offered first in a company field. */
  roles?: CompanyRole[];
  /** For a contact field: which form value holds the company. */
  companyKey?: string;
  hint?: Label;
  wide?: boolean;
  suffix?: string;
  mono?: boolean;
  rows?: number;
  required?: boolean;
  placeholder?: string;
};

export function vocabOptions<K extends string>(v: { labels: Record<K, Label> }, only?: K[]): { value: string; label: Label }[] {
  return (Object.keys(v.labels) as K[]).filter((k) => !only || only.includes(k)).map((k) => ({ value: k, label: v.labels[k] }));
}

const INPUT = 'h-9 w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[14.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';

/** A port: pick from the UN/LOCODE list or type any name. */
export function PortInput({ label: lab, value, onChange, hint }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; hint?: ReactNode }) {
  const id = useId();
  const listId = `${id}-ports`;
  const known = value ? portLabel(value) : '';
  return (
    <FieldShell label={lab} htmlFor={id} hint={hint ?? (value && known !== value ? known : undefined)}>
      <input id={id} list={listId} className={cx(INPUT, 'font-mono text-[13.5px]')} value={value ?? ''} onChange={(e) => onChange(e.target.value.trim() === '' ? null : e.target.value)} autoComplete="off" />
      <datalist id={listId}>
        {PORTS.map((p) => (
          <option key={p.code} value={p.code}>
            {p.name}, {p.country}
          </option>
        ))}
      </datalist>
    </FieldShell>
  );
}

export function CurrencyInput({ label: lab, value, onChange, hint }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; hint?: ReactNode }) {
  const id = useId();
  const listId = `${id}-cur`;
  return (
    <FieldShell label={lab} htmlFor={id} hint={hint}>
      <input id={id} list={listId} className={cx(INPUT, 'font-mono uppercase')} maxLength={3} value={value ?? ''} onChange={(e) => onChange(e.target.value.trim() === '' ? null : e.target.value.toUpperCase())} autoComplete="off" />
      <datalist id={listId}>
        {COMMON_CURRENCIES.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </FieldShell>
  );
}

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  return iso.length >= 16 ? iso.slice(0, 16) : `${iso.slice(0, 10)}T00:00`;
}

export function FieldGrid({ fields, values, onChange, errors }: { fields: FieldDef[]; values: Record<string, unknown>; onChange: (key: string, value: unknown) => void; errors?: Record<string, string> }) {
  const { t, l } = useT();
  const { db } = useWorkspace();
  const companies = useMemo(() => db.companies.filter((c) => !c.archived).sort((a, b) => a.company_name.localeCompare(b.company_name)), [db.companies]);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {fields.map((f) => {
        const lab = `${t(f.en, f.fr)}${f.required ? ' *' : ''}`;
        const hint = f.hint ? l(f.hint) : undefined;
        const v = values[f.key];
        const err = errors?.[f.key];
        const wrap = (node: ReactNode) => (
          <div key={f.key} className={cx(f.wide || f.kind === 'textarea' || f.kind === 'checkbox' ? 'sm:col-span-2' : '')}>
            {node}
          </div>
        );
        switch (f.kind) {
          case 'text':
            return wrap(<TextField label={lab} value={v as string | null} onChange={(x) => onChange(f.key, x)} hint={hint} error={err} mono={f.mono} placeholder={f.placeholder} />);
          case 'number':
            return wrap(<NumberField label={lab} value={v as number | null} onChange={(x) => onChange(f.key, x)} hint={hint} error={err} suffix={f.suffix} />);
          case 'date':
            return wrap(<DateField label={lab} value={v as string | null} onChange={(x) => onChange(f.key, x)} hint={hint} error={err} />);
          case 'datetime':
            return wrap(
              <FieldShell label={lab} hint={hint} error={err}>
                <input type="datetime-local" className={cx(INPUT, 'font-tabular')} value={toLocalInput(v as string | null)} onChange={(e) => onChange(f.key, e.target.value ? `${e.target.value}:00.000Z` : null)} />
              </FieldShell>,
            );
          case 'textarea':
            return wrap(<TextArea label={lab} value={v as string | null} onChange={(x) => onChange(f.key, x)} hint={hint} error={err} rows={f.rows ?? 3} mono={f.mono} placeholder={f.placeholder} />);
          case 'checkbox':
            return wrap(<Checkbox label={t(f.en, f.fr)} checked={!!v} onChange={(x) => onChange(f.key, x)} hint={hint} />);
          case 'select':
            return wrap(<SelectField label={lab} value={(v as string) ?? null} onChange={(x) => onChange(f.key, x)} options={(f.options ?? []).map((o) => ({ value: o.value, label: l(o.label) }))} hint={hint} error={err} />);
          case 'incoterm':
            return wrap(<SelectField label={lab} value={(v as string) ?? null} onChange={(x) => onChange(f.key, x)} options={INCOTERMS.map((i) => ({ value: i, label: i }))} hint={hint} error={err} />);
          case 'currency':
            return wrap(<CurrencyInput label={lab} value={v as string | null} onChange={(x) => onChange(f.key, x)} hint={hint} />);
          case 'port':
            return wrap(<PortInput label={lab} value={v as string | null} onChange={(x) => onChange(f.key, x)} hint={hint} />);
          case 'company': {
            const preferred = f.roles?.length ? companies.filter((c) => c.roles.some((r) => f.roles!.includes(r))) : companies;
            const others = f.roles?.length ? companies.filter((c) => !preferred.includes(c)) : [];
            const opts = [...preferred, ...others].map((c) => ({ value: c.company_id, label: preferred.includes(c) || !f.roles?.length ? c.company_name : `${c.company_name} (${t('other role', 'autre rôle')})` }));
            return wrap(<SelectField label={lab} value={(v as string) ?? null} onChange={(x) => onChange(f.key, x)} options={opts} hint={hint} error={err} />);
          }
          case 'contact': {
            const companyId = f.companyKey ? (values[f.companyKey] as string | null) : null;
            const contacts = db.contacts.filter((c) => !c.archived && (!companyId || c.company_id === companyId));
            return wrap(<SelectField label={lab} value={(v as string) ?? null} onChange={(x) => onChange(f.key, x)} options={contacts.map((c) => ({ value: c.contact_id, label: c.full_name }))} hint={hint} error={err} />);
          }
        }
      })}
    </div>
  );
}

function pick(record: Record<string, unknown> | null, fields: FieldDef[], initial: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f.key] = record ? (record[f.key] ?? (f.kind === 'checkbox' ? false : null)) : (initial[f.key] ?? (f.kind === 'checkbox' ? false : null));
  return out;
}

/**
 * Create or edit one record. `onSubmit` receives the form values (only the fields shown) and the
 * version the form was loaded from (undefined when creating).
 */
export function RecordFormModal<T extends VersionedTable>({
  table,
  record,
  initial = {},
  fields,
  title,
  onSubmit,
  onClose,
  intro,
  width = 'lg',
  submitLabel,
  extra,
}: {
  table: T;
  record: RowOf<T> | null;
  initial?: Record<string, unknown>;
  fields: FieldDef[];
  title: ReactNode;
  onSubmit: (values: Record<string, unknown>, expectedVersion: number | undefined) => void;
  onClose: () => void;
  intro?: ReactNode;
  width?: 'md' | 'lg' | 'xl';
  submitLabel?: string;
  /** Rendered under the fields, receives the current values (e.g. a validity badge). */
  extra?: (values: Record<string, unknown>) => ReactNode;
}) {
  const { t } = useT();
  const { store } = useWorkspace();
  const toast = useToast();
  const rec = record as unknown as (Record<string, unknown> & { record_version: number }) | null;
  const [values, setValues] = useState<Record<string, unknown>>(() => pick(rec, fields, initial));
  const [version, setVersion] = useState<number | undefined>(rec?.record_version);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { error, setError, run } = useSaver();

  const submit = () => {
    const missing: Record<string, string> = {};
    for (const f of fields) {
      const v = values[f.key];
      if (f.required && (v === null || v === undefined || (typeof v === 'string' && !v.trim()))) missing[f.key] = t('Required', 'Obligatoire');
    }
    setErrors(missing);
    if (Object.keys(missing).length) return;
    if (run(() => onSubmit(values, rec ? version : undefined))) {
      toast(t('Saved', 'Enregistré'));
      onClose();
    }
  };

  const reload = () => {
    if (!rec) return;
    const id = rec[TABLES[table].idField] as string;
    const latest = store.get(table, id) as unknown as (Record<string, unknown> & { record_version: number }) | undefined;
    if (!latest) return;
    setValues(pick(latest, fields, initial));
    setVersion(latest.record_version);
    setError(null);
  };

  return (
    <Modal
      open
      onClose={onClose}
      width={width}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={submit}>
            {submitLabel ?? t('Save', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {intro ? <div className="text-[14px] text-ink-2">{intro}</div> : null}
        <ErrorNotice error={error} onReload={reload} />
        <FieldGrid fields={fields} values={values} errors={errors} onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))} />
        {extra ? extra(values) : null}
      </div>
    </Modal>
  );
}
