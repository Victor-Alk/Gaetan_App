/**
 * How the sync engine talks to a spreadsheet. Two implementations:
 *  - InMemoryTransport: a spreadsheet held in memory (tests, rehearsals),
 *  - FetchSheetsTransport: the Google Sheets API v4 over HTTPS.
 *
 * Every call goes through withRetry: 429 (quota) and 5xx answers are retried with exponential
 * backoff and full jitter; other errors are reported immediately.
 */
import type { CellValue } from './codec';
import { quoteSheet, rowRange } from './schema';

export interface SheetsTransport {
  /** Whole sheets, row 1 being the header row. A sheet with no content returns []. */
  readSheets(sheets: string[]): Promise<Record<string, CellValue[][]>>;
  /** Writes several rows of ONE sheet in a single call. rowNumber is 1-based (1 = header). */
  updateRows(sheet: string, rows: { rowNumber: number; values: CellValue[] }[]): Promise<void>;
  /** Appends rows after the last row of ONE sheet in a single call. */
  appendRows(sheet: string, rows: CellValue[][]): Promise<void>;
}

// ---------------------------------------------------------------------------- errors & retry

export class SheetsHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'SheetsHttpError';
  }
}

export function isRetryable(e: unknown): boolean {
  if (e instanceof SheetsHttpError) return e.status === 429 || e.status >= 500;
  // fetch() rejects with a TypeError when the network is unreachable.
  return e instanceof TypeError;
}

export type RetryOptions = {
  retries?: number;
  baseMs?: number;
  maxMs?: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
};

/** Delay before retry `attempt` (0-based): random share of min(max, base × 2^attempt). */
export function backoffDelay(attempt: number, opts: Pick<RetryOptions, 'baseMs' | 'maxMs' | 'random'> = {}, retryAfterMs: number | null = null): number {
  const base = opts.baseMs ?? 500;
  const max = opts.maxMs ?? 30_000;
  const cap = Math.min(max, base * 2 ** attempt);
  const jitter = Math.floor((opts.random ?? Math.random)() * cap);
  return Math.max(jitter, retryAfterMs ?? 0);
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 5;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      const delay = backoffDelay(attempt, opts, e instanceof SheetsHttpError ? e.retryAfterMs : null);
      opts.onRetry?.(attempt + 1, delay, e);
      await sleep(delay);
    }
  }
}

// ---------------------------------------------------------------------------- in memory

type Call = { op: 'read' | 'update' | 'append'; sheet: string | null; rows: number };

/** A spreadsheet held in memory. Behaves like the API, including injected failures. */
export class InMemoryTransport implements SheetsTransport {
  readonly calls: Call[] = [];
  private failures: number[] = [];

  constructor(public sheets: Record<string, CellValue[][]> = {}) {}

  /** The next calls fail with these HTTP statuses, in order. */
  failNext(...statuses: number[]) {
    this.failures.push(...statuses);
  }

  private maybeFail() {
    const status = this.failures.shift();
    if (status !== undefined) throw new SheetsHttpError(status, `Simulated HTTP ${status}`);
  }

  async readSheets(names: string[]) {
    this.maybeFail();
    this.calls.push({ op: 'read', sheet: names.join(','), rows: 0 });
    const out: Record<string, CellValue[][]> = {};
    for (const n of names) out[n] = (this.sheets[n] ?? []).map((r) => [...r]);
    return out;
  }

  async updateRows(sheet: string, rows: { rowNumber: number; values: CellValue[] }[]) {
    this.maybeFail();
    this.calls.push({ op: 'update', sheet, rows: rows.length });
    const grid = (this.sheets[sheet] ??= []);
    for (const r of rows) {
      while (grid.length < r.rowNumber) grid.push([]);
      grid[r.rowNumber - 1] = [...r.values];
    }
  }

  async appendRows(sheet: string, rows: CellValue[][]) {
    this.maybeFail();
    this.calls.push({ op: 'append', sheet, rows: rows.length });
    const grid = (this.sheets[sheet] ??= []);
    for (const r of rows) grid.push([...r]);
  }

  // -- helpers that imitate what a person does in the spreadsheet

  private locate(sheet: string, idColumn: string, id: string): { row: CellValue[]; col: (name: string) => number } {
    const grid = this.sheets[sheet] ?? [];
    const header = (grid[0] ?? []).map(String);
    const idIdx = header.indexOf(idColumn);
    const row = grid.slice(1).find((r) => r[idIdx] === id);
    if (!row) throw new Error(`No row with ${idColumn}=${id} in ${sheet}`);
    return { row, col: (name) => header.indexOf(name) };
  }

