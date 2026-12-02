import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectHeaderRow, ImportError, pickSheet, readDateCell, readNumberCell, readTable, suggestMapping } from '@/lib/importer';
import { decodeText, detectDelimiter, parseCsv } from '@/lib/importer/csv';
import { normalizeHeader } from '@/lib/importer/mapping';
import { findMonthPeriods } from '@/lib/importer/periods';
import { decimalEvidence, decimalSeparatorOf, readContainersCell, readIncotermCell } from '@/lib/importer/values';
import { classifyFormatCode, excelSerialToIso } from '@/lib/importer/xlsx';
import { buildSuiviXlsx, serial } from '../fixtures/spreadsheets/suivi-dossiers-fictif';

const FIXTURES = new URL('../fixtures/spreadsheets/', import.meta.url);
const csvBytes = () => new Uint8Array(readFileSync(new URL('suivi-dossiers-fictif.csv', FIXTURES)));
const xlsxFileBytes = () => new Uint8Array(readFileSync(new URL('suivi-dossiers-fictif.xlsx', FIXTURES)));

describe('readTable — CSV', () => {
  it('reads the French fixture: BOM, semicolons, quotes, CRLF', () => {
    const t = readTable(csvBytes(), 'suivi-dossiers-fictif.csv');
    expect(t.format).toBe('csv');
    expect(t.delimiter).toBe(';');
    expect(t.encoding).toBe('utf-8');
    const rows = t.sheets[0].rows;
    expect(rows[0][0]).toBe('SUIVI DES DOSSIERS 2026 - DONNÉES FICTIVES'); // no BOM left
    expect(rows[3][5]).toBe('Qté (MT)');
    expect(rows[4][20]).toBe('30% avance T/T; solde CAD'); // delimiter inside quotes
    expect(rows[5][23]).toBe('Date à confirmer avec "Bandama"'); // doubled quotes
    expect(rows[4][6]).toBe('1 190,50'); // kept as written; read per column by the plan
    expect(rows[6].every((c) => c === null)).toBe(true); // empty row kept in place
    expect(rows).toHaveLength(13);
  });

  it('handles commas, tabs, line breaks inside quotes and an Excel "sep=" line', () => {
    const comma = readTable(strToU8('Supplier,Notes,Qty\n"Bandama, Noix","line one\nline two",300\n'), 'a.csv');
    expect(comma.delimiter).toBe(',');
    expect(comma.sheets[0].rows[1]).toEqual(['Bandama, Noix', 'line one\nline two', '300']);
    const tab = readTable(strToU8('Fournisseur\tQté\tPrix\nBandama\t300\t1 190,50\n'), 'a.tsv');
    expect(tab.delimiter).toBe('\t');
    expect(tab.sheets[0].rows[1]).toEqual(['Bandama', '300', '1 190,50']);
    const sep = readTable(strToU8('sep=;\nA;B\n1,5;2,5\n'), 'a.csv');
    expect(sep.delimiter).toBe(';');
    expect(sep.sheets[0].rows).toEqual([
      ['A', 'B'],
      ['1,5', '2,5'],
    ]);
  });

  it('picks the semicolon even when decimals use commas', () => {
    expect(detectDelimiter('Réf;Prix;Qté\nA;1 190,50;300\nB;1 180,25;250,5\n')).toBe(';');
    expect(parseCsv('a;"b;c";d', ';').records).toEqual([['a', 'b;c', 'd']]);
  });

  it('decodes Windows-1252 files (French Excel on Windows) and UTF-16 with BOM', () => {
    const latin1 = new Uint8Array([0x51, 0x74, 0xe9, 0x3b, 0x50, 0x72, 0x69, 0x78, 0x0a, 0x33, 0x30, 0x30, 0x3b, 0x31, 0x0a]); // "Qté;Prix\n300;1\n"
    const r = decodeText(latin1);
    expect(r.encoding).toBe('windows-1252');
    expect(r.text.startsWith('Qté;Prix')).toBe(true);
    const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from('A\tB').flatMap((ch) => [ch.charCodeAt(0), 0])]);
    expect(decodeText(utf16)).toEqual({ text: 'A\tB', encoding: 'utf-16le' });
  });

  it('refuses files it cannot read, with a plain message', () => {
    expect(() => readTable(new Uint8Array(), 'vide.csv')).toThrow(ImportError);
    expect(() => readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), 'ancien.xls')).toThrow(/old Excel file/);
    expect(() => readTable(strToU8('%PDF-1.7'), 'contrat.pdf')).toThrow(/PDF/);
    expect(() => readTable(strToU8('x'), 'image.png')).toThrow(/format/);
  });
});

