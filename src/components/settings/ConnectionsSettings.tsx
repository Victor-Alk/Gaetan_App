'use client';
/**
 * What TradeDesk is connected to, said plainly. Everything runs in the browser: Google (Gmail,
 * Drive and the Sheets workbook) is reached with the trader's own OAuth client ID, the Anthropic
 * key is held for the current tab only.
 *
 * Layout: a column of sections. The "Google (Gmail et Drive)" block goes first, then the other
 * services, then the reliability test.
 */
import { Bot } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore, type ReactNode } from 'react';
import { GoogleConnectionSection } from '@/components/google/GoogleConnection';
import { MorningSummarySection } from '@/components/google/MorningSummary';
import { Dot, Notice } from '@/components/ui/ui';
import { aiSessionSnapshot, subscribeAiSession } from '@/lib/ai/session';
import { useT } from '@/lib/i18n';
import type { ServiceName } from '@/lib/ops';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Section, Switch } from './shared';

function Row({ icon, name, status, tone, detail, outage }: { icon: ReactNode; name: string; status: string; tone: 'ok' | 'na' | 'wait'; detail?: ReactNode; outage?: boolean }) {
  const { t } = useT();
  return (
    <li className="flex gap-3.5 py-3.5 first:pt-0 last:pb-0">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-sunken text-ink-2">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
          <span className="text-[14px] font-medium text-ink">{name}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
            <span className="inline-flex items-center gap-1.5 text-ink-2">
              <Dot tone={tone} />
              {status}
            </span>
            {outage ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-alert">
                <Dot tone="alert" />
                {t('Simulated outage on', 'Panne simulée active')}
              </span>
            ) : null}
          </span>
        </div>
        {detail ? <div className="mt-0.5 text-[13px] leading-snug text-muted">{detail}</div> : null}
      </div>
    </li>
  );
}

export function ConnectionsSettings() {
  const { t } = useT();
  const { ops, updateOps } = useWorkspace();
  const ai = useSyncExternalStore(subscribeAiSession, aiSessionSnapshot, aiSessionSnapshot);
  const setOutage = (s: ServiceName, v: boolean) => updateOps((o) => ({ ...o, simulateOutage: { ...o.simulateOutage, [s]: v } }));
  const services: { key: ServiceName; name: string; effect: string }[] = [
    { key: 'anthropic', name: t('Anthropic API (AI extraction)', 'API Anthropic (extraction IA)'), effect: t('AI extraction fails; documents wait in the queue and are retried later.', 'L’extraction IA échoue ; les documents attendent dans la file et sont réessayés plus tard.') },
    { key: 'sheets', name: 'Google Sheets', effect: t('Changes stay in this browser and are marked as waiting to be synchronised.', 'Les modifications restent dans ce navigateur et sont marquées en attente de synchronisation.') },
    { key: 'drive', name: 'Google Drive', effect: t('Files stay in this browser until Drive answers again.', 'Les fichiers restent dans ce navigateur jusqu’au retour de Drive.') },
    { key: 'gmail', name: 'Gmail', effect: t('E-mail import pauses; nothing already imported is lost.', 'L’import des e-mails s’interrompt ; rien de déjà importé n’est perdu.') },
  ];

  return (
    <div className="flex flex-col gap-10">
      <GoogleConnectionSection />
      <MorningSummarySection />

      <Section title={t('Other services', 'Autres services')} description={t('This version runs entirely in your browser: your data is saved on this computer, and in your Google workbook once Google is connected.', 'Cette version fonctionne entièrement dans votre navigateur : vos données sont enregistrées sur cet ordinateur, et dans votre classeur Google une fois Google connecté.')}>
        <ul className="divide-y divide-line">
          <Row
            icon={<Bot size={15} />}
            name={t('Anthropic API', 'API Anthropic')}
            status={ai.hasKey ? t('Key held for this session', 'Clé gardée pour cette session') : t('No key', 'Aucune clé')}
            tone={ai.hasKey ? 'ok' : 'na'}
            outage={ops.simulateOutage.anthropic}
            detail={
              <>
                {ai.hasKey ? (
                  <>
                    <span className="font-mono text-[12.5px]">{ai.masked}</span>, {ai.consent ? t('sending documents allowed. ', 'envoi de documents autorisé. ') : t('sending documents not yet allowed. ', 'envoi de documents pas encore autorisé. ')}
                  </>
                ) : null}
                <Link href={routes.settings('ai')} className="text-accent underline underline-offset-2">
                  {t('Manage in AI and usage', 'Gérer dans IA et consommation')}
                </Link>
              </>
            }
          />
        </ul>
      </Section>

      <Section title={t('Reliability test', 'Test de fiabilité')} description={t('Pretend a service is down to check that TradeDesk keeps your work and retries later. It does not touch the real service; turn it off when you have finished.', 'Simulez la panne d’un service pour vérifier que TradeDesk garde votre travail et réessaie plus tard. Le vrai service n’est pas touché ; désactivez la simulation après le test.')}>
        <Notice tone="wait">{t('For testing only. While a switch is on, the matching feature behaves as if the service were unavailable.', 'Pour les tests uniquement. Tant qu’un interrupteur est activé, la fonction concernée se comporte comme si le service était indisponible.')}</Notice>
        <div className="mt-4 flex flex-col gap-4">
          {services.map((s) => (
            <Switch key={s.key} checked={ops.simulateOutage[s.key]} onChange={(v) => setOutage(s.key, v)} label={t(`Simulate an outage: ${s.name}`, `Simuler une panne : ${s.name}`)} hint={s.effect} />
          ))}
        </div>
      </Section>
    </div>
  );
}