  /** Types a value into one cell of the row holding `id`. */
  setCell(sheet: string, idColumn: string, id: string, column: string, value: CellValue) {
    const { row, col } = this.locate(sheet, idColumn, id);
    const i = col(column);
    if (i < 0) throw new Error(`No column ${column} in ${sheet}`);
    while (row.length <= i) row.push(null);
    row[i] = value;
  }

  getCell(sheet: string, idColumn: string, id: string, column: string): CellValue {
    const { row, col } = this.locate(sheet, idColumn, id);
    return row[col(column)] ?? null;
  }

  /** Sorts the data rows (header stays on top), like Data → Sort range. */
  sortRows(sheet: string, column: string, dir: 'asc' | 'desc' = 'asc') {
    const grid = this.sheets[sheet] ?? [];
    const header = (grid[0] ?? []).map(String);
    const i = header.indexOf(column);
    const body = grid.slice(1).sort((a, b) => String(a[i] ?? '').localeCompare(String(b[i] ?? '')) * (dir === 'asc' ? 1 : -1));
    this.sheets[sheet] = [grid[0] ?? [], ...body];
  }

  /** Inserts a row typed by hand (values keyed by column name) after the header. */
  insertRow(sheet: string, values: Record<string, CellValue>, at = 1) {
    const grid = (this.sheets[sheet] ??= []);
    const header = (grid[0] ?? []).map(String);
    grid.splice(at, 0, header.map((h) => values[h] ?? null));
  }

  deleteRow(sheet: string, idColumn: string, id: string) {
    const grid = this.sheets[sheet] ?? [];
    const header = (grid[0] ?? []).map(String);
    const idx = header.indexOf(idColumn);
    this.sheets[sheet] = grid.filter((r, n) => n === 0 || r[idx] !== id);
  }
}

// ---------------------------------------------------------------------------- Google Sheets API v4

const API = 'https://sheets.googleapis.com/v4/spreadsheets';

/**
 * Google Sheets API v4 over fetch: spreadsheets.values.batchGet, values.batchUpdate and
 * values.append, always with valueInputOption RAW (text is never interpreted as a formula or a
 * date by Google).
 *
 * Used from the browser by google/sheetsSync.ts with GoogleAuth.getAccessToken. The scope
 * https://www.googleapis.com/auth/drive.file is enough: it gives per-file access to the workbook
 * TradeDesk created (google/spreadsheet.ts) or one the user picked, and the values endpoints list
 * drive.file among their accepted scopes. The broad `spreadsheets` scope is NOT needed.
 *
 * NOT LIVE-TESTED: there are no Google credentials in this build. The request shapes follow the
 * public API reference; run it against a test spreadsheet before relying on it.
 */
export class FetchSheetsTransport implements SheetsTransport {
  constructor(
    private readonly spreadsheetId: string,
    /** Returns a valid OAuth access token (scope drive.file suffices, see above). */
    private readonly getAccessToken: () => Promise<string>,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  private async call(url: string, init: RequestInit = {}): Promise<unknown> {
    const token = await this.getAccessToken();
    const res = await this.fetchImpl(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    if (!res.ok) {
      const ra = res.headers.get('Retry-After');
      const retryAfterMs = ra && /^\d+$/.test(ra) ? Number(ra) * 1000 : null;
      let detail = '';
      try {
        detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? '';
      } catch {
        /* no JSON body */
      }
      throw new SheetsHttpError(res.status, `Google Sheets answered HTTP ${res.status}${detail ? `: ${detail}` : ''}`, retryAfterMs);
    }
    return res.json();
  }

  async readSheets(sheets: string[]) {
    const params = new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
    for (const s of sheets) params.append('ranges', quoteSheet(s));
    const body = (await this.call(`${API}/${encodeURIComponent(this.spreadsheetId)}/values:batchGet?${params}`)) as { valueRanges?: { values?: CellValue[][] }[] };
    const out: Record<string, CellValue[][]> = {};
    sheets.forEach((s, i) => (out[s] = body.valueRanges?.[i]?.values ?? []));
    return out;
  }

  async updateRows(sheet: string, rows: { rowNumber: number; values: CellValue[] }[]) {
    if (!rows.length) return;
    // In the values API a null cell means "leave unchanged"; an empty string clears the cell.
    const data = rows.map((r) => ({ range: rowRange(sheet, r.rowNumber, r.values.length), majorDimension: 'ROWS', values: [r.values.map((v) => v ?? '')] }));
    await this.call(`${API}/${encodeURIComponent(this.spreadsheetId)}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
  }

  async appendRows(sheet: string, rows: CellValue[][]) {
    if (!rows.length) return;
    const range = encodeURIComponent(`${quoteSheet(sheet)}!A1`);
    await this.call(`${API}/${encodeURIComponent(this.spreadsheetId)}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: 'POST',
      body: JSON.stringify({ majorDimension: 'ROWS', values: rows.map((r) => r.map((v) => v ?? '')) }),
    });
  }
}
