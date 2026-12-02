'use client';
import { ChevronDown, FlaskConical, Menu, Moon, MoreHorizontal, Plus, Search, SunMedium, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { actionableTasks } from '@/lib/engine/briefing';
import { cachedOverview } from '@/lib/engine/missing';
import { expiringQuotes } from '@/lib/engine/quotes';
import { useT } from '@/lib/i18n';
import { useDailyFx } from '@/lib/market/useDailyFx';
import { useTheme } from '@/lib/theme';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SyncPill } from '../google/SyncPill';
import { FirstUseWizard } from '../onboarding/FirstUseWizard';
import { cx } from '../ui/ui';
import { GlobalSearch } from './GlobalSearch';
import { useInstallPrompt } from './Pwa';
import { activePage, activeSection, MOBILE_BAR, SECTIONS, type BadgeKey, type NavSection } from './nav';

type Badges = Record<BadgeKey, number>;

const isExpenseTask = (rule: string | null) => rule === 'expense_reimbursement' || rule === 'expenses_to_claim';

function useBadges(): Badges {
  const { db, index, settings, today } = useWorkspace();
  return {
    missing: cachedOverview(index, today, settings).lines.length,
    inbox: db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length,
    expenses: actionableTasks(index, today).filter((tk) => isExpenseTask(tk.rule_id)).length,
    quotes: expiringQuotes(db.quotes, today).length,
  };
}

function useLocation() {
  const pathname = usePathname() ?? '/';
  const search = useSearchParams()?.toString() ?? '';
  return { pathname, search };
}

function Count({ n, tone }: { n: number; tone: 'alert' | 'quiet' | 'light' }) {
  if (!n) return null;
  return (
    <span className={cx('min-w-[20px] rounded-full px-1.5 text-center text-[12.5px] font-semibold font-tabular leading-5', tone === 'alert' ? 'bg-alert text-on-solid' : tone === 'light' ? 'bg-sidebar-2 text-sidebar-ink ring-1 ring-inset ring-line' : 'bg-sunken text-ink-2')}>{n}</span>
  );
}

function SectionLink({ section: s, active, count, onNavigate }: { section: NavSection; active: boolean; count: number; onNavigate?: () => void }) {
  const { t } = useT();
  const Icon = s.icon;
  return (
    <Link
      href={s.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'group relative flex items-center gap-3 rounded-[12px] px-3 py-2 text-[15px] transition-colors',
        active ? 'bg-sidebar-2 text-sidebar-ink ring-1 ring-inset ring-line' : 'text-sidebar-muted hover:bg-sidebar-2/60 hover:text-sidebar-ink',
      )}
    >
      {active ? <span aria-hidden className="bg-lagoon absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full" /> : null}
      <Icon size={18} strokeWidth={1.7} className={active ? 'text-accent' : 'text-sidebar-muted group-hover:text-sidebar-ink'} />
      <span className="flex-1">{t(s.en, s.fr)}</span>
      <Count n={count} tone={s.badge === 'missing' ? 'alert' : 'light'} />
    </Link>
  );
}

/** Five everyday places, "Plus" (closed until opened, or when he is on one of its screens), settings. */
function SidebarLinks({ onNavigate, expanded = false }: { onNavigate?: () => void; expanded?: boolean }) {
  const { t } = useT();
  const { pathname, search } = useLocation();
  const badges = useBadges();
  const current = activeSection(pathname, search);
  const [open, setOpen] = useState(false);
  const inside = current?.group === 'more';
  const shown = open || inside || expanded;
  const link = (s: NavSection) => (
    <li key={s.key}>
      <SectionLink section={s} active={current?.key === s.key} count={s.badge ? badges[s.badge] : 0} onNavigate={onNavigate} />
    </li>
  );
  const more = SECTIONS.filter((s) => s.group === 'more');
  return (
    <ul className="flex flex-col gap-0.5">
      {SECTIONS.filter((s) => s.group === 'main').map(link)}
      <li className="mt-4 border-t border-line pt-4">
        {expanded ? null : (
          <button
            type="button"
            aria-expanded={shown}
            disabled={inside}
            onClick={() => setOpen((o) => !o)}
            className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2 text-left text-[15px] text-sidebar-muted transition-colors enabled:hover:bg-sidebar-2/60 enabled:hover:text-sidebar-ink"
          >
            <MoreHorizontal size={18} strokeWidth={1.7} />
            <span className="flex-1">{t('More', 'Plus')}</span>
            {shown ? null : <Count n={badges.expenses} tone="light" />}
            <ChevronDown size={15} className={cx('transition-transform', shown && 'rotate-180')} />
          </button>
        )}
        {shown ? <ul className="mt-0.5 flex flex-col gap-0.5">{more.map(link)}</ul> : null}
      </li>
      {SECTIONS.filter((s) => s.group === 'admin').map(link)}
    </ul>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3">
      <BrandMark size={30} />
      <div className="text-[17px] font-medium tracking-[-0.02em] text-sidebar-ink">TradeDesk</div>
    </Link>
  );
}

