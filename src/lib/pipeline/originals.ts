/**
 * Where the original of a document is: uploaded in this tab (memory), stored in this browser
 * (IndexedDB, keyed by SHA-256), or a demo file shipped with the site (public/demo-docs/).
 */
import type { TradeDocument } from '../domain/schemas';
import { getFile, publicUrl } from '../store/persistence';

export type OriginalFile = { name: string; type: string; bytes: Uint8Array };

/** Originals uploaded in this tab, so a retry works even if the browser refused to store them. */
export const memoryOriginals = new Map<string, OriginalFile>();

/** Keeps at most the 20 most recent originals in memory. */
export function rememberOriginal(hash: string, file: OriginalFile): void {
  memoryOriginals.delete(hash);
  memoryOriginals.set(hash, file);
  while (memoryOriginals.size > 20) memoryOriginals.delete(memoryOriginals.keys().next().value as string);
}

export async function loadOriginal(doc: TradeDocument): Promise<OriginalFile | null> {
  if (doc.file_hash) {
    const mem = memoryOriginals.get(doc.file_hash);
    if (mem?.name) return mem;
    const f = await getFile(doc.file_hash);
    if (f) return { name: f.name, type: f.type, bytes: new Uint8Array(await f.data.arrayBuffer()) };
  }
  const url = doc.drive_file_url;
  if (url && !/^https?:\/\//i.test(url)) {
    try {
      const res = await fetch(publicUrl(url));
      if (!res.ok) return null;
      return { name: doc.original_filename ?? url.split('/').pop() ?? 'document', type: res.headers.get('content-type') ?? doc.mime_type ?? 'application/pdf', bytes: new Uint8Array(await res.arrayBuffer()) };
    } catch {
      return null;
    }
  }
  return null;
}
