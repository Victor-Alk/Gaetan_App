/**
 * Google Drive v3 for TradeDesk, with the per-file scope drive.file only: the app sees just the
 * files and folders it created. Folders are found again through private appProperties, never by
 * name (a person may rename them; another app's folder with the same name is invisible anyway).
 *
 * Verified against the official documentation on 2026-12-01:
 *  - Folder = mimeType application/vnd.google-apps.folder; a file is placed with parents: [id];
 *    moving uses files.update with addParents/removeParents; a file has only one parent:
 *    https://developers.google.com/workspace/drive/api/guides/folder
 *  - files.create POST https://www.googleapis.com/drive/v3/files (metadata) and
 *    https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart|resumable; drive.file
 *    accepted: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/create
 *  - files.update PATCH /drive/v3/files/{id}?addParents=&removeParents=; drive.file accepted:
 *    https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update
 *  - Multipart body: multipart/related; boundary; JSON metadata part (application/json;
 *    charset=UTF-8) then the media part; for files of 5 MB or less; resumable otherwise (POST →
 *    Location session URI → PUT bytes → 200/201 with the file):
 *    https://developers.google.com/workspace/drive/api/guides/manage-uploads
 *  - Search: appProperties has { key='k' and value='v' }, mimeType = '…', trashed = false,
 *    backslash escaping of quotes, nextPageToken paging:
 *    https://developers.google.com/workspace/drive/api/guides/search-files
 *  - appProperties are private to the app; at most 30 per app per file; 124 bytes per key+value:
 *    https://developers.google.com/workspace/drive/api/guides/properties
 *  - drive.file: "Create new Drive files, or modify existing files, that you open with an app…"
 *    (non-sensitive): https://developers.google.com/workspace/drive/api/guides/api-specific-auth
 *  - files.list: q, pageSize (max 1000), pageToken/nextPageToken, spaces=drive, orderBy
 *    createdTime (valid, but "avoid … on large item collections"), drive.file accepted:
 *    https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
 *  - Errors (403 appNotAuthorizedToFile, storageQuotaExceeded, rate limits; 404 notFound):
 *    https://developers.google.com/workspace/drive/api/guides/handle-errors
 *  - Download: files.get with alt=media (standard Drive v3 download; not re-read on 2026-12-01).
 *
 * Never creates a permission: no file is ever shared, publicly or otherwise.
 */
import { DEAL_SUBFOLDERS, DRIVE_ROOT_FOLDERS, type DealSubfolder } from '../domain/catalog';
import { driveQuoted, GoogleApiError, type GoogleClient } from './http';

export const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const ROOT_FOLDER_NAME = 'TradeDesk';
/** Multipart uploads are documented for files of 5 MB or less. */
export const MULTIPART_LIMIT_BYTES = 5 * 1024 * 1024;

/** appProperties keys (short: key + value must fit in 124 bytes). */
export const PROP = {
  app: 'tradedesk_app',
  role: 'tradedesk_role',
  section: 'tradedesk_section',
  deal: 'tradedesk_deal',
  sub: 'tradedesk_sub',
  sha256: 'tradedesk_sha256',
} as const;
export const APP_TAG = 'tradedesk';

export type RootFolder = (typeof DRIVE_ROOT_FOLDERS)[number];

export type DriveFile = {
  id: string;
  name: string;
  mimeType?: string;
  parents?: string[];
  webViewLink?: string;
  appProperties?: Record<string, string>;
  createdTime?: string;
  size?: string;
};

export type DriveTree = { rootId: string; sections: Record<RootFolder, string>; created: string[] };

const FILE_FIELDS = 'id,name,mimeType,parents,webViewLink,appProperties,createdTime,size';