/** Container ship on the lagoon gradient (the app icon, drawn small). */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id="td-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5ee6d0" />
          <stop offset="1" stopColor="#93b4ff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#td-mark)" />
      <path d="M4.5 19.4h23l-3.1 5.3H7.6z" fill="#04141a" />
      <rect x="8" y="14.8" width="4.2" height="4" rx=".6" fill="#04141a" fillOpacity=".75" />
      <rect x="12.8" y="14.8" width="4.2" height="4" rx=".6" fill="#04141a" fillOpacity=".55" />
      <rect x="17.6" y="14.8" width="4.2" height="4" rx=".6" fill="#04141a" fillOpacity=".75" />
      <rect x="12.8" y="10.6" width="4.2" height="3.6" rx=".6" fill="#04141a" fillOpacity=".4" />
      <rect x="22.6" y="11.2" width="2.6" height="7.6" rx=".6" fill="#04141a" fillOpacity=".85" />
    </svg>
  );
}

function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const { t } = useT();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={next === 'light' ? t('Switch to the light theme', 'Passer au thème clair') : t('Switch to the dark theme', 'Passer au thème sombre')}
      title={next === 'light' ? t('Light theme', 'Thème clair') : t('Dark theme', 'Thème sombre')}
      className={cx('inline-flex size-9 items-center justify-center rounded-full text-muted ring-1 ring-inset ring-line hover:bg-raised hover:text-ink', className)}
    >
      {theme === 'dark' ? <SunMedium size={16} /> : <Moon size={16} />}
    </button>
  );
}

function WorkspaceTag() {
  const { workspace } = useWorkspace();
  const { t } = useT();
  return (
    <Link href="/settings/?tab=workspace" className="mx-3 block rounded-[14px] px-3 py-2.5 text-[13.5px] text-sidebar-ink ring-1 ring-inset ring-line hover:bg-sidebar-2">
      {workspace === 'demo' ? (
        <>
          <div className="font-medium text-wait">{t('Demonstration', 'Démonstration')}</div>
          <div className="text-sidebar-muted">{t('Fictional data only', 'Données fictives uniquement')}</div>
        </>
      ) : (
        <>
          <div className="font-medium text-sidebar-ink">{t('My workspace', 'Mon espace')}</div>
          <div className="text-sidebar-muted">{t('Saved in this browser', 'Enregistré dans ce navigateur')}</div>
        </>
      )}
    </Link>
  );
}

