'use client';
/**
 * Which Gmail messages TradeDesk reads: the filters used by "Importer mes e-mails" (Documents →
 * À traiter) and by the automatic import, how far back the first import looks, and how often the
 * automatic import runs. Gmail is read from this browser with the trader's own Google connection.
 */
import Link from 'next/link';
import { useGoogle } from '@/components/google/GoogleProvider';
import { NumberField } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Notice } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ChipsInput } from './ChipsInput';
import { SaveBar, Section, Switch, useDraft } from './shared';

export function EmailSettings() {
  const { t } = useT();
  const { settings, updateSettings, workspace } = useWorkspace();
  const google = useGoogle();
  const toast = useToast();
  const { draft, setDraft, dirty, reset } = useDraft(settings.email);
  const auto = settings.google.auto_import_email;
  const setAuto = (v: boolean) => {
    updateSettings({ google: { ...settings.google, auto_import_email: v } });
    toast(v ? t('Automatic import on.', 'Import automatique activé.') : t('Automatic import off.', 'Import automatique désactivé.'));
  };
  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const error =
    !Number.isInteger(draft.history_days) || draft.history_days < 1 || draft.history_days > 3650
      ? t('History: between 1 and 3,650 days.', 'Historique : entre 1 et 3 650 jours.')
      : !Number.isInteger(draft.sync_interval_minutes) || draft.sync_interval_minutes < 5 || draft.sync_interval_minutes > 1440
        ? t('Sync interval: between 5 and 1,440 minutes.', 'Intervalle : entre 5 et 1 440 minutes.')
        : null;
  return (
    <div className="flex flex-col gap-10">
      <Notice tone="info" title={t('These filters choose the e-mails of “Import my e-mails”', 'Ces filtres choisissent les e-mails de « Importer mes e-mails »')}>
        {t('The button is in ', 'Le bouton est dans ')}
        <Link href={routes.inbox()} className="font-medium text-accent underline underline-offset-2">
          {t('Documents, To check', 'Documents, À traiter')}
        </Link>
        {t('. Each e-mail found goes through the same check as a file you drop: nothing is recorded before you approve it. ', '. Chaque e-mail trouvé passe par la même vérification qu’un fichier déposé : rien n’est enregistré avant votre accord. ')}
        {workspace === 'demo'
          ? t('In the demonstration, Gmail is not connected: try the sample documents instead.', 'Dans la démonstration, Gmail n’est pas connecté : essayez plutôt les documents d’exemple.')
          : !google.configured
            ? (
                <>
                  {t('Gmail is read once Google is connected in ', 'Gmail est lu une fois Google connecté dans ')}
                  <Link href={routes.settings('connections')} className="font-medium text-accent underline underline-offset-2">
                    {t('Settings, Connections', 'Paramètres, Connexions')}
                  </Link>
                  .
                </>
              )
            : null}
      </Notice>
      <Section title={t('Which e-mails to read', 'Quels e-mails lire')} description={t('An e-mail is read when it carries one of the labels, comes from an approved domain or contains a keyword, unless it comes from an excluded sender.', 'Un e-mail est lu s’il porte un des libellés, vient d’un domaine approuvé ou contient un mot-clé, sauf s’il vient d’un expéditeur exclu.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ChipsInput label={t('Gmail labels', 'Libellés Gmail')} values={draft.labels} onChange={(v) => set('labels', v)} placeholder="TradeDesk" />
          <ChipsInput label={t('Approved sender domains', 'Domaines d’expéditeurs approuvés')} values={draft.approved_domains} onChange={(v) => set('approved_domains', v)} normalise={(s) => s.trim().toLowerCase().replace(/^.*@/, '')} placeholder="forwarder.example" mono hint={t('Company e-mail domains are recognised automatically.', 'Les domaines des sociétés sont reconnus automatiquement.')} />
          <ChipsInput label={t('Keywords', 'Mots-clés')} values={draft.keywords} onChange={(v) => set('keywords', v)} />
          <ChipsInput label={t('Excluded senders', 'Expéditeurs exclus')} values={draft.excluded_senders} onChange={(v) => set('excluded_senders', v)} normalise={(s) => s.trim().toLowerCase()} placeholder="newsletter@…" mono />
        </div>
      </Section>
      <Section title={t('Timing', 'Fréquence')} description={t('How far back to look the first time, then how often to check.', 'Jusqu’où remonter la première fois, puis à quel rythme vérifier.')}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <NumberField label={t('History to import the first time', 'Historique à importer la première fois')} suffix={t('days', 'jours')} step={1} value={draft.history_days} onChange={(v) => set('history_days', v ?? NaN)} />
          <NumberField label={t('Check for new e-mails every', 'Vérifier les nouveaux e-mails toutes les')} suffix="min" step={5} value={draft.sync_interval_minutes} onChange={(v) => set('sync_interval_minutes', v ?? NaN)} />
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <Switch
            checked={auto}
            onChange={setAuto}
            disabled={workspace === 'demo'}
            label={t('Import my e-mails automatically', 'Importer mes e-mails automatiquement')}
            hint={
              workspace === 'demo'
                ? t('Available in your own workspace, with Google connected.', 'Disponible dans votre propre espace, avec Google connecté.')
                : t(
                    `While TradeDesk is open and Google is connected, new matching e-mails are imported every ${settings.email.sync_interval_minutes} minutes, as if you clicked “Import my e-mails”. Saved as soon as you switch it.`,
                    `Tant que TradeDesk est ouvert et Google connecté, les nouveaux e-mails correspondants sont importés toutes les ${settings.email.sync_interval_minutes} minutes, comme si vous cliquiez sur « Importer mes e-mails ». Enregistré dès que vous le changez.`,
                  )
            }
          />
        </div>
      </Section>
      <SaveBar dirty={dirty} onReset={reset} error={error} onSave={() => updateSettings({ email: draft })} />
    </div>
  );
}
