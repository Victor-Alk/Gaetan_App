/**
 * TradeStore: the in-memory business database with repository-style operations.
 *
 * Every write:
 *  - validates the row against its Zod schema,
 *  - checks the record_version when the caller passes the version it read (optimistic locking),
 *  - bumps record_version and updated_at,
 *  - appends field-level entries to the append-only Activity Log.
 *
 * A Google Sheets backend implements the same Repository interface (see sheets/), so screens
 * never talk to storage directly.
 */
import { z } from 'zod';
import {
  TABLES,
  emptyDb,
  idOf,
  type ActivityLog,
  type Db,
  type RowOf,
  type TableName,
  type VersionedTable,
} from '../domain/schemas';
import type { Actor } from '../domain/enums';

export type WriteContext = {
  actor: Actor;
  /** Where the change came from: 'ui', 'rule:booking_follow_up', 'document:DC-…', 'demo-seed', … */
  source: string;
  /** Free text explanation, required for manual overrides. */
  reason?: string;
};

export class ConflictError extends Error {
  constructor(
    public readonly table: TableName,
    public readonly id: string,
    public readonly expectedVersion: number,
    public readonly actualVersion: number,
  ) {
    super(`This ${table} record was changed elsewhere (version ${actualVersion}, you edited version ${expectedVersion}). Reload it and apply your change again.`);
    this.name = 'ConflictError';
  }
}

