/**
 * Test helper (not a test file): a small in-memory imitation of the Drive v3 and Sheets v4
 * endpoints used by TradeDesk, behind a fetch function. Shared by the google*.test.ts files.
 */
import { createHash } from 'node:crypto';
import { FOLDER_MIME, googleFetch, SPREADSHEET_MIME, type GoogleClient } from '@/lib/google';

export const quiet = { sleep: async () => {}, random: () => 0.5 };

export type FakeFile = { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; trashed: boolean; createdTime: string; content?: Uint8Array };
export type Call = { method: string; url: URL; headers: Record<string, string>; body: BodyInit | null | undefined };

export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const unescapeQ = (s: string) => s.replace(/\\(.)/g, '$1');

/** A small in-memory imitation of the Drive v3 and Sheets v4 endpoints used by TradeDesk. */
export class FakeGoogle {
  files = new Map<string, FakeFile>();
  calls: Call[] = [];
  sheets = new Map<string, { titles: { sheetId: number; title: string }[]; header: Record<string, string[]>; requests: unknown[]; rows?: Record<string, unknown[][]> }>();
  /** When set, every upload answers with this error (e.g. 403 storageQuotaExceeded). */
  uploadError: { status: number; reason: string } | null = null;
  private n = 0;

  constructor() {
    // My Drive root, where spreadsheets.create puts new files.
    this.files.set('mydrive', { id: 'mydrive', name: 'My Drive', mimeType: FOLDER_MIME, parents: [], appProperties: {}, trashed: false, createdTime: '2026-01-01T00:00:00Z' });
  }

  private nextId(prefix: string) {
    this.n++;
    return `${prefix}${this.n}`;
  }

  view(f: FakeFile) {
    const { content: _c, trashed: _t, ...rest } = f;
    return { ...rest, webViewLink: `https://drive.google.com/${f.mimeType === FOLDER_MIME ? 'drive/folders' : 'file/d'}/${f.id}`, ...(f.content ? { size: String(f.content.length) } : {}) };
  }

