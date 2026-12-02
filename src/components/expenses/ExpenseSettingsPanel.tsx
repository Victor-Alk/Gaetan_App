'use client';
/**
 * The few settings of the Frais screens, on the page itself: who reimburses (name, e-mail), the
 * language of the e-mails, the currency of the requests and when to ask "have you been
 * reimbursed?". Written to AppSettings with updateSettings, like the Settings screen.
 */
import { Settings2 } from 'lucide-react';
import { useState } from 'react';
import { useDraft } from '@/components/settings/shared';
import { NumberField, SelectField, TextField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Button, Segmented } from '@/components/ui/ui';
import { COMMON_CURRENCIES } from '@/lib/domain/enums';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ExpenseSettingsPanel() {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const toast = useToast();
  const e = settings.expenses;
  const [editing, setEditing] = useState(false);
  const { draft, setDraft, dirty, reset } = useDraft({
    manager_name: settings.manager_name,
    manager_email: e.manager_email,
    manager_language: e.manager_language,
    claim_currency: e.claim_currency,
    reimbursement_check_bd: e.reimbursement_check_bd,
  });
  const emailError = draft.manager_email && !EMAIL.test(draft.manager_email) ? t('This does not look like an e-mail address.', 'Cela ne ressemble pas à une adresse e-mail.') : null;
  const delayError = !Number.isInteger(draft.reimbursement_check_bd) || draft.reimbursement_check_bd < 1 || draft.reimbursement_check_bd > 60 ? t('Between 1 and 60 working days.', 'Entre 1 et 60 jours ouvrés.') : null;
  const currencies = [...new Set([...COMMON_CURRENCIES, draft.claim_currency])].map((c) => ({ value: c, label: c }));

  const save = () => {
    if (emailError || delayError) return;
    updateSettings({
      manager_name: draft.manager_name.trim(),
      expenses: { ...settings.expenses, manager_email: draft.manager_email.trim(), manager_language: draft.manager_language, claim_currency: draft.claim_currency, reimbursement_check_bd: draft.reimbursement_check_bd },
    });
    toast(t('Settings saved.', 'Réglages enregistrés.'));
    setEditing(false);
  };

  const who = settings.manager_name.trim() || t('your manager', 'votre responsable');
  return (
    <section aria-labelledby="expense-settings" className="panel rounded-[var(--radius-card)] px-5 py-4">
      <header className="flex items-center justify-between gap-3">
        <h2 id="expense-settings" className="inline-flex items-center gap-2 text-[14px] font-medium text-ink">
          <Settings2 size={15} className="text-muted" />
          {t('Settings', 'Réglages')}
        </h2>
        {!editing ? (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            {t('Change', 'Modifier')}
          </Button>
        ) : null}
      </header>
      {!editing ? (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-muted">{t('Sent to', 'Envoyées à')}</dt>
          <dd className="min-w-0 break-words text-ink-2">
            {who}
            {e.manager_email ? <span className="block text-muted">{e.manager_email}</span> : <span className="block text-wait">{t('no e-mail address yet', 'pas encore d’adresse e-mail')}</span>}
          </dd>
          <dt className="text-muted">{t('E-mails in', 'E-mails en')}</dt>
          <dd className="text-ink-2">{e.manager_language === 'fr' ? t('French', 'français') : t('English', 'anglais')}</dd>
          <dt className="text-muted">{t('Currency', 'Devise')}</dt>
          <dd className="text-ink-2">{e.claim_currency}</dd>
          <dt className="text-muted">{t('Check after', 'Vérifier après')}</dt>
          <dd className="font-tabular text-ink-2">{t(`${e.reimbursement_check_bd} working days`, `${e.reimbursement_check_bd} jours ouvrés`)}</dd>
        </dl>
      ) : (
        <div className="mt-3 flex flex-col gap-3.5">
          <TextField label={t('Manager’s name', 'Nom du responsable')} value={draft.manager_name} onChange={(v) => setDraft((d) => ({ ...d, manager_name: v ?? '' }))} hint={t('Greets him in the e-mail.', 'Pour le saluer dans l’e-mail.')} />
          <TextField label={t('Manager’s e-mail', 'E-mail du responsable')} type="email" value={draft.manager_email} onChange={(v) => setDraft((d) => ({ ...d, manager_email: (v ?? '').trim() }))} error={emailError} />
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-medium text-ink-2">{t('Language of the e-mails', 'Langue des e-mails')}</span>
            <Segmented
              size="sm"
              value={draft.manager_language}
              onChange={(v) => setDraft((d) => ({ ...d, manager_language: v }))}
              options={[
                { key: 'fr', label: 'Français' },
                { key: 'en', label: 'English' },
              ]}
            />
          </div>
          <SelectField label={t('Currency of the requests', 'Devise des demandes')} value={draft.claim_currency} onChange={(v) => v && setDraft((d) => ({ ...d, claim_currency: v }))} options={currencies} hint={t('Other currencies are converted only with a rate you recorded.', 'Les autres devises ne sont converties qu’avec un taux que vous avez saisi.')} />
          <NumberField
            label={t('Ask if reimbursed after', 'Demander si remboursé après')}
            value={draft.reimbursement_check_bd}
            onChange={(v) => setDraft((d) => ({ ...d, reimbursement_check_bd: v === null ? 0 : Math.round(v) }))}
            suffix={t('w. days', 'j ouvrés')}
            step={1}
            error={delayError}
          />
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                reset();
                setEditing(false);
              }}
            >
              {t('Cancel', 'Annuler')}
            </Button>
            <Button size="sm" variant="secondary" disabled={!dirty || !!emailError || !!delayError} onClick={save}>
              {t('Save', 'Enregistrer')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
