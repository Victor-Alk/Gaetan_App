import { describe, expect, it } from 'vitest';
import { DEAL_SUBFOLDERS, DRIVE_ROOT_FOLDERS } from '@/lib/domain/catalog';
import { TABLES, type TableName } from '@/lib/domain/schemas';
import {
  createWorkbook,
  download,
  ensureDealFolder,
  ensureFolderTree,
  ensureHeaders,
  ensureWorkbook,
  fileToDrivePath,
  findBySha256,
  findWorkbook,
  FOLDER_MIME,
  moveAndRename,
  parseDrivePath,
  PROP,
  uploadFile,
} from '@/lib/google';
import { headerProtectionRequests, headerRow, SPREADSHEET_TITLE } from '@/lib/sheets/schema';
import { setup, sha256Hex } from './fakeGoogle';

describe('Drive folder tree', () => {
  it('creates TradeDesk and its sections once, tagged with appProperties; a second run creates nothing', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    expect(tree.created).toEqual(['TradeDesk', ...DRIVE_ROOT_FOLDERS]);
    const root = g.files.get(tree.rootId)!;
    expect(root).toMatchObject({ name: 'TradeDesk', mimeType: FOLDER_MIME, parents: ['mydrive'], appProperties: { [PROP.app]: 'tradedesk', [PROP.role]: 'root' } });
    for (const name of DRIVE_ROOT_FOLDERS) {
      const f = g.files.get(tree.sections[name])!;
      expect(f.parents).toEqual([tree.rootId]);
      expect(f.appProperties).toMatchObject({ [PROP.role]: 'section', [PROP.section]: name });
    }
    const writesBefore = g.writes().length;
    // A person renames a folder: it is still found (never by name).
    g.files.get(tree.sections['05 - Reports'])!.name = 'Rapports';
    const again = await ensureFolderTree(client);
    expect(again.created).toEqual([]);
    expect(again).toMatchObject({ rootId: tree.rootId, sections: tree.sections });
    expect(g.writes().length).toBe(writesBefore);
  });

  it('creates a deal folder with its sub-folders once, and moves it when the deal is completed', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const deal = await ensureDealFolder(client, tree, { dealReference: "TD-2026-0042", folderName: "TD-2026-0042 - CNSL - O'Brien Trading" });
    expect(deal.created).toEqual(["TD-2026-0042 - CNSL - O'Brien Trading", ...DEAL_SUBFOLDERS]);
    expect(g.files.get(deal.folderId)!.parents).toEqual([tree.sections['01 - Active Deals']]);
    for (const s of DEAL_SUBFOLDERS) expect(g.files.get(deal.subfolders[s])!.parents).toEqual([deal.folderId]);
    const again = await ensureDealFolder(client, tree, { dealReference: 'TD-2026-0042', folderName: 'ignored' });
    expect(again.created).toEqual([]);
    expect(again.subfolders).toEqual(deal.subfolders);
    const done = await ensureDealFolder(client, tree, { dealReference: 'TD-2026-0042', folderName: 'ignored', completed: true });
    expect(done.moved).toBe(true);
    expect(g.files.get(deal.folderId)!.parents).toEqual([tree.sections['02 - Completed Deals']]);
  });
});

