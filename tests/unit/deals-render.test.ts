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
      // The five tabs, and the keys of the earlier nine-tab page that links across the app still use.
      for (const tab of ['overview', 'contracts', 'shipping', 'money', 'history', 'booking', 'shipments', 'documents', 'payments', 'communications', 'tasks', 'activity']) {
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

  it('names each station of the voyage rail by its track and state', () => {
    const ws = workspace(lang);
    state.value = ws;
    const d = ws.allViews.find((v) => v.deal.deal_reference === 'DEMO-2026-0043')!;
    state.params = new URLSearchParams({ id: d.deal.deal_id });
    const html = renderToString(createElement(DealWorkspace));
    expect(html).toMatch(lang === 'fr' ? /Approbation<\/span> <span[^>]*>.*?(Attente|Approuv|Corrections|À envoyer|Non commencée)/ : /Approval<\/span> <span[^>]*>.*?(Awaiting|Approved|Corrections|To send|Not started)/);
    expect(html).toContain(lang === 'fr' ? 'BL pas envoyé' : 'B/L not sent'); // what is missing, as on the opening screen
    expect(html).toContain(lang === 'fr' ? 'Contrats et réservation' : 'Contracts and booking');
  });

  it('lists deals as calm rows with the counterparties and what is missing, in full', () => {
    state.value = workspace(lang);
    state.params = new URLSearchParams('');
    const html = renderToString(createElement(DealsOverview));
    expect(html).toContain(lang === 'fr' ? '13 contrat(s)' : '13 contract(s)');
    expect(html).toContain(lang === 'fr' ? 'Ce qui manque' : 'What&#x27;s missing');
    expect(html).toContain(lang === 'fr' ? 'Client n&#x27;a pas approuvé les documents' : 'Customer has not approved the documents');
    expect(html).toContain(lang === 'fr' ? 'Client, 4 jours' : 'Customer, 4 days');
  });

  it('shows a clear message for an unknown deal', () => {
    state.value = workspace(lang);
    state.params = new URLSearchParams({ id: 'nope' });
    expect(renderToString(createElement(DealWorkspace))).toContain(lang === 'fr' ? 'Contrat introuvable' : 'Deal not found');
  });
});
