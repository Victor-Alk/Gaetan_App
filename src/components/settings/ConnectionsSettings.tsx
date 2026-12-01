'use client';
/**
 * What TradeDesk is connected to, said plainly. This browser-only version has no server, so the
 * Google services cannot be connected; the Anthropic key is held for the current tab only.
 */
import { Bot, FileSpreadsheet, FolderOpen, KeyRound, Mail } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore, type ReactNode } from 'react';
import { Badge, Notice } from '@/components/ui/ui';
import { aiSessionSnapshot, subscribeAiSession } from '@/lib/ai/session';
import { useT } from '@/lib/i18n';
import type { ServiceName } from '@/lib/ops';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section, Switch } from './shared';

function Row({ icon, name, status, tone, detail, outage }: { icon: ReactNode; name: string; status: string; tone: 'ok' | 'na' | 'wait'; detail?: ReactNode; outage?: boolean }) {
  const { t } = useT();
  return (
    <li className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
      <div className="flex w-56 shrink-0 items-center gap-2 text-[13.5px] font-medium text-ink">
        <span className="text-muted">{icon}</span>
        {name}
      </div>
      <div className="min-w-0 flex-1 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tone}>{status}</Badge>
          {outage ? <Badge tone="alert">{t('Simulated outage on', 'Panne simulée active')}</Badge> : null}
        </div>
        {detail ? <div className="mt-1 text-[12.5px] text-muted">{detail}</div> : null}
      </div>
    </li>
  );
}

export function ConnectionsSettings() {
  const { t } = useT();
  const { ops, updateOps } = useWorkspace();
  const ai = useSyncExternalStore(subscribeAiSession, aiSessionSnapshot, aiSessionSnapshot);
  const needsServer = t('Not connected — needs the server-hosted version (see docs/SETUP.md)', 'Non connecté — nécessite la version hébergée sur serveur (voir docs/SETUP.md)');
  const setOutage = (s: ServiceName, v: boolean) => updateOps((o) => ({ ...o, simulateOutage: { ...o.simulateOutage, [s]: v } }));
  const services: { key: ServiceName; name: string; effect: string }[] = [
    { key: 'anthropic', name: t('Anthropic API (AI extraction)', 'API Anthropic (extraction IA)'), effect: t('AI extraction fails; documents wait in the queue and are retried later.', 'L’extraction IA échoue ; les documents attendent dans la file et sont réessayés plus tard.') },
    { key: 'sheets', name: 'Google Sheets', effect: t('Changes stay in this browser and are marked as waiting to be synchronised.', 'Les modifications restent dans ce navigateur et sont marquées en attente de synchronisation.') },
    { key: 'drive', name: 'Google Drive', effect: t('Files stay in this browser until Drive answers again.', 'Les fichiers restent dans ce navigateur jusqu’au retour de Drive.') },
    { key: 'gmail', name: 'Gmail', effect: t('E-mail import pauses; nothing already imported is lost.', 'L’import des e-mails s’interrompt ; rien de déjà importé n’est perdu.') },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Section title={t('Connections', 'Connexions')} description={t('This version runs entirely in your browser: your data is saved on this computer, not on a server.', 'Cette version fonctionne entièrement dans votre navigateur : vos données sont enregistrées sur cet ordinateur, pas sur un serveur.')}>
        <ul className="divide-y divide-line">
          <Row icon={<KeyRound size={16} />} name={t('Google account', 'Compte Google')} status={needsServer} tone="na" detail={t('Signing in with Google requires a server to keep your access safely.', 'La connexion Google nécessite un serveur pour protéger votre accès.')} />
          <Row icon={<FileSpreadsheet size={16} />} name="Google Sheets" status={needsServer} tone="na" outage={ops.simulateOutage.sheets} detail={t('Meanwhile, download the workbook (Reports → Exports): it has exactly the tabs and columns of the Google Sheets database.', 'En attendant, téléchargez le classeur (Rapports → Exports) : il a exactement les onglets et colonnes de la base Google Sheets.')} />
          <Row icon={<FolderOpen size={16} />} name="Google Drive" status={needsServer} tone="na" outage={ops.simulateOutage.drive} detail={t('Documents you add are kept in this browser.', 'Les documents ajoutés restent dans ce navigateur.')} />
          <Row
            icon={<Mail size={16} />}
            name="Gmail"
            status={needsServer}
            tone="na"
            outage={ops.simulateOutage.gmail}
            detail={
              <>
                {t('Meanwhile, drop .eml files into the ', 'En attendant, déposez des fichiers .eml dans la ')}
                <Link href={routes.inbox()} className="text-accent underline underline-offset-2">
                  {t('Document inbox', 'Boîte de réception')}
                </Link>
                .
              </>
            }
          />
          <Row
            icon={<Bot size={16} />}
            name={t('Anthropic API', 'API Anthropic')}
            status={ai.hasKey ? t('Key held for this session', 'Clé gardée pour cette session') : t('No key', 'Aucune clé')}
            tone={ai.hasKey ? 'ok' : 'na'}
            outage={ops.simulateOutage.anthropic}
            detail={
              <>
                {ai.hasKey ? `${ai.masked} · ${ai.consent ? t('sending documents allowed', 'envoi de documents autorisé') : t('sending documents not yet allowed', 'envoi de documents pas encore autorisé')} · ` : ''}
                <Link href={routes.settings('ai')} className="text-accent underline underline-offset-2">
                  {t('Manage in AI & usage', 'Gérer dans IA et consommation')}
                </Link>
              </>
            }
          />
        </ul>
      </Section>

      <Section title={t('Reliability test (testing tool)', 'Test de fiabilité (outil de test)')} description={t('Pretend a service is down to check that TradeDesk keeps your work and retries later. Turn it off when you have finished — it does not touch the real service.', 'Simulez la panne d’un service pour vérifier que TradeDesk garde votre travail et réessaie plus tard. Désactivez-la après le test — le vrai service n’est pas touché.')}>
        <Notice tone="wait">{t('For testing only. While a switch is on, the matching feature behaves as if the service were unavailable.', 'Pour les tests uniquement. Tant qu’un interrupteur est activé, la fonction concernée se comporte comme si le service était indisponible.')}</Notice>
        <div className="mt-3 flex flex-col gap-3">
          {services.map((s) => (
            <Switch key={s.key} checked={ops.simulateOutage[s.key]} onChange={(v) => setOutage(s.key, v)} label={t(`Simulate an outage: ${s.name}`, `Simuler une panne : ${s.name}`)} hint={s.effect} />
          ))}
        </div>
      </Section>
    </div>
  );
}
