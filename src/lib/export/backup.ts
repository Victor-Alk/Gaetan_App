/**
 * JSON backups of a workspace, and their validation before a restore.
 * A backup holds business data and settings only: API keys are never in the database, so they
 * can never end up in a backup.
 */
import { blankRow } from '../domain/fields';
import { TABLES, emptyDb, idOf, type Db, type TableName } from '../domain/schemas';
import { SCHEMA_VERSION } from '../store/persistence';

export const BACKUP_FORMAT = 'tradedesk-backup';

export function backupJson(db: Db, workspace: string, exportedAt: string): string {
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, schema_version: SCHEMA_VERSION, workspace, exported_at: exportedAt, db }, null, 1);
}

export function backupFilename(workspace: string, today: string): string {
  return `tradedesk-backup-${workspace}-${today}.json`;
}

export type BackupIssue = { table: TableName; index: number; id: string | null; messages: string[] };

export type BackupCheck = {
  /** False when the file cannot be used at all (not JSON, not a TradeDesk backup). */
  ok: boolean;
  error: string | null;
  /** The rows that passed validation, per table. */
  db: Db;
  counts: { table: TableName; total: number; valid: number }[];
  issues: BackupIssue[];
  unknownTables: string[];
  meta: { workspace: string | null; exported_at: string | null; schema_version: number | null } | null;
};

/** Parses a backup file and validates every row of every table with its Zod schema. */
export function checkBackup(text: string): BackupCheck {
  const fail = (error: string): BackupCheck => ({ ok: false, error, db: emptyDb(), counts: [], issues: [], unknownTables: [], meta: null });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return fail('The file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') return fail('The file does not contain a TradeDesk backup.');
  const obj = parsed as Record<string, unknown>;
  const raw = (obj.format === BACKUP_FORMAT ? obj.db : obj) as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== 'object') return fail('The backup has no database section.');
  const tables = Object.keys(TABLES) as TableName[];
  if (!tables.some((t) => Array.isArray(raw[t]))) return fail('No TradeDesk table was found in this file.');

  const db = emptyDb();
  const counts: BackupCheck['counts'] = [];
  const issues: BackupIssue[] = [];
  for (const t of tables) {
    const rows = Array.isArray(raw[t]) ? (raw[t] as unknown[]) : [];
    const valid: unknown[] = [];
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      // Columns added since the backup was made are filled in as empty before validation.
      const filled = row && typeof row === 'object' && !Array.isArray(row) ? blankRow(t, row as never) : row;
      const r = TABLES[t].schema.safeParse(filled);
      if (!r.success) {
        const id = row && typeof row === 'object' ? ((row as Record<string, unknown>)[TABLES[t].idField] as string | undefined) ?? null : null;
        issues.push({ table: t, index, id, messages: r.error.issues.map((i) => `${i.path.join('.') || '(row)'}: ${i.message}`) });
        return;
      }
      const id = idOf(t, r.data as never);
      if (seen.has(id)) {
        issues.push({ table: t, index, id, messages: [`Duplicate id ${id}`] });
        return;
      }
      seen.add(id);
      valid.push(r.data);
    });
    (db as Record<string, unknown[]>)[t] = valid;
    counts.push({ table: t, total: rows.length, valid: valid.length });
  }
  const unknownTables = Object.keys(raw).filter((k) => !tables.includes(k as TableName));
  const meta =
    obj.format === BACKUP_FORMAT
      ? { workspace: typeof obj.workspace === 'string' ? obj.workspace : null, exported_at: typeof obj.exported_at === 'string' ? obj.exported_at : null, schema_version: typeof obj.schema_version === 'number' ? obj.schema_version : null }
      : null;
  return { ok: true, error: null, db, counts, issues, unknownTables, meta };
}
