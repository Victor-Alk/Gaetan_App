'use client';
/**
 * Settings: a list of groups on the left (a row of chips on phones), the chosen group on the right.
 * The group is part of the URL (?tab=…) so other screens can link straight to it.
 */
import { ArrowLeftRight, BellRing, FileText, HardDrive, Info, Mail, Plug, Sparkles, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { PageHeader, cx } from '@/components/ui/ui';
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

type Group = { key: SettingsTab; icon: LucideIcon; en: string; fr: string; aboutEn: string; aboutFr: string };

const GROUPS: Group[] = [
  { key: 'general', icon: SlidersHorizontal, en: 'General', fr: 'Général', aboutEn: 'Your language, your name and the company printed on contracts and reports.', aboutFr: 'Votre langue, votre nom et la société imprimée sur les contrats et rapports.' },
  { key: 'connections', icon: Plug, en: 'Connections', fr: 'Connexions', aboutEn: 'The services TradeDesk talks to, and whether each one is connected.', aboutFr: 'Les services avec lesquels TradeDesk échange, et si chacun est connecté.' },
  { key: 'ai', icon: Sparkles, en: 'AI and usage', fr: 'IA et consommation', aboutEn: 'Reading scanned documents with AI: your key, your consent, the monthly budget and what it has cost.', aboutFr: 'La lecture des documents scannés par l’IA : votre clé, votre accord, le budget du mois et ce qu’elle a coûté.' },
  { key: 'reminders', icon: BellRing, en: 'Reminders', fr: 'Rappels', aboutEn: 'When TradeDesk asks you to follow up, counted in working days.', aboutFr: 'Quand TradeDesk vous propose de relancer, compté en jours ouvrés.' },
  { key: 'fx', icon: ArrowLeftRight, en: 'Exchange rates', fr: 'Taux de change', aboutEn: 'The rates used when you ask for a total in one currency. Nothing is ever converted with a rate you did not record.', aboutFr: 'Les taux utilisés quand vous demandez un total dans une seule devise. Rien n’est converti sans un taux que vous avez saisi.' },
  { key: 'email', icon: Mail, en: 'E-mail', fr: 'E-mail', aboutEn: 'Which e-mails TradeDesk reads to find contracts, bookings and shipping documents.', aboutFr: 'Les e-mails que TradeDesk lit pour retrouver contrats, réservations et documents d’expédition.' },
  { key: 'templates', icon: FileText, en: 'Contract templates', fr: 'Modèles de contrat', aboutEn: 'Standard clauses you insert when preparing a contract.', aboutFr: 'Les clauses types à insérer quand vous préparez un contrat.' },
  { key: 'workspace', icon: HardDrive, en: 'Workspace and data', fr: 'Espace et données', aboutEn: 'Demo or your own data, backups, restores and starting again.', aboutFr: 'Démo ou vos propres données, sauvegardes, restauration et remise à zéro.' },
  { key: 'about', icon: Info, en: 'About', fr: 'À propos', aboutEn: 'Version, what is available now and where the documentation is.', aboutFr: 'Version, ce qui est disponible et où trouver la documentation.' },
];

export function SettingsScreen() {
  const { t } = useT();
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params?.get('tab') as SettingsTab | null;
  const tab: SettingsTab = raw && TABS.includes(raw) ? raw : 'general';
  const group = GROUPS.find((g) => g.key === tab)!;
  const href = (k: SettingsTab) => `${pathname}${k === 'general' ? '' : `?tab=${k}`}`;
  const chips = useRef<HTMLDivElement>(null);

  // On phones the chips scroll sideways: keep the chosen one in view.
  useEffect(() => {
    const el = chips.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const box = chips.current;
    if (el && box && box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - 16, behavior: 'auto' });
  }, [tab]);

  return (
    <>
      <PageHeader title={t('Settings', 'Paramètres')} subtitle={t('How TradeDesk works for you, and where your data lives.', 'Comment TradeDesk travaille pour vous, et où vivent vos données.')} />

      <div ref={chips} className="scroll-thin -mx-4 mb-8 flex gap-1.5 overflow-x-auto px-4 pb-1 lg:hidden" role="navigation" aria-label={t('Settings groups', 'Groupes de paramètres')}>
        {GROUPS.map((g) => (
          <Link key={g.key} href={href(g.key)} scroll={false} aria-current={g.key === tab ? 'page' : undefined} className={cx('inline-flex shrink-0 items-center rounded-full px-3.5 py-1.5 text-[13.5px] transition-colors', g.key === tab ? 'bg-ink text-white' : 'text-ink-2 hover:bg-sunken')}>
            {t(g.en, g.fr)}
          </Link>
        ))}
      </div>

      <div className="lg:grid lg:grid-cols-[216px_minmax(0,1fr)] lg:gap-12">
        <nav className="hidden lg:block" aria-label={t('Settings groups', 'Groupes de paramètres')}>
          <ul className="sticky top-24 flex flex-col gap-0.5">
            {GROUPS.map((g) => {
              const active = g.key === tab;
              const Icon = g.icon;
              return (
                <li key={g.key}>
                  <Link
                    href={href(g.key)}
                    scroll={false}
                    aria-current={active ? 'page' : undefined}
                    className={cx('flex items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-[14px] transition-colors', active ? 'bg-surface font-medium text-ink shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]' : 'text-ink-2 hover:bg-sunken')}
                  >
                    <Icon size={16} strokeWidth={1.8} className={active ? 'text-accent' : 'text-muted'} />
                    {t(g.en, g.fr)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 max-w-[52rem]">
          <header className="mb-8">
            <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-ink">{t(group.en, group.fr)}</h2>
            <p className="mt-1 max-w-[68ch] text-[14px] text-muted">{t(group.aboutEn, group.aboutFr)}</p>
          </header>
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
      </div>
    </>
  );
}
