/**
 * Keeps docs/SHEETS_SCHEMA.md in sync with the Zod schemas (the single source of truth for the
 * Google Sheets column layout). Regenerate with: UPDATE_DOCS=1 npx vitest run tests/unit/docs-schema.test.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fieldKinds, SYSTEM_COLUMNS } from '@/lib/domain/fields';
import { TABLES, type TableName } from '@/lib/domain/schemas';

const DOC = fileURLToPath(new URL('../../docs/SHEETS_SCHEMA.md', import.meta.url));

function render(): string {
  const lines = [
    '# Google Sheets database schema',
    '',
    'Generated from `src/lib/domain/schemas.ts` (do not edit by hand; run',
    '`UPDATE_DOCS=1 npx vitest run tests/unit/docs-schema.test.ts`).',
    '',
    'Workbook: **TradeDesk — Commercial Operations**, one worksheet per entity, row 1 = column names.',
    'Records are identified by their id column, never by row number. Lists are written as `a; b; c`,',
    'structured values as JSON text, booleans as TRUE/FALSE, dates as YYYY-MM-DD.',
    'Columns marked *system* are maintained by TradeDesk; edits to them in the sheet are overwritten.',
    '',
  ];
  for (const t of Object.keys(TABLES) as TableName[]) {
    const def = TABLES[t];
    const kinds = fieldKinds(t);
    lines.push(`## ${def.sheet}`, '', `Id column: \`${def.idField}\``, '', '| Column | Type | Notes |', '|---|---|---|');
    for (const [col, k] of Object.entries(kinds)) {
      const type = k.kind === 'enum' ? `one of: ${k.enumValues!.join(', ')}` : k.kind;
      const notes = [k.nullable ? 'optional' : 'required', SYSTEM_COLUMNS.has(col) ? 'system' : ''].filter(Boolean).join(', ');
      lines.push(`| \`${col}\` | ${type} | ${notes} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

describe('docs/SHEETS_SCHEMA.md', () => {
  it('matches the schemas', () => {
    const content = render();
    if (process.env.UPDATE_DOCS || !existsSync(DOC)) writeFileSync(DOC, content);
    expect(readFileSync(DOC, 'utf8')).toBe(content);
  });
});