/** Builds "appProperties has { key='k' and value='v' }". */
export function appPropertyClause(key: string, value: string): string {
  return `appProperties has { key=${driveQuoted(key)} and value=${driveQuoted(value)} }`;
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Checks the documented appProperties limits before sending. */
export function checkAppProperties(props: Record<string, string>): void {
  const entries = Object.entries(props);
  if (entries.length > 30) throw new Error(`Too many Drive appProperties (${entries.length}); the limit is 30 per app.`);
  for (const [k, v] of entries) if (utf8Length(k) + utf8Length(v) > 124) throw new Error(`Drive appProperty "${k}" is too long (key + value must fit in 124 bytes).`);
}

/**
 * files.list over every page. orderBy 'createdTime' is used only for the small folder/workbook
 * lookups (the reference advises against it on large collections).
 */
export async function listFiles(client: GoogleClient, q: string, opts: { orderBy?: string; max?: number } = {}): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const page = await client.json<{ files?: DriveFile[]; nextPageToken?: string }>(DRIVE_API, {
      service: 'drive',
      query: { q, spaces: 'drive', fields: `nextPageToken,files(${FILE_FIELDS})`, pageSize: Math.min(100, opts.max ?? 100), orderBy: opts.orderBy, pageToken },
    });
    out.push(...(page.files ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && (opts.max === undefined || out.length < opts.max));
  return opts.max === undefined ? out : out.slice(0, opts.max);
}

export async function createFolder(client: GoogleClient, name: string, parentId: string | null, appProperties: Record<string, string>): Promise<DriveFile> {
  const props = { [PROP.app]: APP_TAG, ...appProperties };
  checkAppProperties(props);
  return client.json<DriveFile>(DRIVE_API, {
    method: 'POST',
    service: 'drive',
    query: { fields: FILE_FIELDS },
    json: { name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}), appProperties: props },
  });
}

const tagged = (extra: string[]) => [appPropertyClause(PROP.app, APP_TAG), ...extra, `mimeType = '${FOLDER_MIME}'`, 'trashed = false'].join(' and ');

/**
 * Finds or creates "TradeDesk" and its DRIVE_ROOT_FOLDERS children. Idempotent: nothing is
 * created on the second run. When two copies exist (two devices at once), the oldest wins.
 */
export async function ensureFolderTree(client: GoogleClient): Promise<DriveTree> {
  // Two small searches (root, then sections) rather than every TradeDesk folder, deals included.
  const roots = await listFiles(client, tagged([appPropertyClause(PROP.role, 'root')]), { orderBy: 'createdTime' });
  const folders = await listFiles(client, tagged([appPropertyClause(PROP.role, 'section')]), { orderBy: 'createdTime' });
  const created: string[] = [];
  let root = roots[0];
  if (!root) {
    root = await createFolder(client, ROOT_FOLDER_NAME, null, { [PROP.role]: 'root' });
    created.push(ROOT_FOLDER_NAME);
  }
  const sections = {} as Record<RootFolder, string>;
  for (const name of DRIVE_ROOT_FOLDERS) {
    let f = folders.find((x) => x.appProperties?.[PROP.role] === 'section' && x.appProperties?.[PROP.section] === name);
    if (!f) {
      f = await createFolder(client, name, root.id, { [PROP.role]: 'section', [PROP.section]: name });
      created.push(name);
    }
    sections[name] = f.id;
  }
  return { rootId: root.id, sections, created };
}

export type DealFolder = { folderId: string; name: string; subfolders: Record<DealSubfolder, string>; created: string[]; moved: boolean };

/**
 * Finds or creates the folder of one deal (found by its reference in appProperties) with the
 * DEAL_SUBFOLDERS. It lives under "01 - Active Deals", or "02 - Completed Deals" when `completed`;
 * an existing folder in the other section is moved. Its name is not changed.
 */
export async function ensureDealFolder(
  client: GoogleClient,
  tree: DriveTree,
  args: { dealReference: string; folderName: string; completed?: boolean },
): Promise<DealFolder> {
  const ref = args.dealReference.trim();
  if (!ref) throw new Error('A deal reference is required to create its Drive folder.');
  const sectionId = tree.sections[args.completed ? '02 - Completed Deals' : '01 - Active Deals'];
  const found = await listFiles(client, tagged([appPropertyClause(PROP.deal, ref)]), { orderBy: 'createdTime' });
  const created: string[] = [];
  let moved = false;
  let folder = found.find((f) => f.appProperties?.[PROP.role] === 'deal');
  if (!folder) {
    folder = await createFolder(client, args.folderName, sectionId, { [PROP.role]: 'deal', [PROP.deal]: ref });
    created.push(args.folderName);
  } else if (!(folder.parents ?? []).includes(sectionId)) {
    folder = await moveAndRename(client, folder.id, { newParentId: sectionId, currentParents: folder.parents });
    moved = true;
  }
  const subfolders = {} as Record<DealSubfolder, string>;
  for (const name of DEAL_SUBFOLDERS) {
    let f = found.find((x) => x.appProperties?.[PROP.role] === 'deal_sub' && x.appProperties?.[PROP.sub] === name);
    if (!f) {
      f = await createFolder(client, name, folder.id, { [PROP.role]: 'deal_sub', [PROP.deal]: ref, [PROP.sub]: name });
      created.push(name);
    }
    subfolders[name] = f.id;
  }
  return { folderId: folder.id, name: folder.name, subfolders, created, moved };
}

