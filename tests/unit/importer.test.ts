import { readFileSync } from 'node:fs';
import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import type { Db } from '@/lib/domain/schemas';
import { applyImportPlan, buildImportPlan, detectHeaderRow, importedFromNote, matchCompany, pickSheet, readTable, suggestMapping, weakSimilarity, type ImportOptions, type ImportTable } from '@/lib/importer';
import { TradeStore } from '@/lib/store/store';
import { buildSuiviXlsx, SUIVI_CSV_FILENAME, SUIVI_XLSX_FILENAME } from '../fixtures/spreadsheets/suivi-dossiers-fictif';

const TODAY = '2026-12-01';
const csvBytes = () => new Uint8Array(readFileSync(new URL(`../fixtures/spreadsheets/${SUIVI_CSV_FILENAME}`, import.meta.url)));

function prepare(bytes: Uint8Array, filename: string, db: Db, options: Partial<ImportOptions> = {}) {
  const table = readTable(bytes, filename);
  const sheetIndex = pickSheet(table);
  const sheet = table.sheets[sheetIndex];
  const header = detectHeaderRow(sheet.rows);
  const mapping = suggestMapping(header.headers, sheet.rows.slice(header.index + 1));
  const plan = buildImportPlan(table, mapping, db, { today: TODAY, sheet: sheetIndex, headerRowIndex: header.index, ...options });
  return { table, mapping, plan };
}

const demo = () => buildDemoDb(TODAY);
const companyId = (db: Db, name: string) => db.companies.find((c) => c.company_name === name)!.company_id;

describe('company matching', () => {
  const db = demo();
  it('links only on a safe match', () => {
    expect(matchCompany('BANDAMA NOIX S.A.R.L.', db.companies)).toMatchObject({ kind: 'exact', via: 'name' }); // same as "Bandama Noix SARL (Demo)"
    expect(matchCompany('Mekong Cashew', db.companies)).toMatchObject({ kind: 'exact', via: 'alternative_name' });
    expect(matchCompany('bandama noix', db.companies)).toMatchObject({ kind: 'exact' });
    expect(matchCompany('Lagune CNSL Industries', db.companies)).toMatchObject({ kind: 'exact', via: 'name' }); // "(Demo)" ignored
    expect(matchCompany('Mekong Cashew Processing Co Ltd', db.companies)).toMatchObject({ kind: 'legal_form' });
  });

  it('reports weaker resemblances as possible duplicates, never as a match', () => {
    const typo = matchCompany('Savanne Agro Collect', db.companies);
    expect(typo.kind).toBe('none');
    if (typo.kind === 'none') expect(typo.possible.map((p) => p.company.company_name)).toEqual(['Savane Agro Collect (Demo)']);
    const otherForm = matchCompany('Bandama Noix SA', db.companies);
    expect(otherForm.kind).toBe('none'); // SA is not the SARL
    if (otherForm.kind === 'none') expect(otherForm.possible[0].reason).toMatch(/different legal form/);
    const longer = matchCompany('Bandama Noix de Bouaké', db.companies);
    expect(longer.kind).toBe('none');
    expect(weakSimilarity('Coromandel Kernels', 'Coromandel Foods')).toMatch(/same first word/);
    expect(weakSimilarity('Atlantic Shipping', 'Pacific Trading')).toBeNull();
  });
});

