/**
 * Excel (.xlsx) reader for the importer. Unzips with fflate and reads the SpreadsheetML parts:
 * workbook.xml (sheet names, 1904 date system), the workbook relationships, sharedStrings.xml,
 * styles.xml (to know which cells are formatted as dates) and each worksheet.
 *
 * Cell values:
 *  - shared and inline strings → text (rich-text runs joined, phonetic runs ignored),
 *  - numbers → numbers, except numbers formatted as dates → "YYYY-MM-DD" (or "YYYY-MM-DDTHH:MM"
 *    when the format shows a time), and time-only formats → "HH:MM",
 *  - booleans → "TRUE" / "FALSE", errors → their code ("#N/A"), formula results → their cached value.
 * A number whose format is not a date stays the raw number (an Excel serial is never turned into
 * a date here unless the cell says it is one).
 */
import { strFromU8, unzipSync } from 'fflate';
import { ImportError, type Cell, type ImportSheet } from './types';

export const MAX_ROWS = 20_000;
export const MAX_COLUMNS = 200;

const NS = String.raw`(?:[A-Za-z_][\w.-]*:)?`; // optional namespace prefix (x:row, x:c…)

export function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return out;
}

/** Attribute value whatever its namespace prefix (r:id, relationships:id…). */
function attr(a: Record<string, string>, local: string): string | undefined {
  if (local in a) return a[local];
  const k = Object.keys(a).find((x) => x.endsWith(`:${local}`));
  return k ? a[k] : undefined;
}

/** Joins the <t> texts of a string item, ignoring phonetic runs (<rPh>). */
function textOf(xml: string): string {
  const clean = xml.replace(new RegExp(String.raw`<${NS}rPh\b[\s\S]*?<\/${NS}rPh>`, 'g'), '');
  let out = '';
  for (const m of clean.matchAll(new RegExp(String.raw`<${NS}t\b[^>]*?(?:\/>|>([\s\S]*?)<\/${NS}t>)`, 'g'))) out += m[1] ?? '';
  return decodeXml(out);
}

export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_TIME_FORMATS = new Set([18, 19, 20, 21, 45, 46, 47]);
const BUILTIN_DATETIME_FORMATS = new Set([22]);

export type DateStyle = 'date' | 'datetime' | 'time' | null;

/** Classifies a number format code: date, date with time, time only, or not a date. */
export function classifyFormatCode(code: string): DateStyle {
  const s = code
    .replace(/"[^"]*"/g, '') // literal text
    .replace(/\\./g, '') // escaped characters
    .replace(/[_*]./g, '') // padding
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, '') // colours, locales, conditions (keep [h] [mm] [ss])
    .split(';')[0]
    .toLowerCase();
  if (!s.trim() || s.trim() === 'general' || s.trim() === '@') return null;
  const hasDate = /[dy]/.test(s) || /m{3,}/.test(s);
  const hasTime = /[hs]/.test(s);
  if (hasDate && hasTime) return 'datetime';
  if (hasDate) return 'date';
  if (hasTime) return 'time';
  if (/^[^0#?]*m{1,2}[^0#?]*$/.test(s)) return 'date'; // "mm" alone is a month
  return null;
}

function builtinStyle(id: number): DateStyle {
  if (BUILTIN_DATETIME_FORMATS.has(id)) return 'datetime';
  if (BUILTIN_DATE_FORMATS.has(id)) return 'date';
  if (BUILTIN_TIME_FORMATS.has(id)) return 'time';
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Excel serial → ISO date. 1900 system: serial 1 is 1900-01-01 and Excel counts a non-existent
 * 1900-02-29 (serial 60), so serials from 61 are offset by one day. 1904 system: serial 0 is 1904-01-01.
 */
export function excelSerialToIso(serial: number, date1904 = false, withTime = false): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) return null;
  let days = Math.floor(serial);
  const fraction = serial - days;
  let base: number;
  if (date1904) base = Date.UTC(1904, 0, 1);
  else if (days >= 61) base = Date.UTC(1899, 11, 30);
  else if (days === 60) return null; // 1900-02-29 does not exist
  else {
    if (days === 0) return null;
    base = Date.UTC(1899, 11, 31);
  }
  let seconds = Math.round(fraction * 86_400);
  if (seconds >= 86_400) {
    days += 1;
    seconds -= 86_400;
  }
  const d = new Date(base + days * 86_400_000);
  const iso = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (!withTime || seconds === 0) return iso;
  return `${iso}T${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}`;
}

