import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyDb, TABLES, type Db, type TableName } from '@/lib/domain/schemas';
import { derivedDealColumns } from '@/lib/export/derived';
import { defaultSettings, readSettings, settingsToRows } from '@/lib/settings';
import { cellsToRow, decodeCell, encodeCell, guardText, rowToCells, serialToIso, unguardText } from '@/lib/sheets/codec';
import { columnLetter, headerRow, rowRange, worksheetDef } from '@/lib/sheets/schema';
import { backoffDelay, FACT_COLUMNS, InMemoryTransport, runSync, storeSink, type SyncReport } from '@/lib/sheets/sync';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';
const NOW = `${TODAY}T10:00:00.000Z`;
const quiet = { sleep: async () => {}, random: () => 0.5 };

describe('codec', () => {
  it('round-trips every demo row of every table through sheet cells', () => {
    const db = buildDemoDb(TODAY);
    for (const t of Object.keys(TABLES) as TableName[]) {
      const header = headerRow(t);
      for (const row of db[t] as unknown as Record<string, unknown>[]) {
        const back = cellsToRow(t, header, rowToCells(t, row));
        expect(back.errors, t).toEqual([]);
        expect(back.values, `${t} ${row[TABLES[t].idField]}`).toEqual(row);
      }
    }
  });

  it('guards text that could become a formula and strips the guard on reading', () => {
    const kind = { kind: 'string' as const, nullable: true };
    for (const s of ['=IMPORTXML("http://x")', '+225 07', '-5% discount', '@SUM(A1)', "'quoted'"]) {
      const cell = encodeCell(kind, s);
      expect(typeof cell === 'string' && cell.startsWith("'")).toBe(true);
      expect(decodeCell({ kind, date: null }, cell)).toEqual({ ok: true, value: s });
    }
    expect(guardText('Abidjan')).toBe('Abidjan');
    expect(unguardText("'=1")).toBe('=1');
  });

  it('writes lists, JSON, booleans and numbers in the agreed formats', () => {
    expect(encodeCell({ kind: 'list', nullable: false }, ['USD', 'XOF'])).toBe('USD; XOF');
    expect(encodeCell({ kind: 'list', nullable: false }, [])).toBeNull();
    // An item that itself contains ";" would be split on reading: such lists are written as JSON
    const tricky = ['Freight total from the rate (10 × 1,850); no total stated', 'second'];
    const cell = encodeCell({ kind: 'list', nullable: false }, tricky);
    expect(cell).toBe(JSON.stringify(tricky));
    expect(decodeCell({ kind: { kind: 'list', nullable: false }, date: null }, cell)).toEqual({ ok: true, value: tricky });
    expect(encodeCell({ kind: 'boolean', nullable: false }, true)).toBe(true);
    expect(encodeCell({ kind: 'json', nullable: false }, [{ a: 1 }])).toBe('[{"a":1}]');
    expect(encodeCell({ kind: 'number', nullable: true }, -12.5)).toBe(-12.5);
  });

  it('reads what people type in Google Sheets, and reports what it cannot read', () => {
    const num = { kind: { kind: 'number' as const, nullable: true }, date: null };
    expect(decodeCell(num, '1 234,5')).toEqual({ ok: true, value: 1234.5 });
    expect(decodeCell(num, '')).toEqual({ ok: true, value: null }); // empty = unknown, never zero
    expect(decodeCell(num, 'abc').ok).toBe(false);
    const bool = { kind: { kind: 'boolean' as const, nullable: false }, date: null };
    expect(decodeCell(bool, 'VRAI')).toEqual({ ok: true, value: true });
    expect(decodeCell(bool, 'maybe').ok).toBe(false);
    const day = { kind: { kind: 'string' as const, nullable: true }, date: 'day' as const };
    expect(decodeCell(day, 46357)).toEqual({ ok: true, value: '2026-12-01' }); // serial date typed in the sheet
    expect(serialToIso(46357.5, 'datetime')).toBe('2026-12-01T12:00:00.000Z');
    const list = { kind: { kind: 'list' as const, nullable: false }, date: null };
    expect(decodeCell(list, ' a ;b;; c ')).toEqual({ ok: true, value: ['a', 'b', 'c'] });
  });

  it('describes worksheets from the schemas', () => {
    const deals = worksheetDef('deals');
    expect(deals.sheet).toBe('Deals');
    expect(deals.columns.find((c) => c.name === 'expected_shipment_date')?.date).toBe('day');
    expect(deals.columns.find((c) => c.name === 'estimated_gross_profit')?.system).toBe(true);
    expect(deals.columns.find((c) => c.name === 'notes')?.system).toBe(false);
    expect(columnLetter(0)).toBe('A');
    expect(columnLetter(26)).toBe('AA');
    expect(rowRange("Tracking Events", 5, 3)).toBe("'Tracking Events'!A5:C5");
  });
});