describe('buildImportPlan — French CSV fixture', () => {
  const db = demo();
  const { plan } = prepare(csvBytes(), SUIVI_CSV_FILENAME, db);
  const row = (n: number) => plan.rows.find((r) => r.rowNumber === n)!;

  it('imports the deal rows and skips titles, empty, totals and note rows', () => {
    expect(plan.headerRowIndex).toBe(3);
    expect(plan.rows.map((r) => [r.rowNumber, r.status, r.skipReason])).toEqual([
      [5, 'import', null],
      [6, 'import', null],
      [7, 'skip', 'empty'],
      [8, 'import', null],
      [9, 'import', null],
      [10, 'import', null],
      [11, 'skip', 'total'],
      [12, 'skip', 'empty'],
      [13, 'skip', 'no_identity'],
    ]);
    expect(plan.counts).toMatchObject({ dataRows: 9, toImport: 5, deals: 5, errors: 0, contracts: 4, shipments: 5, bookings: 1, containers: 2, payments: 0, companiesToCreate: 2, companiesLinked: 5, possibleDuplicates: 1 });
    expect(plan.counts.skipped).toEqual({ empty: 2, total: 1, repeated_header: 0, no_identity: 1, excluded: 0, already_imported: 0 });
  });

  it('reads French numbers with the decimal separator the file uses', () => {
    expect(plan.decimalSeparators[6]).toBe(',');
    expect(row(5).deal).toMatchObject({ purchase_price_per_unit: 1190.5, selling_price_per_unit: 1365, currency: 'USD', contracted_purchase_quantity: 300, contracted_sales_quantity: 300, quantity_unit: 'MT' });
    // "1.500" in a file that writes decimals with a comma is one thousand five hundred.
    expect(row(8).deal.contracted_purchase_quantity).toBe(1500);
    expect(row(8).fields.quantity).toMatchObject({ raw: '1.500', value: 1500 });
  });

  it('keeps ambiguous dates empty with a warning, and only reads them when the user says how', () => {
    expect(row(5).deal.agreement_date).toBe('2026-03-15');
    expect(row(6).deal.agreement_date).toBeNull();
    expect(row(6).warnings.join(' ')).toMatch(/04\/03\/2026.*cannot be determined/);
    expect(row(9).deal.agreement_date).toBeNull(); // 12/05/2026 is ambiguous too
    expect(plan.dateOrder).toEqual({ dmy: 3, mdy: 0, ambiguous: 2, chosen: null });
    expect(plan.warnings.join(' ')).toMatch(/written day\/month\/year/);
    const chosen = prepare(csvBytes(), SUIVI_CSV_FILENAME, db, { dayMonthOrder: 'dmy' }).plan;
    expect(chosen.rows.find((r) => r.rowNumber === 6)!.deal.agreement_date).toBe('2026-03-04');
    expect(chosen.rows.find((r) => r.rowNumber === 9)!.deal.agreement_date).toBe('2026-05-12');
  });

  it('proposes commodities, Incoterms, ports, statuses and the logistics records', () => {
    expect(row(5).deal).toMatchObject({ commodity_id: 'CY-RCN', purchase_incoterm: 'FOB', purchase_named_place: 'Abidjan', sales_incoterm: 'CFR', sales_named_place: 'Ho Chi Minh', port_of_loading: 'CIABJ', port_of_discharge: 'VNSGN', payment_method: null });
    expect(row(5).warnings.join(' ')).toMatch(/several methods/);
    expect(row(6).deal).toMatchObject({ commodity_id: 'CY-RCN', port_of_discharge: 'INTUT', payment_method: 'cad' });
    expect(row(9).deal).toMatchObject({ commodity_id: 'CY-KERNEL', commercial_status: 'cancelled', payment_method: 'letter_of_credit', port_of_discharge: 'DEHAM' });
    expect(row(5).shipment).toMatchObject({ vessel_name: 'FICTIVE STAR', voyage_number: '012E', bill_of_lading_reference: 'BL-FICT-0001', container_count: 2, estimated_arrival: '2026-04-20', shipment_status: 'departed' });
    expect(row(5).booking).toMatchObject({ booking_reference: 'BKG-FICT-0001', booking_status: 'received', number_of_containers: 2 });
    expect(row(5).containers).toEqual([
      { number: 'FICU9900018', valid: true },
      { number: 'FICU9900023', valid: true },
    ]);
    expect(row(8).shipment?.container_count).toBe(2); // "2" in the containers column is a count
    const pc = row(5).contracts.find((c) => c.direction === 'purchase')!;
    expect(pc.values).toMatchObject({ contract_reference: 'PC-FICT-001', unit_price: 1190.5, incoterm: 'FOB', shipment_period_start: '2026-03-01', shipment_period_end: '2026-03-31', contract_status: 'received', internal_signature_status: 'unknown', quality_specifications: 'KOR: 47' });
    expect(row(9).contracts.map((c) => c.direction)).toEqual(['sale']);
  });

  it('keeps the sheet reference when unique, otherwise gives the next one', () => {
    expect(row(5).reference).toEqual({ value: 'ACH-26-001', source: 'sheet', note: null });
    expect(row(8).reference.value).toBe('ACH-26-003');
    expect(row(10).reference).toMatchObject({ value: 'DEMO-2026-0045', source: 'generated' });
    expect(row(10).notes).toContain('Reference in the sheet: ACH-26-003');
  });

  it('matches companies safely, groups spellings, and flags possible duplicates', () => {
    const bandama = plan.companies.find((c) => c.matchedName === 'Bandama Noix SARL (Demo)')!;
    expect(bandama).toMatchObject({ action: 'link', companyId: companyId(db, 'Bandama Noix SARL (Demo)'), rows: [5, 6] });
    expect(bandama.spellings.sort()).toEqual(['BANDAMA NOIX S.A.R.L.', 'Bandama Noix']);
    const savanne = plan.companies.find((c) => c.name.toLowerCase() === 'savanne agro collect')!;
    expect(savanne).toMatchObject({ action: 'create', companyId: null, rows: [8, 10] });
    expect(savanne.possibleDuplicates).toEqual([{ companyId: companyId(db, 'Savane Agro Collect (Demo)'), name: 'Savane Agro Collect (Demo)', reason: expect.stringMatching(/similar spelling/) }]);
    expect(row(8).supplierKey).toBe(savanne.key);
    expect(row(10).supplierKey).toBe(savanne.key);
    expect(plan.companies.find((c) => c.name === 'Kossou Anacarde Coop (fictive)')).toMatchObject({ action: 'create', roles: ['supplier'] });
  });

  it('applies a user decision to link a possible duplicate', () => {
    const savanneKey = plan.companies.find((c) => c.name.toLowerCase() === 'savanne agro collect')!.key;
    const linked = prepare(csvBytes(), SUIVI_CSV_FILENAME, db, { companyDecisions: { [savanneKey]: { action: 'link', companyId: companyId(db, 'Savane Agro Collect (Demo)') } } }).plan;
    const c = linked.companies.find((x) => x.key === savanneKey)!;
    expect(c).toMatchObject({ action: 'link', decidedBy: 'user', matchedName: 'Savane Agro Collect (Demo)' });
    expect(c.alternativeNamesToAdd.sort()).toEqual(['SAVANNE AGRO COLLECT', 'Savanne Agro Collect']);
    expect(linked.counts.companiesToCreate).toBe(1);
  });

  it('writes notes starting with the source row, and keeps unmapped content', () => {
    expect(row(5).notes.split('\n')).toEqual(['Imported from suivi-dossiers-fictif.csv row 5', 'Status (sheet): Embarqué', 'Shipment period: mars 2026', 'Quality: KOR: 47', 'Lot unique']);
    const xlsx = prepare(buildSuiviXlsx(), SUIVI_XLSX_FILENAME, db).plan;
    expect(xlsx.rows[0].notes).toContain('Other columns: Assuré: TRUE');
    const without = prepare(buildSuiviXlsx(), SUIVI_XLSX_FILENAME, db, { keepIgnoredColumnsInNotes: false }).plan;
    expect(without.rows[0].notes).not.toContain('Assuré');
  });

  it('lets the user untick rows', () => {
    const p = prepare(csvBytes(), SUIVI_CSV_FILENAME, db, { excludeRows: [8] }).plan;
    expect(p.rows.find((r) => r.rowNumber === 8)).toMatchObject({ status: 'skip', skipReason: 'excluded' });
    expect(p.counts.toImport).toBe(4);
  });
});