function timeOf(serial: number): string {
  const seconds = Math.round((serial - Math.floor(serial)) * 86_400) % 86_400;
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}`;
}

// ---------------------------------------------------------------------------
// Workbook
// ---------------------------------------------------------------------------

function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `xl/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

type Rel = { id: string; type: string; target: string };

function readRels(xml: string | undefined): Rel[] {
  if (!xml) return [];
  return [...xml.matchAll(new RegExp(String.raw`<${NS}Relationship\b([^>]*)\/?>`, 'g'))].map((m) => {
    const a = attrs(m[1]);
    return { id: a.Id ?? '', type: a.Type ?? '', target: resolveTarget(a.Target ?? '') };
  });
}

function readStyles(xml: string | undefined): DateStyle[] {
  if (!xml) return [];
  const custom = new Map<number, string>();
  const numFmts = new RegExp(String.raw`<${NS}numFmts\b[\s\S]*?<\/${NS}numFmts>`).exec(xml)?.[0] ?? '';
  for (const m of numFmts.matchAll(new RegExp(String.raw`<${NS}numFmt\b([^>]*)\/?>`, 'g'))) {
    const a = attrs(m[1]);
    custom.set(Number(a.numFmtId), a.formatCode ?? '');
  }
  const cellXfs = new RegExp(String.raw`<${NS}cellXfs\b[\s\S]*?<\/${NS}cellXfs>`).exec(xml)?.[0] ?? '';
  const out: DateStyle[] = [];
  for (const m of cellXfs.matchAll(new RegExp(String.raw`<${NS}xf\b([^>]*?)(?:\/>|>)`, 'g'))) {
    const id = Number(attrs(m[1]).numFmtId ?? 0);
    out.push(custom.has(id) ? classifyFormatCode(custom.get(id) ?? '') : builtinStyle(id));
  }
  return out;
}

function readSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  return [...xml.matchAll(new RegExp(String.raw`<${NS}si\b[^>]*?(?:\/>|>([\s\S]*?)<\/${NS}si>)`, 'g'))].map((m) => textOf(m[1] ?? ''));
}

function cleanText(s: string): string | null {
  const t = s.replace(/\r\n?/g, '\n').trim();
  return t ? t : null;
}

