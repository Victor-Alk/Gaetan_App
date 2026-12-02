'use client';
import { SelectField, TextField } from '@/components/ui/fields';
import { Segmented } from '@/components/ui/ui';
import { COMMON_CURRENCIES } from '@/lib/domain/enums';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SaveBar, Section, SettingRow, useDraft } from './shared';

const PREFIX = /^[A-Z0-9]{1,10}$/;
const CURRENCY = /^[A-Z]{3}$/;

export function GeneralSettings() {
  const { t, lang, setLanguage } = useT();
  const { settings, updateSettings, today } = useWorkspace();
  const { draft, setDraft, dirty, reset } = useDraft({
    user_name: settings.user_name,
    manager_name: settings.manager_name,
    base_currency: settings.base_currency,
    reference_prefix: settings.reference_prefix,
    company: settings.company,
  });
  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setCo = (k: keyof typeof draft.company, v: string | null) => setDraft((d) => ({ ...d, company: { ...d.company, [k]: v ?? '' } }));
  const prefixError = !PREFIX.test(draft.reference_prefix) ? t('1 to 10 capital letters or digits, e.g. TD.', '1 à 10 majuscules ou chiffres, par ex. TD.') : null;
  const currencyError = !CURRENCY.test(draft.base_currency) ? t('A three-letter ISO code, e.g. USD.', 'Un code ISO à trois lettres, par ex. USD.') : null;
  const currencies = [...new Set([...COMMON_CURRENCIES, draft.base_currency])].filter(Boolean).map((c) => ({ value: c, label: c }));

  return (
    <div className="flex flex-col gap-10">
      <Section title={t('Language', 'Langue')}>
        <SettingRow title={t('Language of the screens', 'Langue des écrans')} hint={t('Applies at once to every screen.', 'S’applique tout de suite à tous les écrans.')}>
          <Segmented
            value={lang}
            onChange={setLanguage}
            options={[
              { key: 'fr', label: 'Français' },
              { key: 'en', label: 'English' },
            ]}
          />
        </SettingRow>
      </Section>

      <Section title={t('People', 'Personnes')} description={t('Who writes the follow-ups and who signs the contracts.', 'Qui écrit les relances et qui signe les contrats.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label={t('Your name', 'Votre nom')} value={draft.user_name} onChange={(v) => set('user_name', v ?? '')} hint={t('Used to sign follow-up messages.', 'Utilisé pour signer les relances.')} />
          <TextField label={t('Manager’s name', 'Nom du responsable')} value={draft.manager_name} onChange={(v) => set('manager_name', v ?? '')} hint={t('Who approves and signs contracts internally.', 'Qui approuve et signe les contrats en interne.')} />
        </div>
      </Section>

      <Section title={t('Your company', 'Votre société')} description={t('Printed on contracts and reports.', 'Imprimé sur les contrats et rapports.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label={t('Company name', 'Raison sociale')} value={draft.company.name} onChange={(v) => setCo('name', v)} />
          <TextField label={t('Registration (RCCM, tax number…)', 'Immatriculation (RCCM, NCC…)')} value={draft.company.registration} onChange={(v) => setCo('registration', v)} />
          <TextField label={t('Address', 'Adresse')} value={draft.company.address} onChange={(v) => setCo('address', v)} className="sm:col-span-2" />
          <TextField label={t('City', 'Ville')} value={draft.company.city} onChange={(v) => setCo('city', v)} />
          <TextField label={t('Country', 'Pays')} value={draft.company.country} onChange={(v) => setCo('country', v)} />
          <TextField label={t('E-mail', 'E-mail')} type="email" value={draft.company.email} onChange={(v) => setCo('email', v)} />
          <TextField label={t('Phone', 'Téléphone')} type="tel" value={draft.company.phone} onChange={(v) => setCo('phone', v)} />
        </div>
      </Section>

      <Section title={t('Figures and references', 'Chiffres et références')} description={t('The currency for converted totals and how new deals are numbered.', 'La devise des totaux convertis et la numérotation des nouvelles affaires.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            label={t('Base currency', 'Devise de référence')}
            value={draft.base_currency}
            onChange={(v) => v && set('base_currency', v)}
            options={currencies}
            error={currencyError}
            hint={t('Used only when you ask for a converted total, with exchange rates you recorded.', 'Utilisée seulement pour un total converti demandé, avec les taux que vous avez enregistrés.')}
          />
          <TextField
            label={t('Deal reference prefix', 'Préfixe des références')}
            value={draft.reference_prefix}
            onChange={(v) => set('reference_prefix', (v ?? '').toUpperCase().trim())}
            error={prefixError}
            mono
            hint={t(`New deals will be numbered ${draft.reference_prefix || 'TD'}-${today.slice(0, 4)}-0001, -0002… Existing references do not change.`, `Les nouvelles affaires seront numérotées ${draft.reference_prefix || 'TD'}-${today.slice(0, 4)}-0001, -0002… Les références existantes ne changent pas.`)}
          />
        </div>
      </Section>
      <SaveBar dirty={dirty} onReset={reset} error={prefixError ?? currencyError} onSave={() => updateSettings(draft)} />
    </div>
  );
}