describe('Drive files', () => {
  it('uploads with a multipart/related body (metadata, then the exact bytes) and skips duplicates by SHA-256', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const bytes = new Uint8Array(256).map((_, i) => i); // every byte value
    const sha = sha256Hex(bytes);
    const res = await uploadFile(client, { bytes, name: 'Contrat été.pdf', mimeType: 'application/pdf', parentId: tree.sections['99 - Documents Awaiting Classification'], sha256: sha, boundary: 'BOUNDARY42', appProperties: { tradedesk_document: 'DC-1' } });
    expect(res.duplicate).toBe(false);
    expect(res.webViewLink).toBe(`https://drive.google.com/file/d/${res.id}`);

    const call = g.calls.find((c) => c.url.pathname === '/upload/drive/v3/files')!;
    expect(call.method).toBe('POST');
    expect(call.url.searchParams.get('uploadType')).toBe('multipart');
    expect(call.headers['Content-Type']).toBe('multipart/related; boundary=BOUNDARY42');
    expect(call.headers.Authorization).toBe('Bearer test-token');
    const raw = Buffer.from(call.body as Uint8Array);
    const head = raw.subarray(0, raw.indexOf('\r\n\r\n', raw.indexOf('Content-Type: application/pdf')) + 4).toString('utf8');
    expect(head.startsWith('--BOUNDARY42\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n')).toBe(true);
    const meta = JSON.parse(head.split('\r\n\r\n')[1].split('\r\n--BOUNDARY42')[0]);
    expect(meta).toEqual({
      name: 'Contrat été.pdf',
      mimeType: 'application/pdf',
      parents: [tree.sections['99 - Documents Awaiting Classification']],
      appProperties: { [PROP.app]: 'tradedesk', [PROP.role]: 'file', tradedesk_document: 'DC-1', [PROP.sha256]: sha },
    });
    expect(head.endsWith('\r\n--BOUNDARY42\r\nContent-Type: application/pdf\r\n\r\n')).toBe(true);
    expect(raw.subarray(raw.length - '\r\n--BOUNDARY42--'.length).toString()).toBe('\r\n--BOUNDARY42--');
    expect([...g.files.get(res.id)!.content!]).toEqual([...bytes]);

    const uploadsBefore = g.calls.filter((c) => c.url.pathname.startsWith('/upload/')).length;
    const dup = await uploadFile(client, { bytes, name: 'copy.pdf', mimeType: 'application/pdf', parentId: tree.rootId, sha256: sha });
    expect(dup).toMatchObject({ id: res.id, duplicate: true });
    expect(g.calls.filter((c) => c.url.pathname.startsWith('/upload/')).length).toBe(uploadsBefore);
    expect((await findBySha256(client, sha))?.id).toBe(res.id);
    await expect(findBySha256(client, "x' or name contains 'a")).rejects.toThrow(/SHA-256/);

    expect([...(await download(client, res.id))]).toEqual([...bytes]);
    expect(g.calls.some((c) => c.url.pathname.includes('/permissions'))).toBe(false);
  });

  it('moves and renames with addParents/removeParents and a name in the body', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const bytes = new TextEncoder().encode('%PDF-1.4 test');
    const up = await uploadFile(client, { bytes, name: 'scan.pdf', mimeType: 'application/pdf', parentId: tree.sections['99 - Documents Awaiting Classification'], sha256: sha256Hex(bytes) });
    await moveAndRename(client, up.id, { newParentId: tree.sections['05 - Reports'], newName: 'TD-2026-0042_Bill-of-Lading_DRAFT_v01_2026-12-01.pdf' });
    const patch = g.calls.filter((c) => c.method === 'PATCH').at(-1)!;
    expect(patch.url.pathname).toBe(`/drive/v3/files/${up.id}`);
    expect(patch.url.searchParams.get('addParents')).toBe(tree.sections['05 - Reports']);
    expect(patch.url.searchParams.get('removeParents')).toBe(tree.sections['99 - Documents Awaiting Classification']);
    expect(JSON.parse(patch.body as string)).toEqual({ name: 'TD-2026-0042_Bill-of-Lading_DRAFT_v01_2026-12-01.pdf' });
    expect(g.files.get(up.id)).toMatchObject({ parents: [tree.sections['05 - Reports']], name: 'TD-2026-0042_Bill-of-Lading_DRAFT_v01_2026-12-01.pdf' });
  });

  it('files an approved document where drive_path says', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const bytes = new TextEncoder().encode('%PDF-1.4 final BL');
    const up = await uploadFile(client, { bytes, name: 'bl.pdf', mimeType: 'application/pdf', parentId: tree.sections['99 - Documents Awaiting Classification'], sha256: sha256Hex(bytes) });
    const drivePath = 'TradeDesk/01 - Active Deals/TD-2026-0042 - CNSL - Buyer/07 - Final Shipping Documents';
    expect(parseDrivePath(drivePath)).toEqual({ section: '01 - Active Deals', dealFolderName: 'TD-2026-0042 - CNSL - Buyer', subfolder: '07 - Final Shipping Documents' });
    const { folderId, dealFolderId } = await fileToDrivePath(client, tree, { fileId: up.id, drivePath, storedFilename: 'TD-2026-0042_Bill-of-Lading_FINAL_v01_2026-12-01.pdf', dealReference: 'TD-2026-0042' });
    const sub = g.files.get(folderId)!;
    expect(sub.name).toBe('07 - Final Shipping Documents');
    expect(g.files.get(sub.parents[0])!.name).toBe('TD-2026-0042 - CNSL - Buyer');
    expect(dealFolderId).toBe(sub.parents[0]);
    expect(g.files.get(up.id)!.parents).toEqual([folderId]);
    const unclassified = await fileToDrivePath(client, tree, { fileId: up.id, drivePath: 'TradeDesk/99 - Documents Awaiting Classification', storedFilename: null, dealReference: null });
    expect(unclassified.folderId).toBe(tree.sections['99 - Documents Awaiting Classification']);
    expect(unclassified.dealFolderId).toBeNull();
  });
});

