/** Saves generated content as a file in the browser (no server involved). */
import { toCsv } from './csv';
import { buildXlsx, XLSX_MIME, type XlsxSheet } from './xlsx';

export function downloadBlob(data: BlobPart, filename: string, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function downloadCsv(sheet: XlsxSheet, filename: string): void {
  downloadBlob(toCsv(sheet.headers, sheet.rows), safeFilename(filename.endsWith('.csv') ? filename : `${filename}.csv`), 'text/csv;charset=utf-8');
}

export function downloadXlsx(sheets: XlsxSheet[], filename: string): void {
  const bytes = buildXlsx(sheets);
  downloadBlob(bytes as BlobPart, safeFilename(filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`), XLSX_MIME);
}
