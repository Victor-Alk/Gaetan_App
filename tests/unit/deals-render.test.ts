/**
 * Smoke test: renders the Deals overview (every display mode) and the Deal workspace (every tab,
 * every demo deal) to HTML, in French and English, to catch runtime errors without a browser.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks } from '@/lib/engine/reminders';
import { allDealViews } from '@/lib/engine/workflow';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';
const state: { params: URLSearchParams; value: unknown } = { params: new URLSearchParams(), value: null };

vi.mock('next/navigation', () => ({
  useSearchParams: () => state.params,
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/deals/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({
  useWorkspace: () => state.value,
}));

function workspace(lang: 'fr' | 'en') {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  store.setSetting('language', JSON.stringify(lang), { actor: 'user', source: 'test' });
  const settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  const db = store.getDb();
  const index = buildIndex(db);
  const allViews = allDealViews(index, TODAY, settings, { includeArchived: true });
  return { ready: true, today: TODAY, workspace: 'demo', store, db, index, views: allViews.filter((v) => !v.deal.archived), allViews, settings, setLanguage: () => {} };
}

let DealsOverview: () => ReactNode;
let DealWorkspace: () => ReactNode;

beforeAll(async () => {
  ({ DealsOverview } = await import('@/components/deals/overview/DealsOverview'));
  ({ DealWorkspace } = await import('@/components/deals/workspace/DealWorkspace'));
});

describe.each(['fr', 'en'] as const)('deal screens render (%s)', (lang) => {
  it('renders the overview in every mode and filter', () => {
    state.value = workspace(lang);
    for (const q of ['', 'filter=attention', 'filter=transit', 'filter=signatures', 'commodity=CY-RCN', 'stage=booking', 'view=detailed', 'view=kanban', 'view=calendar', 'view=archived']) {
      state.params = new URLSearchParams(q);
      const html = renderToString(createElement(DealsOverview));
      expect(html.length).toBeGreaterThan(1000);
    }
    state.params = new URLSearchParams('');
    expect(renderToString(createElement(DealsOverview))).toContain('DEMO-2026-0043');
  });

  it('renders every tab of every demo deal', () => {
    const ws = workspace(lang);
    state.value = ws;
    for (const v of ws.allViews) {
      for (const tab of ['overview', 'contracts', 'booking', 'shipments', 'documents', 'payments', 'communications', 'tasks', 'activity']) {
        state.params = new URLSearchParams({ id: v.deal.deal_id, tab });
        const html = renderToString(createElement(DealWorkspace));
        expect(html).toContain(v.deal.deal_reference);
      }
    }
  });

  it('shows the DEMO-2026-0043 weight mismatch on the documents tab', () => {
    const ws = workspace(lang);
    state.value = ws;
    const d = ws.allViews.find((v) => v.deal.deal_reference === 'DEMO-2026-0043')!;
    state.params = new URLSearchParams({ id: d.deal.deal_id, tab: 'documents' });
    const html = renderToString(createElement(DealWorkspace));
    expect(html).toContain(lang === 'fr' ? 'Écart' : 'Mismatch');
    expect(html).toMatch(/15[\s,.  ]?867/);
  });

  it('shows a clear message for an unknown deal', () => {
    state.value = workspace(lang);
    state.params = new URLSearchParams({ id: 'nope' });
    expect(renderToString(createElement(DealWorkspace))).toContain(lang === 'fr' ? 'Affaire introuvable' : 'Deal not found');
  });
});
