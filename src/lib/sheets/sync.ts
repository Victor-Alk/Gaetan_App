/**
 * Two-way synchronisation between TradeDesk and the Google Sheets database.
 *
 * Rules (pure logic, tested with InMemoryTransport):
 *  1. Every sheet row is read and validated with the entity's Zod schema. Bad rows are reported
 *     with their row number; they are never silently dropped and never overwritten, so the person
 *     who typed them can fix them.
 *  2. Records are identified by their id column, never by row number: people may sort, filter or
 *     insert rows. Row numbers are looked up again just before writing.
 *  3. Three-way comparison per field: the last synchronised version (base), the local record and
 *     the sheet row.
 *       - changed only in the sheet → applied locally (actor "sheet_edit"),
 *       - changed only locally → written to the sheet,
 *       - changed on both sides to different values → conflict, with both values; nothing is
 *         overwritten until someone chooses.
 *     record_version tells which version each side holds and is reported with every conflict.
 *  4. System columns (record_version, dates of change, computed figures, Drive ids…) are never
 *     taken from the sheet for a record that exists locally; TradeDesk rewrites them. A record
 *     that exists only in the sheet (created on another device) keeps its facts — file hash,
 *     Drive ids, stored file name, dates, version (FACT_COLUMNS); computed figures are always
 *     recomputed locally.
 *  5. An emptied cell never erases a value typed in TradeDesk: it is reported as a conflict. The
 *     Drive id of a file is not typed: when another device replaced the file, it goes with it.
 *  6. Rows removed from the sheet are written back (business records are never deleted).
 *     A row whose values agree is not rewritten because its version and date differ: each device counts
 *     its own, and two devices would otherwise rewrite each other's rows at every synchronisation.
 *  7. At most one batch update and one append per sheet; 429/5xx answers are retried with
 *     exponential backoff and jitter.
 */
import { blankRow } from '../domain/fields';
import { TABLES, emptyDb, type Db, type RowOf, type TableName, type VersionedTable } from '../domain/schemas';
import { mergeLineNotes } from '../engine/lineNotes';
import type { TradeStore } from '../store/store';
import { cellsToRow, encodeCell, type CellValue } from './codec';
import { headerRow, worksheetDef, worksheetDefs, type WorksheetDef } from './schema';
import { withRetry, type RetryOptions, type SheetsTransport } from './transport';

export { InMemoryTransport, FetchSheetsTransport, SheetsHttpError, withRetry, backoffDelay, type SheetsTransport } from './transport';

type Row = Record<string, unknown>;

export type ConflictReason = 'both_changed' | 'cleared_in_sheet' | 'no_base';

export type SyncConflict = {
  table: TableName;
  sheet: string;
  id: string;
  field: string;
  sheetValue: unknown;
  localValue: unknown;
  baseValue: unknown;
  sheetVersion: number | null;
  localVersion: number | null;
  baseVersion: number | null;
  reason: ConflictReason;
};

export type InvalidRow = { table: TableName; sheet: string; rowNumber: number; id: string | null; messages: string[] };

export type SyncNoteKind = 'row_restored' | 'missing_column' | 'duplicate_id' | 'log_row_only_in_sheet' | 'header_written' | 'system_column_ignored';
export type SyncNote = { table: TableName; sheet: string; id: string | null; kind: SyncNoteKind; detail: string };

export type LocalPatch = { table: TableName; id: string; patch: Row; fields: string[]; expectedVersion: number | null };
export type LocalInsert = { table: TableName; id: string; row: Row };

export type SyncPlan = {
  patches: LocalPatch[];
  inserts: LocalInsert[];
  conflicts: SyncConflict[];
  invalid: InvalidRow[];
  notes: SyncNote[];
  /** Records whose sheet row must not be rewritten (invalid or duplicated in the sheet). */
  skip: Map<TableName, Set<string>>;
};

export type SheetGrids = Partial<Record<TableName, CellValue[][]>>;

/** Values computed by the engines for system columns (e.g. a deal's estimated gross profit). */
export type DerivedColumns = Partial<Record<TableName, Map<string, Row>>>;

// ---------------------------------------------------------------------------- helpers

function norm(v: unknown): unknown {
  if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return null;
  return v;
}