export class ValidationError extends Error {
  constructor(
    public readonly table: TableName,
    public readonly issues: string[],
  ) {
    super(`Invalid ${table} record: ${issues.join('; ')}`);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(table: TableName, id: string) {
    super(`No ${table} record with id ${id}`);
    this.name = 'NotFoundError';
  }
}

type MetaKeys = 'created_at' | 'updated_at' | 'record_version' | 'archived';
export type NewRow<T extends VersionedTable> = Omit<RowOf<T>, MetaKeys> & Partial<Pick<RowOf<T>, MetaKeys>>;

/** The repository contract every storage backend implements. */
export interface Repository<T extends VersionedTable> {
  list(): RowOf<T>[];
  get(id: string): RowOf<T> | undefined;
  insert(row: NewRow<T>, ctx: WriteContext): RowOf<T>;
  update(id: string, patch: Partial<RowOf<T>>, ctx: WriteContext & { expectedVersion?: number }): RowOf<T>;
  archive(id: string, ctx: WriteContext): RowOf<T>;
}

export type IdFactory = (prefix: string) => string;

export function defaultIdFactory(): IdFactory {
  let counter = 0;
  return (prefix) => {
    counter = (counter + 1) % 1296;
    const time = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(Math.random() * 46656).toString(36).toUpperCase().padStart(3, '0');
    return `${prefix}-${time}${counter.toString(36).toUpperCase().padStart(2, '0')}${rand}`;
  };
}

const SKIP_DIFF = new Set(['updated_at', 'record_version', 'created_at']);

function stringify(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

export class TradeStore {
  private db: Db;
  private listeners = new Set<() => void>();
  private txDepth = 0;
  private pendingNotify = false;

  constructor(
    initial: Db = emptyDb(),
    private readonly options: {
      now?: () => Date;
      newId?: IdFactory;
      onChange?: (db: Db) => void;
    } = {},
  ) {
    this.db = initial;
  }

  private now(): string {
    return (this.options.now?.() ?? new Date()).toISOString();
  }

  newId(prefix: string): string {
    return (this.options.newId ?? fallbackIdFactory)(prefix);
  }

  getDb(): Db {
    return this.db;
  }

  /** Replaces the whole database (used when loading, restoring a backup or reading the spreadsheet). */
  replaceDb(next: Db): void {
    this.db = next;
    this.emit();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    if (this.txDepth > 0) {
      this.pendingNotify = true;
      return;
    }
    this.options.onChange?.(this.db);
    for (const l of this.listeners) l();
  }

  private setTable<T extends TableName>(table: T, rows: RowOf<T>[]) {
    this.db = { ...this.db, [table]: rows };
    this.emit();
  }

  list<T extends TableName>(table: T): RowOf<T>[] {
    return this.db[table] as RowOf<T>[];
  }

  get<T extends TableName>(table: T, id: string): RowOf<T> | undefined {
    return (this.db[table] as RowOf<T>[]).find((r) => idOf(table, r) === id);
  }

  private validate<T extends TableName>(table: T, row: unknown): RowOf<T> {
    const schema = TABLES[table].schema as unknown as z.ZodType<RowOf<T>>;
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      throw new ValidationError(
        table,
        parsed.error.issues.map((i) => `${i.path.join('.') || '(row)'}: ${i.message}`),
      );
    }
    return parsed.data;
  }

  /** Appends to the append-only activity log. */
  log(entry: Omit<ActivityLog, 'log_id' | 'timestamp'> & { timestamp?: string }): void {
    const row: ActivityLog = { log_id: this.newId('LG'), timestamp: entry.timestamp ?? this.now(), ...entry };
    this.setTable('activityLog', [...this.db.activityLog, row]);
  }

  insert<T extends VersionedTable>(table: T, row: NewRow<T>, ctx: WriteContext): RowOf<T> {
    const def = TABLES[table];
    const now = this.now();
    const draft = {
      ...row,
      [def.idField]: (row as Record<string, unknown>)[def.idField] || this.newId(def.prefix),
      created_at: (row as Record<string, unknown>).created_at ?? now,
      updated_at: (row as Record<string, unknown>).updated_at ?? now,
      record_version: (row as Record<string, unknown>).record_version ?? 1,
      archived: (row as Record<string, unknown>).archived ?? false,
    };
    const valid = this.validate(table, draft);
    const id = idOf(table, valid);
    if (this.get(table, id)) throw new Error(`Duplicate ${table} id ${id}`);
    this.setTable(table, [...(this.db[table] as RowOf<T>[]), valid]);
    this.log({
      actor: ctx.actor,
      action: 'created',
      entity_type: table,
      entity_id: id,
      deal_id: dealIdOf(table, valid),
      field: null,
      previous_value: null,
      new_value: null,
      source: ctx.source,
      notes: ctx.reason ?? null,
    });
    return valid;
  }

  update<T extends VersionedTable>(
    table: T,
    id: string,
    patch: Partial<RowOf<T>>,
    ctx: WriteContext & {
      expectedVersion?: number;
      /** For a note TradeDesk adds about the record (where its copy is), not a change of the record: `updated_at` stays. */
      keepUpdatedAt?: boolean;
    },
  ): RowOf<T> {
    const current = this.get(table, id) as (RowOf<T> & { record_version: number }) | undefined;
    if (!current) throw new NotFoundError(table, id);
    if (ctx.expectedVersion !== undefined && ctx.expectedVersion !== current.record_version) {
      throw new ConflictError(table, id, ctx.expectedVersion, current.record_version);
    }
    const changed: string[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (SKIP_DIFF.has(k)) continue;
      if (!sameValue((current as Record<string, unknown>)[k], v)) changed.push(k);
    }
    if (changed.length === 0) return current;
    const next = this.validate(table, {
      ...current,
      ...patch,
      [TABLES[table].idField]: id,
      updated_at: ctx.keepUpdatedAt ? (current as unknown as { updated_at: string }).updated_at : this.now(),
      record_version: current.record_version + 1,
    });
    this.setTable(
      table,
      (this.db[table] as RowOf<T>[]).map((r) => (idOf(table, r) === id ? next : r)),
    );
    for (const field of changed) {
      this.log({
        actor: ctx.actor,
        action: field === 'archived' ? 'archived' : 'updated',
        entity_type: table,
        entity_id: id,
        deal_id: dealIdOf(table, next),
        field,
        previous_value: stringify((current as Record<string, unknown>)[field]),
        new_value: stringify((next as Record<string, unknown>)[field]),
        source: ctx.source,
        notes: ctx.reason ?? null,
      });
    }
    return next;
  }

  archive<T extends VersionedTable>(table: T, id: string, ctx: WriteContext): RowOf<T> {
    return this.update(table, id, { archived: true } as Partial<RowOf<T>>, ctx);
  }

  repo<T extends VersionedTable>(table: T): Repository<T> {
    return {
      list: () => this.list(table),
      get: (id) => this.get(table, id),
      insert: (row, ctx) => this.insert(table, row, ctx),
      update: (id, patch, ctx) => this.update(table, id, patch, ctx),
      archive: (id, ctx) => this.archive(table, id, ctx),
    };
  }

  /** `logAs`: what the history says instead of the whole value (a long list that changes often). */
  setSetting(key: string, value: string, ctx: WriteContext, logAs?: string): void {
    const existing = this.db.settings.find((s) => s.key === key);
    if (existing?.value === value) return;
    const rows = existing
      ? this.db.settings.map((s) => (s.key === key ? { ...s, value } : s))
      : [...this.db.settings, { key, value, notes: null }];
    this.setTable('settings', rows);
    this.log({
      actor: ctx.actor,
      action: 'setting_changed',
      entity_type: 'settings',
      entity_id: key,
      deal_id: null,
      field: key,
      previous_value: logAs === undefined ? (existing?.value ?? null) : null,
      new_value: logAs ?? value,
      source: ctx.source,
      notes: null,
    });
  }

  /**
   * Runs several writes as one unit. If any write throws, the database is restored to its
   * state before the transaction (the in-app equivalent of reconciling an incomplete
   * multi-sheet update).
   */
  transaction<R>(fn: (store: TradeStore) => R): R {
    const snapshot = this.db;
    this.txDepth++;
    try {
      const result = fn(this);
      this.txDepth--;
      if (this.txDepth === 0 && this.pendingNotify) {
        this.pendingNotify = false;
        this.emit();
      }
      return result;
    } catch (e) {
      this.txDepth--;
      this.db = snapshot;
      if (this.txDepth === 0) {
        this.pendingNotify = false;
        this.emit();
      }
      throw e;
    }
  }
}

const fallbackIdFactory = defaultIdFactory();

function dealIdOf(table: TableName, row: unknown): string | null {
  const r = row as Record<string, unknown>;
  if (table === 'deals') return (r.deal_id as string) ?? null;
  return typeof r.deal_id === 'string' ? r.deal_id : null;
}

/** Next sequential reference for the year, e.g. TD-2026-0043. Never reuses a number. */
export function nextDealReference(db: Db, prefix: string, year: number): string {
  const re = new RegExp(`^${prefix}-${year}-(\\d{4})$`);
  let max = 0;
  for (const d of db.deals) {
    const m = re.exec(d.deal_reference);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${year}-${String(max + 1).padStart(4, '0')}`;
}
