'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { PageHeader, Tabs } from '@/components/ui/ui';
import { useT } from '@/lib/i18n';
import { AboutSettings } from './AboutSettings';
import { AiSettings } from './AiSettings';
import { ConnectionsSettings } from './ConnectionsSettings';
import { EmailSettings } from './EmailSettings';
import { FxRatesSettings } from './FxRatesSettings';
import { GeneralSettings } from './GeneralSettings';
import { RemindersSettings } from './RemindersSettings';
import { TemplatesSettings } from './TemplatesSettings';
import { WorkspaceSettings } from './WorkspaceSettings';

/** Tab keys are part of the URL (?tab=…); other screens link to them, e.g. routes.settings('reminders'). */
export type SettingsTab = 'general' | 'connections' | 'ai' | 'reminders' | 'fx' | 'email' | 'templates' | 'workspace' | 'about';
const TABS: SettingsTab[] = ['general', 'connections', 'ai', 'reminders', 'fx', 'email', 'templates', 'workspace', 'about'];

export function SettingsScreen() {
  const { t } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params?.get('tab') as SettingsTab | null;
  const tab: SettingsTab = raw && TABS.includes(raw) ? raw : 'general';
  const setTab = (k: SettingsTab) => router.replace(`${pathname}${k === 'general' ? '' : `?tab=${k}`}`, { scroll: false });
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={t('Settings', 'Paramètres')} subtitle={t('Preferences, connections, reminders and your data.', 'Préférences, connexions, rappels et vos données.')} />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'general', label: t('General', 'Général') },
          { key: 'connections', label: t('Connections', 'Connexions') },
          { key: 'ai', label: t('AI & usage', 'IA et consommation') },
          { key: 'reminders', label: t('Reminders', 'Rappels') },
          { key: 'fx', label: t('Exchange rates', 'Taux de change') },
          { key: 'email', label: t('E-mail', 'E-mail') },
          { key: 'templates', label: t('Contract templates', 'Modèles de contrat') },
          { key: 'workspace', label: t('Workspace & data', 'Espace et données') },
          { key: 'about', label: t('About', 'À propos') },
        ]}
      />
      {tab === 'general' ? <GeneralSettings /> : null}
      {tab === 'connections' ? <ConnectionsSettings /> : null}
      {tab === 'ai' ? <AiSettings /> : null}
      {tab === 'reminders' ? <RemindersSettings /> : null}
      {tab === 'fx' ? <FxRatesSettings /> : null}
      {tab === 'email' ? <EmailSettings /> : null}
      {tab === 'templates' ? <TemplatesSettings /> : null}
      {tab === 'workspace' ? <WorkspaceSettings /> : null}
      {tab === 'about' ? <AboutSettings /> : null}
    </div>
  );
}
