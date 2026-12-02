/**
 * The Google Sheets workbook "TradeDesk — Commercial Operations", created by the app (so the
 * drive.file scope reaches it) and kept in "TradeDesk/00 - Master Database".
 *
 * Verified against the official documentation on 2026-12-01:
 *  - spreadsheets.create POST https://sheets.googleapis.com/v4/spreadsheets, body = Spreadsheet,
 *    response = the new Spreadsheet; drive.file is an accepted scope:
 *    https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/create
 *  - drive.file "See, edit, create, and delete only the specific Google Drive files you use with
 *    this app" (recommended, non-sensitive): https://developers.google.com/workspace/sheets/api/scopes
 *  - ProtectedRange.warningOnly: "every user can edit data in the protected range, except editing
 *    will prompt a warning"; "Editors are not supported with warning_only protection":
 *    https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/sheets#ProtectedRange
 *  - spreadsheets.create cannot choose a folder, so the file is moved with Drive files.update
 *    addParents/removeParents (see drive.ts).
 */
import { TABLES, type TableName } from '../domain/schemas';
import { columnLetter, headerProtectionRequests, headerRow, newSpreadsheetBody, quoteSheet, SPREADSHEET_TITLE, worksheetDefs } from '../sheets/schema';
import { APP_TAG, appPropertyClause, checkAppProperties, DRIVE_API, listFiles, PROP, type DriveFile, type DriveTree } from './drive';
import type { GoogleClient } from './http';

export const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
export const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';
export const WORKBOOK_FOLDER = '00 - Master Database' as const;

export type Workbook = { spreadsheetId: string; spreadsheetUrl: string; sheetIds: Record<string, number>; folderId: string | null };

type SpreadsheetResponse = { spreadsheetId: string; spreadsheetUrl?: string; sheets?: { properties?: { sheetId?: number; title?: string } }[] };

function sheetIdsOf(res: SpreadsheetResponse): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of res.sheets ?? []) if (s.properties?.title !== undefined && s.properties.sheetId !== undefined) out[s.properties.title] = s.properties.sheetId;
  return out;
}

/**
 * Header-row protection as warnings only: the owner can still edit (Google asks to confirm), and
 * no editor list is sent because editors are not supported with warning-only protection.
 */
export function warningHeaderProtection(sheetIds: Record<string, number>): unknown[] {
  return headerProtectionRequests(sheetIds, [], { warningOnly: true });
}

/**
 * Creates the workbook (one tab per table, bold frozen header row), moves it into
 * "00 - Master Database", tags it so findWorkbook() finds it again, and protects the header rows.
 */
