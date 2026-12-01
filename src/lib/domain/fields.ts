/**
 * Introspection of the entity schemas: column lists, column kinds and blank rows.
 * Used by the Google Sheets codec, CSV/XLSX export and record builders.
 */
import type { z } from 'zod';
import { TABLES, type RowOf, type TableName } from './schemas';

export type FieldKind = {
  kind: 'string' | 'number' | 'boolean' | 'enum' | 'list' | 'json';
  nullable: boolean;
  enumValues?: string[];
};

type Def = { type: string; innerType?: z.ZodType; element?: z.ZodType; entries?: Record<string, string> };

function defOf(s: z.ZodType): Def {
  return (s as unknown as { _zod: { def: Def } })._zod.def;
}

export function describeField(schema: z.ZodType): FieldKind {
  let def = defOf(schema);
  let nullable = false;
  while (def.type === 'nullable' || def.type === 'optional' || def.type === 'default') {
    nullable = nullable || def.type !== 'default';
    def = defOf(def.innerType!);
  }
  switch (def.type) {
    case 'string':
      return { kind: 'string', nullable };
    case 'number':
      return { kind: 'number', nullable };
    case 'boolean':
      return { kind: 'boolean', nullable };
    case 'enum':
      return { kind: 'enum', nullable, enumValues: Object.values(def.entries ?? {}) };
    case 'array': {
      const el = defOf(def.element!);
      return el.type === 'string' || el.type === 'enum' ? { kind: 'list', nullable } : { kind: 'json', nullable };
    }
    default:
      return { kind: 'json', nullable };
  }
}

function shapeOf(table: TableName): Record<string, z.ZodType> {
  return (TABLES[table].schema as unknown as { shape: Record<string, z.ZodType> }).shape;
}

/** Column names in worksheet order. */
export function columnsOf(table: TableName): string[] {
  return Object.keys(shapeOf(table));
}

export function fieldKinds(table: TableName): Record<string, FieldKind> {
  const shape = shapeOf(table);
  return Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, describeField(s)]));
}

/** A row with every optional field empty (null, [] or false). Required fields must be supplied. */
export function blankRow<T extends TableName>(table: T, values: Partial<RowOf<T>>): RowOf<T> {
  const kinds = fieldKinds(table);
  const row: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(kinds)) {
    if (f.kind === 'list' || (f.kind === 'json' && !f.nullable)) row[k] = [];
    else if (f.kind === 'boolean') row[k] = false;
    else row[k] = null;
  }
  return { ...row, ...values } as RowOf<T>;
}

/** Columns that TradeDesk maintains itself; edits to them in the spreadsheet are overwritten. */
export const SYSTEM_COLUMNS = new Set([
  'created_at',
  'updated_at',
  'record_version',
  'estimated_revenue',
  'estimated_cost',
  'estimated_gross_profit',
  'actual_gross_profit',
  'execution_status',
  'next_required_action',
  'next_action_deadline',
  'last_activity_date',
  'file_hash',
  'drive_file_id',
  'drive_folder_id',
  'stored_filename',
]);