export function sameValue(a: unknown, b: unknown): boolean {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  if (x === null || y === null) return false;
  if (typeof x === 'object' || typeof y === 'object') return JSON.stringify(x) === JSON.stringify(y);
  return false;
}

const isBlank = (v: unknown) => norm(v) === null;

function sameCell(a: CellValue | undefined, b: CellValue | undefined): boolean {
  const x = a === undefined || a === '' ? null : a;
  const y = b === undefined || b === '' ? null : b;
  return x === y;
}

function rowsOf(db: Db | null, table: TableName): Row[] {
  return ((db?.[table] ?? []) as unknown[]) as Row[];
}

function byId(def: WorksheetDef, rows: Row[]): Map<string, Row> {
  return new Map(rows.map((r) => [String(r[def.idColumn]), r]));
}

function versionOf(r: Row | undefined | null): number | null {
  const v = r?.record_version;
  return typeof v === 'number' ? v : null;
}

type SheetRecord = { rowNumber: number; id: string; values: Row; present: Set<string>; cells: CellValue[] };

type ParsedSheet = { header: string[]; records: Map<string, SheetRecord>; invalid: InvalidRow[]; notes: SyncNote[]; skip: Set<string> };

function parseSheet(def: WorksheetDef, grid: CellValue[][]): ParsedSheet {
  const header = (grid[0] ?? []).map((h) => (h === null || h === undefined ? '' : String(h).trim()));
  const records = new Map<string, SheetRecord>();
  const invalid: InvalidRow[] = [];
  const notes: SyncNote[] = [];
  const skip = new Set<string>();
  if (header.length) {
    for (const c of def.columns) {
      if (!header.includes(c.name)) notes.push({ table: def.table, sheet: def.sheet, id: null, kind: 'missing_column', detail: `Column "${c.name}" is missing from sheet "${def.sheet}"; its values are not synchronised.` });
    }
  }
  const idIdx = header.indexOf(def.idColumn);
  for (let i = 1; i < grid.length; i++) {
    const cells = grid[i] ?? [];
    if (cells.every((c) => c === null || c === undefined || (typeof c === 'string' && c.trim() === ''))) continue; // blank row
    const rowNumber = i + 1;
    if (idIdx < 0) {
      invalid.push({ table: def.table, sheet: def.sheet, rowNumber, id: null, messages: [`The id column "${def.idColumn}" is missing from the header row`] });
      continue;
    }
    const decoded = cellsToRow(def.table, header, cells);
    const rawId = decoded.values[def.idColumn];
    const id = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null;
    if (!id) {
      invalid.push({ table: def.table, sheet: def.sheet, rowNumber, id: null, messages: [`No ${def.idColumn}: TradeDesk cannot tell which record this row is. Create the record in TradeDesk or copy its id.`] });
      continue;
    }
    if (decoded.errors.length) {
      invalid.push({ table: def.table, sheet: def.sheet, rowNumber, id, messages: decoded.errors.map((e) => `${e.column}: ${e.message}`) });
      skip.add(id);
      continue;
    }
    if (records.has(id) || skip.has(id)) {
      const first = records.get(id);
      notes.push({ table: def.table, sheet: def.sheet, id, kind: 'duplicate_id', detail: `${def.idColumn} ${id} appears on more than one row (rows ${first?.rowNumber ?? '?'} and ${rowNumber}). Neither row is synchronised until one is removed.` });
      invalid.push({ table: def.table, sheet: def.sheet, rowNumber, id, messages: [`Duplicate ${def.idColumn} ${id}`] });
      records.delete(id);
      skip.add(id);
      continue;
    }
    records.set(id, { rowNumber, id, values: decoded.values, present: decoded.present, cells });
  }
  return { header, records, invalid, notes, skip };
}

/**
 * System columns that record facts about a record rather than values TradeDesk computes: the
 * SHA-256 of the original file, its Drive ids and stored name, the dates of creation and change,
 * the version number. They are taken from the sheet only when the record does not exist locally
 * (so a second device keeps them); on records that exist on both sides they are never read back.
 * Computed columns (estimated_revenue, next_required_action…) are always computed locally.
 */
export const FACT_COLUMNS: ReadonlySet<string> = new Set(['file_hash', 'drive_file_id', 'drive_folder_id', 'stored_filename', 'created_at', 'updated_at', 'record_version']);