export async function createWorkbook(client: GoogleClient, parentFolderId: string | DriveTree): Promise<Workbook> {
  const folderId = typeof parentFolderId === 'string' ? parentFolderId : parentFolderId.sections[WORKBOOK_FOLDER];
  const created = await client.json<SpreadsheetResponse>(SHEETS_API, { method: 'POST', service: 'sheets', json: newSpreadsheetBody() });
  const id = created.spreadsheetId;
  // spreadsheets.create puts the file in My Drive: move it and tag it in one files.update.
  const fileUrl = `${DRIVE_API}/${encodeURIComponent(id)}`;
  const current = await client.json<DriveFile>(fileUrl, { service: 'drive', query: { fields: 'id,parents' } });
  const removeParents = (current.parents ?? []).filter((p) => p !== folderId);
  const appProperties = { [PROP.app]: APP_TAG, [PROP.role]: 'workbook' };
  checkAppProperties(appProperties);
  await client.json<DriveFile>(fileUrl, {
    method: 'PATCH',
    service: 'drive',
    query: { addParents: (current.parents ?? []).includes(folderId) ? undefined : folderId, removeParents: removeParents.length ? removeParents.join(',') : undefined, fields: 'id,parents,appProperties' },
    json: { appProperties },
  });
  const sheetIds = sheetIdsOf(created);
  const requests = warningHeaderProtection(sheetIds);
  if (requests.length) await client.json(`${SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`, { method: 'POST', service: 'sheets', json: { requests } });
  return { spreadsheetId: id, spreadsheetUrl: created.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${id}/edit`, sheetIds, folderId };
}

/** The workbook created by TradeDesk (oldest first if several), or null. */
export async function findWorkbook(client: GoogleClient): Promise<{ spreadsheetId: string; name: string; webViewLink: string | null; parents: string[] } | null> {
  const q = [appPropertyClause(PROP.role, 'workbook'), `mimeType = '${SPREADSHEET_MIME}'`, 'trashed = false'].join(' and ');
  const files: DriveFile[] = await listFiles(client, q, { max: 1, orderBy: 'createdTime' });
  const f = files[0];
  return f ? { spreadsheetId: f.id, name: f.name, webViewLink: f.webViewLink ?? null, parents: f.parents ?? [] } : null;
}

/** Finds the workbook, or creates it in the folder tree. */
export async function ensureWorkbook(client: GoogleClient, tree: DriveTree): Promise<{ spreadsheetId: string; url: string; created: boolean }> {
  const found = await findWorkbook(client);
  if (found) return { spreadsheetId: found.spreadsheetId, url: found.webViewLink ?? `https://docs.google.com/spreadsheets/d/${found.spreadsheetId}/edit`, created: false };
  const wb = await createWorkbook(client, tree);
  return { spreadsheetId: wb.spreadsheetId, url: wb.spreadsheetUrl, created: true };
}

export type HeaderCheck = {
  ok: boolean;
  /** Tabs that did not exist (added when addMissingSheets is true). */
  missingSheets: string[];
  addedSheets: string[];
  /** Tabs whose header row lacks TradeDesk columns (those values are not synchronised). */
  missingColumns: { sheet: string; columns: string[] }[];
  /** Tabs with no header yet: the next sync writes it. */
  emptySheets: string[];
  /** Tabs whose header row received the columns added since (appended at the end). */
  appendedColumnsIn?: string[];
};

/**
 * Checks that every table has its tab and header row. Missing tabs are added (empty: the next
 * sync writes their header row), because reading an absent tab would fail the whole sync.
 * Header cells are never rewritten here.
 */
export async function ensureHeaders(client: GoogleClient, spreadsheetId: string, opts: { addMissingSheets?: boolean; addMissingColumns?: boolean; tables?: TableName[] } = {}): Promise<HeaderCheck> {
  const id = encodeURIComponent(spreadsheetId);
  const tables = opts.tables ?? (Object.keys(TABLES) as TableName[]);
  const meta = await client.json<SpreadsheetResponse>(`${SHEETS_API}/${id}`, { service: 'sheets', query: { fields: 'sheets.properties(sheetId,title)' } });
  const existing = new Set(Object.keys(sheetIdsOf(meta)));
  const defs = worksheetDefs().filter((d) => tables.includes(d.table));
  const missingSheets = defs.filter((d) => !existing.has(d.sheet)).map((d) => d.sheet);
  const addedSheets: string[] = [];
  if (missingSheets.length && opts.addMissingSheets !== false) {
    const requests = missingSheets.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }));
    await client.json(`${SHEETS_API}/${id}:batchUpdate`, { method: 'POST', service: 'sheets', json: { requests } });
    addedSheets.push(...missingSheets);
  }
  const present = defs.filter((d) => existing.has(d.sheet));
  const missingColumns: HeaderCheck['missingColumns'] = [];
  const lastCell = new Map<string, number>();
  const emptySheets: string[] = [...addedSheets];
  if (present.length) {
    const res = await client.json<{ valueRanges?: { values?: unknown[][] }[] }>(`${SHEETS_API}/${id}/values:batchGet`, {
      service: 'sheets',
      query: { ranges: present.map((d) => `${quoteSheet(d.sheet)}!1:1`), majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' },
    });
    present.forEach((d, i) => {
      const header = (res.valueRanges?.[i]?.values?.[0] ?? []).map((h) => String(h ?? '').trim()).filter(Boolean);
      if (!header.length) {
        emptySheets.push(d.sheet);
        return;
      }
      const lacking = headerRow(d.table).filter((c) => !header.includes(c));
      // After the last cell of row 1 as Google returns it (blank cells in between included).
      if (lacking.length) {
        missingColumns.push({ sheet: d.sheet, columns: lacking });
        lastCell.set(d.sheet, (res.valueRanges?.[i]?.values?.[0] ?? []).length);
      }
    });
  }
  // Columns added in a newer version of TradeDesk (e.g. photo_id) are appended after the last
  // header cell; existing columns and values are never moved or rewritten.
  const appended: string[] = [];
  if (missingColumns.length && opts.addMissingColumns !== false) {
    const data = missingColumns.map((m) => {
      const after = lastCell.get(m.sheet) ?? 0;
      return { range: `${quoteSheet(m.sheet)}!${columnLetter(after)}1:${columnLetter(after + m.columns.length - 1)}1`, values: [m.columns] };
    });
    await client.json(`${SHEETS_API}/${id}/values:batchUpdate`, { method: 'POST', service: 'sheets', json: { valueInputOption: 'RAW', data } });
    appended.push(...missingColumns.map((m) => m.sheet));
    missingColumns.splice(0, missingColumns.length);
  }
  return { ok: missingSheets.length === addedSheets.length && !missingColumns.length, missingSheets, addedSheets, missingColumns, emptySheets, appendedColumnsIn: appended };
}

export { SPREADSHEET_TITLE };