describe('Sheets workbook', () => {
  it('creates the workbook from the schema, moves it into 00 - Master Database and protects headers with warnings', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const wb = await createWorkbook(client, tree);

    const create = g.calls.find((c) => c.url.host === 'sheets.googleapis.com' && c.method === 'POST' && c.url.pathname === '/v4/spreadsheets')!;
    const body = JSON.parse(create.body as string);
    expect(body.properties.title).toBe(SPREADSHEET_TITLE);
    const tables = Object.keys(TABLES) as TableName[];
    expect(body.sheets.map((s: { properties: { title: string } }) => s.properties.title)).toEqual(tables.map((t) => TABLES[t].sheet));
    body.sheets.forEach((s: { properties: { gridProperties: { frozenRowCount: number } }; data: { rowData: { values: { userEnteredValue: { stringValue: string } }[] }[] }[] }, i: number) => {
      expect(s.properties.gridProperties.frozenRowCount).toBe(1);
      expect(s.data[0].rowData[0].values.map((v) => v.userEnteredValue.stringValue)).toEqual(headerRow(tables[i]));
    });

    const file = g.files.get(wb.spreadsheetId)!;
    expect(file.parents).toEqual([tree.sections['00 - Master Database']]);
    expect(file.appProperties).toMatchObject({ [PROP.app]: 'tradedesk', [PROP.role]: 'workbook' });

    const requests = g.sheets.get(wb.spreadsheetId)!.requests as { addProtectedRange: { protectedRange: Record<string, unknown> } }[];
    expect(requests).toHaveLength(tables.length);
    for (const r of requests) {
      expect(r.addProtectedRange.protectedRange).toMatchObject({ warningOnly: true, range: { startRowIndex: 0, endRowIndex: 1 } });
      expect(r.addProtectedRange.protectedRange).not.toHaveProperty('editors');
    }
    expect(wb.sheetIds.Deals).toBe(1);

    expect((await findWorkbook(client))?.spreadsheetId).toBe(wb.spreadsheetId);
    const ensured = await ensureWorkbook(client, tree);
    expect(ensured).toMatchObject({ spreadsheetId: wb.spreadsheetId, created: false });
    expect([...g.sheets.keys()]).toHaveLength(1);
  });

  it('header protection: hard by default (editors allowed), warning-only without an editor list on request', () => {
    const hard = headerProtectionRequests({ Deals: 1 }, ['owner@example.com']) as { addProtectedRange: { protectedRange: Record<string, unknown> } }[];
    expect(hard).toHaveLength(1);
    expect(hard[0].addProtectedRange.protectedRange).toMatchObject({ warningOnly: false, editors: { users: ['owner@example.com'] }, range: { sheetId: 1, startRowIndex: 0, endRowIndex: 1 } });
    const warn = headerProtectionRequests({ Deals: 1, Payments: 7 }, ['ignored@example.com'], { warningOnly: true }) as { addProtectedRange: { protectedRange: Record<string, unknown> } }[];
    expect(warn).toHaveLength(2);
    for (const r of warn) {
      expect(r.addProtectedRange.protectedRange.warningOnly).toBe(true);
      expect(r.addProtectedRange.protectedRange).not.toHaveProperty('editors');
    }
  });

  it('checks headers: adds a missing tab and reports missing columns', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const wb = await createWorkbook(client, tree);
    const ss = g.sheets.get(wb.spreadsheetId)!;
    ss.titles = ss.titles.filter((t) => t.title !== 'Costs');
    ss.header.Deals = ss.header.Deals.filter((c) => c !== 'notes');
    ss.header.Payments = [];
    const check = await ensureHeaders(client, wb.spreadsheetId, { addMissingColumns: false });
    expect(check.missingSheets).toEqual(['Costs']);
    expect(check.addedSheets).toEqual(['Costs']);
    expect(check.missingColumns).toEqual([{ sheet: 'Deals', columns: ['notes'] }]);
    expect(check.emptySheets.sort()).toEqual(['Costs', 'Payments']);
    expect(check.ok).toBe(false);
    expect(ss.titles.some((t) => t.title === 'Costs')).toBe(true);
  });

  it('appends the columns added in a newer version at the end of the header row', async () => {
    const { g, client } = setup();
    const tree = await ensureFolderTree(client);
    const wb = await createWorkbook(client, tree);
    const ss = g.sheets.get(wb.spreadsheetId)!;
    ss.header.Companies = ss.header.Companies.filter((c) => c !== 'photo_id' && c !== 'photo_drive_id');
    const before = [...ss.header.Companies];
    const check = await ensureHeaders(client, wb.spreadsheetId);
    expect(check.missingColumns).toEqual([]);
    expect(check.appendedColumnsIn).toEqual(['Companies']);
    expect(ss.header.Companies).toEqual([...before, 'photo_id', 'photo_drive_id']);
    expect(check.ok).toBe(true);
  });
});
