/**
 * The menu. Five everyday places, then "Plus" (closed until he opens it) and the settings. Screens
 * that are not in the menu keep their address and are found with the search (⌘K): nothing was
 * removed, it is only out of the way (Gaetan, 2 December 2026: "trop d'infos tue l'info").
 */
import { Bell, CandlestickChart, CircleAlert, FileStack, FileText, Landmark, Receipt, Settings, Ship, Users, Warehouse, type LucideIcon } from 'lucide-react';

/** `missing` is the only red number of the app: the lines of the opening screen. */
export type BadgeKey = 'missing' | 'inbox' | 'expenses' | 'quotes';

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
  /** Other paths that belong to this section without being a tab (a record page, a hidden list). */
  also?: string[];
  /** main: always shown; more: under "Plus"; admin: at the bottom. */
  group: 'main' | 'more' | 'admin';
};

export const SECTIONS: NavSection[] = [
  {
    key: 'missing',
    href: '/',
    en: "What's missing",
    fr: 'Ce qui manque',
    icon: CircleAlert,
    badge: 'missing',
    group: 'main',
    pages: [{ href: '/', en: "What's missing", fr: 'Ce qui manque' }],
  },
  {
    key: 'contracts',
    href: '/deals/',
    en: 'Contracts',
    fr: 'Contrats',
    icon: FileText,
    group: 'main',
    pages: [
      { href: '/deals/', en: 'Contracts', fr: 'Contrats' },
      { href: '/documents/', en: 'Shipping documents', fr: "Documents d'expédition" },
      { href: '/calendar/', en: 'Calendar', fr: 'Calendrier' },
    ],
    also: ['/deal/', '/import/', '/contracts/', '/bookings/', '/shipments/'],
  },
  {
    key: 'documents',
    href: '/inbox/',
    en: 'Received documents',
    fr: 'Documents reçus',
    icon: FileStack,
    badge: 'inbox',
    group: 'main',
    pages: [{ href: '/inbox/', en: 'Received documents', fr: 'Documents reçus', badge: 'inbox' }],
    also: ['/review/'],
  },
  {
    key: 'vessels',
    href: '/tracking/',
    en: 'Vessels',
    fr: 'Navires',
    icon: Ship,
    group: 'main',
    pages: [{ href: '/tracking/', en: 'Vessels', fr: 'Navires' }],
  },
  {
    key: 'partners',
    href: '/companies/?role=customer',
    en: 'Partners',
    fr: 'Partenaires',
    icon: Users,
    group: 'main',
    pages: [
      { href: '/companies/?role=customer', en: 'Customers', fr: 'Clients' },
      { href: '/companies/?role=supplier', en: 'Suppliers', fr: 'Fournisseurs' },
      { href: '/companies/?role=freight_forwarder', en: 'Forwarders', fr: 'Transitaires' },
      { href: '/companies/', en: 'All', fr: 'Tous' },
    ],
    also: ['/company/'],
  },
  {
    key: 'money',
    href: '/payments/',
    en: 'Money',
    fr: 'Argent',
    icon: Landmark,
    group: 'more',
    pages: [
      { href: '/payments/', en: 'Payments', fr: 'Paiements' },
      { href: '/finance/', en: 'Cash forecast', fr: 'Trésorerie' },
      { href: '/finance/?tab=lines', en: 'Bank lines', fr: 'Lignes bancaires' },
      { href: '/reports/', en: 'Reports', fr: 'Rapports' },
    ],
  },
  {
    key: 'prices',
    href: '/quotes/',
    en: 'Prices',
    fr: 'Prix',
    icon: CandlestickChart,
    badge: 'quotes',
    group: 'more',
    pages: [
      { href: '/quotes/', en: 'Quotes', fr: 'Cotations', badge: 'quotes' },
      { href: '/quotes/?side=freight', en: 'Freight', fr: 'Fret' },
      { href: '/market/', en: 'Reference prices', fr: 'Prix de référence' },
      { href: '/positions/', en: 'Positions', fr: 'Positions' },
    ],
  },
  {
    key: 'stock',
    href: '/stock/',
    en: 'Stock',
    fr: 'Stock',
    icon: Warehouse,
    group: 'more',
    pages: [{ href: '/stock/', en: 'Stock', fr: 'Stock' }],
  },
  {
    key: 'expenses',
    href: '/expenses/',
    en: 'Expenses',
    fr: 'Frais',
    icon: Receipt,
    badge: 'expenses',
    group: 'more',
    pages: [
      { href: '/expenses/', en: 'Expenses', fr: 'Dépenses' },
      { href: '/expenses/?tab=claims', en: 'Reimbursement requests', fr: 'Demandes de remboursement' },
    ],
  },
  {
    key: 'reminders',
    href: '/tasks/',
    en: 'Follow-ups',
    fr: 'Relances',
    icon: Bell,
    group: 'more',
    pages: [
      { href: '/tasks/', en: 'Follow-ups', fr: 'Relances' },
      { href: '/briefing/', en: 'Briefing', fr: 'Briefing' },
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

/** Screens reached from the search only: the lists behind the contracts. */
export const HIDDEN_PAGES: NavPage[] = [
  { href: '/contracts/', en: 'Purchase and sales contracts', fr: "Contrats d'achat et de vente" },
  { href: '/bookings/', en: 'Bookings', fr: 'Réservations (bookings)' },
  { href: '/shipments/', en: 'Shipments', fr: 'Expéditions' },
  { href: '/import/', en: 'Import a spreadsheet', fr: 'Importer un tableur' },
];

/** Every screen, for the search. */
export const ALL_PAGES: NavPage[] = [...SECTIONS.flatMap((s) => s.pages), ...HIDDEN_PAGES];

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

/** Mobile bottom bar: what is missing, contracts, add a document, vessels, and the full menu. */
export const MOBILE_BAR = ['missing', 'contracts', 'documents', 'vessels'] as const;
