/**
 * Step 1 and step 5: file validation and text extraction. Everything here runs in the browser
 * and in Node; PDF reading goes through a small adapter (pdf.js in the browser, see pdfText.ts).
 */
import { strFromU8, unzipSync } from 'fflate';
import PostalMime from 'postal-mime';
import type { EmailMeta, ExtractedText, Mailbox } from './types';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type FileKind = 'pdf' | 'jpeg' | 'png' | 'docx' | 'xlsx' | 'csv' | 'eml' | 'text';

export class PipelineError extends Error {
  constructor(
    message: string,
    public readonly code: 'unsupported' | 'too_large' | 'corrupted' | 'password' | 'empty' | 'outage' | 'storage',
    public readonly retryable = false,
  ) {
    super(message);
    this.name = 'PipelineError';
  }
}

const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  eml: 'message/rfc822',
  text: 'text/plain',
};

export function mimeOf(kind: FileKind): string {
  return MIME[kind];
}

/** Recognises the file from its name, declared type and first bytes. Throws a plain-language error. */
export function detectFileKind(name: string, declaredType: string, head: Uint8Array, size: number): FileKind {
  if (size > MAX_FILE_BYTES) throw new PipelineError(`“${name}” is ${(size / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`, 'too_large');
  if (size === 0) throw new PipelineError(`“${name}” is empty.`, 'empty');
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  const startsWith = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return 'pdf';
  if (startsWith(0xff, 0xd8, 0xff)) return 'jpeg';
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (startsWith(0x50, 0x4b)) {
    if (ext === 'docx') return 'docx';
    if (ext === 'xlsx') return 'xlsx';
    throw new PipelineError(`“${name}” is a compressed file that TradeDesk cannot read. Accepted: PDF, JPEG, PNG, DOCX, XLSX, CSV, EML.`, 'unsupported');
  }
  if (ext === 'pdf') throw new PipelineError(`“${name}” is not a valid PDF file (it may be damaged).`, 'corrupted');
  if (ext === 'eml' || declaredType === 'message/rfc822') return 'eml';
  if (ext === 'csv' || declaredType === 'text/csv') return 'csv';
  if (ext === 'txt' || declaredType === 'text/plain') return 'text';
  throw new PipelineError(`“${name}” has a format TradeDesk does not read. Accepted: PDF, JPEG, PNG, DOCX, XLSX, CSV, EML.`, 'unsupported');
}

// ---------------------------------------------------------------- XML helpers

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

export function docxText(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
  } catch {
    throw new PipelineError('This Word file is damaged and cannot be opened.', 'corrupted');
  }
  const xml = files['word/document.xml'];
  if (!xml) throw new PipelineError('This Word file has no readable content.', 'corrupted');
  const s = strFromU8(xml)
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeXml(s);
}

function rowText(cells: string[]): string {
  const filled = cells.map((c) => c.trim()).filter(Boolean);
  if (filled.length === 2 && !/^[\d.,\s-]+$/.test(filled[0]) && filled[0].length <= 40) return `${filled[0].replace(/[:：]\s*$/, '')}: ${filled[1]}`;
  return filled.join(' | ');
}

export function xlsxText(bytes: Uint8Array): string[] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name) });
  } catch {
    throw new PipelineError('This Excel file is damaged and cannot be opened.', 'corrupted');
  }
  const shared: string[] = [];
  const ss = files['xl/sharedStrings.xml'];
  if (ss) {
    for (const m of strFromU8(ss).matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(decodeXml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
    }
  }
  const sheets = Object.keys(files)
    .filter((k) => k.startsWith('xl/worksheets/'))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)?.[1]) - Number(b.match(/(\d+)\.xml$/)?.[1]));
  return sheets.map((k) => {
    const xml = strFromU8(files[k]);
    const lines: string[] = [];
    for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const inner = c[2] ?? '';
        const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '';
        if (t === 's') cells.push(shared[Number(v)] ?? '');
        else if (t === 'inlineStr') cells.push(decodeXml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
        else cells.push(decodeXml(v));
      }
      const line = rowText(cells);
      if (line) lines.push(line);
    }
    return lines.join('\n');
  });
}

export function csvText(text: string): string {
  const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  return text
    .split(/\r?\n/)
    .map((line) => {
      const cells: string[] = [];
      let cur = '';
      let q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (q && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = !q;
        } else if (ch === sep && !q) {
          cells.push(cur);
          cur = '';
        } else cur += ch;
      }
      cells.push(cur);
      return rowText(cells);
    })
    .join('\n');
}

