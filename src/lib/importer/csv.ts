/**
 * CSV reader for the importer: encoding detection, delimiter detection and an RFC 4180 parser.
 *
 *  - Encoding: UTF-8 (with or without BOM), UTF-16 with BOM (Excel "Unicode text"), and
 *    Windows-1252 when the bytes are not valid UTF-8 (Excel "CSV (séparateur : point-virgule)"
 *    on a French Windows).
 *  - Delimiter: comma, semicolon or tab, chosen by how consistently each one splits the first
 *    records (quotes respected). An Excel "sep=;" first line is honoured and removed.
 *  - Quotes: fields in double quotes may contain the delimiter, line breaks and doubled quotes.
 *
 * Cells are returned as text (trimmed, empty → null). Numbers such as "1 234,56" are read later,
 * column by column, by the import plan, so nothing written in the file is lost here.
 */
import type { Cell } from './types';

export type CsvEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';
export type CsvDelimiter = ',' | ';' | '\t';

export function decodeText(bytes: Uint8Array): { text: string; encoding: CsvEncoding } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8' };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

/** Splits CSV text into records (RFC 4180). Returns raw (untrimmed) fields. */
export function parseCsv(text: string, delimiter: string, maxRecords = Infinity): { records: string[][]; unterminatedQuote: boolean } {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let atFieldStart = true;
  let i = 0;
  const n = text.length;
  const endField = () => {
    record.push(field);
    field = '';
    atFieldStart = true;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  while (i < n && records.length < maxRecords) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && atFieldStart) {
      quoted = true;
      atFieldStart = false;
      i++;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRecord();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (atFieldStart && (ch === ' ' || ch === ' ')) {
      // Spaces before an opening quote are tolerated: ` "a;b"`.
      let j = i;
      while (j < n && (text[j] === ' ' || text[j] === ' ')) j++;
      if (text[j] === '"') {
        i = j;
        continue;
      }
    }
    atFieldStart = false;
    field += ch;
    i++;
  }
  const unterminatedQuote = quoted;
  if (records.length < maxRecords && (field !== '' || record.length > 0)) endRecord();
  return { records, unterminatedQuote };
}

/** Picks the delimiter that splits the first records most consistently into several fields. */
export function detectDelimiter(text: string): CsvDelimiter {
  const candidates: CsvDelimiter[] = ['\t', ';', ','];
  let best: { d: CsvDelimiter; consistency: number; width: number } | null = null;
  for (const d of candidates) {
    const { records } = parseCsv(text, d, 50);
    const counts = records.filter((r) => r.some((f) => f.trim() !== '')).map((r) => r.length);
    if (!counts.length) continue;
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    let mode = 1;
    let modeFreq = 0;
    for (const [c, f] of freq) {
      if (c > 1 && (f > modeFreq || (f === modeFreq && c > mode))) {
        mode = c;
        modeFreq = f;
      }
    }
    if (mode <= 1) continue;
    const consistency = modeFreq / counts.length;
    if (!best || consistency > best.consistency + 1e-9 || (Math.abs(consistency - best.consistency) <= 1e-9 && mode > best.width)) best = { d, consistency, width: mode };
  }
  return best?.d ?? ',';
}

export function readCsv(bytes: Uint8Array): { rows: Cell[][]; delimiter: CsvDelimiter; encoding: CsvEncoding; warnings: string[] } {
  const { text: decoded, encoding } = decodeText(bytes);
  let text = decoded;
  let delimiter: CsvDelimiter | null = null;
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep && [',', ';', '\t'].includes(sep[1])) {
    delimiter = sep[1] as CsvDelimiter;
    text = text.slice(sep[0].length);
  }
  delimiter ??= detectDelimiter(text);
  const warnings: string[] = [];
  const { records, unterminatedQuote } = parseCsv(text, delimiter);
  if (unterminatedQuote) warnings.push('A quotation mark is never closed: the end of the file was read as one cell. Check the last rows.');
  const rows: Cell[][] = records.map((r) => r.map((f) => (f.trim() === '' ? null : f.replace(/\r\n?/g, '\n').trim())));
  while (rows.length && rows[rows.length - 1].every((c) => c === null)) rows.pop();
  return { rows, delimiter, encoding, warnings };
}
