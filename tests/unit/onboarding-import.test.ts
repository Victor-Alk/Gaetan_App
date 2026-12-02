/**
 * The spreadsheet import screens (/import/): every step renders in French and English with the
 * fictional fixture, and the French translation of the importer's English messages covers what
 * the fixture produces (plus representative templates of each kind).
 */
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Db } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { applyImportPlan, buildImportPlan, detectHeaderRow, pickSheet, readTable, suggestMapping, type ImportPlan } from '@/lib/importer';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';
import { importText } from '@/components/importer/translate';

const TODAY = '2026-12-01';
const state: { value: unknown } = { value: null };

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/import/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children),
}));
vi.mock('@/lib/store/WorkspaceProvider', () => ({
  useWorkspace: () => state.value,
}));

const FIXTURE = new URL('../fixtures/spreadsheets/suivi-dossiers-fictif.xlsx', import.meta.url);

function localDb(): Db {
  const store = new TradeStore(emptyDb());
  const ctx = { actor: 'system' as const, source: 'test' };
  for (const row of settingsToRows(defaultSettings(TODAY))) store.setSetting(row.key, row.value, ctx);
  for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, ctx);
  return store.getDb();
}

function workspace(lang: 'fr' | 'en', kind: 'local' | 'demo' = 'local') {
  const store = new TradeStore(kind === 'demo' ? buildDemoDb(TODAY) : localDb(), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  store.setSetting('language', JSON.stringify(lang), { actor: 'user', source: 'test' });
  const db = store.getDb();
  return { ready: true, today: TODAY, workspace: kind, store, db, index: buildIndex(db), settings: readSettings(db.settings, TODAY), setLanguage: () => {}, switchWorkspace: () => {} };
}

function fixturePlan(db: Db, opts: { dayMonthOrder?: 'dmy' | null } = {}) {
  const table = readTable(new Uint8Array(readFileSync(FIXTURE)), 'suivi-dossiers-fictif.xlsx');
  const sheet = pickSheet(table);
  const rows = table.sheets[sheet].rows;
  const header = detectHeaderRow(rows);
  const mapping = suggestMapping(header.headers, rows.slice(header.index + 1));
  const plan = buildImportPlan(table, mapping, db, { today: TODAY, sheet, headerRowIndex: header.index, dayMonthOrder: opts.dayMonthOrder ?? null });
  return { table, sheet, rows, header, mapping, plan };
}

let ImportScreen: () => ReactNode;
let SheetStep: typeof import('@/components/importer/SheetStep').SheetStep;
let MappingStep: typeof import('@/components/importer/MappingStep').MappingStep;
let OptionsStep: typeof import('@/components/importer/OptionsStep').OptionsStep;
let PreviewStep: typeof import('@/components/importer/PreviewStep').PreviewStep;
let ResultStep: typeof import('@/components/importer/ResultStep').ResultStep;

beforeAll(async () => {
  ({ ImportScreen } = await import('@/components/importer/ImportScreen'));
  ({ SheetStep } = await import('@/components/importer/SheetStep'));
  ({ MappingStep } = await import('@/components/importer/MappingStep'));
  ({ OptionsStep } = await import('@/components/importer/OptionsStep'));
  ({ PreviewStep } = await import('@/components/importer/PreviewStep'));
  ({ ResultStep } = await import('@/components/importer/ResultStep'));
});

const noop = () => {};

describe.each(['fr', 'en'] as const)('import screens render (%s)', (lang) => {
  const T = (fr: string, en: string) => (lang === 'fr' ? fr : en);

  it('opens on the file step, and warns in the demonstration', () => {
    state.value = workspace(lang, 'local');
    const html = renderToString(createElement(ImportScreen));
    expect(html).toContain(T('Importer un tableur', 'Import a spreadsheet'));
    expect(html).toContain(T('n’est jamais modifié', 'never modified'));
    expect(html).not.toContain(T('Vous êtes dans la démonstration', 'You are in the demonstration'));
    state.value = workspace(lang, 'demo');
    expect(renderToString(createElement(ImportScreen))).toContain(T('Passer à mon espace', 'Switch to my workspace'));
  });

  it('renders the sheet, columns, options, preview and result steps with the fixture', () => {
    const ws = workspace(lang, 'local');
    state.value = ws;
    const { table, sheet, rows, header, mapping, plan } = fixturePlan(ws.db);

    const sheetHtml = renderToString(createElement(SheetStep, { table, sheetIndex: sheet, headerRow: header.index, detection: header, onSheet: noop, onHeader: noop, onBack: noop, onNext: noop }));
    expect(sheetHtml).toContain(T('Quelle feuille ?', 'Which sheet?')); // the fixture has a "Lisez-moi" sheet first
    expect(sheetHtml).toContain('Suivi 2026');
    expect(sheetHtml).toContain(T('La ligne 4 contient', 'Row 4 holds'));

    const mapHtml = renderToString(createElement(MappingStep, { rows, headerRow: header.index, mapping, touched: new Set<number>(), onChange: noop, onBack: noop, onNext: noop }));
    expect(mapHtml).toContain(T('Où va chaque colonne', 'Where each column goes'));
    expect(mapHtml).toContain(T('Ignorer cette colonne', 'Ignore this column'));
    expect(mapHtml).toContain(T('Référence du dossier', 'Deal reference'));

    expect(plan.dateOrder.ambiguous).toBeGreaterThan(0);
    const optHtml = renderToString(
      createElement(OptionsStep, { choices: { defaultDealType: 'back_to_back', defaultCurrency: null, dayMonthOrder: null, keepIgnored: true }, onChange: noop, dates: { ambiguous: plan.dateOrder.ambiguous, example: '04/03/2026', dmy: plan.dateOrder.dmy, mdy: plan.dateOrder.mdy }, onBack: noop, onNext: noop }),
    );
    expect(optHtml).toContain(T('Jour/mois/année', 'Day/month/year'));
    expect(optHtml).toContain(T('4 mars 2026', '4 Mar 2026'));

    const prevHtml = renderToString(createElement(PreviewStep, { plan, excludeRows: [], onToggleRow: noop, decisions: {}, onDecide: noop, busy: false, onBack: noop, onImport: noop }));
    expect(prevHtml).toContain(T('affaires à créer', 'deals to create'));
    expect(prevHtml).toContain(T(`Importer ${plan.counts.toImport} affaire(s)`, `Import ${plan.counts.toImport} deal(s)`));
    expect(prevHtml).toContain('ACH-26-001');
    expect(prevHtml).not.toContain('undefined');

    const result = applyImportPlan(ws.store, plan, { today: TODAY });
    state.value = { ...ws, db: ws.store.getDb(), index: buildIndex(ws.store.getDb()) };
    const resHtml = renderToString(createElement(ResultStep, { result, filename: 'suivi-dossiers-fictif.xlsx', notImported: 2, onAnother: noop }));
    expect(resHtml).toContain(T('Import terminé', 'Import finished'));
    expect(resHtml).toContain(T('n’a pas été modifié', 'was not modified'));
    expect(resHtml).toContain('/deal/?id=');
    expect(resHtml).toContain(T('Voir mes affaires', 'See my deals'));
  });

  it('offers the existing demo companies as possible duplicates to decide', () => {
    const ws = workspace(lang, 'demo');
    state.value = ws;
    const { plan } = fixturePlan(ws.db, { dayMonthOrder: 'dmy' });
    expect(plan.companies.some((c) => c.action === 'link')).toBe(true);
    const html = renderToString(createElement(PreviewStep, { plan, excludeRows: [], onToggleRow: noop, decisions: {}, onDecide: noop, busy: false, onBack: noop, onImport: noop }));
    expect(html).toContain(T('Déjà dans TradeDesk', 'Already in TradeDesk'));
    if (plan.companies.some((c) => c.action === 'create' && c.possibleDuplicates.some((d) => d.companyId))) expect(html).toContain(T('Non, créer une nouvelle société', 'No, create a new company'));
  });
});

describe('importText (French)', () => {
  const fr = (s: string) => importText(s, 'fr');

  it('translates representative messages of each kind', () => {
    expect(fr('“suivi.xls” is an old Excel file (.xls). Open it in Excel and save it as .xlsx or CSV, then import it again.')).toBe('« suivi.xls » est un ancien fichier Excel (.xls). Ouvrez-le dans Excel, enregistrez-le en .xlsx ou en CSV, puis importez-le de nouveau.');
    expect(fr('“big.xlsx” is 31.2 MB. The limit is 25 MB.')).toBe('« big.xlsx » pèse 31,2 Mo. La limite est de 25 Mo.');
    expect(fr('Row 4 holds 24 recognised headings.')).toBe('La ligne 4 contient 24 intitulés reconnus.');
    expect(fr('“Prix achat (USD/MT)” is a usual heading for purchase price per unit.')).toBe("« Prix achat (USD/MT) » est un intitulé habituel pour : prix d'achat unitaire.");
    expect(fr('“Date” is a usual heading for deal date (agreement). The heading is generic: check it.')).toContain('L’intitulé est général');
    expect(fr('“Montant” is not a known heading. The values are currency codes.')).toBe('« Montant » n’est pas un intitulé connu. Les valeurs sont des codes de devise.');
    expect(fr('Totals row (“TOTAL”).')).toBe('Ligne de total (« TOTAL »).');
    expect(fr('Nothing identifies a deal in this row (no reference, company, product, contract, booking, B/L or vessel).')).toMatch(/^Rien dans cette ligne/);
    expect(fr('1 date(s) such as 04/03/2026 could be read two ways and were left empty. Other dates in the file are written day/month/year: you can tell TradeDesk to read the file that way.')).toContain('jour/mois/année');
    expect(fr('The payment terms name several methods (bank_transfer, cad): the payment method is left empty.')).toBe('Les conditions de paiement citent plusieurs modes : virement (T/T) et paiement contre documents (CAD). Le mode de paiement est laissé vide.');
    expect(fr('Date: “04/03/2026”: day and month order cannot be determined (4 March or 3 April)')).toBe('Date : « 04/03/2026 » : impossible de savoir quel nombre est le jour (4 mars ou 3 avril)');
    expect(fr('Prix: “1,500” could be 1500 or 1.5: the file does not show which decimal separator it uses')).toContain('séparateur décimal');
    expect(fr('similar spelling (95% alike) (“Savane Agro Collect (Demo)”)')).toBe('orthographe proche (95 % de ressemblance) (« Savane Agro Collect (Demo) »)');
    expect(fr('same name as “Bandama Noix SARL” apart from the legal form')).toBe('même nom que « Bandama Noix SARL », hors forme juridique');
    expect(fr('Row 7: “ACH-1” was taken in the meantime; a new reference was given.')).toBe('Ligne 7 : « ACH-1 » a été prise entre-temps ; une nouvelle référence a été donnée.');
  });

  it('keeps unknown text and English as they are', () => {
    expect(fr('Something TradeDesk never writes.')).toBe('Something TradeDesk never writes.');
    expect(importText('Empty row.', 'en')).toBe('Empty row.');
    expect(importText('The payment terms name several methods (bank_transfer, cad): the payment method is left empty.', 'en')).toBe('The payment terms name several methods: bank transfer (T/T) and cash against documents (CAD). The payment method is left empty.');
  });

  it('translates every message the fixture produces, in a new and in the demo workspace', () => {
    for (const db of [localDb(), buildDemoDb(TODAY)]) {
      const { header, mapping, plan } = fixturePlan(db);
      const texts = collect(plan, header.reason, mapping.map((m) => m.reason));
      expect(texts.length).toBeGreaterThan(20);
      const untranslated = texts.filter((s) => fr(s) === s);
      expect(untranslated).toEqual([]);
    }
  });
});

function collect(plan: ImportPlan, headerReason: string, mappingReasons: string[]): string[] {
  const out = new Set<string>([headerReason, ...mappingReasons, ...plan.warnings]);
  for (const r of plan.rows) {
    if (r.message) out.add(r.message);
    for (const w of r.warnings) out.add(w);
    if (r.reference.note) out.add(r.reference.note);
  }
  for (const c of plan.companies) {
    if (c.matchReason) out.add(c.matchReason);
    for (const w of c.warnings) out.add(w);
    for (const d of c.possibleDuplicates) out.add(d.reason);
  }
  return [...out];
}
