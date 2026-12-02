'use client';
import { FlaskConical, Menu, Plus, Search, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { actionableTasks } from '@/lib/engine/briefing';
import { isOverdue } from '@/lib/engine/reminders';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SyncPill } from '../google/SyncPill';
import { FirstUseWizard } from '../onboarding/FirstUseWizard';
import { cx } from '../ui/ui';
import { GlobalSearch } from './GlobalSearch';
import { useInstallPrompt } from './Pwa';
import { activePage, activeSection, MOBILE_BAR, SECTIONS, type NavSection } from './nav';

type Badges = { inbox: number; tasks: number; overdue: number };

function useBadges(): Badges {
  const { db, index, today } = useWorkspace();
  const inbox = db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length;
  const actionable = actionableTasks(index, today);
  return { inbox, tasks: actionable.length, overdue: actionable.filter((tk) => isOverdue(tk, today)).length };
}

function useLocation() {
  const pathname = usePathname() ?? '/';
  const search = useSearchParams()?.toString() ?? '';
  return { pathname, search };
}

function Count({ n, tone }: { n: number; tone: 'alert' | 'quiet' | 'light' }) {
  if (!n) return null;
  return (
    <span className={cx('min-w-[20px] rounded-full px-1.5 text-center text-[11.5px] font-semibold font-tabular leading-5', tone === 'alert' ? 'bg-[#d9533f] text-white' : tone === 'light' ? 'bg-white/15 text-white' : 'bg-sunken text-ink-2')}>{n}</span>
  );
}

function SidebarLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useT();
  const { pathname, search } = useLocation();
  const badges = useBadges();
  const current = activeSection(pathname, search);
  return (
    <ul className="flex flex-col gap-1">
      {SECTIONS.map((s) => {
        const active = current?.key === s.key;
        const Icon = s.icon;
        const n = s.badge ? badges[s.badge] : 0;
        return (
          <li key={s.key}>
            <Link
              href={s.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cx('group flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-[14.5px] transition-colors', active ? 'bg-white/[0.08] font-medium text-white' : 'text-sidebar-ink/85 hover:bg-white/[0.05] hover:text-white')}
            >
              <Icon size={18} strokeWidth={1.8} className={active ? 'text-[#8fd3c2]' : 'text-sidebar-muted group-hover:text-sidebar-ink'} />
              <span className="flex-1">{t(s.en, s.fr)}</span>
              <Count n={n} tone={s.badge === 'overdue' ? 'alert' : 'light'} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#17695e" />
        <path d="M4.5 19.2h23l-3.1 5.3H7.6z" fill="#eaf4f1" />
        <rect x="8" y="14.6" width="4.2" height="4" rx=".5" fill="#8fd3c2" />
        <rect x="12.8" y="14.6" width="4.2" height="4" rx=".5" fill="#fff" />
        <rect x="17.6" y="14.6" width="4.2" height="4" rx=".5" fill="#d9b25c" />
        <rect x="12.8" y="10.4" width="4.2" height="3.6" rx=".5" fill="#8fd3c2" fillOpacity=".85" />
        <rect x="22.6" y="11" width="2.6" height="7.6" rx=".5" fill="#fff" fillOpacity=".9" />
      </svg>
      <div className="text-[16px] font-semibold tracking-[-0.01em] text-white">TradeDesk</div>
    </Link>
  );
}

function WorkspaceTag() {
  const { workspace } = useWorkspace();
  const { t } = useT();
  return (
    <Link href="/settings/?tab=workspace" className="mx-3 block rounded-[10px] px-3 py-2.5 text-[12.5px] text-sidebar-ink ring-1 ring-inset ring-white/10 hover:bg-white/[0.04]">
      {workspace === 'demo' ? (
        <>
          <div className="font-medium text-[#f0cf7a]">{t('Demonstration', 'Démonstration')}</div>
          <div className="text-sidebar-muted">{t('Fictional data only', 'Données fictives uniquement')}</div>
        </>
      ) : (
        <>
          <div className="font-medium text-white">{t('My workspace', 'Mon espace')}</div>
          <div className="text-sidebar-muted">{t('Saved in this browser', 'Enregistré dans ce navigateur')}</div>
        </>
      )}
    </Link>
  );
}

function Sidebar() {
  return (
    <aside className="no-print sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col gap-7 overflow-y-auto bg-sidebar pb-4 pt-5 lg:flex">
      <Brand />
      <nav className="flex-1 px-3" aria-label="Sections">
        <Suspense>
          <SidebarLinks />
        </Suspense>
      </nav>
      <WorkspaceTag />
    </aside>
  );
}

function InstallEntry() {
  const { t } = useT();
  const { installed, canPrompt, iosHint, install } = useInstallPrompt();
  if (installed || (!canPrompt && !iosHint)) return null;
  return (
    <div className="mx-3 rounded-[10px] bg-white/[0.06] px-3 py-3 text-[13px] text-sidebar-ink">
      <div className="font-medium text-white">{t('Install TradeDesk on this phone', 'Installer TradeDesk sur ce téléphone')}</div>
      {canPrompt ? (
        <button type="button" onClick={() => void install()} className="mt-2 inline-flex h-9 items-center rounded-full bg-[#8fd3c2] px-4 text-[13px] font-semibold text-sidebar">
          {t('Install', 'Installer')}
        </button>
      ) : (
        <div className="mt-1 text-sidebar-muted">{t('Tap Share, then “Add to Home Screen”.', 'Touchez Partager, puis « Sur l’écran d’accueil ».')}</div>
      )}
    </div>
  );
}

function MobileMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-full w-[272px] flex-col gap-6 overflow-y-auto bg-sidebar pb-6 pt-5">
        <div className="flex items-center justify-between pr-3">
          <Brand />
          <button type="button" aria-label="Fermer le menu" onClick={onClose} className="rounded-md p-1.5 text-sidebar-ink">
            <X size={20} />
          </button>
        </div>
        <nav className="px-3">
          <Suspense>
            <SidebarLinks onNavigate={onClose} />
          </Suspense>
        </nav>
        <InstallEntry />
        <WorkspaceTag />
      </div>
      <div className="flex-1 bg-ink/40" onClick={onClose} />
    </div>
  );
}

function MobileBar({ onMenu }: { onMenu: () => void }) {
  const { t } = useT();
  const { pathname, search } = useLocation();
  const badges = useBadges();
  const current = activeSection(pathname, search);
  const items = MOBILE_BAR.map((k) => SECTIONS.find((s) => s.key === k)!);
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Navigation">
      {items.map((s) => {
        const Icon = s.key === 'documents' ? Plus : s.icon;
        const active = current?.key === s.key;
        const n = s.badge ? badges[s.badge] : 0;
        return (
          <Link key={s.key} href={s.href} aria-current={active ? 'page' : undefined} className={cx('relative flex flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11.5px]', active ? 'text-accent' : 'text-muted')}>
            <Icon size={21} strokeWidth={active ? 2.1 : 1.8} />
            {s.key === 'documents' ? t('Add', 'Ajouter') : t(s.en, s.fr)}
            {n ? <span className={cx('absolute right-[18%] top-1 min-w-[18px] rounded-full px-1 text-center text-[10.5px] font-semibold leading-[18px] text-white', s.badge === 'overdue' ? 'bg-alert' : 'bg-accent')}>{n}</span> : null}
          </Link>
        );
      })}
      <button type="button" onClick={onMenu} className="flex flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11.5px] text-muted">
        <Menu size={21} strokeWidth={1.8} />
        {t('More', 'Plus')}
      </button>
    </nav>
  );
}

