'use client';
/**
 * Documents → À traiter: "Importer mes e-mails" and one quiet line about the last import.
 * The import itself (and the automatic import) lives in GoogleProvider, so a click here and the
 * timer never run at the same time.
 */
import { Loader2, Mail, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { Button, cx } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useGoogle } from './GoogleProvider';
import { useNow } from './SyncPill';
import { importSummaryText } from './state';

/** The button next to "Choisir des fichiers". Nothing in the demo or when Google is not configured. */
export function EmailImportButton({ className }: { className?: string }) {
  const { t } = useT();
  const g = useGoogle();
  if (!g.available || !g.configured) return null;
  const run = g.emailImport.running;
  if (g.phase === 'expired' || g.emailImport.needsReconnect) {
    return (
      <Button variant="ghost" className={cx('bg-wait-soft font-medium text-wait hover:bg-wait-soft hover:brightness-[0.97]', className)} icon={<RefreshCw size={15} />} onClick={() => void g.reconnect()}>
        {t('Reconnect Google', 'Reconnecter Google')}
      </Button>
    );
  }
  if (g.phase !== 'connected') {
    const connecting = g.phase === 'connecting';
    return (
      <Button variant="secondary" className={className} disabled={connecting} icon={connecting ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} onClick={() => void g.connect()}>
        {connecting ? t('Connecting…', 'Connexion…') : t('Connect Google', 'Connecter Google')}
      </Button>
    );
  }
  return (
    <Button variant="secondary" className={className} disabled={run} icon={run ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} onClick={() => void g.importEmails()}>
      {run ? t('Importing…', 'Import en cours…') : t('Import my e-mails', 'Importer mes e-mails')}
    </Button>
  );
}

/** One line under the drop zone: last import, what it found, and what to do next. */
export function EmailImportStatus() {
  const { t, lang } = useT();
  const g = useGoogle();
  const { settings } = useWorkspace();
  const now = useNow();
  if (!g.available) return null;
  if (!g.configured) {
    return (
      <p className="text-[14px] text-muted">
        <Mail size={14} className="mr-1.5 inline-block align-[-2px] text-faint" />
        {t('Your trade e-mails can arrive here straight from Gmail: ', 'Vos e-mails commerciaux peuvent arriver ici directement depuis Gmail : ')}
        <Link href={routes.settings('connections')} className="font-medium text-accent hover:underline">
          {t('connect Google', 'connectez Google')}
        </Link>
        .
      </p>
    );
  }
  const imp = g.emailImport;
  const lines: { text: string; tone: 'muted' | 'wait' | 'alert' | 'info' }[] = [];
  if (imp.running) lines.push({ text: t('Reading your e-mails…', 'Lecture de vos e-mails…'), tone: 'info' });
  else if (g.phase === 'expired' || imp.needsReconnect) lines.push({ text: t('The Google connection needs renewing: one click, then your e-mails can be imported.', 'La connexion Google est à renouveler : un clic, puis vos e-mails peuvent être importés.'), tone: 'wait' });
  else if (imp.error) lines.push({ text: imp.error[lang], tone: 'alert' });
  if (imp.last && !imp.running) {
    lines.push({ text: importSummaryText(imp.last, now, lang), tone: 'muted' });
    if (imp.last.truncated) lines.push({ text: t('More e-mails are waiting: click “Import my e-mails” again.', 'D’autres e-mails attendent : cliquez de nouveau sur « Importer mes e-mails ».'), tone: 'wait' });
    if (imp.last.olderNotImported) lines.push({ text: t('The oldest e-mails of the period were left out (more than 500 found). Narrow the filters or the history in Settings, E-mail.', 'Les plus anciens e-mails de la période ont été laissés de côté (plus de 500 trouvés). Précisez les filtres ou l’historique dans Paramètres, E-mail.'), tone: 'wait' });
    if (imp.last.errors.length) lines.push({ text: `${t(`${imp.last.errors.length} e-mail(s) could not be read: `, `${imp.last.errors.length} e-mail(s) n’ont pas pu être lus : `)}${imp.last.errors[0][lang]}`, tone: 'alert' });
  }
  if (!imp.last && !imp.running && g.phase === 'connected') lines.push({ text: t(`The first import looks back ${settings.email.history_days} days, with the filters of Settings, E-mail.`, `Le premier import remonte à ${settings.email.history_days} jours, avec les filtres de Paramètres, E-mail.`), tone: 'muted' });
  if (settings.google.auto_import_email && g.phase === 'connected') lines.push({ text: t(`Automatic import every ${settings.email.sync_interval_minutes} min.`, `Import automatique toutes les ${settings.email.sync_interval_minutes} min.`), tone: 'muted' });
  if (!lines.length) return null;
  return (
    <div className="flex flex-col gap-0.5 text-[14px] leading-snug">
      {lines.map((l) => (
        <p key={l.text} className={cx(l.tone === 'wait' ? 'text-wait' : l.tone === 'alert' ? 'text-alert' : l.tone === 'info' ? 'text-info' : 'text-muted')}>
          {l.text}
        </p>
      ))}
    </div>
  );
}