function Sidebar() {
  return (
    <aside className="no-print sticky top-0 hidden h-screen w-[244px] shrink-0 flex-col gap-7 overflow-y-auto border-r border-line bg-sidebar pb-4 pt-5 lg:flex">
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
    <div className="mx-3 rounded-[14px] bg-sidebar-2 px-3 py-3 text-[14px] text-sidebar-ink ring-1 ring-inset ring-line">
      <div className="font-medium">{t('Install TradeDesk on this phone', 'Installer TradeDesk sur ce téléphone')}</div>
      {canPrompt ? (
        <button type="button" onClick={() => void install()} className="bg-lagoon mt-2 inline-flex h-9 items-center rounded-full px-4 text-[14px] font-semibold text-on-solid">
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
      <div className="flex h-full w-[280px] flex-col gap-6 overflow-y-auto border-r border-line bg-sidebar pb-6 pt-5">
        <div className="flex items-center justify-between pr-3">
          <Brand />
          <button type="button" aria-label="Fermer le menu" onClick={onClose} className="rounded-md p-1.5 text-sidebar-ink">
            <X size={20} />
          </button>
        </div>
        <nav className="px-3">
          <Suspense>
            <SidebarLinks onNavigate={onClose} expanded />
          </Suspense>
        </nav>
        <InstallEntry />
        <WorkspaceTag />
      </div>
      <div className="flex-1 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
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
    <nav className="glass no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-[1.35fr_1fr_1fr_1fr_0.9fr] border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Navigation">
      {items.map((s) => {
        const Icon = s.key === 'documents' ? Plus : s.icon;
        const active = current?.key === s.key;
        const n = s.badge === 'missing' ? badges.missing : 0; // one number only, the red one
        return (
          <Link key={s.key} href={s.href} aria-current={active ? 'page' : undefined} className={cx('relative flex flex-col items-center gap-0.5 whitespace-nowrap pb-1.5 pt-2 text-[12.5px]', active ? 'text-accent' : 'text-muted')}>
            <Icon size={21} strokeWidth={active ? 2.1 : 1.8} />
            {s.key === 'documents' ? t('Add', 'Ajouter') : t(s.en, s.fr)}
            {n ? <span className="absolute right-[18%] top-1 min-w-[18px] rounded-full bg-alert px-1 text-center text-[12px] font-semibold leading-[18px] text-on-solid">{n}</span> : null}
          </Link>
        );
      })}
      <button type="button" onClick={onMenu} className="flex flex-col items-center gap-0.5 pb-1.5 pt-2 text-[12.5px] text-muted">
        <Menu size={21} strokeWidth={1.8} />
        {t('More', 'Plus')}
      </button>
    </nav>
  );
}

/** Tabs at the top of a section (e.g. Contrats, Documents d'expédition, Calendrier). Links, so URLs stay shareable. */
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
            className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[14.5px] transition-colors', active ? 'bg-raised text-ink ring-1 ring-inset ring-line-strong' : 'text-muted hover:bg-raised/60 hover:text-ink-2')}
          >
            {t(p.en, p.fr)}
            {n ? <span className={cx('rounded-full px-1.5 text-[12px] font-semibold font-tabular', p.badge === 'quotes' ? 'bg-wait-soft text-wait' : 'bg-accent-soft text-accent')}>{n}</span> : null}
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
    <header className="glass no-print sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line/60 px-4 lg:px-8">
      <button type="button" aria-label={t('Open the menu', 'Ouvrir le menu')} onClick={onMenu} className="-ml-1 rounded-md p-1.5 text-ink-2 hover:bg-raised lg:hidden">
        <Menu size={20} />
      </button>
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-surface/70 px-4 text-left text-[14.5px] text-faint ring-1 ring-inset ring-line hover:ring-line-strong sm:max-w-md"
        aria-label={t('Search', 'Rechercher')}
      >
        <Search size={16} className="shrink-0 text-muted" />
        <span className="truncate">{t('Search a deal, a B/L, a container, a company…', 'Chercher un contrat, un B/L, un conteneur, une société…')}</span>
        <kbd className="ml-auto hidden rounded-md bg-sunken px-1.5 text-[12px] text-muted sm:inline">⌘K</kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <SyncPill />
        <ThemeToggle />
        <div className="inline-flex rounded-full bg-sunken p-0.5 text-[13px] ring-1 ring-inset ring-line" role="group" aria-label="Langue / Language">
          {(['fr', 'en'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLanguage(l)} className={cx('rounded-full px-2.5 py-1 font-semibold uppercase', lang === l ? 'bg-raised text-ink shadow-sm' : 'text-muted')}>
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
        <div className="no-print bg-alert px-4 py-2 text-center text-[14px] text-on-solid lg:px-8">
          {t('This browser is not saving your changes (storage blocked or full). Download a backup in Settings.', "Ce navigateur n'enregistre pas vos modifications (stockage bloqué ou plein). Téléchargez une sauvegarde dans Paramètres.")}
        </div>
      ) : null}
      {workspace === 'demo' ? (
        <div className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-wait/20 bg-wait-soft px-4 py-1.5 text-[13.5px] text-wait lg:px-8">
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
  useDailyFx();
  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-[14px] text-muted" role="status">
        Loading TradeDesk…
      </div>
    );
  }
  return (
    <div className="canvas-glow flex min-h-screen">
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
