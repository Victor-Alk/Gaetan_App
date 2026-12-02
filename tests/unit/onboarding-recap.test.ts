/**
 * Recap dialog logic: French wording of the parser's notes, focused excerpts, the proposal turned
 * into a new deal (companies created in the same transaction), and the dialog rendered to HTML.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { blankRow } from '@/lib/domain/fields';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { emptyDb } from '@/lib/domain/schemas';
import { buildDemoDb } from '@/lib/demo/seed';
import { buildIndex } from '@/lib/engine/dbIndex';
import { parseRecap } from '@/lib/engine/recap';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';
import { checkRecapForm, createDealFromRecap, focusExcerpt, initialRecapForm, keptInNotes, recapEvidence } from '@/components/onboarding/recapDeal';
import { partyNoteRole, translateRecapNotes, translateRecapText } from '@/components/onboarding/recapText';

const TODAY = '2026-12-01';
const RECAP = "Confirmé : 300 MT RCN Côte d'Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, vendeur Bandama Noix, embarquement décembre, paiement 30% avance solde CAD";

function localStore(): TradeStore {
  const store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const ctx = { actor: 'system' as const, source: 'test' };
  for (const row of settingsToRows(defaultSettings(TODAY))) store.setSetting(row.key, row.value, ctx);
  for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, ctx);
  return store;
}

describe('recap wording in French', () => {
  it('translates the ambiguities the parser writes', () => {
    const cases: [string, RegExp][] = [
      ['No quantity is stated.', /^Aucune quantité n’est indiquée\.$/],
      ['The recap does not say whether we buy or sell.', /ne dit pas si nous achetons ou vendons/],
      ['Several quantities are written (300 MT, 250 MT): the quantity is left empty.', /^Plusieurs quantités sont écrites \(300 MT, 250 MT\) : la quantité est laissée vide\.$/],
      ['“Bandama” is not a known company but resembles “Bandama Noix SA”: choose the company or create a new one.', /^« Bandama » n’est pas une société connue, mais ressemble à « Bandama Noix SA »/],
      ['Several payment methods are named (cad, letter_of_credit): the method is left empty; the terms are kept as written.', /paiement contre documents \(CAD\), lettre de crédit/],
      ['The price 1190 USD is not said to be a purchase or a selling price: it is left empty.', /^Le prix 1190 USD n’est pas présenté/],
      ['“04/03/2026”: day and month order cannot be determined, so no shipment date is set.', /^« 04\/03\/2026 » : l’ordre du jour et du mois/],
      ['No commodity is named (RCN, kernels, CNSL…).', /^Aucune marchandise n’est citée/],
      ['Several Incoterms are written (FOB, CIF) without saying which side each belongs to.', /^Plusieurs Incoterms sont écrits \(FOB, CIF\)/],
    ];
    for (const [en, fr] of cases) expect(translateRecapText(en, 'fr')).toMatch(fr);
    expect(translateRecapText('No quantity is stated.', 'en')).toBe('No quantity is stated.');
    expect(translateRecapText('Something new the parser says.', 'fr')).toBe('Something new the parser says.');
  });

  it('translates notes and match reasons, joined notes too', () => {
    expect(translateRecapText('the seller is another company, so we buy', 'fr')).toBe('le vendeur est une autre société, donc nous achetons');
    expect(translateRecapText('similar spelling (86% alike) (“Bandama Noix SA”)', 'fr')).toBe('orthographe proche, 86 % de ressemblance (« Bandama Noix SA »)');
    expect(translateRecapText('unit of the price not written: taken as per MT, the unit of the quantity; price of the purchase described in the recap', 'fr')).toBe(
      'unité du prix non écrite : prise par MT, l’unité de la quantité ; prix de l’achat décrit dans le message',
    );
  });

  it('translates the deal notes line by line and recognises company lines', () => {
    const fr = translateRecapNotes('From a recap pasted on 2026-12-01.\nQuality: KOR 47\nAdvance: 30%\nSeller named in the recap, not in TradeDesk: Bandama Noix', 'fr');
    expect(fr).toBe('D’après un message collé le 2026-12-01.\nQualité : KOR 47\nAvance : 30 %\nVendeur cité dans le message, absent de TradeDesk : Bandama Noix');
    expect(partyNoteRole('Vendeur cité dans le message, absent de TradeDesk : Bandama Noix')).toBe('supplier');
    expect(partyNoteRole('Buyer named in the recap, not in TradeDesk: X')).toBe('customer');
    expect(partyNoteRole('Qualité : KOR 47')).toBeNull();
  });
});

describe('excerpts', () => {
  it('keeps the words around the value', () => {
    const e = "…RCN Côte d'Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, vendeur Bandama…";
    const f = focusExcerpt(e, ['1190', '1,190']);
    expect(f).toContain('1,190 USD');
    expect(f.length).toBeLessThan(e.length);
    expect(focusExcerpt('short one', ['x'])).toBe('short one');
  });
});

describe('recap → new deal', () => {
  it('prefills the form, requires the deal type, then creates the company and the deal together', () => {
    const store = localStore();
    const p = parseRecap(RECAP, store.getDb(), { today: TODAY });
    const form = initialRecapForm(p, { baseCurrency: 'USD', userName: 'Gaetan', lang: 'fr' });
    expect(form.values.contracted_purchase_quantity).toBe(300);
    expect(form.values.purchase_price_per_unit).toBe(1190);
    expect(form.values.purchase_incoterm).toBe('FOB');
    expect(form.values.product_description).toMatch(/origine Côte d'Ivoire/);
    expect(form.supplier).toEqual({ mode: 'new', name: 'Bandama Noix', country: null });
    expect(form.values.notes).toMatch(/^D’après un message collé le/);
    expect(form.values.notes).not.toMatch(/absent de TradeDesk/); // said again at creation only if left unlinked
    expect(form.named.supplier).toBe('Bandama Noix');
    const ev = recapEvidence(p);
    expect(ev.purchase_price_per_unit?.evidence).toContain('1,190');
    expect(ev.supplier?.evidence).toContain('Bandama Noix');
    expect(keptInNotes(p).map((k) => k.key)).toEqual(expect.arrayContaining(['period', 'quality', 'advance']));

    expect(checkRecapForm(form).deal_type).toBeDefined(); // a purchase only: the deal type is the trader's choice
    const ready = { ...form, values: { ...form.values, deal_type: 'purchase' as const } };
    expect(checkRecapForm(ready)).toEqual({});
    const unlinked = createDealFromRecap(localStore(), { ...ready, supplier: { mode: 'none' } }, { today: TODAY, prefix: 'TD', lang: 'fr' });
    expect(unlinked.supplier_id).toBeNull();
    expect(unlinked.notes).toMatch(/Vendeur cité dans le message, absent de TradeDesk : Bandama Noix/);
    const deal = createDealFromRecap(store, ready, { today: TODAY, prefix: 'TD', lang: 'fr' });
    const db = store.getDb();
    const supplier = db.companies.find((c) => c.company_id === deal.supplier_id);
    expect(supplier?.company_name).toBe('Bandama Noix');
    expect(supplier?.roles).toEqual(['supplier']);
    expect(deal.deal_reference).toMatch(/^TD-2026-\d{4}$/);
    expect(deal.deal_type).toBe('purchase');
    expect(deal.contracted_purchase_quantity).toBe(300);
    expect(deal.contracted_sales_quantity ?? null).toBeNull();
    expect(deal.commodity_id).toBe('CY-RCN');
    expect(deal.notes).not.toMatch(/absent de TradeDesk/); // the company was created
    expect(deal.notes).toMatch(/Qualité : KOR 47/);
  });

  it('never links a similar company without a choice, and creates nothing when a check fails', () => {
    const store = localStore();
    store.insert('companies', blankRow('companies', { company_name: 'Bandama Noix Export SA', roles: ['supplier'] }) as never, { actor: 'user', source: 'test' });
    const p = parseRecap(RECAP, store.getDb(), { today: TODAY });
    const form = initialRecapForm(p, { baseCurrency: 'USD', userName: '', lang: 'en' });
    if (p.supplier && !p.supplier.company && p.supplier.possibleMatches.length) {
      expect(form.supplier).toEqual({ mode: 'undecided' });
      expect(checkRecapForm({ ...form, values: { ...form.values, deal_type: 'purchase' } }).supplier).toBeDefined();
    }
    const before = store.getDb().deals.length;
    expect(() => createDealFromRecap(store, { ...form, values: { ...form.values, deal_type: null } }, { today: TODAY, prefix: 'TD' })).toThrow();
    expect(store.getDb().deals.length).toBe(before);
  });

  it('links a known company on a safe match (demo data)', () => {
    const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
    const supplier = store.getDb().companies.find((c) => c.roles.includes('supplier') && !c.archived)!;
    const p = parseRecap(`Bought 100 MT RCN at 1,200 USD/MT FOB Abidjan, seller ${supplier.company_name}.`, store.getDb(), { today: TODAY });
    const form = initialRecapForm(p, { baseCurrency: 'USD', userName: '', lang: 'fr' });
    expect(p.supplier?.company?.company_id).toBe(supplier.company_id);
    expect(form.supplier).toEqual({ mode: 'existing', companyId: supplier.company_id });
  });
});

// ---------------------------------------------------------------- render

const state: { value: unknown } = { value: null };
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({ useWorkspace: () => state.value }));

let RecapDealDialog: (p: { open: boolean; onClose: () => void; initialText?: string }) => ReactNode;
beforeAll(async () => {
  ({ RecapDealDialog } = await import('@/components/onboarding/RecapDealDialog'));
});

describe.each(['fr', 'en'] as const)('recap dialog renders (%s)', (lang) => {
  it('shows the paste step with the message', () => {
    const store = localStore();
    store.setSetting('language', JSON.stringify(lang), { actor: 'user', source: 'test' });
    const db = store.getDb();
    state.value = { ready: true, today: TODAY, workspace: 'local', store, db, index: buildIndex(db), settings: readSettings(db.settings, TODAY), views: [], allViews: [], setLanguage: () => {}, updateSettings: () => {} };
    const html = renderToString(createElement(RecapDealDialog, { open: true, onClose: () => {}, initialText: RECAP }));
    expect(html).toContain(lang === 'fr' ? 'Créer une affaire depuis un message' : 'Create a deal from a message');
    expect(html).toContain('Bandama Noix');
    expect(renderToString(createElement(RecapDealDialog, { open: false, onClose: () => {} }))).toBe('');
  });
});
