import {
  Banknote,
  BarChart3,
  Briefcase,
  CalendarDays,
  ClipboardList,
  Container,
  Factory,
  FileSignature,
  FileStack,
  Inbox,
  LayoutDashboard,
  ListTodo,
  Newspaper,
  Settings,
  Ship,
  Truck,
  Users,
  type LucideIcon,
} from 'lucide-react';

export type NavItem = { href: string; en: string; fr: string; icon: LucideIcon; badge?: 'inbox' | 'tasks' };
export type NavSection = { en: string; fr: string; items: NavItem[] };

/** Every screen in the app. Routes use query strings for record ids (static hosting). */
export const NAV: NavSection[] = [
  {
    en: '',
    fr: '',
    items: [
      { href: '/', en: 'Overview', fr: "Vue d'ensemble", icon: LayoutDashboard },
      { href: '/briefing/', en: 'Daily briefing', fr: 'Briefing du jour', icon: Newspaper },
      { href: '/calendar/', en: 'Calendar', fr: 'Calendrier', icon: CalendarDays },
    ],
  },
  {
    en: 'Trading',
    fr: 'Négoce',
    items: [
      { href: '/deals/', en: 'All deals', fr: 'Toutes les affaires', icon: Briefcase },
      { href: '/contracts/', en: 'Contracts', fr: 'Contrats', icon: FileSignature },
      { href: '/bookings/', en: 'Bookings', fr: 'Réservations', icon: ClipboardList },
      { href: '/shipments/', en: 'Shipments', fr: 'Expéditions', icon: Container },
      { href: '/tracking/', en: 'Vessel tracking', fr: 'Suivi des navires', icon: Ship },
      { href: '/documents/', en: 'Shipping documents', fr: "Documents d'expédition", icon: FileStack },
      { href: '/payments/', en: 'Payments', fr: 'Paiements', icon: Banknote },
      { href: '/tasks/', en: 'Tasks & follow-ups', fr: 'Tâches et relances', icon: ListTodo, badge: 'tasks' },
    ],
  },
  {
    en: 'Partners',
    fr: 'Partenaires',
    items: [
      { href: '/companies/?role=customer', en: 'Customers', fr: 'Clients', icon: Users },
      { href: '/companies/?role=supplier', en: 'Suppliers', fr: 'Fournisseurs', icon: Factory },
      { href: '/companies/?role=freight_forwarder', en: 'Freight forwarders', fr: 'Transitaires', icon: Truck },
    ],
  },
  {
    en: 'Workspace',
    fr: 'Espace de travail',
    items: [
      { href: '/inbox/', en: 'Document inbox', fr: 'Boîte de réception', icon: Inbox, badge: 'inbox' },
      { href: '/reports/', en: 'Reports', fr: 'Rapports', icon: BarChart3 },
      { href: '/settings/', en: 'Settings', fr: 'Paramètres', icon: Settings },
    ],
  },
];

/** Mobile bottom bar: urgent tasks, deals, upload, follow-ups. */
export const MOBILE_NAV: NavItem[] = [
  { href: '/', en: 'Today', fr: "Aujourd'hui", icon: LayoutDashboard },
  { href: '/deals/', en: 'Deals', fr: 'Affaires', icon: Briefcase },
  { href: '/inbox/', en: 'Upload', fr: 'Ajouter', icon: Inbox, badge: 'inbox' },
  { href: '/tasks/', en: 'Follow-ups', fr: 'Relances', icon: ListTodo, badge: 'tasks' },
  { href: '/tracking/', en: 'Vessels', fr: 'Navires', icon: Ship },
];