describe('readTable — XLSX', () => {
  it('reads the workbook built like Excel: sheets, merged title, row gaps, styles', () => {
    const t = readTable(buildSuiviXlsx(), 'suivi-dossiers-fictif.xlsx');
    expect(t.format).toBe('xlsx');
    expect(t.sheets.map((s) => s.name)).toEqual(['Lisez-moi', 'Suivi 2026']);
    expect(pickSheet(t)).toBe(1); // the read-me sheet has a single line
    const s = t.sheets[1];
    expect(s.merges).toEqual(['A1:X1']);
    expect(s.rows[2].every((c) => c === null)).toBe(true); // row 3 absent from the file
    expect(s.rows[6].every((c) => c === null)).toBe(true); // row 7 absent from the file
    const r5 = s.rows[4];
    expect(r5[1]).toBe('2026-03-15'); // serial with built-in date format 14
    expect(r5[19]).toBe('2026-04-20'); // serial with custom format dd/mm/yyyy
    expect(r5[2]).toBe('Bandama Noix'); // rich text runs joined, phonetic run ignored
    expect(r5[16]).toBe('FICTIVE STAR / 012E'); // inline string
    expect(r5[6]).toBe(1190.5); // typed number with a number format stays a number
    expect(r5[23]).toBe('Lot unique & test'); // XML entity decoded
    expect(r5[24]).toBe('TRUE'); // boolean
    expect(s.rows[5][1]).toBe('04/03/2026'); // a date typed as text stays text
    expect(s.rows[10][5]).toBe(2108); // formula: cached value
    expect(s.rows[12][0]).toBe('Données fictives - aucune société réelle, usage test uniquement');
  });

  it('the committed .xlsx fixture is the one the builder makes', () => {
    expect(readTable(xlsxFileBytes(), 'f.xlsx').sheets).toEqual(readTable(buildSuiviXlsx(), 'f.xlsx').sheets);
  });

  it('reads namespace-prefixed parts, the 1904 date system and time formats', () => {
    const xml = (s: string) => strToU8(`<?xml version="1.0" encoding="UTF-8"?>${s}`);
    const files = {
      'xl/workbook.xml': xml('<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="r"><x:workbookPr date1904="1"/><x:sheets><x:sheet name="Data" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>'),
      'xl/_rels/workbook.xml.rels': xml('<Relationships xmlns="p"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/data.xml"/></Relationships>'),
      'xl/styles.xml': xml('<x:styleSheet xmlns:x="m"><x:numFmts count="1"><x:numFmt numFmtId="170" formatCode="[$-40C]d\\ mmmm\\ yyyy"/></x:numFmts><x:cellXfs count="3"><x:xf numFmtId="0"/><x:xf numFmtId="170"/><x:xf numFmtId="20"/></x:cellXfs></x:styleSheet>'),
      'xl/worksheets/data.xml': xml('<x:worksheet xmlns:x="m"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>Date</x:t></x:is></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>Heure</x:t></x:is></x:c></x:row><x:row r="2"><x:c r="A2" s="1"><x:v>0</x:v></x:c><x:c r="B2"><x:v>45000</x:v></x:c><x:c r="C2" s="2"><x:v>0.5</x:v></x:c></x:row></x:sheetData></x:worksheet>'),
    };
    const t = readTable(zipSync(files), 'mac.xlsx');
    expect(t.date1904).toBe(true);
    expect(t.sheets[0].rows).toEqual([
      ['Date', null, 'Heure'],
      ['1904-01-01', 45000, '12:00'], // a plain number stays a number
    ]);
  });

  it('classifies number formats and converts Excel serials', () => {
    expect(classifyFormatCode('dd/mm/yyyy;@')).toBe('date');
    expect(classifyFormatCode('[$-40C]d mmmm yyyy')).toBe('date');
    expect(classifyFormatCode('dd/mm/yyyy hh:mm')).toBe('datetime');
    expect(classifyFormatCode('h:mm:ss')).toBe('time');
    expect(classifyFormatCode('#,##0.00 "MT"')).toBeNull();
    expect(classifyFormatCode('[Red]0.00%')).toBeNull();
    expect(classifyFormatCode('General')).toBeNull();
    expect(excelSerialToIso(45000)).toBe('2023-03-15');
    expect(excelSerialToIso(61)).toBe('1900-03-01');
    expect(excelSerialToIso(60)).toBeNull(); // Excel's fictitious 29 February 1900
    expect(excelSerialToIso(serial('2026-12-01'))).toBe('2026-12-01');
    expect(excelSerialToIso(45000.75, false, true)).toBe('2023-03-15T18:00');
  });
});

