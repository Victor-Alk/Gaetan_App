'use client';
import { FlaskConical, Menu, Search, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { actionableTasks } from '@/lib/engine/briefing';
import { isOverdue } from '@/lib/engine/reminders';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { cx } from '../ui/ui';
import { GlobalSearch } from './GlobalSearch';
import { MOBILE_NAV, NAV, type NavItem } from './nav';

function useBadges() {
  const { db, index, today } = useWorkspace();
  const inbox = db.extractionReviews.filter((r) => r.review_status === 'pending' && !r.archived).length;
  const actionable = actionableTasks(index, today);
  const tasks = actionable.length;
  const overdue = actionable.filter((tk) => isOverdue(tk, today)).length;
  return { inbox, tasks, overdue };
}

function isActive(item: NavItem, pathname: string, search: string): boolean {
  const [path, query] = item.href.split('?');
  const norm = (p: string) => (p.endsWith('/') ? p : `${p}/`);
  if (path === '/') return pathname === '/' || pathname === '';
  if (!norm(pathname).startsWith(norm(path))) return false;
  if (query) return search.includes(query);
  return true;
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useT();
  const pathname = usePathname() ?? '/';
  const search = useSearchParams()?.toString() ?? '';
  const badges = useBadges();
  return (
    <nav className="flex flex-col gap-4">
      {NAV.map((section, si) => (
        <div key={si}>
          {section.en ? <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted/80">{t(section.en, section.fr)}</div> : null}
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = isActive(item, pathname, search);
              const Icon = item.icon;
              const count = item.badge === 'inbox' ? badges.inbox : item.badge === 'tasks' ? badges.tasks : 0;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex items-center gap-2.5 rounded-lg px-3 py-[7px] text-[13.5px] transition-colors',
                      active ? 'bg-sidebar-2 font-medium text-white' : 'text-sidebar-ink hover:bg-sidebar-2/60 hover:text-white',
                    )}
                  >
                    <Icon size={16} className={active ? 'text-[#8fd3b4]' : 'text-sidebar-muted'} />
                    <span className="flex-1 truncate">{t(item.en, item.fr)}</span>
                    {count ? (
                      <span className={cx('rounded-full px-1.5 text-[11px] font-semibold font-tabular', item.badge === 'tasks' && badges.overdue ? 'bg-[#e4574a] text-white' : 'bg-[#2c5546] text-[#cfe6db]')}>{count}</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#1f6b4f" />
        <path d="M7 21c3 2.5 15 2.5 18 0l-2 4H9z" fill="#cfe6db" />
        <path d="M10 18h12l-1.5 2.2h-9z" fill="#8fd3b4" />
        <path d="M15 7v10h1.6V7zM16.6 8.5l5 5.5h-5z" fill="#fff" />
      </svg>
      <div className="leading-tight">
        <div className="text-[15px] font-semibold tracking-tight text-white">TradeDesk</div>
        <div className="text-[11px] text-sidebar-muted">Commodity operations</div>
      </div>
    </Link>
  );
}

function Sidebar() {
  const { workspace } = useWorkspace();
  const { t } = useT();
  return (
    <aside className="no-print sticky top-0 hidden h-screen w-[236px] shrink-0 flex-col gap-5 overflow-y-auto bg-sidebar py-4 lg:flex">
      <Brand />
      <div className="flex-1 px-2">
        <Suspense>
          <NavLinks />
        </Suspense>
      </div>
      <div className="mx-3 rounded-lg bg-sidebar-2 px-3 py-2 text-[11.5px] text-sidebar-ink">
        {workspace === 'demo' ? (
          <>
            <div className="font-semibold text-[#f3c969]">{t('Demonstration workspace', 'Espace de démonstration')}</div>
            <div className="text-sidebar-muted">{t('Fictional data only.', 'Données fictives uniquement.')}</div>
          </>
        ) : (
          <>
            <div className="font-semibold text-white">{t('Your workspace', 'Votre espace')}</div>
            <div className="text-sidebar-muted">{t('Saved in this browser', 'Enregistré dans ce navigateur')}</div>
          </>
        )}
      </div>
    </aside>
  );
}

function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex h-full w-[260px] flex-col gap-5 overflow-y-auto bg-sidebar py-4">
        <div className="flex items-center justify-between pr-3">
          <Brand />
          <button type="button" aria-label="Close menu" onClick={onClose} className="rounded p-1 text-sidebar-ink">
            <X size={20} />
          </button>
        </div>
        <div className="px-2">
          <Suspense>
            <NavLinks onNavigate={onClose} />
          </Suspense>
        </div>
      </div>
      <div className="flex-1 bg-ink/40" onClick={onClose} />
    </div>
  );
}

function MobileBar() {
  const { t } = useT();
  const pathname = usePathname() ?? '/';
  const badges = useBadges();
  return (
    <nav className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      {MOBILE_NAV.map((item) => {
        const active = isActive(item, pathname, '');
        const Icon = item.icon;
        const count = item.badge === 'inbox' ? badges.inbox : item.badge === 'tasks' ? badges.tasks : 0;
        return (
          <Link key={item.href} href={item.href} className={cx('relative flex flex-col items-center gap-0.5 py-2 text-[11px]', active ? 'text-accent' : 'text-muted')}>
            <Icon size={20} />
            {t(item.en, item.fr)}
            {count ? <span className="absolute right-[22%] top-1 rounded-full bg-alert px-1 text-[10px] font-semibold text-white">{count}</span> : null}
          </Link>
        );
      })}
    </nav>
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
    <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-canvas/90 px-4 backdrop-blur lg:px-6">
      <button type="button" aria-label="Open menu" onClick={onMenu} className="rounded-md p-1.5 text-ink-2 hover:bg-sunken lg:hidden">
        <Menu size={20} />
      </button>
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-left text-[13px] text-faint hover:border-line-strong sm:max-w-md"
        aria-label={t('Search', 'Rechercher')}
      >
        <Search size={15} />
        <span className="truncate">{t('Search deals, contracts, B/L, containers, companies…', 'Rechercher affaires, contrats, B/L, conteneurs, sociétés…')}</span>
        <kbd className="ml-auto hidden rounded border border-line px-1.5 text-[11px] text-muted sm:inline">⌘K</kbd>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <div className="inline-flex rounded-lg bg-sunken p-0.5 text-[12px] ring-1 ring-inset ring-line" role="group" aria-label="Language">
          {(['fr', 'en'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLanguage(l)} className={cx('rounded-md px-2 py-1 font-semibold uppercase', lang === l ? 'bg-surface text-ink shadow-sm' : 'text-muted')}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </header>
  );
}

function DemoBanner() {
  const { workspace, meta, today, resetDemo, saveError } = useWorkspace();
  const { t } = useT();
  return (
    <>
      {saveError ? (
        <div className="border-b border-alert/20 bg-alert-soft px-4 py-1.5 text-center text-[12.5px] text-alert lg:px-6">
          {t('This browser is not saving changes (storage blocked or full). Export a backup in Settings.', "Ce navigateur n'enregistre pas les modifications (stockage bloqué ou plein). Exportez une sauvegarde dans Paramètres.")}
        </div>
      ) : null}
      {workspace === 'demo' ? (
        <div className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-[#ecd9a8] bg-[#fdf6e3] px-4 py-1.5 text-[12.5px] text-[#7a5a12] lg:px-6">
          <FlaskConical size={14} />
          <span>{t('Demonstration mode: every company, vessel and figure is fictional.', 'Mode démonstration : toutes les sociétés, navires et montants sont fictifs.')}</span>
          {meta.createdOn !== today ? (
            <button type="button" onClick={resetDemo} className="font-semibold underline underline-offset-2">
              {t('Refresh demo dates to today', 'Actualiser les dates de la démo')}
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
      <MobileDrawer open={menu} onClose={() => setMenu(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <TopBar onMenu={() => setMenu(true)} />
        <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 pb-24 pt-5 lg:px-6 lg:pb-10">{children}</main>
      </div>
      <MobileBar />
    </div>
  );
}
