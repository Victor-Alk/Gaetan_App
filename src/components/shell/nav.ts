import { BarChart3, Briefcase, FileStack, Settings, Ship, Sun, Users, type LucideIcon } from 'lucide-react';

/** A page inside a section, shown as a tab at the top of the section. */
export type NavPage = { href: string; en: string; fr: string; badge?: 'inbox' | 'tasks' | 'overdue' };

/** One of the seven sections of the sidebar. */
export type NavSection = {
  key: string;
  href: string;
  en: string;
  fr: string;
  icon: LucideIcon;
  badge?: 'inbox' | 'tasks' | 'overdue';
  pages: NavPage[];
  /** Other paths that belong to this section without being a tab (e.g. a record page). */
  also?: string[];
};

/** Seven sections; the old screens live on as tabs inside them, at the same URLs. */
export const SECTIONS: NavSection[] = [
  {
    key: 'today',
    href: '/',
    en: 'Today',
    fr: "Aujourd'hui",
    icon: Sun,
    badge: 'overdue',
    pages: [
      { href: '/', en: 'Today', fr: "Aujourd'hui" },
      { href: '/tasks/', en: 'Follow-ups', fr: 'Relances', badge: 'tasks' },
      { href: '/calendar/', en: 'Calendar', fr: 'Calendrier' },
      { href: '/briefing/', en: 'Briefing', fr: 'Briefing' },
    ],
  },
  {
    key: 'deals',
    href: '/deals/',
    en: 'Deals',
    fr: 'Affaires',
    icon: Briefcase,
    pages: [
      { href: '/deals/', en: 'Deals', fr: 'Affaires' },
      { href: '/contracts/', en: 'Contracts', fr: 'Contrats' },
      { href: '/bookings/', en: 'Bookings', fr: 'Réservations' },
      { href: '/shipments/', en: 'Shipments', fr: 'Expéditions' },
      { href: '/payments/', en: 'Payments', fr: 'Paiements' },
    ],
    also: ['/deal/', '/import/'],
  },
  {
    key: 'documents',
    href: '/inbox/',
    en: 'Documents',
    fr: 'Documents',
    icon: FileStack,
    badge: 'inbox',
    pages: [
      { href: '/inbox/', en: 'Inbox', fr: 'À traiter', badge: 'inbox' },
      { href: '/documents/', en: 'Shipping documents', fr: "Documents d'expédition" },
    ],
    also: ['/review/'],
  },
  {
    key: 'vessels',
    href: '/tracking/',
    en: 'Vessels',
    fr: 'Navires',
    icon: Ship,
    pages: [{ href: '/tracking/', en: 'Vessels', fr: 'Navires' }],
  },
  {
    key: 'partners',
    href: '/companies/?role=customer',
    en: 'Partners',
    fr: 'Partenaires',
    icon: Users,
    pages: [
      { href: '/companies/?role=customer', en: 'Customers', fr: 'Clients' },
      { href: '/companies/?role=supplier', en: 'Suppliers', fr: 'Fournisseurs' },
      { href: '/companies/?role=freight_forwarder', en: 'Forwarders', fr: 'Transitaires' },
      { href: '/companies/', en: 'All', fr: 'Tous' },
    ],
    also: ['/company/'],
  },
  {
    key: 'reports',
    href: '/reports/',
    en: 'Reports',
    fr: 'Rapports',
    icon: BarChart3,
    pages: [{ href: '/reports/', en: 'Reports', fr: 'Rapports' }],
  },
  {
    key: 'settings',
    href: '/settings/',
    en: 'Settings',
    fr: 'Paramètres',
    icon: Settings,
    pages: [{ href: '/settings/', en: 'Settings', fr: 'Paramètres' }],
  },
];

const norm = (p: string) => (p.endsWith('/') ? p : `${p}/`);

/** The page (tab) whose href matches the current path and query best. */
export function activePage(section: NavSection, pathname: string, search: string): NavPage | null {
  const path = norm(pathname);
  let best: NavPage | null = null;
  for (const p of section.pages) {
    const [pp, q] = p.href.split('?');
    if (norm(pp) !== path) continue;
    if (q) {
      if (search.includes(q)) return p;
    } else if (!best) best = p;
  }
  return best;
}

export function activeSection(pathname: string, search: string): NavSection | null {
  const path = norm(pathname);
  for (const s of SECTIONS) {
    if (activePage(s, path, search)) return s;
    if (s.also?.some((a) => path.startsWith(norm(a)))) return s;
  }
  return null;
}

/** Mobile bottom bar: today, deals, add a document, vessels, and the full menu. */
export const MOBILE_BAR = ['today', 'deals', 'documents', 'vessels'] as const;