/** The usable fact columns of a sheet row; a missing, empty or unreadable value is left out. */
function factValues(def: WorksheetDef, rec: SheetRecord): Row {
  const out: Row = {};
  for (const c of def.columns) {
    if (!c.system || !FACT_COLUMNS.has(c.name) || !rec.present.has(c.name)) continue;
    const v = rec.values[c.name];
    if (c.name === 'record_version') {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 1) out[c.name] = v;
    } else if (c.name === 'created_at' || c.name === 'updated_at') {
      if (typeof v === 'string' && v.trim() && !Number.isNaN(Date.parse(v.trim()))) out[c.name] = v.trim();
    } else if (typeof v === 'string' && v.trim()) {
      out[c.name] = v.trim();
    }
  }
  return out;
}

/** The Drive copy of a file, and the column that says which file it is the copy of. */
const COPY_OF: Readonly<Record<string, string>> = { receipt_drive_id: 'receipt_id', photo_drive_id: 'photo_id' };

/** The sheet has another file than before in this row: the old copy's id was emptied on purpose. */
function fileReplaced(column: string, sheet: Row, base: Row): boolean {
  const file = COPY_OF[column];
  return !!file && !isBlank(sheet[file]) && !sameValue(sheet[file], base[file]);
}

function validate(table: TableName, row: Row): string[] {
  const r = TABLES[table].schema.safeParse(row);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(row)'}: ${i.message}`);
}

// ---------------------------------------------------------------------------- phase 1: read

export type PlanInput = {
  local: Db;
  /** The state both sides agreed on at the last synchronisation; null the first time. */
  base: Db | null;
  sheets: SheetGrids;
  /** ISO timestamp used for records first created in the sheet. */
  now: string;
};

/** Compares the sheet with the local database and the base. Pure: changes nothing. */
export function planSync(input: PlanInput): SyncPlan {
  const plan: SyncPlan = { patches: [], inserts: [], conflicts: [], invalid: [], notes: [], skip: new Map() };
  for (const def of worksheetDefs()) {
    const grid = input.sheets[def.table];
    if (!grid) continue;
    const parsed = parseSheet(def, grid);
    plan.invalid.push(...parsed.invalid);
    plan.notes.push(...parsed.notes);
    const skip = new Set(parsed.skip);
    plan.skip.set(def.table, skip);
    const local = byId(def, rowsOf(input.local, def.table));
    const base = byId(def, rowsOf(input.base, def.table));
    const editable = def.columns.filter((c) => !c.system && !c.id);

    for (const rec of parsed.records.values()) {
      const l = local.get(rec.id);
      const b = input.base ? (base.get(rec.id) ?? null) : null;

      if (def.appendOnly) {
        if (!l) plan.notes.push({ table: def.table, sheet: def.sheet, id: rec.id, kind: 'log_row_only_in_sheet', detail: `Activity Log row ${rec.id} exists only in the sheet; the log is append-only, so it is kept there and not imported.` });
        continue;
      }

      if (!l) {
        // A record typed directly into the sheet, or created on another device (e.g. a phone
        // importing the workbook made on the laptop): import it, with the facts recorded about it.
        const draft: Row = blankRow(def.table, {} as never) as Row;
        for (const c of editable) if (rec.present.has(c.name)) draft[c.name] = rec.values[c.name];
        const facts = factValues(def, rec);
        Object.assign(draft, facts);
        draft[def.idColumn] = rec.id;
        if (def.versioned) {
          const created = (facts.created_at as string | undefined) ?? input.now;
          Object.assign(draft, { created_at: created, updated_at: (facts.updated_at as string | undefined) ?? created, record_version: (facts.record_version as number | undefined) ?? 1 });
        }
        const issues = validate(def.table, draft);
        if (issues.length) {
          plan.invalid.push({ table: def.table, sheet: def.sheet, rowNumber: rec.rowNumber, id: rec.id, messages: issues });
          skip.add(rec.id);
        } else plan.inserts.push({ table: def.table, id: rec.id, row: draft });
        continue;
      }

      const patch: Row = {};
      for (const c of editable) {
        if (!rec.present.has(c.name)) continue;
        const s = rec.values[c.name];
        const lv = l[c.name];
        if (sameValue(s, lv)) continue;
        // Notes on the lines of "Ce qui manque" are written on every device: put together, never a question.
        if (def.table === 'settings' && rec.id === 'line_notes' && c.name === 'value') {
          const merged = mergeLineNotes(lv, s, b?.[c.name]);
          if (merged !== null) {
            if (!sameValue(merged, lv)) patch[c.name] = merged;
            continue;
          }
        }
        const conflict = (reason: ConflictReason, baseValue: unknown) =>
          plan.conflicts.push({ table: def.table, sheet: def.sheet, id: rec.id, field: c.name, sheetValue: s, localValue: lv, baseValue, sheetVersion: versionOf(rec.values), localVersion: versionOf(l), baseVersion: versionOf(b), reason });
        if (b) {
          const bv = b[c.name];
          const localChanged = !sameValue(lv, bv);
          const sheetChanged = !sameValue(s, bv);
          if (sheetChanged && !localChanged) {
            if (isBlank(s) && !isBlank(lv) && !fileReplaced(c.name, rec.values, b)) conflict('cleared_in_sheet', bv);
            else patch[c.name] = s;
          } else if (sheetChanged && localChanged) conflict('both_changed', bv);
          // only the local side changed: the sheet is rewritten in phase 2
        } else {
          if (isBlank(lv) && !isBlank(s)) patch[c.name] = s;
          else if (isBlank(s)) continue; // keep the local value; phase 2 writes it
          else conflict('no_base', null);
        }
      }
      const fields = Object.keys(patch);
      if (!fields.length) continue;
      const issues = validate(def.table, { ...l, ...patch });
      if (issues.length) {
        plan.invalid.push({ table: def.table, sheet: def.sheet, rowNumber: rec.rowNumber, id: rec.id, messages: issues });
        skip.add(rec.id);
        continue;
      }
      plan.patches.push({ table: def.table, id: rec.id, patch, fields, expectedVersion: versionOf(l) });
    }

    // Records the sheet no longer has although they were synchronised before: written back.
    for (const [id] of local) {
      if (parsed.records.has(id) || skip.has(id)) continue;
      if (base.has(id)) plan.notes.push({ table: def.table, sheet: def.sheet, id, kind: 'row_restored', detail: `Row ${id} was removed from sheet "${def.sheet}". TradeDesk never deletes records, so the row is written back. Archive the record in TradeDesk instead.` });
    }
  }
  return plan;
}