/** Tabs at the top of a section (e.g. Affaires · Contrats · Réservations…). Links, so URLs stay shareable. */
function SectionTabs() {
  const { t } = useT();
  const { pathname, search } = useLocation();
  const badges = useBadges();
  const section: NavSection | null = activeSection(pathname, search);
  if (!section || section.pages.length < 2) return null;
  const page = activePage(section, pathname, search);
  if (!page) return null; // record pages (a deal, a company) have their own header
  return (
    <div className="no-print scroll-thin -mx-1 mb-6 flex gap-1 overflow-x-auto px-1" role="navigation" aria-label={t(section.en, section.fr)}>
      {section.pages.map((p) => {
        const active = p.href === page.href;
        const n = p.badge ? badges[p.badge] : 0;
        return (
          <Link
            key={p.href}
            href={p.href}
            aria-current={active ? 'page' : undefined}
            className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13.5px] transition-colors', active ? 'bg-ink text-white' : 'text-ink-2 hover:bg-sunken')}
          >
            {t(p.en, p.fr)}
            {n ? <span className={cx('rounded-full px-1.5 text-[11px] font-semibold font-tabular', active ? 'bg-white/20 text-white' : 'bg-sunken text-ink-2')}>{n}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { t, lang, setLanguage } = useT();
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-3 bg-canvas/85 px-4 backdrop-blur lg:px-8">
      <button type="button" aria-label={t('Open the menu', 'Ouvrir le menu')} onClick={onMenu} className="-ml-1 rounded-md p-1.5 text-ink-2 hover:bg-sunken lg:hidden">
        <Menu size={20} />
      </button>
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-surface px-4 text-left text-[13.5px] text-faint shadow-[0_0_0_1px_rgba(19,38,42,0.07)] hover:shadow-[0_0_0_1px_rgba(19,38,42,0.16)] sm:max-w-md"
        aria-label={t('Search', 'Rechercher')}
      >
        <Search size={16} className="text-muted" />
        <span className="truncate">{t('Search a deal, a B/L, a container, a company…', 'Chercher une affaire, un B/L, un conteneur, une société…')}</span>
        <kbd className="ml-auto hidden rounded-md bg-sunken px-1.5 text-[11px] text-muted sm:inline">⌘K</kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <SyncPill />
        <div className="inline-flex rounded-full bg-sunken p-0.5 text-[12px]" role="group" aria-label="Langue / Language">
          {(['fr', 'en'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLanguage(l)} className={cx('rounded-full px-2.5 py-1 font-semibold uppercase', lang === l ? 'bg-surface text-ink shadow-sm' : 'text-muted')}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </header>
  );
}

function Banners() {
  const { workspace, meta, today, resetDemo, saveError } = useWorkspace();
  const { t } = useT();
  return (
    <>
      {saveError ? (
        <div className="no-print bg-alert px-4 py-2 text-center text-[13px] text-white lg:px-8">
          {t('This browser is not saving your changes (storage blocked or full). Download a backup in Settings.', "Ce navigateur n'enregistre pas vos modifications (stockage bloqué ou plein). Téléchargez une sauvegarde dans Paramètres.")}
        </div>
      ) : null}
      {workspace === 'demo' ? (
        <div className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-[#f4ead0] px-4 py-1.5 text-[12.5px] text-[#6b5214] lg:px-8">
          <FlaskConical size={14} />
          <span>{t('Demonstration: every company, vessel and amount is fictional.', 'Démonstration : sociétés, navires et montants sont fictifs.')}</span>
          {meta.createdOn !== today ? (
            <button type="button" onClick={resetDemo} className="font-semibold underline underline-offset-2">
              {t('Bring the demo dates to today', 'Mettre les dates de la démo à jour')}
            </button>
          ) : null}
          <Link href="/settings/?tab=workspace" className="font-semibold underline underline-offset-2">
            {t('Use my own workspace', 'Utiliser mon propre espace')}
          </Link>
        </div>
      ) : null}
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { ready } = useWorkspace();
  const [menu, setMenu] = useState(false);
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-[13px] text-muted" role="status">
        Loading TradeDesk…
      </div>
    );
  }
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <MobileMenu open={menu} onClose={() => setMenu(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Banners />
        <TopBar onMenu={() => setMenu(true)} />
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 pb-28 pt-4 lg:px-8 lg:pb-14">
          <Suspense>
            <SectionTabs />
          </Suspense>
          {children}
        </main>
      </div>
      <Suspense>
        <MobileBar onMenu={() => setMenu(true)} />
      </Suspense>
      <Suspense>
        <FirstUseWizard />
      </Suspense>
    </div>
  );
}
