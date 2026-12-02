import { Briefcase, CandlestickChart, FileStack, Landmark, Receipt, Settings, Ship, Sun, Users, Warehouse, type LucideIcon } from 'lucide-react';

export type BadgeKey = 'inbox' | 'tasks' | 'overdue' | 'expenses' | 'quotes';

/** A page inside a section, shown as a tab at the top of the section. */
export type NavPage = { href: string; en: string; fr: string; badge?: BadgeKey };

/** One section of the sidebar. */
export type NavSection = {
  key: string;
  href: string;
  en: string;
  fr: string;
  icon: LucideIcon;
  badge?: BadgeKey;
  pages: NavPage[];
  /** Other paths that belong to this section without being a tab (e.g. a record page). */
  also?: string[];
  /** Drawn after a small gap in the sidebar (money and admin sections). */
  group?: 'work' | 'money' | 'admin';
};

/** Sections of the sidebar; older screens live on as tabs inside them, at the same URLs. */
export const SECTIONS: NavSection[] = [
  {
    key: 'today',
    href: '/',
    en: 'Today',
    fr: "Aujourd'hui",
    icon: Sun,
    badge: 'overdue',
    group: 'work',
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
    group: 'work',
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
    key: 'market',
    href: '/quotes/',
    en: 'Market',
    fr: 'Marché',
    icon: CandlestickChart,
    badge: 'quotes',
    group: 'work',
    pages: [
      { href: '/quotes/', en: 'Quotes', fr: 'Cotations', badge: 'quotes' },
      { href: '/quotes/?side=freight', en: 'Freight', fr: 'Fret' },
      { href: '/market/', en: 'Reference prices', fr: 'Prix de référence' },
      { href: '/positions/', en: 'Positions', fr: 'Positions' },
    ],
  },
  {
    key: 'vessels',
    href: '/tracking/',
    en: 'Vessels',
    fr: 'Navires',
    icon: Ship,
    group: 'work',
    pages: [{ href: '/tracking/', en: 'Vessels', fr: 'Navires' }],
  },
  {
    key: 'stock',
    href: '/stock/',
    en: 'Stock',
    fr: 'Stock',
    icon: Warehouse,
    group: 'work',
    pages: [{ href: '/stock/', en: 'Stock', fr: 'Stock' }],
  },
  {
    key: 'documents',
    href: '/inbox/',
    en: 'Documents',
    fr: 'Documents',
    icon: FileStack,
    badge: 'inbox',
    group: 'work',
    pages: [
      { href: '/inbox/', en: 'Inbox', fr: 'À traiter', badge: 'inbox' },
      { href: '/documents/', en: 'Shipping documents', fr: "Documents d'expédition" },
    ],
    also: ['/review/'],
  },
  {
    key: 'partners',
    href: '/companies/?role=customer',
    en: 'Partners',
    fr: 'Partenaires',
    icon: Users,
    group: 'work',
    pages: [
      { href: '/companies/?role=customer', en: 'Customers', fr: 'Clients' },
      { href: '/companies/?role=supplier', en: 'Suppliers', fr: 'Fournisseurs' },
      { href: '/companies/?role=freight_forwarder', en: 'Forwarders', fr: 'Transitaires' },
      { href: '/companies/', en: 'All', fr: 'Tous' },
    ],
    also: ['/company/'],
  },
  {
    key: 'finance',
    href: '/finance/',
    en: 'Finance',
    fr: 'Finance',
    icon: Landmark,
    group: 'money',
    pages: [
      { href: '/finance/', en: 'Cash forecast', fr: 'Trésorerie' },
      { href: '/finance/?tab=lines', en: 'Bank lines', fr: 'Lignes bancaires' },
      { href: '/reports/', en: 'Reports', fr: 'Rapports' },
    ],
  },
  {
    key: 'expenses',
    href: '/expenses/',
    en: 'Expenses',
    fr: 'Frais',
    icon: Receipt,
    badge: 'expenses',
    group: 'money',
    pages: [
      { href: '/expenses/', en: 'Expenses', fr: 'Dépenses' },
      { href: '/expenses/?tab=claims', en: 'Reimbursement requests', fr: 'Demandes de remboursement' },
    ],
  },
  {
    key: 'settings',
    href: '/settings/',
    en: 'Settings',
    fr: 'Paramètres',
    icon: Settings,
    group: 'admin',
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