describe('detectHeaderRow', () => {
  it('skips the title rows of the fixture', () => {
    const rows = readTable(csvBytes(), 'f.csv').sheets[0].rows;
    const h = detectHeaderRow(rows);
    expect(h.index).toBe(3);
    expect(h.skippedTitleRows).toEqual([0, 1]);
    expect(h.confidence).toBe('high');
    expect(h.headers[0]).toBe('Réf.');
  });

  it('takes the first row when the table starts at the top, and says when it is unsure', () => {
    expect(detectHeaderRow([['Supplier', 'Buyer', 'Qty'], ['A', 'B', 300]]).index).toBe(0);
    const unsure = detectHeaderRow([[1, 2, 3], [4, 5, 6]]);
    expect(unsure.confidence).toBe('low');
  });

  it('prefers a row of recognised headings over a sub-title made of text', () => {
    const rows = [
      ['Période', 'Campagne 2026', 'Zone', 'Nord', null, null],
      ['Réf', 'Fournisseur', 'Client', 'Qté', 'Prix achat', 'Prix vente'],
      ['A-1', 'Bandama Noix', 'Mekong Cashew', 300, 1190, 1365],
    ];
    expect(detectHeaderRow(rows).index).toBe(1);
  });
});

describe('suggestMapping', () => {
  it('maps the French headers of the fixture', () => {
    const rows = readTable(csvBytes(), 'f.csv').sheets[0].rows;
    const m = suggestMapping(rows[3].map((c) => String(c ?? '')), rows.slice(4));
    const byHeader = Object.fromEntries(m.map((x) => [x.header, x]));
    expect(byHeader['Réf.'].target).toBe('deal_reference');
    expect(byHeader['Date']).toMatchObject({ target: 'agreement_date', confidence: 'medium' }); // generic heading
    expect(byHeader['Fournisseur']).toMatchObject({ target: 'supplier', confidence: 'high' });
    expect(byHeader['Client']).toMatchObject({ target: 'customer', confidence: 'high' });
    expect(byHeader['Qté (MT)']).toMatchObject({ target: 'quantity', confidence: 'high', unitHint: 'MT' });
    expect(byHeader['Prix achat (USD/MT)']).toMatchObject({ target: 'purchase_price', currencyHint: 'USD', unitHint: 'MT', hint: 'USD/MT' });
    expect(byHeader['Prix vente (USD/MT)'].target).toBe('selling_price');
    expect(byHeader['Incoterm achat'].target).toBe('purchase_incoterm');
    expect(byHeader['Incoterm vente'].target).toBe('sales_incoterm');
    expect(byHeader['Embarquement'].target).toBe('shipment_period');
    expect(byHeader['Contrat achat'].target).toBe('purchase_contract_ref');
    expect(byHeader['Navire'].target).toBe('vessel');
    expect(byHeader['N° BL'].target).toBe('bl_number');
    expect(byHeader['Conteneurs'].target).toBe('container_numbers');
    expect(byHeader['Paiement'].target).toBe('payment_terms');
    expect(byHeader['Statut'].target).toBe('status');
    expect(byHeader['KOR'].target).toBe('quality');
    expect(byHeader['Observations'].target).toBe('notes');
  });

  it('maps English headers and French synonyms, and ignores unknown columns', () => {
    const headers = ['Deal Ref', 'Seller', 'Acheteur', 'Commodity', 'Tonnage', 'PU achat', 'Selling price', 'Currency', 'Incoterm', 'Vessel', 'Voyage', 'B/L No.', 'Connaissement', 'Container numbers', 'No. of containers', 'ETD', 'Date d’arrivée (ETA)', 'Payment terms', 'Remarks', 'Couleur du classeur'];
    const m = suggestMapping(headers);
    expect(m.map((x) => x.target)).toEqual([
      'deal_reference',
      'supplier',
      'customer',
      'commodity',
      'quantity',
      'purchase_price',
      'selling_price',
      'currency',
      'incoterm_unspecified',
      'vessel',
      'voyage',
      'bl_number',
      'ignore', // a second B/L column: the first one keeps the field
      'container_numbers',
      'container_count',
      'etd',
      'eta',
      'payment_terms',
      'notes',
      'ignore',
    ]);
    expect(m[8].confidence).toBe('medium'); // generic "Incoterm": purchase or sale not stated
    expect(m[12].reason).toMatch(/already taken/);
    expect(m[19].reason).toMatch(/No TradeDesk field/);
  });

  it('lets the values confirm or correct a heading', () => {
    const m = suggestMapping(['Payé', '', 'Conteneurs'], [
      ['1 000,00', 'FICU9900018', 2],
      ['500', 'FICU9900023', 1],
    ]);
    expect(m[0]).toMatchObject({ target: 'amount_paid', confidence: 'medium' });
    expect(m[1]).toMatchObject({ target: 'container_numbers', confidence: 'medium' });
    expect(m[2].target).toBe('container_count');
  });

  it('normalises headings (accents, numbering marks, articles, units)', () => {
    expect(normalizeHeader('N° de conteneur').base).toBe('conteneur');
    expect(normalizeHeader('Date d’arrivée prévue').base).toBe('date arrivee prevue');
    expect(normalizeHeader('P.U. achat ($)')).toMatchObject({ base: 'pu achat', currencyHint: 'USD' });
    expect(normalizeHeader('MT').base).toBe('mt');
  });
});