// ---------------------------------------------------------------------------- files

const SHA256 = /^[0-9a-f]{64}$/;

/** A file TradeDesk already uploaded with this SHA-256 (not in the trash), or null. */
export async function findBySha256(client: GoogleClient, sha256: string): Promise<DriveFile | null> {
  const hash = sha256.toLowerCase();
  if (!SHA256.test(hash)) throw new Error('findBySha256 expects a hexadecimal SHA-256 (64 characters).');
  const files = await listFiles(client, [appPropertyClause(PROP.sha256, hash), 'trashed = false'].join(' and '), { max: 1 });
  return files[0] ?? null;
}

export type UploadArgs = {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
  parentId: string;
  /** Hex SHA-256 of the bytes (the pipeline already computes it). Stored in appProperties. */
  sha256: string;
  appProperties?: Record<string, string>;
  /** Skip the duplicate search (default false). */
  force?: boolean;
  /** Fixed multipart boundary (tests). */
  boundary?: string;
};

export type UploadResult = { id: string; name: string; webViewLink: string | null; parents: string[]; duplicate: boolean };

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function randomBoundary(): string {
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `tradedesk_${id}`;
}

/** The multipart/related body of a Drive upload: JSON metadata part, then the bytes. */
export function multipartBody(metadata: unknown, bytes: Uint8Array, mimeType: string, boundary: string): Uint8Array {
  const enc = new TextEncoder();
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
  return concat([enc.encode(head), bytes, enc.encode(`\r\n--${boundary}--`)]);
}

function toResult(f: DriveFile, duplicate: boolean): UploadResult {
  return { id: f.id, name: f.name, webViewLink: f.webViewLink ?? null, parents: f.parents ?? [], duplicate };
}

/**
 * Uploads a file into a folder, unless a file with the same SHA-256 is already in Drive (then
 * that file is returned with duplicate: true). Multipart up to 5 MB, resumable above.
 */
export async function uploadFile(client: GoogleClient, args: UploadArgs): Promise<UploadResult> {
  const sha = args.sha256.toLowerCase();
  if (!args.force) {
    const existing = await findBySha256(client, sha);
    if (existing) return toResult(existing, true);
  }
  const appProperties = { [PROP.app]: APP_TAG, [PROP.role]: 'file', ...(args.appProperties ?? {}), [PROP.sha256]: sha };
  checkAppProperties(appProperties);
  const metadata = { name: args.name, mimeType: args.mimeType, parents: [args.parentId], appProperties };
  // The browser sets Content-Length itself (it is a forbidden header for fetch).
  const body = args.bytes.slice();
  if (args.bytes.length <= MULTIPART_LIMIT_BYTES) {
    const boundary = args.boundary ?? randomBoundary();
    const f = await client.json<DriveFile>(DRIVE_UPLOAD_API, {
      method: 'POST',
      service: 'drive',
      query: { uploadType: 'multipart', fields: FILE_FIELDS },
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody(metadata, args.bytes, args.mimeType, boundary) as BodyInit,
    });
    return toResult(f, false);
  }
  // Resumable: open a session, then send the bytes in one PUT.
  const start = await client.request(DRIVE_UPLOAD_API, {
    method: 'POST',
    service: 'drive',
    query: { uploadType: 'resumable', fields: FILE_FIELDS },
    headers: { 'X-Upload-Content-Type': args.mimeType, 'X-Upload-Content-Length': String(args.bytes.length) },
    json: metadata,
  });
  const session = start.headers.get('Location');
  if (!session) throw new GoogleApiError(500, 'drive', 'noUploadSession', 'Google Drive did not return an upload session (Location header).');
  const f = await client.json<DriveFile>(session, { method: 'PUT', service: 'drive', headers: { 'Content-Type': args.mimeType }, body: body as BodyInit });
  return toResult(f, false);
}