describe('buildImportPlan — XLSX fixture', () => {
  it('gives the same deals as the CSV, with real dates where Excel stored them', () => {
    const db = demo();
    const csv = prepare(csvBytes(), SUIVI_CSV_FILENAME, db).plan;
    const xlsx = prepare(buildSuiviXlsx(), SUIVI_XLSX_FILENAME, db).plan;
    expect(xlsx.sheetName).toBe('Suivi 2026');
    expect(xlsx.rows.map((r) => [r.rowNumber, r.status])).toEqual(csv.rows.map((r) => [r.rowNumber, r.status]));
    const keys = ['commodity_id', 'contracted_purchase_quantity', 'purchase_price_per_unit', 'selling_price_per_unit', 'currency', 'purchase_incoterm', 'sales_incoterm', 'port_of_loading', 'port_of_discharge'] as const;
    const pick = (d: Record<string, unknown>) => Object.fromEntries(keys.map((k) => [k, d[k]]));
    for (const [a, b] of csv.rows.map((r, i) => [r, xlsx.rows[i]] as const)) expect(pick(b.deal)).toEqual(pick(a.deal));
    // Row 9: a real Excel date in the file, ambiguous as text in the CSV.
    expect(xlsx.rows.find((r) => r.rowNumber === 9)!.deal.agreement_date).toBe('2026-05-12');
    expect(xlsx.rows.find((r) => r.rowNumber === 6)!.deal.agreement_date).toBeNull(); // typed as text in Excel too
  });
});