// ---------------------------------------------------------------------------- phase 2: write

export type TableWrites = {
  sheet: string;
  /** Present when the sheet was empty: the header row to write at row 1. */
  header: string[] | null;
  updates: { id: string; values: CellValue[] }[];
  appends: CellValue[][];
};

export type WriteInput = {
  /** Local database after phase 1 was applied. */
  local: Db;
  base: Db | null;
  sheets: SheetGrids;
  plan: SyncPlan;
  derived?: DerivedColumns;
};

/** The version and the date of change of a row, counted by each device for itself. */
const STAMPS: ReadonlySet<string> = new Set(['record_version', 'updated_at']);

/** Another device wrote this row since: it carries that device's stamps, which stay. */
function stampedElsewhere(sheet: Row, base: Row | undefined): boolean {
  return !base || [...STAMPS].some((c) => !sameValue(sheet[c], base[c]));
}

function conflictIndex(plan: SyncPlan): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const c of plan.conflicts) {
    const k = `${c.table}|${c.id}`;
    m.set(k, (m.get(k) ?? new Set()).add(c.field));
  }
  return m;
}

/** What to write to each sheet so it matches the local database. Pure. */
export function planWrites(input: WriteInput): { writes: Map<TableName, TableWrites>; notes: SyncNote[] } {
  const writes = new Map<TableName, TableWrites>();
  const notes: SyncNote[] = [];
  const conflicts = conflictIndex(input.plan);
  for (const def of worksheetDefs()) {
    const grid = input.sheets[def.table];
    if (!grid) continue;
    const parsed = parseSheet(def, grid);
    const fresh = !parsed.header.length;
    const header = fresh ? headerRow(def.table) : parsed.header;
    const skip = input.plan.skip.get(def.table) ?? new Set<string>();
    const derived = input.derived?.[def.table];
    const base = byId(def, rowsOf(input.base, def.table));
    const colByName = new Map(def.columns.map((c) => [c.name, c]));
    const w: TableWrites = { sheet: def.sheet, header: fresh ? header : null, updates: [], appends: [] };

    for (const row of rowsOf(input.local, def.table)) {
      const id = String(row[def.idColumn]);
      if (skip.has(id)) continue;
      const rec = parsed.records.get(id);
      if (def.appendOnly && rec) continue;
      const kept = conflicts.get(`${def.table}|${id}`);
      const over = derived?.get(id);
      const target: CellValue[] = header.map((name, i) => {
        const col = colByName.get(name);
        if (!col) return rec ? (rec.cells[i] ?? null) : null; // a column the user added: left as is
        if (rec && kept?.has(name)) return rec.cells[i] ?? null; // conflict: keep the sheet's value
        const value = col.system && over && name in over ? over[name] : row[name];
        return encodeCell(col.kind, value);
      });
      if (!rec) {
        w.appends.push(target);
        continue;
      }
      const differs = header.filter((_, i) => !sameCell(target[i], rec.cells[i]));
      if (!differs.length) continue;
      const b = base.get(id);
      if (differs.every((name) => STAMPS.has(name)) && stampedElsewhere(rec.values, b)) continue;
      w.updates.push({ id, values: target });
      // A system column edited by hand in the sheet is overwritten: say so.
      header.forEach((name, i) => {
        const col = colByName.get(name);
        if (!col?.system || name === 'record_version' || name === 'updated_at' || (over && name in over)) return;
        if (!b || sameCell(target[i], rec.cells[i])) return;
        if (sameCell(encodeCell(col.kind, b[name]), target[i])) notes.push({ table: def.table, sheet: def.sheet, id, kind: 'system_column_ignored', detail: `"${name}" of ${id} was edited in the sheet. It is maintained by TradeDesk, so the edit was not applied and the cell was restored.` });
      });
    }
    if (w.header || w.updates.length || w.appends.length) writes.set(def.table, w);
  }
  return { writes, notes };
}

