'use client';
/** Gmail preferences, kept for the server-hosted version (Gmail cannot be read from a static site). */
import Link from 'next/link';
import { NumberField } from '@/components/ui/fields';
import { Notice } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ChipsInput } from './ChipsInput';
import { SaveBar, Section, useDraft } from './shared';

export function EmailSettings() {
  const { t } = useT();
  const { settings, updateSettings } = useWorkspace();
  const { draft, setDraft, dirty, reset } = useDraft(settings.email);
  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const error =
    !Number.isInteger(draft.history_days) || draft.history_days < 1 || draft.history_days > 3650
      ? t('History: between 1 and 3,650 days.', 'Historique : entre 1 et 3 650 jours.')
      : !Number.isInteger(draft.sync_interval_minutes) || draft.sync_interval_minutes < 5 || draft.sync_interval_minutes > 1440
        ? t('Sync interval: between 5 and 1,440 minutes.', 'Intervalle : entre 5 et 1 440 minutes.')
        : null;
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" title={t('Gmail sync needs the server-hosted version', 'La synchronisation Gmail nécessite la version hébergée')}>
        {t('These preferences are saved now and will be used once Gmail is connected (see docs/SETUP.md). Meanwhile you can drop .eml files (saved e-mails) into the ', 'Ces préférences sont enregistrées dès maintenant et serviront quand Gmail sera connecté (voir docs/SETUP.md). En attendant, vous pouvez déposer des fichiers .eml (e-mails enregistrés) dans la ')}
        <Link href={routes.inbox()} className="font-medium text-accent underline underline-offset-2">
          {t('Document inbox', 'Boîte de réception')}
        </Link>
        .
      </Notice>
      <Section title={t('Which e-mails to read', 'Quels e-mails lire')} description={t('An e-mail is read when it carries one of the labels, or comes from an approved domain, or contains a keyword — and does not come from an excluded sender.', 'Un e-mail est lu s’il porte un des libellés, ou vient d’un domaine approuvé, ou contient un mot-clé — et ne vient pas d’un expéditeur exclu.')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChipsInput label={t('Gmail labels', 'Libellés Gmail')} values={draft.labels} onChange={(v) => set('labels', v)} placeholder="TradeDesk" />
          <ChipsInput label={t('Approved sender domains', 'Domaines d’expéditeurs approuvés')} values={draft.approved_domains} onChange={(v) => set('approved_domains', v)} normalise={(s) => s.trim().toLowerCase().replace(/^.*@/, '')} placeholder="forwarder.example" mono hint={t('Company e-mail domains are recognised automatically.', 'Les domaines des sociétés sont reconnus automatiquement.')} />
          <ChipsInput label={t('Keywords', 'Mots-clés')} values={draft.keywords} onChange={(v) => set('keywords', v)} />
          <ChipsInput label={t('Excluded senders', 'Expéditeurs exclus')} values={draft.excluded_senders} onChange={(v) => set('excluded_senders', v)} normalise={(s) => s.trim().toLowerCase()} placeholder="newsletter@…" mono />
        </div>
      </Section>
      <Section title={t('Timing', 'Fréquence')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <NumberField label={t('History to import the first time', 'Historique à importer la première fois')} suffix={t('days', 'jours')} step={1} value={draft.history_days} onChange={(v) => set('history_days', v ?? NaN)} />
          <NumberField label={t('Check for new e-mails every', 'Vérifier les nouveaux e-mails toutes les')} suffix="min" step={5} value={draft.sync_interval_minutes} onChange={(v) => set('sync_interval_minutes', v ?? NaN)} />
        </div>
      </Section>
      <SaveBar dirty={dirty} onReset={reset} error={error} onSave={() => updateSettings({ email: draft })} />
    </div>
  );
}
