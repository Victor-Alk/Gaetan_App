/**
 * Partner photos and logos.
 *
 * An image chosen by the trader is cropped to a square and reduced to 256 × 256 px (JPEG), so it is
 * small (~15–30 KB) and quick everywhere. It is kept in this browser's file store (IndexedDB, keyed by
 * its SHA-256, the same store as documents) and the row only holds that key (`photo_id`).
 * When Google is connected, a copy goes to his Drive ("03 - Companies") and the row also holds the
 * Drive id (`photo_drive_id`), so his phone can fetch it the first time it is shown there.
 * Nothing is fetched from the internet to guess a logo (no favicon service): a partner's name
 * never leaves the app for that.
 */
import { getFile, putFile, sha256Hex, type WorkspaceKind } from './store/persistence';

export const AVATAR_SIZE = 256;
export const AVATAR_MIME = 'image/jpeg';

/** Crops to the centred square and scales to AVATAR_SIZE. Browser only (canvas). */
export async function prepareAvatar(file: Blob): Promise<{ blob: Blob; hash: string; bytes: Uint8Array }> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.round((bitmap.width - side) / 2);
  const sy = Math.round((bitmap.height - side) / 2);
  const size = Math.min(AVATAR_SIZE, side);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot resize images.');
  ctx.fillStyle = '#ffffff'; // transparent logos get a white background in JPEG
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be converted.'))), AVATAR_MIME, 0.86));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { blob, hash: await sha256Hex(bytes.buffer as ArrayBuffer), bytes };
}

export async function savePhoto(p: { blob: Blob; hash: string }, workspace: WorkspaceKind, name: string): Promise<boolean> {
  return putFile({ hash: p.hash, name, type: AVATAR_MIME, size: p.blob.size, data: p.blob, workspace, addedAt: new Date().toISOString() });
}

const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();

/**
 * Object URL of a stored photo (cached for the page's life). When the photo is not in this browser
 * and `fetchMissing` is given (Drive download), it is fetched once, stored, then shown.
 */
export function photoUrl(photoId: string, opts: { workspace?: WorkspaceKind; fetchMissing?: () => Promise<Uint8Array | null> } = {}): Promise<string | null> {
  const cached = urls.get(photoId);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(photoId);
  if (inflight) return inflight;
  const p = (async () => {
    let f = await getFile(photoId);
    if (!f && opts.fetchMissing) {
      const bytes = await opts.fetchMissing().catch(() => null);
      if (bytes) {
        const blob = new Blob([bytes as BlobPart], { type: AVATAR_MIME });
        await putFile({ hash: photoId, name: `photo-${photoId.slice(0, 8)}.jpg`, type: AVATAR_MIME, size: blob.size, data: blob, workspace: opts.workspace ?? 'local', addedAt: new Date().toISOString() });
        f = await getFile(photoId);
      }
    }
    if (!f) return null;
    const url = URL.createObjectURL(f.data);
    urls.set(photoId, url);
    return url;
  })().finally(() => pending.delete(photoId));
  pending.set(photoId, p);
  return p;
}

// ---------------------------------------------------------------------------
// Initials and colours for partners without a photo
// ---------------------------------------------------------------------------

const DROP = /^(sarl|sa|sas|ltd|llc|gmbh|bv|co|inc|plc|pvt|the|les|la|le|de|du|des|et|and|demo|\(demo\)|&)$/i;

/** "Mekong Cashew Processing Co. (Demo)" → "MC"; "Awa Koné (Demo)" → "AK". */
export function initials(name: string): string {
  const words = name
    .replace(/\(.*?\)/g, ' ')
    .split(/[\s\-–.,/]+/)
    .filter((w) => w && !DROP.test(w) && /[A-Za-zÀ-ÿ0-9]/.test(w));
  if (!words.length) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0];
  return letters.toUpperCase();
}

/** Eight tints that read well on the dark and the light theme; chosen by a stable hash of the id. */
export const AVATAR_TINTS = ['teal', 'sky', 'violet', 'amber', 'rose', 'lime', 'indigo', 'sand'] as const;
export type AvatarTint = (typeof AVATAR_TINTS)[number];

export function avatarTint(key: string): AvatarTint {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length];
}
