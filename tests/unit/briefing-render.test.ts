/**
 * Smoke test: every screen of the overview / briefing / calendar / tasks / list area renders
 * without throwing, on the demo workspace and on an empty one, in French and English.
 * Next's router and the workspace context are replaced by small stand-ins.
 */
import { createElement, type ComponentType, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyDb, type Db } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks } from '@/lib/engine/reminders';
import { allDealViews } from '@/lib/engine/workflow';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';

const state = vi.hoisted(() => ({ ctx: null as unknown, search: '' }));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => '/',
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({ useWorkspace: () => state.ctx }));

function context(db: Db, lang: 'fr' | 'en') {
  const store = new TradeStore(db, { now: () => new Date(`${TODAY}T08:00:00Z`) });
  let settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  settings = { ...settings, language: lang };
  const index = buildIndex(store.getDb());
  const allViews = allDealViews(index, TODAY, settings, { includeArchived: true });
  return { ready: true, today: TODAY, workspace: 'demo', meta: { kind: 'demo', createdOn: TODAY, schemaVersion: 1 }, store, db: store.getDb(), index, views: allViews.filter((v) => !v.deal.archived), allViews, settings, ops: {}, saveError: null, setLanguage: () => {}, updateSettings: () => {}, updateOps: () => {}, switchWorkspace: () => {}, resetDemo: () => {}, resetLocal: async () => {}, replaceDb: () => {}, runAutomation: () => {} };
}

type Page = { name: string; load: () => Promise<{ default: ComponentType }>; search?: string };
const PAGES: Page[] = [
  { name: 'overview', load: () => import('@/app/page') },
  { name: 'briefing', load: () => import('@/app/briefing/page') },
  { name: 'calendar', load: () => import('@/app/calendar/page') },
  { name: 'calendar agenda', load: () => import('@/app/calendar/page'), search: 'view=agenda' },
  { name: 'tasks', load: () => import('@/app/tasks/page') },
  { name: 'tasks done', load: () => import('@/app/tasks/page'), search: 'filter=done' },
  { name: 'contracts unsigned', load: () => import('@/app/contracts/page'), search: 'filter=unsigned' },
  { name: 'bookings', load: () => import('@/app/bookings/page') },
  { name: 'shipments delayed', load: () => import('@/app/shipments/page'), search: 'filter=delayed' },
  { name: 'documents checklist', load: () => import('@/app/documents/page') },
  { name: 'documents missing', load: () => import('@/app/documents/page'), search: 'filter=missing' },
  { name: 'documents awaiting', load: () => import('@/app/documents/page'), search: 'filter=awaiting_approval' },
  { name: 'payments', load: () => import('@/app/payments/page') },
  { name: 'payments paid', load: () => import('@/app/payments/page'), search: 'filter=paid&dir=incoming' },
];

function render(Page: ComponentType, search = ''): string {
  state.search = search;
  return renderToString(createElement(Page));
}

describe('screens render', () => {
  let demoFr: unknown;
  let demoEn: unknown;
  let emptyFr: unknown;
  beforeAll(() => {
    demoFr = context(buildDemoDb(TODAY), 'fr');
    demoEn = context(buildDemoDb(TODAY), 'en');
    emptyFr = context(emptyDb(), 'fr');
  });

  for (const p of PAGES) {
    it(`${p.name} renders on the demo (fr, en) and on an empty workspace`, async () => {
      const { default: Page } = await p.load();
      state.ctx = demoFr;
      expect(render(Page, p.search).length).toBeGreaterThan(200);
      state.ctx = demoEn;
      expect(render(Page, p.search).length).toBeGreaterThan(200);
      state.ctx = emptyFr;
      expect(render(Page, p.search).length).toBeGreaterThan(100);
    });
  }

  it('shows the key facts on the overview and the briefing', async () => {
    state.ctx = demoEn;
    const overview = render((await import('@/app/page')).default);
    expect(overview).toContain('Hello Gaetan');
    expect(overview).toContain('8 follow-ups overdue, a customer payment 6 days late and one vessel arriving within a week.');
    expect(overview).toContain('To do now');
    expect(overview).toContain('Chase the payment of USD 30,283.20'); // the overdue CNSL customer payment
    expect(overview).toContain('DEMO-2026-0039');
    expect(overview).toContain('Jean-Marc Aké (Demo)'); // contact on the counterparty heading
    expect(overview).toContain('At sea');
    expect(overview).toContain('What changed');
    const briefing = render((await import('@/app/briefing/page')).default);
    expect(briefing).toContain('Daily briefing');
    expect(briefing).toContain('Urgent actions');
    expect(briefing).not.toContain('URGENT ACTIONS');
    expect(briefing).toContain('USD 30,283.20');
    state.ctx = demoFr;
    const aujourdhui = render((await import('@/app/page')).default);
    expect(aujourdhui).toContain('Bonjour Gaetan');
    expect(aujourdhui).toContain('8 relances en retard, un paiement client attendu depuis 6 jours et un navire arrive dans la semaine.');
    expect(aujourdhui).toContain('À faire maintenant');
    expect(aujourdhui).toMatch(/Relancer le paiement de USD 30\s?283,20/);
    expect(aujourdhui).toContain('en retard de 6 j');
    expect(render((await import('@/app/tasks/page')).default)).toContain('Nouvelle relance');
    state.ctx = emptyFr;
    const empty = render((await import('@/app/briefing/page')).default);
    expect(empty.split('Rien à signaler').length - 1).toBe(8);
  });
});
