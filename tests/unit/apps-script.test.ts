import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { columnsOf } from '@/lib/domain/fields';
import { TABLES } from '@/lib/domain/schemas';
import { APPS_SCRIPT_CODE, APPS_SCRIPT_SHEETS } from '@/lib/google/appsScript';

const FILE = fileURLToPath(new URL('../../apps-script/TradeDesk.gs', import.meta.url));

describe('Apps Script morning summary', () => {
  it('uses the sheet names of the workbook', () => {
    expect(APPS_SCRIPT_SHEETS.tasks).toBe(TABLES.tasks.sheet);
    expect(APPS_SCRIPT_SHEETS.deals).toBe(TABLES.deals.sheet);
    expect(APPS_SCRIPT_SHEETS.companies).toBe(TABLES.companies.sheet);
    expect(APPS_SCRIPT_SHEETS.claims).toBe(TABLES.expenseClaims.sheet);
    expect(APPS_SCRIPT_SHEETS.quotes).toBe(TABLES.quotes.sheet);
  });
  it('only reads columns that exist', () => {
    const used = (table: keyof typeof TABLES, cols: string[]) => cols.forEach((c) => expect(columnsOf(table)).toContain(c));
    used('tasks', ['archived', 'status', 'rule_id', 'next_reminder_date', 'due_date', 'description', 'deal_id', 'related_company_id']);
    used('expenseClaims', ['archived', 'status', 'sent_date', 'next_check_date', 'claim_reference', 'total_amount', 'currency']);
    used('quotes', ['archived', 'status', 'valid_until', 'company_id', 'price', 'currency', 'price_unit', 'incoterm', 'place']);
    used('deals', ['deal_id', 'deal_reference']);
    used('companies', ['company_id', 'company_name']);
  });
  it('is valid JavaScript, sends only to the account owner and has no AI call', () => {
    expect(() => new Function(APPS_SCRIPT_CODE)).not.toThrow();
    expect(APPS_SCRIPT_CODE).toContain('Session.getEffectiveUser().getEmail()');
    expect(APPS_SCRIPT_CODE).not.toMatch(/anthropic|UrlFetchApp/i);
  });
  it('matches apps-script/TradeDesk.gs', () => {
    if (process.env.UPDATE_DOCS || !existsSync(FILE)) writeFileSync(FILE, APPS_SCRIPT_CODE);
    expect(readFileSync(FILE, 'utf8')).toBe(APPS_SCRIPT_CODE);
  });
});