describe('buildImportPlan — rules on small sheets', () => {
  const table = (csv: string, filename = 'petit.csv'): ImportTable => readTable(strToU8(csv), filename);
  const plan = (csv: string, options: Partial<ImportOptions> = {}, db: Db = demo()) => {
    const t = table(csv);
    const h = detectHeaderRow(t.sheets[0].rows);
    return buildImportPlan(t, suggestMapping(h.headers, t.sheets[0].rows.slice(h.index + 1)), db, { today: TODAY, ...options });
  };

  it('recognises a totals row by its sum when it has no label', () => {
    const p = plan('Fournisseur;Qté;Prix achat\nBandama Noix;100;1 190,50\nBandama Noix;150;1 180,00\n;250;\n');
    expect(p.rows.map((r) => r.skipReason)).toEqual([null, null, 'total']);
    expect(p.rows[2].message).toMatch(/sum of the rows above/);
  });

  it('does not place a price whose side is not stated in a purchase-and-sale deal', () => {
    const csv = 'Client;Qté;Prix;Devise\nMekong Cashew;100;1365;USD\n';
    const b2b = plan(csv);
    expect(b2b.rows[0].deal.purchase_price_per_unit).toBeNull();
    expect(b2b.rows[0].deal.selling_price_per_unit).toBeNull();
    expect(b2b.rows[0].warnings.join(' ')).toMatch(/does not say purchase or sale/);
    expect(b2b.rows[0].notes).toContain('The price (sheet, side not stated): 1365 USD');
    const sale = plan(csv, { defaultDealType: 'sale' });
    expect(sale.rows[0].deal).toMatchObject({ selling_price_per_unit: 1365, contracted_sales_quantity: 100, contracted_purchase_quantity: null });
  });

  it('warns about missing currency and unit instead of inventing them', () => {
    const p = plan('Fournisseur;Produit;Qté;Prix achat\nBandama Noix;RCN;100;1190\n');
    expect(p.rows[0].deal.currency).toBeNull();
    expect(p.rows[0].warnings.join(' ')).toMatch(/No currency is stated/);
    expect(p.rows[0].deal.quantity_unit).toBe('MT'); // createDeal's rule: the commodity's usual unit…
    expect(p.rows[0].warnings.join(' ')).toMatch(/No unit is written.*Check it/); // …shown as a warning
  });

  it('records payments with the amount due from the contract value', () => {
    const p = plan('Fournisseur;Client;Qté;Prix achat (USD/MT);Prix vente (USD/MT);Avance payée;Montant reçu\nBandama Noix;Mekong Cashew;100;1 000,00;1 200,00;30 000,00;120 000,00\n');
    expect(p.rows[0].payments).toEqual([
      { direction: 'outgoing', values: expect.objectContaining({ amount_paid: 30000, amount_due: 100000, payment_status: 'partially_paid', currency: 'USD' }) },
      { direction: 'incoming', values: expect.objectContaining({ amount_paid: 120000, amount_due: 120000, payment_status: 'paid', currency: 'USD' }) },
    ]);
  });

  it('flags similar new names inside the same file', () => {
    const p = plan('Fournisseur;Produit\nKoffi Cajou Export;RCN\nKofi Cajou Export;RCN\n', {}, demo());
    expect(p.companies).toHaveLength(2);
    expect(p.companies[0].possibleDuplicates[0].reason).toMatch(/also in this file/);
  });
});