describe('number rules', () => {
  it('reads French and English writing through parseNumber', () => {
    expect(readNumberCell('1 234,56').value).toBe(1234.56);
    expect(readNumberCell('1.234,56').value).toBe(1234.56);
    expect(readNumberCell('1,234.56').value).toBe(1234.56);
    expect(readNumberCell('12,5').value).toBe(12.5);
    expect(readNumberCell('0,750').value).toBe(0.75);
    expect(readNumberCell(1190.5).value).toBe(1190.5);
  });

  it('leaves "1,500" and "1.500" empty unless the file shows its decimal separator', () => {
    expect(readNumberCell('1,500')).toMatchObject({ value: null, ambiguous: true });
    expect(readNumberCell('1.500')).toMatchObject({ value: null, ambiguous: true });
    expect(readNumberCell('1,500', ',').value).toBe(1.5);
    expect(readNumberCell('1,500', '.').value).toBe(1500);
    expect(readNumberCell('1.500', ',').value).toBe(1500);
    expect(decimalSeparatorOf(decimalEvidence(['1 190,50', '300', '1.500']))).toBe(',');
    expect(decimalSeparatorOf(decimalEvidence(['1,190.50', '300']))).toBe('.');
    expect(decimalSeparatorOf(decimalEvidence(['12,5', '12.5']))).toBeNull();
  });

  it('reads currency, unit, price unit and tolerance written in the cell', () => {
    expect(readNumberCell('USD 1,190.00/MT')).toMatchObject({ value: 1190, currency: 'USD', perUnit: 'MT' });
    expect(readNumberCell('1 190,50 F CFA')).toMatchObject({ value: 1190.5, currency: 'XOF' });
    expect(readNumberCell('$1,190.00')).toMatchObject({ value: 1190, currency: 'USD' });
    expect(readNumberCell('$1,190')).toMatchObject({ value: null, ambiguous: true, currency: 'USD' }); // no decimal evidence
    expect(readNumberCell('300 MT +/- 5%')).toMatchObject({ value: 300, unit: 'MT', tolerancePct: 5 });
    expect(readNumberCell('18 000 kg')).toMatchObject({ value: 18000, unit: 'kg' });
  });

  it('never turns approximate or mixed text into a figure', () => {
    expect(readNumberCell('env. 300 MT')).toMatchObject({ value: null, approximate: true });
    expect(readNumberCell('1 190 / 1 250').value).toBeNull();
    expect(readNumberCell('Lot 2: 150 MT').value).toBeNull();
    expect(readNumberCell('trois cents').value).toBeNull();
  });
});

