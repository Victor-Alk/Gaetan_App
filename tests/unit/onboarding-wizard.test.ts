/**
 * First-use wizard: when it shows (own workspace, no deal, not dismissed, not on /import/), the
 * per-workspace dismissal key, and every step rendered to HTML in French and English.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { blankRow } from '@/lib/domain/fields';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { emptyDb } from '@/lib/domain/schemas';
import { buildDemoDb } from '@/lib/demo/seed';
import { buildIndex } from '@/lib/engine/dbIndex';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';
const state: { value: unknown; pathname: string } = { value: null, pathname: '/' };

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => state.pathname,
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({ useWorkspace: () => state.value }));

function workspace(kind: 'local' | 'demo', lang: 'fr' | 'en') {
  let store: TradeStore;
  if (kind === 'demo') store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  else {
    store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T08:00:00Z`) });
    const ctx = { actor: 'system' as const, source: 'test' };
    for (const row of settingsToRows(defaultSettings(TODAY))) store.setSetting(row.key, row.value, ctx);
    for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, ctx);
  }
  store.setSetting('language', JSON.stringify(lang), { actor: 'user', source: 'test' });
  const db = store.getDb();
  return { ready: true, today: TODAY, workspace: kind, store, db, index: buildIndex(db), settings: readSettings(db.settings, TODAY), views: [], allViews: [], setLanguage: () => {}, updateSettings: () => {} };
}

type Mod = typeof import('@/components/onboarding/FirstUseWizard');
let mod: Mod;
beforeAll(async () => {
  mod = await import('@/components/onboarding/FirstUseWizard');
});

afterEach(() => {
  vi.unstubAllGlobals();
  state.pathname = '/';
});

describe('when the wizard shows', () => {
  it('only in the own workspace, without deals, not dismissed, away from /import/', () => {
    const base = { workspace: 'local' as const, dealCount: 0, dismissed: false, pathname: '/' };
    expect(mod.shouldShowWizard(base)).toBe(true);
    expect(mod.shouldShowWizard({ ...base, workspace: 'demo' })).toBe(false);
    expect(mod.shouldShowWizard({ ...base, dealCount: 1 })).toBe(false);
    expect(mod.shouldShowWizard({ ...base, dismissed: true })).toBe(false);
    expect(mod.shouldShowWizard({ ...base, dismissed: null })).toBe(false); // not read yet: never flashes
    expect(mod.shouldShowWizard({ ...base, pathname: '/import/' })).toBe(false);
  });

  it('keeps the dismissal per workspace, and survives blocked storage', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    expect(mod.onboardingKey('local')).toBe('tradedesk.v1.local.onboarding.dismissed');
    expect(mod.isOnboardingDismissed('local')).toBe(false);
    mod.dismissOnboarding('local');
    expect(data.get('tradedesk.v1.local.onboarding.dismissed')).toBe('1');
    expect(mod.isOnboardingDismissed('local')).toBe(true);
    expect(mod.isOnboardingDismissed('demo')).toBe(false);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(mod.isOnboardingDismissed('local')).toBe(false);
    expect(() => mod.dismissOnboarding('local')).not.toThrow();
  });
});

describe.each(['fr', 'en'] as const)('wizard renders (%s)', (lang) => {
  it('renders nothing on the server render (dismissal not read yet) and in the demo', () => {
    state.value = workspace('local', lang);
    expect(renderToString(createElement(mod.FirstUseWizard))).toBe('');
    state.value = workspace('demo', lang);
    expect(renderToString(createElement(mod.FirstUseWizard))).toBe('');
  });

  it('renders every step', () => {
    state.value = workspace('local', lang);
    const expectations = [
      lang === 'fr' ? 'Bienvenue dans votre espace' : 'Welcome to your own workspace',
      lang === 'fr' ? 'Votre société' : 'Your company',
      lang === 'fr' ? 'Que négociez-vous' : 'What do you trade',
      lang === 'fr' ? 'Importer mon tableur' : 'Import my spreadsheet',
    ];
    expectations.forEach((text, step) => {
      const html = renderToString(createElement(mod.Wizard, { onDismiss: () => {}, initialStep: step }));
      expect(html).toContain(text);
      expect(html).toContain(lang === 'fr' ? `Étape ${step + 1} sur 4` : `Step ${step + 1} of 4`);
      expect(html).not.toMatch(/ · /);
    });
    const last = renderToString(createElement(mod.Wizard, { onDismiss: () => {}, initialStep: 3 }));
    expect(last).toContain(lang === 'fr' ? 'Connecter Google' : 'Connect Google');
    expect(last).toContain(lang === 'fr' ? 'Créer ma première affaire depuis un message' : 'Create my first deal from a message');
    expect(last).toContain(lang === 'fr' ? 'Commencer vide' : 'Start empty');
    const commodities = renderToString(createElement(mod.Wizard, { onDismiss: () => {}, initialStep: 2 }));
    expect(commodities).toContain(lang === 'fr' ? 'Noix de cajou brutes' : 'Raw cashew nuts');
  });
});
