import type { Task } from '@/lib/domain/schemas';
import type { MessageKind } from '@/lib/engine/reminders';
import type { DealView } from '@/lib/engine/workflow';

export type ComposerRequest = { task?: Task | null; kind?: MessageKind | null; companyId?: string | null };

export type TabProps = {
  view: DealView;
  openComposer: (req: ComposerRequest) => void;
  goTo: (tab: DealTab) => void;
};

export type DealTab = 'overview' | 'contracts' | 'booking' | 'shipments' | 'documents' | 'payments' | 'communications' | 'tasks' | 'activity';

export const DEAL_TABS: DealTab[] = ['overview', 'contracts', 'booking', 'shipments', 'documents', 'payments', 'communications', 'tasks', 'activity'];
