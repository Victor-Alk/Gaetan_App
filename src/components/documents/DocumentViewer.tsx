'use client';
/**
 * Interface contract for the document viewer (implemented by the document-pipeline module).
 * Shows the original file (PDF pages with navigation and zoom, or image), with download and
 * "open in Google Drive" when a Drive link exists. Records without a file show a clear note.
 */
import type { TradeDocument } from '@/lib/domain/schemas';

export type DocumentViewerProps = {
  document: TradeDocument;
  height?: number | string;
};

export function DocumentViewer({ height = 480 }: DocumentViewerProps) {
  return <div style={{ height }} className="rounded-lg bg-sunken" />;
}