// ---------------------------------------------------------------------------- sync

function setup() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(NOW) });
  const transport = new InMemoryTransport();
  const sink = storeSink(store);
  const settings = readSettings(store.getDb().settings, TODAY);
  const sync = (base: Db | null, extra: Partial<Parameters<typeof runSync>[0]> = {}) =>
    runSync({ transport, sink, base, now: NOW, derived: (db) => ({ deals: derivedDealColumns(db, TODAY, settings) }), retry: quiet, ...extra });
  return { store, transport, sync };
}

async function initialised() {
  const s = setup();
  const first = await s.sync(null);
  return { ...s, base: first.base, first };
}

const booking = (store: TradeStore, ref: string) => store.getDb().bookings.find((b) => b.booking_reference === ref)!;

describe('sync', () => {
  it('fills an empty spreadsheet: headers, then every record', async () => {
    const { store, transport, first } = await initialised();
    const db = store.getDb();
    expect(first.conflicts).toEqual([]);
    expect(first.invalid).toEqual([]);
    for (const t of Object.keys(TABLES) as TableName[]) {
      const grid = transport.sheets[TABLES[t].sheet];
      expect(grid[0], t).toEqual(headerRow(t));
      expect(grid.length - 1, t).toBe(db[t].length);
    }
    // One update (header) and one append per sheet, nothing more
    const writes = transport.calls.filter((c) => c.op !== 'read');
    expect(writes.length).toBe(Object.keys(TABLES).length * 2);
  });

  it('applies an edit made in the sheet, even after the rows were sorted', async () => {
    const { store, transport, sync, base } = await initialised();
    const b = booking(store, 'DMB-260031');
    transport.sortRows('Bookings', 'vessel_name', 'desc');
    transport.insertRow('Bookings', {}, 1); // an empty row typed above the data
    transport.setCell('Bookings', 'booking_id', b.booking_id, 'vessel_name', 'DEMO NEW VESSEL');
    const report = await sync(base);
    expect(report.conflicts).toEqual([]);
    expect(report.applied.patched).toBe(1);
    const after = booking(store, 'DMB-260031');
    expect(after.vessel_name).toBe('DEMO NEW VESSEL');
    expect(after.record_version).toBe(b.record_version + 1);
    const log = store.getDb().activityLog.filter((l) => l.entity_id === b.booking_id && l.field === 'vessel_name');
    expect(log.at(-1)?.actor).toBe('sheet_edit');
    // The sheet now holds the new version number, on whatever row the booking sits
    expect(transport.getCell('Bookings', 'booking_id', b.booking_id, 'record_version')).toBe(after.record_version);
    // Running again changes nothing
    const again = await sync(report.base);
    expect(again.applied.patched).toBe(0);
    expect(again.rowsUpdated).toBe(0);
  });

  it('two devices stop writing once they agree, whatever their version numbers', async () => {
    let clock = NOW;
    const device = (db: Db) => ({ store: new TradeStore(db, { now: () => new Date(clock) }), base: null as Db | null });
    const a = device(buildDemoDb(TODAY));
    const transport = new InMemoryTransport();
    const sync = async (d: ReturnType<typeof device>) => {
      const r = await runSync({ transport, sink: storeSink(d.store), base: d.base, now: clock, retry: quiet });
      d.base = r.base;
      return r;
    };
    await sync(a);
    const b = device({ ...emptyDb(), settings: a.store.getDb().settings });
    b.base = b.store.getDb();
    await sync(b);

    clock = `${TODAY}T11:00:00.000Z`;
    const id = a.store.getDb().bookings[0].booking_id;
    a.store.update('bookings', id, { notes: 'Depuis l’ordinateur' }, { actor: 'user', source: 'test' });
    a.store.update('bookings', id, { notes: 'Corrigé' }, { actor: 'user', source: 'test' });
    expect((await sync(a)).rowsUpdated).toBe(1);
    clock = `${TODAY}T11:03:00.000Z`;
    for (let i = 0; i < 3; i++) for (const d of [b, a]) expect((await sync(d)).rowsUpdated).toBe(0);
    expect(b.store.get('bookings', id)!.notes).toBe('Corrigé');

    // A change on the second device still reaches the first, and is written once.
    b.store.update('bookings', id, { notes: 'Depuis le téléphone' }, { actor: 'user', source: 'test' });
    const writes: number[] = [];
    for (const d of [b, a, b, a]) writes.push((await sync(d)).rowsUpdated);
    expect(writes).toEqual([1, 0, 0, 0]);
    expect(a.store.get('bookings', id)!.notes).toBe('Depuis le téléphone');
  });

  it('reports a conflict when the same field changed on both sides, and overwrites neither', async () => {
    const { store, transport, sync, base } = await initialised();
    const b = booking(store, 'DMB-260038');
    store.update('bookings', b.booking_id, { notes: 'Changed in TradeDesk' }, { actor: 'user', source: 'test' });
    transport.setCell('Bookings', 'booking_id', b.booking_id, 'notes', 'Changed in the sheet');
    const report = await sync(base);
    expect(report.conflicts).toHaveLength(1);
    const c = report.conflicts[0];
    expect(c).toMatchObject({ table: 'bookings', id: b.booking_id, field: 'notes', sheetValue: 'Changed in the sheet', localValue: 'Changed in TradeDesk', baseValue: null, reason: 'both_changed' });
    expect(c.localVersion).toBe(b.record_version + 1);
    expect(c.baseVersion).toBe(b.record_version);
    expect(booking(store, 'DMB-260038').notes).toBe('Changed in TradeDesk');
    expect(transport.getCell('Bookings', 'booking_id', b.booking_id, 'notes')).toBe('Changed in the sheet');
    // Still a conflict on the next run, until someone decides
    const again = await sync(report.base);
    expect(again.conflicts.map((x) => x.field)).toEqual(['notes']);
  });

  it('merges different fields changed on each side', async () => {
    const { store, transport, sync, base } = await initialised();
    const b = booking(store, 'DMB-260044');
    store.update('bookings', b.booking_id, { notes: 'Local note' }, { actor: 'user', source: 'test' });
    transport.setCell('Bookings', 'booking_id', b.booking_id, 'voyage_number', '044W');
    const report = await sync(base);
    expect(report.conflicts).toEqual([]);
    expect(booking(store, 'DMB-260044')).toMatchObject({ notes: 'Local note', voyage_number: '044W' });
    expect(transport.getCell('Bookings', 'booking_id', b.booking_id, 'notes')).toBe('Local note');
  });

  it('never takes system columns from the sheet', async () => {
    const { store, transport, sync, base } = await initialised();
    const deal = store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0031')!;
    const expectedGp = transport.getCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit');
    expect(expectedGp).toBe(41100);
    transport.setCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit', 999999);
    transport.setCell('Deals', 'deal_id', deal.deal_id, 'record_version', 77);
    transport.setCell('Deals', 'deal_id', deal.deal_id, 'created_at', '2020-01-01T00:00:00.000Z');
    const report = await sync(base);
    expect(report.applied.patched).toBe(0);
    const after = store.getDb().deals.find((d) => d.deal_id === deal.deal_id)!;
    expect(after.record_version).toBe(deal.record_version);
    expect(after.created_at).toBe(deal.created_at);
    expect(transport.getCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit')).toBe(41100);
    expect(transport.getCell('Deals', 'deal_id', deal.deal_id, 'record_version')).toBe(deal.record_version);
    expect(report.notes.some((n) => n.kind === 'system_column_ignored' && n.detail.includes('created_at'))).toBe(true);
  });

  it('still ignores and restores hand edits to the file hash and Drive ids of a record that exists locally', async () => {
    const { store, transport, sync } = setup();
    const doc = store.getDb().documents[0];
    store.update('documents', doc.document_id, { file_hash: 'a'.repeat(64), drive_file_id: 'drive-file-1' }, { actor: 'system', source: 'test' });
    const deal = store.getDb().deals[0];
    store.update('deals', deal.deal_id, { drive_folder_id: 'drive-folder-1' }, { actor: 'system', source: 'test' });
    const { base } = await sync(null);
    transport.setCell('Documents', 'document_id', doc.document_id, 'file_hash', 'b'.repeat(64));
    transport.setCell('Documents', 'document_id', doc.document_id, 'drive_file_id', 'someone-elses-file');
    transport.setCell('Documents', 'document_id', doc.document_id, 'stored_filename', 'renamed.pdf');
    transport.setCell('Deals', 'deal_id', deal.deal_id, 'drive_folder_id', 'another-folder');
    const report = await sync(base);
    expect(report.applied.patched).toBe(0);
    const d = store.getDb().documents.find((x) => x.document_id === doc.document_id)!;
    expect(d).toMatchObject({ file_hash: 'a'.repeat(64), drive_file_id: 'drive-file-1', stored_filename: doc.stored_filename });
    expect(store.getDb().deals.find((x) => x.deal_id === deal.deal_id)!.drive_folder_id).toBe('drive-folder-1');
    expect(transport.getCell('Documents', 'document_id', doc.document_id, 'file_hash')).toBe('a'.repeat(64));
    expect(transport.getCell('Documents', 'document_id', doc.document_id, 'drive_file_id')).toBe('drive-file-1');
    expect(transport.getCell('Deals', 'deal_id', deal.deal_id, 'drive_folder_id')).toBe('drive-folder-1');
    const ignored = report.notes.filter((n) => n.kind === 'system_column_ignored').map((n) => n.detail);
    for (const col of ['file_hash', 'drive_file_id', 'stored_filename', 'drive_folder_id']) expect(ignored.some((t) => t.includes(`"${col}"`)), col).toBe(true);
  });

  it('a second device importing the workbook keeps the facts (file hash, Drive ids, dates, version) and recomputes derived columns', async () => {
    // The laptop: documents with their original's hash and Drive copy, a deal with its Drive folder.
    const laptop = setup();
    const doc = laptop.store.getDb().documents[0];
    laptop.store.update('documents', doc.document_id, { file_hash: 'c'.repeat(64), drive_file_id: 'drive-file-9', drive_file_url: 'https://drive.google.com/file/d/drive-file-9' }, { actor: 'system', source: 'test' });
    const deal = laptop.store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0031')!;
    laptop.store.update('deals', deal.deal_id, { drive_folder_id: 'drive-folder-31' }, { actor: 'system', source: 'test' });
    await laptop.sync(null);
    // Someone typed over a computed figure in the sheet.
    laptop.transport.setCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit', 999999);

    // The phone: an empty workspace (Settings only) synchronised with the same workbook.
    const phone = new TradeStore({ ...emptyDb(), settings: settingsToRows(defaultSettings(TODAY)) }, { now: () => new Date('2026-12-02T08:00:00.000Z') });
    const settings = readSettings(phone.getDb().settings, TODAY);
    const report = await runSync({ transport: laptop.transport, sink: storeSink(phone), base: phone.getDb(), now: '2026-12-02T08:00:00.000Z', derived: (db) => ({ deals: derivedDealColumns(db, TODAY, settings) }), retry: quiet });
    expect(report.invalid).toEqual([]);
    expect(report.conflicts).toEqual([]);

    const src = laptop.store.getDb();
    const got = phone.getDb();
    const srcDoc = src.documents.find((d) => d.document_id === doc.document_id)!;
    const gotDoc = got.documents.find((d) => d.document_id === doc.document_id)!;
    for (const col of FACT_COLUMNS) {
      if (col in srcDoc) expect((gotDoc as Record<string, unknown>)[col], `documents.${col}`).toEqual((srcDoc as Record<string, unknown>)[col]);
    }
    expect(gotDoc).toMatchObject({ file_hash: 'c'.repeat(64), drive_file_id: 'drive-file-9', drive_file_url: 'https://drive.google.com/file/d/drive-file-9', record_version: srcDoc.record_version, created_at: srcDoc.created_at });
    const srcDeal = src.deals.find((d) => d.deal_id === deal.deal_id)!;
    const gotDeal = got.deals.find((d) => d.deal_id === deal.deal_id)!;
    expect(gotDeal).toMatchObject({ drive_folder_id: 'drive-folder-31', record_version: srcDeal.record_version, created_at: srcDeal.created_at, updated_at: srcDeal.updated_at });
    // Every record keeps its version and dates, not "version 1, created now".
    for (const c of got.contacts) expect(c.created_at).toBe(src.contacts.find((x) => x.contact_id === c.contact_id)!.created_at);
    // The computed figure is computed locally and the sheet corrected.
    expect(laptop.transport.getCell('Deals', 'deal_id', deal.deal_id, 'estimated_gross_profit')).toBe(41100);
    // Nothing else needs writing afterwards.
    const again = await runSync({ transport: laptop.transport, sink: storeSink(phone), base: report.base, now: '2026-12-02T08:05:00.000Z', derived: (db) => ({ deals: derivedDealColumns(db, TODAY, settings) }), retry: quiet });
    expect(again.rowsUpdated + again.rowsAppended).toBe(0);
    expect(again.applied).toMatchObject({ patched: 0, inserted: 0 });
  });

  it('a row typed by hand with unusable system values gets version 1 and the sync time', async () => {
    const { store, transport, sync, base } = await initialised();
    const company = store.getDb().companies[0];
    transport.insertRow('Contacts', { contact_id: 'PC-SHEET-2', company_id: company.company_id, full_name: 'Hand Typed (Demo)', archived: false, record_version: 0, created_at: 'yesterday', updated_at: '' });
    const report = await sync(base);
    expect(report.invalid).toEqual([]);
    expect(store.getDb().contacts.find((c) => c.contact_id === 'PC-SHEET-2')).toMatchObject({ record_version: 1, created_at: NOW, updated_at: NOW });
  });

  it('reports invalid rows with their row number and leaves them untouched', async () => {
    const { store, transport, sync, base } = await initialised();
    const [d1, d2] = store.getDb().deals;
    transport.setCell('Deals', 'deal_id', d1.deal_id, 'contracted_purchase_quantity', 'about 500');
    transport.setCell('Deals', 'deal_id', d2.deal_id, 'priority', 'super urgent');
    transport.insertRow('Contacts', { full_name: 'Person without id' });
    const report = await sync(base);
    const bad = report.invalid.map((i) => ({ sheet: i.sheet, id: i.id, row: i.rowNumber, msg: i.messages.join(' ') }));
    expect(bad).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sheet: 'Deals', id: d1.deal_id, msg: expect.stringContaining('contracted_purchase_quantity') }),
        expect.objectContaining({ sheet: 'Deals', id: d2.deal_id, msg: expect.stringContaining('priority') }),
        expect.objectContaining({ sheet: 'Contacts', id: null, row: 2 }),
      ]),
    );
    expect(bad.every((b) => b.row >= 2)).toBe(true);
    // Local records unchanged; the typed values stay in the sheet for the person to fix
    expect(store.getDb().deals.find((d) => d.deal_id === d1.deal_id)!.contracted_purchase_quantity).toBe(d1.contracted_purchase_quantity);
    expect(transport.getCell('Deals', 'deal_id', d1.deal_id, 'contracted_purchase_quantity')).toBe('about 500');
    expect(transport.getCell('Deals', 'deal_id', d2.deal_id, 'priority')).toBe('super urgent');
  });

  it('never replaces a value with an emptied cell', async () => {
    const { store, transport, sync, base } = await initialised();
    const c = store.getDb().companies.find((x) => x.city === 'Korhogo')!;
    transport.setCell('Companies', 'company_id', c.company_id, 'city', '');
    const report = await sync(base);
    expect(report.conflicts).toEqual([expect.objectContaining({ id: c.company_id, field: 'city', reason: 'cleared_in_sheet', localValue: 'Korhogo' })]);
    expect(store.getDb().companies.find((x) => x.company_id === c.company_id)!.city).toBe('Korhogo');
  });

  it('imports a valid row typed in the sheet, and writes back a deleted row', async () => {
    const { store, transport, sync, base } = await initialised();
    const company = store.getDb().companies[0];
    transport.insertRow('Contacts', { contact_id: 'PC-SHEET-1', company_id: company.company_id, full_name: 'Typed In Sheet (Demo)', email: 'typed@example.com', archived: false });
    const victim = store.getDb().contacts[0];
    transport.deleteRow('Contacts', 'contact_id', victim.contact_id);
    const report: SyncReport = await sync(base);
    const imported = store.getDb().contacts.find((x) => x.contact_id === 'PC-SHEET-1');
    expect(imported).toMatchObject({ full_name: 'Typed In Sheet (Demo)', record_version: 1, alternative_emails: [] });
    expect(report.notes.some((n) => n.kind === 'row_restored' && n.id === victim.contact_id)).toBe(true);
    expect(transport.getCell('Contacts', 'contact_id', victim.contact_id, 'full_name')).toBe(victim.full_name);
    expect(transport.getCell('Contacts', 'contact_id', 'PC-SHEET-1', 'created_at')).toBe(NOW);
  });

  it('writes formula-like text with a guard and reads it back unchanged', async () => {
    const { store, transport, sync, base } = await initialised();
    const c = store.getDb().companies[1];
    store.update('companies', c.company_id, { notes: '=HYPERLINK("http://evil.example","click")' }, { actor: 'user', source: 'test' });
    const r1 = await sync(base);
    expect(transport.getCell('Companies', 'company_id', c.company_id, 'notes')).toBe(`'=HYPERLINK("http://evil.example","click")`);
    const r2 = await sync(r1.base);
    expect(r2.conflicts).toEqual([]);
    expect(r2.applied.patched).toBe(0);
  });

  it('retries quota and server errors with exponential backoff and jitter', async () => {
    const { transport, sync } = setup();
    transport.failNext(429, 503, 500);
    const delays: number[] = [];
    const report = await sync(null, { retry: { ...quiet, onRetry: (_a, ms) => delays.push(ms) } });
    expect(report.invalid).toEqual([]);
    expect(delays).toEqual([250, 500, 1000]); // random 0.5 × 500 ms × 2^attempt
    expect(backoffDelay(10, { baseMs: 500, maxMs: 30_000, random: () => 1 })).toBe(30_000);
    const t2 = new InMemoryTransport();
    t2.failNext(403);
    await expect(runSync({ transport: t2, sink: storeSink(new TradeStore(buildDemoDb(TODAY))), base: null, now: NOW, retry: quiet })).rejects.toThrow(/403/);
  });

  it('reports duplicated ids instead of guessing which row is right', async () => {
    const { store, transport, sync, base } = await initialised();
    const c = store.getDb().companies[2];
    const grid = transport.sheets.Companies;
    const header = grid[0].map(String);
    const row = grid.find((r) => r[header.indexOf('company_id')] === c.company_id)!;
    grid.push([...row]);
    const report = await sync(base);
    expect(report.notes.some((n) => n.kind === 'duplicate_id' && n.id === c.company_id)).toBe(true);
    expect(report.invalid.some((i) => i.id === c.company_id)).toBe(true);
  });
});
