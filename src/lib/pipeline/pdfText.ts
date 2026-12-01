/**
 * PDF adapter built on pdf.js. The library and its worker are loaded only in the browser, on
 * first use (the worker file is served from public/pdf.worker.min.mjs).
 */
import { publicUrl } from '../store/persistence';
import { PipelineError, type PdfReader } from './extractText';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((m) => {
      m.GlobalWorkerOptions.workerSrc = publicUrl('pdf.worker.min.mjs');
      return m;
    });
  }
  return pdfjsPromise;
}

export type TextItemLike = { str: string; transform: number[]; width?: number; hasEOL?: boolean };

/** Rebuilds reading-order lines from positioned text items (top to bottom, left to right). */
export function itemsToLines(items: TextItemLike[]): string {
  const rows: { y: number; parts: { x: number; s: string; w: number }[] }[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const x = it.transform[4] ?? 0;
    const y = it.transform[5] ?? 0;
    let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, s: it.str, w: it.width ?? 0 });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => {
      const parts = r.parts.sort((a, b) => a.x - b.x);
      let line = '';
      let end = -Infinity;
      for (const p of parts) {
        if (line && p.x - end > 1.5 && !line.endsWith(' ') && !p.s.startsWith(' ')) line += ' ';
        line += p.s;
        end = p.x + p.w;
      }
      return line.replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean)
    .join('\n');
}

export function pdfErrorMessage(e: unknown): PipelineError {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'PasswordException') return new PipelineError('This PDF is protected by a password. Remove the password (or ask the sender for an unprotected copy) and upload it again.', 'password');
  if (name === 'InvalidPDFException' || name === 'FormatError') return new PipelineError('This PDF file is damaged and cannot be read. Ask the sender for a new copy.', 'corrupted');
  return new PipelineError(`This PDF could not be read (${e instanceof Error ? e.message : String(e)}).`, 'corrupted');
}

export const readPdfInBrowser: PdfReader = async (bytes) => {
  const pdfjs = await loadPdfJs();
  // pdf.js transfers the buffer to its worker: give it a copy so the caller keeps its bytes.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    void task.destroy();
    throw pdfErrorMessage(e);
  }
  try {
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items = content.items.filter((it) => 'str' in it) as unknown as TextItemLike[];
      pages.push(itemsToLines(items));
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    void task.destroy();
  }
};

export async function pdfPageCount(bytes: Uint8Array): Promise<number | null> {
  try {
    const pdfjs = await loadPdfJs();
    const task = pdfjs.getDocument({ data: bytes.slice() });
    const doc = await task.promise;
    const n = doc.numPages;
    void task.destroy();
    return n;
  } catch {
    return null;
  }
}