describe('date rules', () => {
  it('accepts only dates that cannot be misread', () => {
    expect(readDateCell('15/03/2026')).toMatchObject({ iso: '2026-03-15', kind: 'exact', orderEvidence: 'dmy' });
    expect(readDateCell('03/15/2026')).toMatchObject({ iso: '2026-03-15', orderEvidence: 'mdy' });
    expect(readDateCell('2026-05-10').iso).toBe('2026-05-10');
    expect(readDateCell('15 mars 2026').iso).toBe('2026-03-15');
    expect(readDateCell('2026-03-15')).toMatchObject({ kind: 'exact' });
    expect(readDateCell(serial('2026-03-15'))).toMatchObject({ iso: '2026-03-15', kind: 'exact' }); // Excel serial in a date column
  });

  it('keeps ambiguous day/month dates empty unless the user says how the file writes them', () => {
    expect(readDateCell('04/03/2026')).toMatchObject({ iso: null, kind: 'ambiguous' });
    expect(readDateCell('04/03/2026').note).toMatch(/4 March or 3 April/);
    expect(readDateCell('04/03/2026', { dayMonthOrder: 'dmy' }).iso).toBe('2026-03-04');
    expect(readDateCell('04/03/2026', { dayMonthOrder: 'mdy' }).iso).toBe('2026-04-03');
    expect(readDateCell('04.03.2026').kind).toBe('ambiguous');
    expect(readDateCell('05/05/2026').iso).toBe('2026-05-05'); // same day and month: no ambiguity
  });

  it('rejects months, two-digit years and impossible dates', () => {
    expect(readDateCell('mars 2026')).toMatchObject({ iso: null, kind: 'month' });
    expect(readDateCell('15/03/26')).toMatchObject({ iso: null, kind: 'invalid' });
    expect(readDateCell('31/02/2026').iso).toBeNull();
    expect(readDateCell(300).iso).toBeNull();
  });

  it('turns month periods into dates only when the year is written', () => {
    expect(findMonthPeriods('décembre 2026')[0]).toMatchObject({ start: '2026-12-01', end: '2026-12-31' });
    expect(findMonthPeriods('Nov-Dec 2026')[0]).toMatchObject({ start: '2026-11-01', end: '2026-12-31' });
    expect(findMonthPeriods('décembre')[0]).toMatchObject({ start: null, note: 'no year written: no dates set' });
    expect(findMonthPeriods('fin décembre 2026')[0]).toMatchObject({ start: null, approximate: true });
    expect(findMonthPeriods('Dec/Jan 2027')[0].start).toBeNull(); // which year is December?
    expect(findMonthPeriods("Dec'26")[0].start).toBeNull();
  });
});

describe('other cells', () => {
  it('reads Incoterms with their place, and container lists or counts', () => {
    expect(readIncotermCell('FOB Abidjan')).toEqual({ incoterm: 'FOB', place: 'Abidjan', note: null });
    expect(readIncotermCell('CFR Ho Chi Minh (Incoterms 2020)')).toMatchObject({ incoterm: 'CFR', place: 'Ho Chi Minh' });
    expect(readIncotermCell('C&F Tuticorin')).toMatchObject({ incoterm: 'CFR', place: 'Tuticorin' });
    expect(readIncotermCell('franco usine').incoterm).toBeNull();
    expect(readContainersCell('FICU9900018 / FICU 990002-3').numbers).toEqual([
      { number: 'FICU9900018', valid: true },
      { number: 'FICU9900023', valid: true },
    ]);
    expect(readContainersCell('FICU9900019').note).toMatch(/check digit/);
    expect(readContainersCell("2 x 40' HC")).toMatchObject({ count: 2, type: "40' HC" });
  });
});