/**
 * The new base: the local state as written, except fields left in conflict (they keep their old
 * base value so the conflict shows again until resolved) and records that could not be
 * synchronised (invalid rows, failed local updates).
 */
export function nextBase(local: Db, base: Db | null, plan: SyncPlan, failed: { table: TableName; id: string }[] = []): Db {
  const out = emptyDb();
  const conflicts = conflictIndex(plan);
  const failedKeys = new Set(failed.map((f) => `${f.table}|${f.id}`));
  for (const def of worksheetDefs()) {
    const oldBase = byId(def, rowsOf(base, def.table));
    const skip = plan.skip.get(def.table) ?? new Set<string>();
    const rows: Row[] = [];
    for (const row of rowsOf(local, def.table)) {
      const id = String(row[def.idColumn]);
      const key = `${def.table}|${id}`;
      const prev = oldBase.get(id);
      if (skip.has(id) || failedKeys.has(key)) {
        if (prev) rows.push(prev);
        continue;
      }
      const fields = conflicts.get(key);
      if (!fields) {
        rows.push(row);
        continue;
      }
      const merged: Row = { ...row };
      for (const f of fields) merged[f] = prev ? prev[f] : null;
      rows.push(merged);
    }
    (out as Record<string, unknown[]>)[def.table] = rows;
  }
  return out;
}

// ---------------------------------------------------------------------------- applying locally

export type ApplyResult = { patched: number; inserted: number; failed: { table: TableName; id: string; error: string }[] };

/** Where phase-1 changes are applied. */
export interface LocalSink {
  getDb(): Db;
  apply(plan: SyncPlan): ApplyResult;
}

