import type { Task } from '@/lib/domain/schemas';
import type { MessageKind, TrackKey } from '@/lib/engine/reminders';
import type { DealView } from '@/lib/engine/workflow';

export type ComposerRequest = { task?: Task | null; kind?: MessageKind | null; companyId?: string | null };

/** The five tabs of a deal. */
export type DealTab = 'overview' | 'contracts' | 'shipping' | 'money' | 'history';

export const DEAL_TABS: DealTab[] = ['overview', 'contracts', 'shipping', 'money', 'history'];

/** Tab keys of the earlier nine-tab page, still used by links across the app (?tab=payments…). */
export type LegacyTab = 'booking' | 'shipments' | 'documents' | 'payments' | 'communications' | 'tasks' | 'activity';

/** Where an old tab key now lives: the tab, and the section to scroll to. */
export const LEGACY_TABS: Record<LegacyTab, { tab: DealTab; anchor?: string; history?: 'comms' }> = {
  booking: { tab: 'contracts', anchor: 'deal-booking' },
  shipments: { tab: 'shipping' },
  documents: { tab: 'shipping', anchor: 'deal-documents' },
  payments: { tab: 'money', anchor: 'deal-payments' },
  communications: { tab: 'history', history: 'comms' },
  tasks: { tab: 'overview', anchor: 'deal-tasks' },
  activity: { tab: 'history' },
};

export type AnyTab = DealTab | LegacyTab;

/** Reads ?tab= (new or old key) into a tab and an optional section to scroll to. */
export function resolveTab(raw: string | null | undefined): { tab: DealTab; anchor?: string; history?: 'comms' } {
  if (raw && (DEAL_TABS as string[]).includes(raw)) return { tab: raw as DealTab };
  if (raw && raw in LEGACY_TABS) return LEGACY_TABS[raw as LegacyTab];
  return { tab: 'overview' };
}

/** Which tab (and section) each station of the voyage rail opens. */
export const TRACK_TAB: Record<TrackKey, AnyTab> = {
  contract: 'contracts',
  booking: 'booking',
  shipment: 'shipping',
  drafts: 'documents',
  approval: 'documents',
  finals: 'documents',
  payment: 'payments',
};

export type TabProps = {
  view: DealView;
  openComposer: (req: ComposerRequest) => void;
  goTo: (tab: AnyTab) => void;
};