describe('applyImportPlan', () => {
  function setup() {
    const store = new TradeStore(demo(), { now: () => new Date(`${TODAY}T09:00:00Z`) });
    return store;
  }

  it('writes every proposed record in one transaction, with "Imported from" notes', () => {
    const store = setup();
    const before = store.getDb();
    const { plan } = prepare(csvBytes(), SUIVI_CSV_FILENAME, before);
    const result = applyImportPlan(store, plan, { today: TODAY });
    expect(result.counts).toMatchObject({ deals: 5, companiesCreated: 2, companiesUpdated: 0, contracts: 4, shipments: 5, bookings: 1, containers: 2, payments: 0, rowsSkipped: 4, rowsWithErrors: 0 });
    const db = store.getDb();
    expect(db.deals.length - before.deals.length).toBe(5);
    expect(db.companies.length - before.companies.length).toBe(2);
    expect(result.deals.map((d) => d.dealReference)).toEqual(['ACH-26-001', 'ACH-26-002', 'ACH-26-003', 'ACH-26-004', 'DEMO-2026-0045']);

    const d1 = db.deals.find((d) => d.deal_reference === 'ACH-26-001')!;
    expect(d1).toMatchObject({ supplier_id: companyId(db, 'Bandama Noix SARL (Demo)'), customer_id: companyId(db, 'Mekong Cashew Processing Co. (Demo)'), purchase_contract_value: 357150, sales_contract_value: 409500, creation_date: TODAY, deal_name: 'ACH-26-001 - RCN - Mekong Cashew Processing Co. (Demo)' });
    expect(d1.notes?.startsWith('Imported from suivi-dossiers-fictif.csv row 5')).toBe(true);
    const lot = db.shipments.find((s) => s.deal_id === d1.deal_id)!;
    expect(lot).toMatchObject({ shipment_reference: 'ACH-26-001-1', vessel_name: 'FICTIVE STAR', bill_of_lading_reference: 'BL-FICT-0001', original_eta: '2026-04-20', shipment_status: 'departed' });
    const booking = db.bookings.find((b) => b.deal_id === d1.deal_id)!;
    expect(booking).toMatchObject({ booking_reference: 'BKG-FICT-0001', shipment_id: lot.shipment_id });
    expect(lot.booking_id).toBe(booking.booking_id);
    expect(db.containers.filter((c) => c.deal_id === d1.deal_id).map((c) => c.container_number)).toEqual(['FICU9900018', 'FICU9900023']);
    expect(db.contracts.filter((c) => c.deal_id === d1.deal_id).map((c) => [c.contract_direction, c.contract_reference, c.total_value])).toEqual([
      ['purchase', 'PC-FICT-001', 357150],
      ['sale', 'SC-FICT-001', 409500],
    ]);

    // Every record created by the import carries the note.
    const created = db.activityLog.filter((l) => l.action === 'created' && l.source === 'import:suivi-dossiers-fictif.csv');
    expect(created.length).toBeGreaterThan(20);
    for (const l of created) {
      const table = l.entity_type as 'deals';
      const rec = (db[table] as { notes: string | null }[]).find((r) => Object.values(r).includes(l.entity_id as string));
      expect(rec?.notes ?? '', `${l.entity_type} ${l.entity_id}`).toMatch(/Imported from suivi-dossiers-fictif\.csv rows? \d/);
    }
    const kossou = db.companies.find((c) => c.company_name === 'Kossou Anacarde Coop (fictive)')!;
    expect(kossou).toMatchObject({ roles: ['supplier'], notes: 'Imported from suivi-dossiers-fictif.csv row 9' });
    const savanne = db.companies.find((c) => c.company_name.toLowerCase() === 'savanne agro collect')!;
    expect(savanne.alternative_names.map((n) => n.toLowerCase())).toEqual(['savanne agro collect']);
    expect(db.deals.find((d) => d.deal_reference === 'ACH-26-004')!.commercial_status).toBe('cancelled');
  });

  it('does not import the same rows twice', () => {
    const store = setup();
    applyImportPlan(store, prepare(csvBytes(), SUIVI_CSV_FILENAME, store.getDb()).plan, { today: TODAY });
    const again = prepare(csvBytes(), SUIVI_CSV_FILENAME, store.getDb()).plan;
    expect(again.counts.toImport).toBe(0);
    expect(again.counts.skipped.already_imported).toBe(5);
    expect(again.rows[0].message).toBe('Already imported from suivi-dossiers-fictif.csv (row 5).');
  });

  it('keeps nothing when one write fails', () => {
    const store = setup();
    const before = store.getDb();
    const { plan } = prepare(csvBytes(), SUIVI_CSV_FILENAME, before);
    const broken = structuredClone(plan);
    broken.rows[4].contracts = [{ direction: 'sale', values: { contract_status: 'not-a-status' as never } }];
    expect(() => applyImportPlan(store, broken, { today: TODAY })).toThrow(/Invalid contracts record/);
    expect(store.getDb()).toBe(before);
  });

  it('adds missing roles and spellings to linked companies', () => {
    const store = setup();
    const db = store.getDb();
    const { plan } = prepare(strToU8('Client;Produit\nBANDAMA NOIX S.A.R.L.;RCN\n'), 'clients.csv', db);
    expect(plan.companies[0]).toMatchObject({ action: 'link', rolesToAdd: ['customer'], alternativeNamesToAdd: [] });
    const r = applyImportPlan(store, plan, { today: TODAY });
    expect(r.counts.companiesUpdated).toBe(1);
    expect(store.getDb().companies.find((c) => c.company_name === 'Bandama Noix SARL (Demo)')!.roles).toEqual(['supplier', 'customer']);
  });

  it('never modifies the original file', () => {
    for (const [bytes, name] of [
      [csvBytes(), SUIVI_CSV_FILENAME],
      [buildSuiviXlsx(), SUIVI_XLSX_FILENAME],
    ] as const) {
      const copy = bytes.slice();
      const store = setup();
      const { plan } = prepare(bytes, name, store.getDb());
      applyImportPlan(store, plan, { today: TODAY });
      expect(bytes).toEqual(copy);
    }
    expect(importedFromNote('a.csv', [3, 5])).toBe('Imported from a.csv rows 3, 5');
  });
});