/** Applies sheet edits through the store: validated, version-checked, logged as "sheet_edit". */
export function storeSink(store: TradeStore, source = 'Google Sheets'): LocalSink {
  return {
    getDb: () => store.getDb(),
    apply(plan) {
      const res: ApplyResult = { patched: 0, inserted: 0, failed: [] };
      const ctx = { actor: 'sheet_edit' as const, source };
      for (const p of plan.patches) {
        try {
          if (p.table === 'settings') {
            if (typeof p.patch.value === 'string') store.setSetting(p.id, p.patch.value, ctx);
          } else if (p.table !== 'activityLog') {
            // Where a file's copy is, noted by another device: not a change of the record.
            const keepUpdatedAt = p.fields.every((f) => f in COPY_OF);
            store.update(p.table as VersionedTable, p.id, p.patch as Partial<RowOf<VersionedTable>>, { ...ctx, expectedVersion: p.expectedVersion ?? undefined, keepUpdatedAt });
          }
          res.patched++;
        } catch (e) {
          res.failed.push({ table: p.table, id: p.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      for (const ins of plan.inserts) {
        try {
          if (ins.table === 'settings') store.setSetting(ins.id, String(ins.row.value ?? ''), ctx);
          else if (ins.table !== 'activityLog') store.insert(ins.table as VersionedTable, ins.row as never, ctx);
          res.inserted++;
        } catch (e) {
          res.failed.push({ table: ins.table, id: ins.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return res;
    },
  };
}

// ---------------------------------------------------------------------------- orchestration

export type SyncReport = {
  conflicts: SyncConflict[];
  invalid: InvalidRow[];
  notes: SyncNote[];
  applied: ApplyResult;
  rowsUpdated: number;
  rowsAppended: number;
  base: Db;
};

export type SyncOptions = {
  transport: SheetsTransport;
  sink: LocalSink;
  base: Db | null;
  now: string;
  tables?: TableName[];
  derived?: DerivedColumns | ((db: Db) => DerivedColumns);
  retry?: RetryOptions;
};

export async function runSync(opts: SyncOptions): Promise<SyncReport> {
  const tables = opts.tables ?? (Object.keys(TABLES) as TableName[]);
  const sheetNames = tables.map((t) => worksheetDef(t).sheet);
  const read = await withRetry(() => opts.transport.readSheets(sheetNames), opts.retry);
  const grids: SheetGrids = {};
  for (const t of tables) grids[t] = read[worksheetDef(t).sheet] ?? [];

  const plan = planSync({ local: opts.sink.getDb(), base: opts.base, sheets: grids, now: opts.now });
  const applied = opts.sink.apply(plan);
  const local = opts.sink.getDb();
  const derived = typeof opts.derived === 'function' ? opts.derived(local) : opts.derived;
  const { writes, notes } = planWrites({ local, base: opts.base, sheets: grids, plan, derived });

  // Look the rows up again right before writing, in case someone sorted the sheet meanwhile.
  const needLookup = [...writes.entries()].filter(([, w]) => w.updates.length).map(([t]) => t);
  const current = needLookup.length ? await withRetry(() => opts.transport.readSheets(needLookup.map((t) => worksheetDef(t).sheet)), opts.retry) : {};

  let rowsUpdated = 0;
  let rowsAppended = 0;
  for (const [table, w] of writes) {
    const def = worksheetDef(table);
    const updates: { rowNumber: number; values: CellValue[] }[] = [];
    const appends = [...w.appends];
    if (w.header) updates.push({ rowNumber: 1, values: w.header });
    if (w.updates.length) {
      const grid = current[def.sheet] ?? [];
      const header = (grid[0] ?? []).map((h) => String(h ?? '').trim());
      const idIdx = header.indexOf(def.idColumn);
      const rowOf = new Map<string, number>();
      grid.forEach((r, i) => {
        if (i > 0 && idIdx >= 0 && typeof r[idIdx] === 'string') rowOf.set(String(r[idIdx]).trim(), i + 1);
      });
      for (const u of w.updates) {
        const n = rowOf.get(u.id);
        if (n) updates.push({ rowNumber: n, values: u.values });
        else appends.push(u.values); // the row vanished in the meantime: write it back
      }
    }
    if (updates.length) {
      await withRetry(() => opts.transport.updateRows(def.sheet, updates), opts.retry);
      rowsUpdated += updates.length - (w.header ? 1 : 0);
    }
    if (appends.length) {
      await withRetry(() => opts.transport.appendRows(def.sheet, appends), opts.retry);
      rowsAppended += appends.length;
    }
    if (w.header) plan.notes.push({ table, sheet: def.sheet, id: null, kind: 'header_written', detail: `Sheet "${def.sheet}" was empty: column names written on row 1.` });
  }

  return {
    conflicts: plan.conflicts,
    invalid: plan.invalid,
    notes: [...plan.notes, ...notes],
    applied,
    rowsUpdated,
    rowsAppended,
    base: nextBase(local, opts.base, plan, applied.failed),
  };
}
