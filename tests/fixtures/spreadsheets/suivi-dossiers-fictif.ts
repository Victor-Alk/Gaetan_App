/**
 * FICTIONAL test data. Builds "suivi-dossiers-fictif.xlsx": the same small French deal-tracking
 * sheet as suivi-dossiers-fictif.csv, written the way Excel stores it:
 *  - a first sheet "Lisez-moi" with one line of text, then the sheet "Suivi 2026",
 *  - a title merged over A1:X1 and a subtitle, a blank row that is missing from the file (row 3),
 *  - shared strings (one in rich text), inline strings, typed numbers,
 *  - dates stored as serial numbers with a built-in date format (14) and a custom one (dd/mm/yyyy),
 *  - one date typed as text ("04/03/2026", ambiguous), a TRUE/FALSE column, a formula total row.
 * Companies, vessels and references are invented; container numbers use the fictional owner code FICU.
 *
 * Run `node tests/fixtures/spreadsheets/suivi-dossiers-fictif.ts` to (re)write the .xlsx next to it.
 */
import { strToU8, zipSync } from 'fflate';
import { pathToFileURL } from 'node:url';

type XCell = { v: string | number | boolean; t?: 's' | 'inline' | 'n' | 'b'; s?: number; f?: string; rich?: [string, boolean][] };
type XRow = { r: number; cells: Record<string, XCell> };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Excel serial (1900 system) of a calendar date. */
export function serial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

const STYLE = { none: 0, bold: 1, date14: 2, dateCustom: 3, money: 4 } as const;

const HEADERS = ['Réf.', 'Date', 'Fournisseur', 'Client', 'Produit', 'Qté (MT)', 'Prix achat (USD/MT)', 'Prix vente (USD/MT)', 'Incoterm achat', 'Incoterm vente', 'POL', 'POD', 'Embarquement', 'Contrat achat', 'Contrat vente', 'Booking', 'Navire', 'N° BL', 'Conteneurs', 'ETA', 'Paiement', 'Statut', 'KOR', 'Observations', 'Assuré'];
const COLS = 'ABCDEFGHIJKLMNOPQRSTUVWXY'.split('');

function row(r: number, values: (XCell | string | number | null)[]): XRow {
  const cells: Record<string, XCell> = {};
  values.forEach((v, i) => {
    if (v === null || v === '') return;
    cells[`${COLS[i]}${r}`] = typeof v === 'object' ? v : typeof v === 'number' ? { v, t: 'n' } : { v, t: 's' };
  });
  return { r, cells };
}

const date = (iso: string, custom = false): XCell => ({ v: serial(iso), t: 'n', s: custom ? STYLE.dateCustom : STYLE.date14 });
const money = (n: number): XCell => ({ v: n, t: 'n', s: STYLE.money });
const inline = (s: string): XCell => ({ v: s, t: 'inline' });
const bool = (b: boolean): XCell => ({ v: b, t: 'b' });

export const SUIVI_ROWS: XRow[] = [
  row(1, ['SUIVI DES DOSSIERS 2026 - DONNÉES FICTIVES']),
  row(2, ['Exemple de test TradeDesk : sociétés, navires et références inventés']),
  // row 3 is absent from the file (blank)
  { r: 4, cells: Object.fromEntries(HEADERS.map((h, i) => [`${COLS[i]}4`, { v: h, t: 's', s: STYLE.bold } as XCell])) },
  row(5, ['ACH-26-001', date('2026-03-15'), { v: 'Bandama Noix', t: 's', rich: [['Bandama ', false], ['Noix', true]] }, 'Mekong Cashew Processing', "RCN Côte d'Ivoire", 300, money(1190.5), money(1365), 'FOB Abidjan', 'CFR Ho Chi Minh', 'Abidjan', 'Ho Chi Minh', 'mars 2026', 'PC-FICT-001', 'SC-FICT-001', 'BKG-FICT-0001', inline('FICTIVE STAR / 012E'), 'BL-FICT-0001', 'FICU9900018, FICU9900023', date('2026-04-20', true), '30% avance T/T; solde CAD', 'Embarqué', 47, 'Lot unique & test', bool(true)]),
  row(6, ['ACH-26-002', '04/03/2026', 'BANDAMA NOIX S.A.R.L.', 'Coromandel Kernels', 'Noix de cajou brutes', 250, money(1180), money(1350), 'FOB Abidjan', 'CFR Tuticorin', 'Abidjan', 'Tuticorin', 'avril 2026', 'PC-FICT-002', null, null, null, null, null, null, 'CAD', 'En cours', 48, 'Date à confirmer avec "Bandama"', bool(false)]),
  // row 7 is absent from the file (blank)
  row(8, ['ACH-26-003', date('2026-05-10'), 'Savanne Agro Collect', 'Malabar Nut Exports', 'RCN', 1500, money(1175.25), money(1340), 'FOB San Pedro', 'CFR Cochin', 'San Pedro', 'Cochin', 'mai 2026', null, null, null, null, null, 2, null, 'CAD', null, 46.5, null]),
  row(9, ['ACH-26-004', date('2026-05-12'), 'Kossou Anacarde Coop (fictive)', 'Hanse Nut Import', 'Amandes W320', 18, money(6200), money(7150), 'EXW Abidjan', 'CIF Hambourg', 'Abidjan', 'Hambourg', 'juin 2026', null, 'SC-FICT-004', null, null, null, null, null, 'LC à vue', 'Annulé', null, 'Client a annulé']),
  row(10, ['ACH-26-003', date('2026-05-13'), 'SAVANNE AGRO COLLECT', 'Mekong Cashew Processing', "RCN Côte d'Ivoire", 40, money(1170), money(1330), 'FOB Abidjan', 'CFR Ho Chi Minh', 'Abidjan', 'Ho Chi Minh', 'mai 2026', null, null, null, null, null, null, null, 'CAD', null, 47, 'Doublon de référence (test)']),
  row(11, ['TOTAL', null, null, null, null, { v: 2108, t: 'n', f: 'SUM(F5:F10)' }]),
  // row 12 is absent from the file (blank)
  row(13, ['Données fictives - aucune société réelle, usage test uniquement']),
];

