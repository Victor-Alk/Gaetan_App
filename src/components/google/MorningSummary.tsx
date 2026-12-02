'use client';
/**
 * Settings → Connexions: the optional morning summary by e-mail, a small Google Apps Script the
 * trader pastes into his own workbook (lib/google/appsScript.ts). It runs in his Google account even
 * when TradeDesk is closed, reads the sheets, and e-mails only him. No AI, no server, free.
 */
import { Copy, ExternalLink, Mail } from 'lucide-react';
import { APPS_SCRIPT_CODE } from '@/lib/google/appsScript';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useToast } from '../ui/overlay';
import { Button, Card } from '../ui/ui';

export function MorningSummarySection() {
  const { t } = useT();
  const toast = useToast();
  const { settings } = useWorkspace();
  const sheetUrl = settings.google.spreadsheet_url;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_CODE);
      toast(t('Script copied', 'Script copié'));
    } catch {
      toast(t('Could not copy: select the text in apps-script/TradeDesk.gs instead.', 'Copie impossible : utilisez le fichier apps-script/TradeDesk.gs.'), 'alert');
    }
  };
  return (
    <Card title={<span className="inline-flex items-center gap-2"><Mail size={16} className="text-accent" />{t('Morning summary by e-mail', 'Résumé du matin par e-mail')}</span>}>
      <p className="max-w-[68ch] text-[14.5px] text-ink-2">
        {t(
          'Every morning at 7:00, your Google account e-mails you the follow-ups of the day, the expense claims to check and the quotes about to expire, even when TradeDesk is closed. It is a small script attached to your TradeDesk workbook: it only reads it and writes to no one but you.',
          "Chaque matin à 7 h, votre compte Google vous envoie les relances du jour, les notes de frais à vérifier et les cotations qui expirent, même quand TradeDesk est fermé. C'est un petit script attaché à votre classeur TradeDesk : il ne fait que le lire et n'écrit qu'à vous.",
        )}
      </p>
      <ol className="mt-3 flex list-decimal flex-col gap-1.5 pl-5 text-[14.5px] text-ink-2">
        <li>{t('Copy the script.', 'Copiez le script.')}</li>
        <li>{t('Open your TradeDesk workbook, menu Extensions > Apps Script, replace the content with the script and save.', 'Ouvrez votre classeur TradeDesk, menu Extensions > Apps Script, remplacez le contenu par le script et enregistrez.')}</li>
        <li>{t('Choose installDailyTrigger, click Run and allow it. To stop: run removeDailyTrigger.', 'Choisissez installDailyTrigger, cliquez Exécuter et autorisez. Pour arrêter : exécutez removeDailyTrigger.')}</li>
      </ol>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" icon={<Copy size={15} />} onClick={() => void copy()}>
          {t('Copy the script', 'Copier le script')}
        </Button>
        {sheetUrl ? (
          <a href={sheetUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[15px] text-ink ring-1 ring-inset ring-line-strong hover:bg-raised">
            {t('Open my workbook', 'Ouvrir mon classeur')} <ExternalLink size={14} />
          </a>
        ) : (
          <span className="self-center text-[13.5px] text-muted">{t('Connect Google first: the workbook is created then.', "Connectez d'abord Google : le classeur est créé à ce moment-là.")}</span>
        )}
      </div>
    </Card>
  );
}
