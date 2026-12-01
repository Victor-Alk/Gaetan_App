import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { columnsOf } from '@/lib/domain/fields';
import { TABLES, type TableName } from '@/lib/domain/schemas';
import { backupJson, checkBackup } from '@/lib/export/backup';
import { csvField, toCsv, UTF8_BOM } from '@/lib/export/csv';
import { databaseWorkbook } from '@/lib/export/workbook';
import { buildXlsx, safeSheetName } from '@/lib/export/xlsx';
import { readSettings } from '@/lib/settings';

const TODAY = '2026-12-01';

/** Cell texts of one row of a worksheet part (inline strings and numbers). */
function rowCells(xml: string, r: number): string[] {
  const row = new RegExp(`<row r="${r}">(.*?)</row>`).exec(xml)?.[1] ?? '';
  return [...row.matchAll(/<c r="[A-Z]+\d+"[^>]*>(?:<is><t[^>]*>(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/g)].map((m) => m[1] ?? m[2]);
}

describe('CSV', () => {
  it('neutralises spreadsheet formulas in text', () => {
    expect(csvField('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
    expect(csvField('+33 1 23')).toBe("'+33 1 23");
    expect(csvField('-2')).toBe("'-2");
    expect(csvField('@cmd')).toBe("'@cmd");
    expect(csvField('\tTAB')).toBe("'\tTAB");
    expect(csvField('\rCR')).toBe(`"'\rCR"`);
    expect(csvField('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    // Real numbers stay numbers
    expect(csvField(-2)).toBe('-2');
    expect(csvField(1234.5)).toBe('1234.5');
  });

  it('quotes per RFC 4180 and writes booleans and empties', () => {
    expect(csvField('Abidjan, CI')).toBe('"Abidjan, CI"');
    expect(csvField('He said "OK"')).toBe('"He said ""OK"""');
    expect(csvField('line 1\nline 2')).toBe('"line 1\nline 2"');
    expect(csvField('plain')).toBe('plain');
    expect(csvField(true)).toBe('TRUE');
    expect(csvField(false)).toBe('FALSE');
    expect(csvField(null)).toBe('');
    expect(csvField(Number.NaN)).toBe('');
  });

  it('starts with a UTF-8 BOM and uses CRLF line ends', () => {
    const csv = toCsv(['ref', 'notes'], [
      ['DEMO-1', 'Côte d’Ivoire'],
      ['DEMO-2', null],
    ]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toBe(`${UTF8_BOM}ref,notes\r\nDEMO-1,Côte d’Ivoire\r\nDEMO-2,\r\n`);
    expect(new TextEncoder().encode(csv).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
  });
});

describe('XLSX builder', () => {
  it('produces a valid zip with the SpreadsheetML parts and safe sheet names', () => {
    const bytes = buildXlsx([
      { name: 'Deals', headers: ['ref', 'qty', 'ok', 'formula'], rows: [['DEMO-1 <A&B>', 500, true, '=1+1']] },
      { name: 'A very long worksheet name that exceeds the limit', headers: ['x'], rows: [] },
      { name: 'Deals', headers: ['dup'], rows: [] },
      { name: 'Q1/Q2: [draft]?', headers: ['y'], rows: [[null]] },
    ]);
    expect(bytes[0]).toBe(0x50); // "PK"
    expect(bytes[1]).toBe(0x4b);
    const files = unzipSync(bytes);
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet4.xml']) {
      expect(files[part], part).toBeDefined();
    }
    const workbook = strFromU8(files['xl/workbook.xml']);
    const names = [...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
    expect(names).toHaveLength(4);
    expect(names[0]).toBe('Deals');
    expect(names[1].length).toBeLessThanOrEqual(31);
    expect(names[2]).toBe('Deals (2)');
    expect(names[3]).not.toMatch(/[:\\/?*[\]]/);
    const types = strFromU8(files['[Content_Types].xml']);
    expect(types).toContain('/xl/worksheets/sheet4.xml');
    expect(strFromU8(files['xl/_rels/workbook.xml.rels'])).toContain('Target="styles.xml"');
    expect(strFromU8(files['xl/styles.xml'])).toContain('<b/>');

    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr">'); // bold header
    expect(sheet).toContain('DEMO-1 &lt;A&amp;B&gt;');
    expect(sheet).toContain('<c r="B2"><v>500</v></c>');
    expect(sheet).toContain('<c r="C2" t="b"><v>1</v></c>');
    expect(sheet).toContain('<c r="D2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>');
    expect(sheet).not.toContain('<f>'); // never a formula
  });

  it('keeps sheet names within Excel rules', () => {
    const used = new Set<string>();
    expect(safeSheetName("'Quoted'", used)).toBe('Quoted');
    expect(safeSheetName('', used)).toBe('Sheet');
    expect(safeSheetName('x'.repeat(40), used)).toHaveLength(31);
  });
});

describe('whole database workbook', () => {
  it('has one worksheet per table with the template sheet names and columns', () => {
    const db = buildDemoDb(TODAY);
    const settings = readSettings(db.settings, TODAY);
    const files = unzipSync(databaseWorkbook(db, TODAY, settings));
    const names = [...strFromU8(files['xl/workbook.xml']).matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    const tables = Object.keys(TABLES) as TableName[];
    expect(names).toEqual(tables.map((t) => TABLES[t].sheet));
    tables.forEach((t, i) => {
      const xml = strFromU8(files[`xl/worksheets/sheet${i + 1}.xml`]);
      expect(rowCells(xml, 1), t).toEqual(columnsOf(t));
      expect((xml.match(/<row r=/g) ?? []).length, t).toBe(db[t].length + 1);
    });
  });

  it('fills engine system columns and encodes lists, JSON and booleans', () => {
    const db = buildDemoDb(TODAY);
    const settings = readSettings(db.settings, TODAY);
    const files = unzipSync(databaseWorkbook(db, TODAY, settings));
    const tables = Object.keys(TABLES) as TableName[];
    const deals = strFromU8(files[`xl/worksheets/sheet${tables.indexOf('deals') + 1}.xml`]);
    const cols = columnsOf('deals');
    const ref = 'DEMO-2026-0031';
    const r = db.deals.findIndex((d) => d.deal_reference === ref) + 2;
    const cells = new RegExp(`<row r="${r}">(.*?)</row>`).exec(deals)![1];
    const all = cells.match(new RegExp(`<c r="[A-Z]+${r}"[^>]*>.*?</c>`, 'g')) ?? [];
    const cell = (name: string) => all.find((c) => c.startsWith(`<c r="${colLetter(cols.indexOf(name))}${r}"`));
    // Expected GP of 0031: 682,500 sale − 590,000 purchase − 49,000 − 1,500 − 900 costs = 41,100 USD
    expect(cell('estimated_gross_profit')).toContain('<v>41100</v>');
    expect(cell('execution_status')).toContain('final_documents');
    expect(cell('booking_required')).toContain('t="b"><v>1</v>');
    const companies = strFromU8(files[`xl/worksheets/sheet${tables.indexOf('companies') + 1}.xml`]);
    expect(companies).toContain('Bandama Noix; BANDAMA NOIX S.A.R.L.');
    const commodities = strFromU8(files[`xl/worksheets/sheet${tables.indexOf('commodities') + 1}.xml`]);
    expect(commodities).toContain('[{&quot;key&quot;:&quot;origin&quot;');
  });
});

function colLetter(i: number): string {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

describe('JSON backup', () => {
  it('round-trips and validates every row', () => {
    const db = buildDemoDb(TODAY);
    const check = checkBackup(backupJson(db, 'demo', `${TODAY}T10:00:00Z`));
    expect(check.ok).toBe(true);
    expect(check.issues).toEqual([]);
    expect(check.db.deals).toHaveLength(db.deals.length);
    expect(check.meta?.workspace).toBe('demo');
  });

  it('reports invalid rows instead of dropping them silently', () => {
    const db = buildDemoDb(TODAY);
    const raw = JSON.parse(backupJson(db, 'local', TODAY));
    raw.db.deals[0].priority = 'whenever';
    raw.db.companies.push({ company_id: 'X' });
    const check = checkBackup(JSON.stringify(raw));
    expect(check.ok).toBe(true);
    expect(check.issues.map((i) => i.table).sort()).toEqual(['companies', 'deals']);
    expect(check.issues.find((i) => i.table === 'deals')!.messages.join(' ')).toMatch(/priority/);
    expect(check.counts.find((c) => c.table === 'deals')).toEqual({ table: 'deals', total: db.deals.length, valid: db.deals.length - 1 });
  });

  it('refuses files that are not backups', () => {
    expect(checkBackup('not json').ok).toBe(false);
    expect(checkBackup('{"hello": 1}').ok).toBe(false);
  });
});

describe('report tables', () => {
  it('build from the demo data with one value per header', async () => {
    const { buildIndex } = await import('@/lib/engine/dbIndex');
    const { allDealViews } = await import('@/lib/engine/workflow');
    const R = await import('@/lib/export/reports');
    const db = buildDemoDb(TODAY);
    const settings = readSettings(db.settings, TODAY);
    const index = buildIndex(db);
    const ctx = { db, index, allViews: allDealViews(index, TODAY, settings, { includeArchived: true }), today: TODAY, settings, lang: 'fr' as const };
    const reports = [
      R.activeDealsReport(ctx),
      R.dealsByPeriodReport(ctx, '2026-11-01', '2026-11-30'),
      R.dealsByCommodityReport(ctx, 'CY-CNSL'),
      R.dealsByCompanyReport(ctx, db.deals[0].supplier_id!, 'supplier'),
      R.outstandingDocumentsReport(ctx),
      R.overdueTasksReport(ctx),
      R.outstandingPaymentsReport(ctx),
      R.shipmentScheduleReport(ctx),
      R.profitabilityReport(ctx, true),
      R.supplierPerformanceReport(ctx),
      R.forwarderPerformanceReport(ctx),
    ];
    for (const r of reports) for (const row of r.rows) expect(row.length, r.id).toBe(r.headers.length);
    expect(reports[0].rows.length).toBe(13); // 14 demo deals minus DEMO-2026-0028 (completed and archived)
    expect(reports[2].rows.map((r) => r[0]).sort()).toEqual(['DEMO-2026-0035', 'DEMO-2026-0039']);
    const prof = reports[8];
    const usd = prof.rows.find((r) => r[0] === 'DEMO-2026-0031')!;
    expect(usd[prof.headers.indexOf('Marge brute prévue')]).toBe(41100);
  });
});