function buildParts(rows: XRow[]): { sheetXml: string; sharedXml: string } {
  const shared: string[] = [];
  const index = new Map<string, number>();
  const sst = (c: XCell): number => {
    const key = c.rich ? JSON.stringify(c.rich) : String(c.v);
    if (!index.has(key)) {
      index.set(key, shared.length);
      shared.push(
        c.rich
          ? `<si>${c.rich.map(([t, b]) => `<r>${b ? '<rPr><b/></rPr>' : ''}<t xml:space="preserve">${esc(t)}</t></r>`).join('')}<rPh sb="0" eb="1"><t>IGNORED</t></rPh></si>`
          : `<si><t xml:space="preserve">${esc(String(c.v))}</t></si>`,
      );
    }
    return index.get(key)!;
  };
  const xmlRows = rows.map((r) => {
    const cells = Object.entries(r.cells).map(([ref, c]) => {
      const s = c.s ? ` s="${c.s}"` : '';
      if (c.f) return `<c r="${ref}"${s}><f>${esc(c.f)}</f><v>${c.v}</v></c>`;
      if (c.t === 'b') return `<c r="${ref}"${s} t="b"><v>${c.v ? 1 : 0}</v></c>`;
      if (c.t === 'n') return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
      if (c.t === 'inline') return `<c r="${ref}"${s} t="inlineStr"><is><t>${esc(String(c.v))}</t></is></c>`;
      return `<c r="${ref}"${s} t="s"><v>${sst(c)}</v></c>`;
    });
    return `<row r="${r.r}">${cells.join('')}</row>`;
  });
  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<dimension ref="A1:Y13"/><cols><col min="1" max="25" width="14" customWidth="1"/></cols>' +
    `<sheetData>${xmlRows.join('')}</sheetData>` +
    '<mergeCells count="1"><mergeCell ref="A1:X1"/></mergeCells>' +
    '</worksheet>';
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.join('')}</sst>`;
  return { sheetXml, sharedXml };
}

export function buildSuiviXlsx(): Uint8Array {
  const { sheetXml, sharedXml } = buildParts(SUIVI_ROWS);
  const readme =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Fichier de test : toutes les données sont fictives.</t></is></c></row></sheetData></worksheet>';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<workbookPr defaultThemeVersion="166925"/><sheets><sheet name="Lisez-moi" sheetId="1" r:id="rId1"/><sheet name="Suivi 2026" sheetId="2" r:id="rId2"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    ),
    'xl/styles.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/></numFmts>' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    ),
    'xl/sharedStrings.xml': strToU8(sharedXml),
    'xl/worksheets/sheet1.xml': strToU8(readme),
    'xl/worksheets/sheet2.xml': strToU8(sheetXml),
  };
  return zipSync(files, { level: 6, mtime: new Date('2026-01-01T00:00:00Z') });
}

export const SUIVI_CSV_FILENAME = 'suivi-dossiers-fictif.csv';
export const SUIVI_XLSX_FILENAME = 'suivi-dossiers-fictif.xlsx';

// `node tests/fixtures/spreadsheets/suivi-dossiers-fictif.ts` writes the .xlsx file next to this one.
if (typeof process !== 'undefined' && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(new URL(`./${SUIVI_XLSX_FILENAME}`, import.meta.url), buildSuiviXlsx());
  console.log(`Wrote ${SUIVI_XLSX_FILENAME}`);
}