/** Moves a file (or folder) to another folder and/or renames it. */
export async function moveAndRename(
  client: GoogleClient,
  fileId: string,
  args: { newParentId?: string | null; newName?: string | null; currentParents?: string[] },
): Promise<DriveFile> {
  const url = `${DRIVE_API}/${encodeURIComponent(fileId)}`;
  let addParents: string | undefined;
  let removeParents: string[] = [];
  if (args.newParentId) {
    const parents = args.currentParents ?? (await client.json<DriveFile>(url, { service: 'drive', query: { fields: 'id,parents' } })).parents ?? [];
    if (!parents.includes(args.newParentId)) {
      addParents = args.newParentId;
      removeParents = parents; // a file has only one parent
    }
  }
  if (!addParents && !args.newName) return client.json<DriveFile>(url, { service: 'drive', query: { fields: FILE_FIELDS } });
  return client.json<DriveFile>(url, {
    method: 'PATCH',
    service: 'drive',
    query: {
      addParents,
      removeParents: removeParents.length ? removeParents.join(',') : undefined,
      fields: FILE_FIELDS,
    },
    json: args.newName ? { name: args.newName } : {},
  });
}

/** The bytes of a file TradeDesk created. */
export async function download(client: GoogleClient, fileId: string): Promise<Uint8Array> {
  return client.bytes(`${DRIVE_API}/${encodeURIComponent(fileId)}`, { service: 'drive', query: { alt: 'media' } });
}

/** Adds or replaces appProperties of a file (e.g. to tag a spreadsheet). */
export async function setAppProperties(client: GoogleClient, fileId: string, appProperties: Record<string, string>): Promise<DriveFile> {
  checkAppProperties(appProperties);
  return client.json<DriveFile>(`${DRIVE_API}/${encodeURIComponent(fileId)}`, { method: 'PATCH', service: 'drive', query: { fields: FILE_FIELDS }, json: { appProperties } });
}

// ---------------------------------------------------------------------------- pipeline helpers

/**
 * Splits a drive_path written by pipeline/apply.ts drivePathFor, e.g.
 * "TradeDesk/01 - Active Deals/TD-2026-0042 - CNSL - Buyer/07 - Final Shipping Documents".
 */
export function parseDrivePath(path: string): { section: RootFolder | null; dealFolderName: string | null; subfolder: DealSubfolder | null } {
  const parts = path.split('/').map((s) => s.trim()).filter(Boolean);
  if (parts[0] === ROOT_FOLDER_NAME) parts.shift();
  const section = (DRIVE_ROOT_FOLDERS as readonly string[]).includes(parts[0] ?? '') ? (parts[0] as RootFolder) : null;
  const sub = parts[2] && (DEAL_SUBFOLDERS as readonly string[]).includes(parts[2]) ? (parts[2] as DealSubfolder) : null;
  return { section, dealFolderName: parts[1] ?? null, subfolder: sub };
}

/**
 * Files a document where drive_path says, under stored_filename: the step to run after a review
 * is approved (pipeline/apply.ts sets drive_path and stored_filename). `folderId` is the folder
 * the file is now in; `dealFolderId` the deal's own folder (for deals.drive_folder_id), or null
 * when the path is not a deal folder.
 */
export async function fileToDrivePath(
  client: GoogleClient,
  tree: DriveTree,
  args: { fileId: string; drivePath: string; storedFilename: string | null; dealReference: string | null },
): Promise<{ file: DriveFile; folderId: string; dealFolderId: string | null }> {
  const p = parseDrivePath(args.drivePath);
  let folderId: string;
  let dealFolderId: string | null = null;
  if (p.dealFolderName && p.subfolder && args.dealReference && (p.section === '01 - Active Deals' || p.section === '02 - Completed Deals')) {
    const deal = await ensureDealFolder(client, tree, { dealReference: args.dealReference, folderName: p.dealFolderName, completed: p.section === '02 - Completed Deals' });
    folderId = deal.subfolders[p.subfolder];
    dealFolderId = deal.folderId;
  } else {
    folderId = tree.sections[p.section ?? '99 - Documents Awaiting Classification'];
  }
  const file = await moveAndRename(client, args.fileId, { newParentId: folderId, newName: args.storedFilename });
  return { file, folderId, dealFolderId };
}