  matches(f: FakeFile, q: string): boolean {
    for (const m of q.matchAll(/appProperties has \{ key='((?:\\.|[^'\\])*)' and value='((?:\\.|[^'\\])*)' \}/g)) {
      if (f.appProperties[unescapeQ(m[1])] !== unescapeQ(m[2])) return false;
    }
    const mt = /mimeType = '([^']+)'/.exec(q);
    if (mt && f.mimeType !== mt[1]) return false;
    if (/trashed = false/.test(q) && f.trashed) return false;
    return true;
  }

  writes(): Call[] {
    return this.calls.filter((c) => c.method !== 'GET');
  }

  fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = (init.headers ?? {}) as Record<string, string>;
    this.calls.push({ method, url, headers, body: init.body });
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    const p = url.pathname;

    if (p.includes('/permissions')) return json(500, { error: { message: 'permissions must never be called' } });
    if (this.uploadError && p.startsWith('/upload/')) return json(this.uploadError.status, { error: { code: this.uploadError.status, message: 'Simulated failure', errors: [{ reason: this.uploadError.reason }] } });

    // ---- Drive
    if (url.host === 'www.googleapis.com' && p === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      const all = [...this.files.values()].filter((f) => f.id !== 'mydrive' && this.matches(f, q)).sort((a, b) => a.createdTime.localeCompare(b.createdTime));
      const size = Number(url.searchParams.get('pageSize') ?? 100);
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const page = all.slice(start, start + size);
      return json(200, { files: page.map((f) => this.view(f)), ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}) });
    }
    if (url.host === 'www.googleapis.com' && p === '/drive/v3/files' && method === 'POST') {
      const id = this.nextId('f');
      const f: FakeFile = { id, name: body.name, mimeType: body.mimeType, parents: body.parents ?? ['mydrive'], appProperties: body.appProperties ?? {}, trashed: false, createdTime: new Date(Date.UTC(2026, 0, 1, 0, 0, this.n)).toISOString() };
      this.files.set(id, f);
      return json(200, this.view(f));
    }
    if (p === '/upload/drive/v3/files' && method === 'POST' && url.searchParams.get('uploadType') === 'multipart') {
      const boundary = /boundary=(.+)$/.exec(headers['Content-Type'])![1];
      const text = Buffer.from(init.body as Uint8Array).toString('latin1');
      const parts = text.split(`--${boundary}`);
      const meta = JSON.parse(Buffer.from(parts[1].split('\r\n\r\n')[1].replace(/\r\n$/, ''), 'latin1').toString('utf8'));
      const media = parts[2].slice(parts[2].indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '');
      const id = this.nextId('u');
      const f: FakeFile = { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents, appProperties: meta.appProperties ?? {}, trashed: false, createdTime: new Date(Date.UTC(2026, 0, 1, 0, 0, this.n)).toISOString(), content: new Uint8Array(Buffer.from(media, 'latin1')) };
      this.files.set(id, f);
      return json(200, this.view(f));
    }
    const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(p);
    if (fileMatch) {
      const f = this.files.get(decodeURIComponent(fileMatch[1]));
      if (!f) return json(404, { error: { code: 404, message: 'File not found', errors: [{ reason: 'notFound' }] } });
      if (method === 'GET' && url.searchParams.get('alt') === 'media') return new Response(f.content as BodyInit, { status: 200 });
      if (method === 'GET') return json(200, this.view(f));
      if (method === 'PATCH') {
        const add = url.searchParams.get('addParents');
        const remove = (url.searchParams.get('removeParents') ?? '').split(',').filter(Boolean);
        f.parents = [...f.parents.filter((x) => !remove.includes(x)), ...(add ? [add] : [])];
        if (body?.name) f.name = body.name;
        if (body?.appProperties) f.appProperties = { ...f.appProperties, ...body.appProperties };
        return json(200, this.view(f));
      }
    }

    // ---- Sheets
    if (url.host === 'sheets.googleapis.com') {
      if (p === '/v4/spreadsheets' && method === 'POST') {
        const id = this.nextId('ss');
        const titles = (body.sheets as { properties: { sheetId: number; title: string } }[]).map((s) => ({ sheetId: s.properties.sheetId, title: s.properties.title }));
        const header: Record<string, string[]> = {};
        for (const s of body.sheets as { properties: { title: string }; data: { rowData: { values: { userEnteredValue: { stringValue: string } }[] }[] }[] }[]) {
          header[s.properties.title] = s.data[0].rowData[0].values.map((v) => v.userEnteredValue.stringValue);
        }
        this.sheets.set(id, { titles, header, requests: [] });
        this.files.set(id, { id, name: body.properties.title, mimeType: SPREADSHEET_MIME, parents: ['mydrive'], appProperties: {}, trashed: false, createdTime: new Date(Date.UTC(2026, 0, 1, 0, 0, this.n)).toISOString() });
        return json(200, { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, sheets: titles.map((t) => ({ properties: t })) });
      }
      const m = /^\/v4\/spreadsheets\/([^/:]+)(.*)$/.exec(p);
      const ss = m ? this.sheets.get(decodeURIComponent(m[1])) : undefined;
      if (!m || !ss) return json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      if (m[2] === ':batchUpdate') {
        ss.requests.push(...body.requests);
        for (const r of body.requests as { addSheet?: { properties: { title: string } } }[]) if (r.addSheet) ss.titles.push({ sheetId: 1000 + ss.titles.length, title: r.addSheet.properties.title });
        return json(200, { spreadsheetId: m[1], replies: [] });
      }
      if (m[2] === '/values:batchUpdate') {
        for (const d of body.data as { range: string; values: string[][] }[]) {
          const title = /^'(.*)'!/.exec(d.range)![1].replace(/''/g, "'");
          const row = Number(/![A-Z]+(\d+)/.exec(d.range)![1]);
          // Row 1: header cells written at its end (columns added in a newer version); else a data row.
          if (row === 1) ss.header[title] = [...(ss.header[title] ?? []), ...d.values[0]];
          else ((ss.rows ??= {})[title] ??= [])[row - 2] = d.values[0];
        }
        return json(200, { spreadsheetId: m[1] });
      }
      if (m[2] === '') return json(200, { sheets: ss.titles.map((t) => ({ properties: t })) });
      if (m[2] === '/values:batchGet') {
        const ranges = url.searchParams.getAll('ranges');
        return json(200, { valueRanges: ranges.map((r) => {
          const [, quoted, headerOnly] = /^'(.*)'(!1:1)?$/.exec(r)!;
          const title = quoted.replace(/''/g, "'");
          return { range: r, values: ss.header[title]?.length ? [ss.header[title], ...(headerOnly ? [] : (ss.rows?.[title] ?? []))] : undefined };
        }) });
      }
      const append = /^\/values\/(.+):append$/.exec(m[2]);
      if (append) {
        const title = /^'(.*)'!A1$/.exec(decodeURIComponent(append[1]))![1].replace(/''/g, "'");
        const rows = body.values as unknown[][];
        if (!ss.header[title]?.length) ss.header[title] = (rows.shift() ?? []).map(String);
        ((ss.rows ??= {})[title] ??= []).push(...rows);
        return json(200, { spreadsheetId: m[1] });
      }
    }
    return json(400, { error: { message: `Unhandled ${method} ${url}` } });
  }) as typeof fetch;
}

export function setup() {
  const g = new FakeGoogle();
  const client: GoogleClient = googleFetch(async () => 'test-token', { fetchImpl: g.fetch, retry: quiet });
  return { g, client };
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