// ---------------------------------------------------------------- e-mail

export type EmailAttachment = { filename: string; mimeType: string; bytes: Uint8Array };

function mailbox(a: { name?: string; address?: string } | undefined | null): Mailbox {
  return { name: a?.name?.trim() || null, address: a?.address?.trim().toLowerCase() || null };
}

function htmlToText(html: string): string {
  return decodeXml(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' '),
  );
}

function isoDay(d: string | undefined): string | null {
  if (!d) return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString().slice(0, 10);
}

export async function emlText(bytes: Uint8Array): Promise<{ text: ExtractedText; attachments: EmailAttachment[] }> {
  let email;
  try {
    email = await PostalMime.parse(bytes, { attachmentEncoding: 'arraybuffer' });
  } catch {
    throw new PipelineError('This e-mail file cannot be read (it may be damaged).', 'corrupted');
  }
  const from = mailbox(email.from && 'address' in email.from ? email.from : null);
  const to = (email.to ?? []).flatMap((a) => (a.group ? a.group.map(mailbox) : [mailbox(a)]));
  const references = (email.references ?? '').split(/\s+/).filter(Boolean);
  const meta: EmailMeta = {
    messageId: email.messageId ?? null,
    threadId: references[0] ?? email.inReplyTo ?? email.messageId ?? null,
    inReplyTo: email.inReplyTo ?? null,
    from,
    to,
    subject: email.subject ?? null,
    date: isoDay(email.date),
  };
  const body = (email.text ?? (email.html ? htmlToText(email.html) : '')).replace(/\r\n/g, '\n');
  const header = [
    `From: ${[from.name, from.address ? `<${from.address}>` : null].filter(Boolean).join(' ')}`,
    to.length ? `To: ${to.map((t) => t.address ?? t.name).join(', ')}` : null,
    meta.date ? `Date: ${meta.date}` : null,
    `Subject: ${meta.subject ?? ''}`,
  ]
    .filter(Boolean)
    .join('\n');
  const attachments: EmailAttachment[] = (email.attachments ?? [])
    .filter((a) => a.disposition !== 'inline' || !a.contentId)
    .map((a) => ({
      filename: a.filename ?? 'attachment',
      mimeType: a.mimeType,
      bytes: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content),
    }));
  return { text: { pages: [`${header}\n\n${body}`], pageCount: 1, hasText: body.trim().length > 0, email: meta }, attachments };
}

/** Text pasted from an e-mail or WhatsApp: one page, read as-is. */
export function pastedText(text: string): ExtractedText {
  return { pages: [text.replace(/\r\n/g, '\n')], pageCount: 1, hasText: text.trim().length > 0, email: null };
}

// ---------------------------------------------------------------- PDF adapter

export type PdfReader = (bytes: Uint8Array) => Promise<{ pages: string[]; pageCount: number }>;

export async function extractText(kind: FileKind, bytes: Uint8Array, readPdf: PdfReader | null): Promise<{ text: ExtractedText; attachments: EmailAttachment[] }> {
  switch (kind) {
    case 'pdf': {
      if (!readPdf) throw new PipelineError('PDF reading is not available here.', 'unsupported');
      const { pages, pageCount } = await readPdf(bytes);
      const chars = pages.join('').replace(/\s+/g, '').length;
      return { text: { pages, pageCount, hasText: chars >= 20, email: null }, attachments: [] };
    }
    case 'jpeg':
    case 'png':
      return { text: { pages: [''], pageCount: 1, hasText: false, email: null }, attachments: [] };
    case 'docx':
      return { text: { pages: [docxText(bytes)], pageCount: null, hasText: true, email: null }, attachments: [] };
    case 'xlsx': {
      const pages = xlsxText(bytes);
      return { text: { pages, pageCount: pages.length, hasText: pages.some((p) => p.trim()), email: null }, attachments: [] };
    }
    case 'csv':
      return { text: { pages: [csvText(new TextDecoder().decode(bytes))], pageCount: 1, hasText: true, email: null }, attachments: [] };
    case 'text':
      return { text: pastedText(new TextDecoder().decode(bytes)), attachments: [] };
    case 'eml':
      return emlText(bytes);
  }
}