function readWorksheet(xml: string, shared: string[], styles: DateStyle[], date1904: boolean, warnings: string[], sheetName: string): { rows: Cell[][]; merges: string[] } {
  const data = new RegExp(String.raw`<${NS}sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/${NS}sheetData>)`).exec(xml)?.[1] ?? '';
  const rows: Cell[][] = [];
  let nextRow = 0;
  let truncatedRows = false;
  let truncatedCols = false;
  const rowRe = new RegExp(String.raw`<${NS}row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/${NS}row>)`, 'g');
  const cellRe = new RegExp(String.raw`<${NS}c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/${NS}c>)`, 'g');
  const vRe = new RegExp(String.raw`<${NS}v\b[^>]*>([\s\S]*?)<\/${NS}v>`);
  const isRe = new RegExp(String.raw`<${NS}is\b[^>]*>([\s\S]*?)<\/${NS}is>`);
  for (const rm of data.matchAll(rowRe)) {
    const ra = attrs(rm[1]);
    const r = ra.r ? Number(ra.r) - 1 : nextRow;
    nextRow = r + 1;
    if (r >= MAX_ROWS) {
      truncatedRows = true;
      break;
    }
    const row: Cell[] = [];
    let nextCol = 0;
    for (const cm of (rm[2] ?? '').matchAll(cellRe)) {
      const ca = attrs(cm[1]);
      const col = ca.r ? columnIndex(ca.r.replace(/\d+/g, '')) : nextCol;
      nextCol = col + 1;
      if (col >= MAX_COLUMNS) {
        truncatedCols = true;
        continue;
      }
      const inner = cm[2] ?? '';
      const t = ca.t ?? 'n';
      const v = vRe.exec(inner)?.[1];
      let value: Cell = null;
      if (t === 's') value = v !== undefined ? cleanText(shared[Number(v)] ?? '') : null;
      else if (t === 'inlineStr') value = cleanText(textOf(isRe.exec(inner)?.[1] ?? ''));
      else if (t === 'str' || t === 'e') value = v !== undefined ? cleanText(decodeXml(v)) : null;
      else if (t === 'b') value = v === undefined ? null : v.trim() === '1' || v.trim().toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
      else if (t === 'd') value = v !== undefined ? cleanText(decodeXml(v).replace(/T00:00(?::00(?:\.0+)?)?Z?$/, '')) : null;
      else if (v !== undefined && v.trim() !== '') {
        const n = Number(v);
        if (!Number.isFinite(n)) value = cleanText(decodeXml(v));
        else {
          const style = styles[Number(ca.s ?? 0)] ?? null;
          if (style === 'date' || style === 'datetime') value = excelSerialToIso(n, date1904, style === 'datetime') ?? n;
          else if (style === 'time') value = n >= 0 && n < 1 ? timeOf(n) : (excelSerialToIso(n, date1904, true) ?? n);
          else value = Number(n.toPrecision(15)); // what Excel itself displays (15 significant digits)
        }
      }
      while (row.length < col) row.push(null);
      row[col] = value;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = row;
  }
  if (truncatedRows) warnings.push(`Sheet “${sheetName}”: only the first ${MAX_ROWS} rows were read.`);
  if (truncatedCols) warnings.push(`Sheet “${sheetName}”: only the first ${MAX_COLUMNS} columns were read.`);
  const merges = [...xml.matchAll(new RegExp(String.raw`<${NS}mergeCell\b([^>]*)\/?>`, 'g'))].map((m) => attrs(m[1]).ref ?? '').filter(Boolean);
  return { rows, merges };
}

export function readXlsx(bytes: Uint8Array): { sheets: ImportSheet[]; date1904: boolean; warnings: string[] } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') && (f.name.endsWith('.xml') || f.name.endsWith('.rels')) });
  } catch {
    throw new ImportError('This Excel file is damaged and cannot be opened.', 'corrupted');
  }
  const text = (name: string | undefined) => (name && files[name] ? strFromU8(files[name]) : undefined);
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new ImportError('This file is not an Excel workbook (.xlsx) that TradeDesk can read.', 'unsupported');
  const warnings: string[] = [];
  const rels = readRels(text('xl/_rels/workbook.xml.rels'));
  const relOfType = (suffix: string) => rels.find((r) => r.type.endsWith(`/${suffix}`))?.target;
  const shared = readSharedStrings(text(relOfType('sharedStrings') ?? 'xl/sharedStrings.xml') ?? text('xl/sharedStrings.xml'));
  const styles = readStyles(text(relOfType('styles') ?? 'xl/styles.xml') ?? text('xl/styles.xml'));
  const prAttrs = new RegExp(String.raw`<${NS}workbookPr\b([^>]*)\/?>`).exec(workbook)?.[1];
  const date1904 = prAttrs ? ['1', 'true'].includes((attrs(prAttrs).date1904 ?? '').toLowerCase()) : false;

  const sheets: ImportSheet[] = [];
  const declared = [...workbook.matchAll(new RegExp(String.raw`<${NS}sheet\b([^>]*)\/?>`, 'g'))].map((m) => attrs(m[1]));
  declared.forEach((a, i) => {
    const rid = attr(a, 'id');
    const target = rels.find((r) => r.id === rid)?.target ?? `xl/worksheets/sheet${i + 1}.xml`;
    const name = a.name ?? `Sheet${i + 1}`;
    const xml = text(target);
    if (!xml) return; // chart sheets and missing parts are skipped
    const { rows, merges } = readWorksheet(xml, shared, styles, date1904, warnings, name);
    sheets.push({ name, rows, merges, hidden: a.state === 'hidden' || a.state === 'veryHidden' });
  });
  if (!declared.length) {
    // Workbook without a sheet list: read the worksheet parts in order.
    Object.keys(files)
      .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] ?? 0) - Number(b.match(/(\d+)\.xml$/)?.[1] ?? 0))
      .forEach((k, i) => {
        const { rows, merges } = readWorksheet(strFromU8(files[k]), shared, styles, date1904, warnings, `Sheet${i + 1}`);
        sheets.push({ name: `Sheet${i + 1}`, rows, merges, hidden: false });
      });
  }
  return { sheets, date1904, warnings };
}
