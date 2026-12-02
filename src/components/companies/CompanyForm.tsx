'use client';
/**
 * Create or edit a company. Warns when a company with a similar name, alias or e-mail domain
 * already exists, so the same partner is not entered twice.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ChipsInput } from '@/components/settings/ChipsInput';
import { useToast, Modal } from '@/components/ui/overlay';
import { NumberField, SelectField, TextArea, TextField } from '@/components/ui/fields';
import { Button, cx, Notice } from '@/components/ui/ui';
import { COMMON_CURRENCIES, CompanyRole, label, type CompanyRole as Role } from '@/lib/domain/enums';
import { blankRow } from '@/lib/domain/fields';
import type { Company } from '@/lib/domain/schemas';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { findSimilarCompanies, normaliseDomain } from './duplicates';

type Draft = Pick<
  Company,
  | 'company_name'
  | 'alternative_names'
  | 'roles'
  | 'country'
  | 'city'
  | 'address'
  | 'website'
  | 'registration_details'
  | 'products'
  | 'currencies'
  | 'payment_terms'
  | 'email_domains'
  | 'preferred_language'
  | 'credit_limit'
  | 'credit_limit_currency'
  | 'notes'
>;

function draftOf(c: Company | null, role: Role | null): Draft {
  return {
    company_name: c?.company_name ?? '',
    alternative_names: c?.alternative_names ?? [],
    roles: c?.roles ?? (role ? [role] : []),
    country: c?.country ?? null,
    city: c?.city ?? null,
    address: c?.address ?? null,
    website: c?.website ?? null,
    registration_details: c?.registration_details ?? null,
    products: c?.products ?? null,
    currencies: c?.currencies ?? [],
    payment_terms: c?.payment_terms ?? null,
    email_domains: c?.email_domains ?? [],
    preferred_language: c?.preferred_language ?? null,
    credit_limit: c?.credit_limit ?? null,
    credit_limit_currency: c?.credit_limit_currency ?? null,
    notes: c?.notes ?? null,
  };
}

const ROLE_ORDER: Role[] = ['customer', 'supplier', 'freight_forwarder', 'shipping_line', 'bank', 'broker', 'inspection_company', 'service_provider', 'internal'];

export function CompanyForm({ open, onClose, company, defaultRole, onSaved }: { open: boolean; onClose: () => void; company?: Company | null; defaultRole?: Role | null; onSaved?: (c: Company) => void }) {
  const { t, lang } = useT();
  const { db, store } = useWorkspace();
  const toast = useToast();
  const [d, setD] = useState<Draft>(() => draftOf(company ?? null, defaultRole ?? null));
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (open) {
      setD(draftOf(company ?? null, defaultRole ?? null));
      setError(null);
      setTried(false);
    }
  }, [open, company, defaultRole]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const matches = useMemo(() => findSimilarCompanies(db.companies, { company_id: company?.company_id, company_name: d.company_name, alternative_names: d.alternative_names, email_domains: d.email_domains }), [db.companies, company?.company_id, d.company_name, d.alternative_names, d.email_domains]);

  const problems = {
    name: !d.company_name.trim() ? t('Enter the company name.', 'Indiquez le nom de la société.') : null,
    roles: d.roles.length === 0 ? t('Choose at least one role.', 'Choisissez au moins un rôle.') : null,
    credit: d.credit_limit !== null && !d.credit_limit_currency ? t('Choose the currency of the credit limit.', 'Choisissez la devise de la limite de crédit.') : d.credit_limit !== null && d.credit_limit < 0 ? t('The credit limit cannot be negative.', 'La limite de crédit ne peut pas être négative.') : null,
  };
  const invalid = Object.values(problems).some(Boolean);

  const save = () => {
    setTried(true);
    if (invalid) return;
    const values = { ...d, company_name: d.company_name.trim(), email_domains: d.email_domains.map(normaliseDomain), currencies: d.currencies.map((c) => c.toUpperCase()) };
    try {
      let saved: Company;
      if (company) {
        saved = store.update('companies', company.company_id, values, { actor: 'user', source: 'ui:company-form', expectedVersion: company.record_version });
        toast(t('Company updated.', 'Société mise à jour.'));
      } else {
        saved = store.insert('companies', blankRow('companies', values) as never, { actor: 'user', source: 'ui:company-form' }) as Company;
        toast(t('Company created.', 'Société créée.'));
      }
      onSaved?.(saved);
      onClose();
    } catch (e) {
      if (e instanceof ConflictError) setError(t('Someone changed this company while you were editing it. Close this window, reopen it and apply your change again.', 'Cette société a été modifiée pendant votre saisie. Fermez cette fenêtre, rouvrez-la et refaites votre modification.'));
      else setError(e instanceof Error ? e.message : String(e));
    }
  };

  const currencyOptions = [...new Set([...COMMON_CURRENCIES, ...(d.credit_limit_currency ? [d.credit_limit_currency] : [])])].map((c) => ({ value: c, label: c }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="lg"
      title={company ? t('Edit company', 'Modifier la société') : t('New company', 'Nouvelle société')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save} disabled={tried && invalid}>
            {company ? t('Save changes', 'Enregistrer') : matches.length ? t('Create anyway', 'Créer quand même') : t('Create company', 'Créer la société')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <Notice tone="alert">{error}</Notice> : null}
        {matches.length ? (
          <Notice tone="wait" title={t('This company may already exist', 'Cette société existe peut-être déjà')}>
            <ul className="mt-1 space-y-1">
              {matches.slice(0, 5).map((m) => (
                <li key={m.company.company_id}>
                  <Link href={routes.company(m.company.company_id)} className="font-medium text-ink underline underline-offset-2" onClick={onClose}>
                    {m.company.company_name}
                  </Link>{' '}
                  <span className="block text-[12.5px] text-muted">{m.reasons.map((r) => r[lang]).join(', ')}</span>
                </li>
              ))}
            </ul>
            <div className="mt-1 text-[12px]">{t('Open the existing company instead, or add this name as one of its alternative names.', 'Ouvrez plutôt la société existante, ou ajoutez ce nom à ses autres noms.')}</div>
          </Notice>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('Company name', 'Nom de la société')} value={d.company_name} onChange={(v) => set('company_name', v ?? '')} error={tried ? problems.name : null} />
          <ChipsInput label={t('Other names used', 'Autres noms utilisés')} values={d.alternative_names} onChange={(v) => set('alternative_names', v)} hint={t('Spellings found on contracts and e-mails. Press Enter after each.', 'Orthographes vues sur les contrats et e-mails. Entrée après chacune.')} />
        </div>

        <fieldset>
          <legend className="mb-1.5 text-[12.5px] font-medium text-ink-2">{t('Roles', 'Rôles')}</legend>
          <div className="flex flex-wrap gap-1.5">
            {ROLE_ORDER.map((r) => {
              const on = d.roles.includes(r);
              return (
                <button key={r} type="button" aria-pressed={on} onClick={() => set('roles', on ? d.roles.filter((x) => x !== r) : [...d.roles, r])} className={cx('rounded-lg px-2.5 py-1 text-[12.5px] ring-1 ring-inset', on ? 'bg-accent-soft font-medium text-accent ring-accent/30' : 'text-ink-2 ring-line-strong hover:bg-sunken')}>
                  {label(CompanyRole, r, lang)}
                </button>
              );
            })}
          </div>
          {tried && problems.roles ? <div className="mt-1 text-[12px] text-alert">{problems.roles}</div> : null}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TextField label={t('Country', 'Pays')} value={d.country} onChange={(v) => set('country', v)} />
          <TextField label={t('City', 'Ville')} value={d.city} onChange={(v) => set('city', v)} />
          <SelectField
            label={t('Preferred language', 'Langue préférée')}
            value={d.preferred_language}
            onChange={(v) => set('preferred_language', v)}
            options={[
              { value: 'fr', label: 'Français' },
              { value: 'en', label: 'English' },
            ]}
            placeholder={t('Not stated', 'Non précisée')}
          />
        </div>
        <TextArea label={t('Address', 'Adresse')} rows={2} value={d.address} onChange={(v) => set('address', v)} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('Website', 'Site web')} type="url" value={d.website} onChange={(v) => set('website', v)} placeholder="https://" />
          <TextField label={t('Registration details', "Immatriculation")} value={d.registration_details} onChange={(v) => set('registration_details', v)} placeholder="RCCM, VAT, GST…" />
          <TextField label={t('Products', 'Produits')} value={d.products} onChange={(v) => set('products', v)} placeholder={t('Raw cashew nuts, kernels…', 'Noix brutes, amandes…')} />
          <TextField label={t('Usual payment terms', 'Conditions de paiement habituelles')} value={d.payment_terms} onChange={(v) => set('payment_terms', v)} />
          <ChipsInput label={t('Currencies', 'Devises')} values={d.currencies} onChange={(v) => set('currencies', v)} suggestions={['USD', 'EUR', 'XOF']} normalise={(s) => s.trim().toUpperCase()} mono />
          <ChipsInput label={t('E-mail domains', 'Domaines e-mail')} values={d.email_domains} onChange={(v) => set('email_domains', v)} normalise={normaliseDomain} placeholder="example.com" hint={t('Used to recognise their e-mails and documents.', 'Sert à reconnaître leurs e-mails et documents.')} mono />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberField label={t('Credit limit', 'Limite de crédit')} value={d.credit_limit} onChange={(v) => set('credit_limit', v)} hint={t('Leave empty if none was agreed.', 'Laissez vide si aucune limite.')} error={tried ? problems.credit : null} />
          <SelectField label={t('Credit limit currency', 'Devise de la limite')} value={d.credit_limit_currency} onChange={(v) => set('credit_limit_currency', v)} options={currencyOptions} />
        </div>
        <TextArea label={t('Internal notes', 'Notes internes')} value={d.notes} onChange={(v) => set('notes', v)} />
      </div>
    </Modal>
  );
}
