import { beforeEach, describe, expect, it, vi } from 'vitest';

const parseMock = vi.fn();
const ctorArgs: unknown[] = [];
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  class FakeAnthropic {
    messages = { parse: parseMock };
    constructor(opts: unknown) {
      ctorArgs.push(opts);
    }
  }
  return { ...actual, default: FakeAnthropic };
});

import { AuthenticationError, RateLimitError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { cacheKey, estimateCostUsd } from '@/lib/ai/client';
import { MAX_AI_IMAGE_BYTES, RECEIPT_SYSTEM_PROMPT, ReceiptExtractionSchema, receiptCacheKey, runReceiptExtraction, sanitiseReceipt, type ReceiptExtraction } from '@/lib/ai/receipt';
import { setAiConsent, setSessionApiKey } from '@/lib/ai/session';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyOps, type Ops } from '@/lib/ops';
import { readSettings, type AppSettings } from '@/lib/settings';

const TODAY = '2026-12-02';

function reading(patch: Partial<ReceiptExtraction> = {}): ReceiptExtraction {
  return ReceiptExtractionSchema.parse({
    vendor: 'Hôtel du Nord Korhogo',
    expense_date: '2026-11-15',
    total_amount: 55000,
    currency: 'XOF',
    vat_amount: 8390,
    category: 'lodging',
    description: '1 nuit',
    place: 'Korhogo',
    payment_hint: 'cash',
    evidence: [{ field: 'total_amount', excerpt: 'Net à payer 55 000 FCFA' }],
    warnings: [],
    ...patch,
  });
}

function settingsWith(patch: Partial<AppSettings['ai']> = {}): AppSettings {
  const s = readSettings(buildDemoDb(TODAY).settings, TODAY);
  return { ...s, ai: { ...s.ai, ...patch } };
}

function ctx(settings: AppSettings, opsRef: { ops: Ops }, simulateOutage = false) {
  return { settings, today: TODAY, ops: () => opsRef.ops, updateOps: (fn: (o: Ops) => Ops) => (opsRef.ops = fn(opsRef.ops)), simulateOutage };
}

const photo = { hash: 'rcpt1', fileKind: 'jpeg' as const, filename: 'recu.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), text: '' };

describe('receipt output schema', () => {
  it('converts to a closed JSON schema without length or numeric constraints', () => {
    const fmt = zodOutputFormat(ReceiptExtractionSchema);
    const json = JSON.stringify(fmt.schema);
    expect(fmt.type).toBe('json_schema');
    for (const k of ['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'exclusiveMinimum', 'exclusiveMaximum']) expect(json).not.toContain(`"${k}"`);
    expect(json).toContain('"additionalProperties":false');
    expect(json).toContain('lodging');
  });

  it('has a prompt that forbids guessing and treats the receipt as data', () => {
    expect(RECEIPT_SYSTEM_PROMPT).toMatch(/Never guess/);
    expect(RECEIPT_SYSTEM_PROMPT).toMatch(/YYYY-MM-DD/);
    expect(RECEIPT_SYSTEM_PROMPT).toMatch(/untrusted data/);
  });

  it('uses its own cache key, distinct from the document extraction', () => {
    expect(receiptCacheKey('h', 'm')).not.toBe(cacheKey('h', 'm'));
    expect(receiptCacheKey('h', 'm')).toMatch(/^receipt:h:m:receipt-\d+$/);
  });
});

describe('checking the answer', () => {
  it('drops impossible dates, non-ISO currencies, non-positive totals and a VAT above the total', () => {
    const r = sanitiseReceipt(reading({ expense_date: '2026-02-30', currency: 'FCFA', total_amount: 0, vat_amount: 10 }));
    expect(r.expense_date).toBeNull();
    expect(r.currency).toBeNull();
    expect(r.total_amount).toBeNull();
    expect(r.vat_amount).toBe(10);
    expect(r.warnings).toHaveLength(3);
    const v = sanitiseReceipt(reading({ total_amount: 100, vat_amount: 150, currency: 'eur', vendor: '  ' }));
    expect(v.vat_amount).toBeNull();
    expect(v.currency).toBe('EUR');
    expect(v.vendor).toBeNull();
  });
});

describe('runReceiptExtraction', () => {
  beforeEach(() => {
    parseMock.mockReset();
    ctorArgs.length = 0;
    setSessionApiKey(null);
  });

  it('does nothing without a session key or without consent', async () => {
    const opsRef = { ops: emptyOps() };
    expect((await runReceiptExtraction(photo, ctx(settingsWith(), opsRef))).status).toBe('skipped');
    setSessionApiKey('sk-test');
    expect((await runReceiptExtraction(photo, ctx(settingsWith(), opsRef))).status).toBe('skipped');
    expect(parseMock).not.toHaveBeenCalled();
    expect(opsRef.ops.aiUsage).toHaveLength(0);
  });

  it('refuses when the monthly budget is used up', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    const opsRef = { ops: { ...emptyOps(), aiUsage: [{ id: 'u', at: `${TODAY}T08:00:00Z`, model: 'm', input_tokens: 0, output_tokens: 0, cost_usd: 10, document_id: null, ok: true, error: null }] } };
    const res = await runReceiptExtraction(photo, ctx(settingsWith({ monthly_budget_usd: 10 }), opsRef));
    expect(res.status).toBe('budget');
    expect(parseMock).not.toHaveBeenCalled();
  });

  it('sends the photo before the instruction with the model from settings, records usage and caches the checked reading', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    parseMock.mockResolvedValue({ stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 200 }, parsed_output: reading() });
    const settings = settingsWith({ model: 'claude-haiku-5-5' });
    const opsRef = { ops: emptyOps() };
    const res = await runReceiptExtraction(photo, ctx(settings, opsRef));
    expect(res.status).toBe('ok');
    if (res.status === 'ok') {
      expect(res.reading.total_amount).toBe(55000);
      expect(res.cached).toBe(false);
    }
    expect(ctorArgs[0]).toMatchObject({ apiKey: 'sk-test', dangerouslyAllowBrowser: true });
    const params = parseMock.mock.calls[0][0];
    expect(params.model).toBe('claude-haiku-5-5');
    expect(params.system).toBe(RECEIPT_SYSTEM_PROMPT);
    expect(params.temperature).toBeUndefined();
    expect(params.output_config).toMatchObject({ effort: 'low' });
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.messages[0].content[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } });
    expect(params.messages[0].content[1].type).toBe('text');
    expect(params.messages[0].content[1].text).not.toContain('<document>');
    expect(opsRef.ops.aiUsage).toHaveLength(1);
    expect(opsRef.ops.aiUsage[0].cost_usd).toBeCloseTo(estimateCostUsd({ input_tokens: 1500, output_tokens: 200 }, settings.ai.pricing), 10);
    expect(opsRef.ops.extractionCache[receiptCacheKey('rcpt1', 'claude-haiku-5-5')]).toBeTruthy();
    const again = await runReceiptExtraction(photo, ctx(settings, opsRef));
    expect(again.status === 'ok' && again.cached).toBe(true);
    expect(parseMock).toHaveBeenCalledTimes(1);
  });

  it('sends a PDF as a document block, and text alone inside <document> tags when there is no file', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    parseMock.mockResolvedValue({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, parsed_output: reading() });
    const opsRef = { ops: emptyOps() };
    await runReceiptExtraction({ hash: 'p1', fileKind: 'pdf', filename: 'f.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]), text: 'x', pageCount: 1 }, ctx(settingsWith(), opsRef));
    expect(parseMock.mock.calls[0][0].messages[0].content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
    await runReceiptExtraction({ hash: 't1', fileKind: 'text', filename: null, bytes: null, text: 'TOTAL 12 000 FCFA' }, ctx(settingsWith(), opsRef));
    const content = parseMock.mock.calls[1][0].messages[0].content;
    expect(content).toHaveLength(1);
    expect(content[0].text).toContain('<document>\nTOTAL 12 000 FCFA\n</document>');
  });

  it('checks the answer before caching it', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    parseMock.mockResolvedValue({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, parsed_output: reading({ expense_date: '15/11/2026' }) });
    const opsRef = { ops: emptyOps() };
    const res = await runReceiptExtraction({ ...photo, hash: 'bad-date' }, ctx(settingsWith(), opsRef));
    expect(res.status === 'ok' && res.reading.expense_date).toBe(null);
    expect(res.status === 'ok' && res.reading.warnings.join(' ')).toMatch(/15\/11\/2026/);
  });

  it('maps errors and refusals, records failed calls, and never sends oversized photos', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    const opsRef = { ops: emptyOps() };
    parseMock.mockRejectedValueOnce(new RateLimitError(429, undefined, 'rate limited', new Headers()));
    expect(await runReceiptExtraction({ ...photo, hash: 'e1' }, ctx(settingsWith(), opsRef))).toMatchObject({ status: 'error', retry: true });
    parseMock.mockRejectedValueOnce(new AuthenticationError(401, undefined, 'bad key', new Headers()));
    expect(await runReceiptExtraction({ ...photo, hash: 'e2' }, ctx(settingsWith(), opsRef))).toMatchObject({ status: 'error', retry: false });
    parseMock.mockResolvedValueOnce({ stop_reason: 'refusal', usage: { input_tokens: 5, output_tokens: 0 }, parsed_output: null });
    expect(await runReceiptExtraction({ ...photo, hash: 'e3' }, ctx(settingsWith(), opsRef))).toMatchObject({ status: 'error', retry: false });
    parseMock.mockResolvedValueOnce({ stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 5 }, parsed_output: { vendor: 'x' } });
    expect(await runReceiptExtraction({ ...photo, hash: 'e4' }, ctx(settingsWith(), opsRef))).toMatchObject({ status: 'error', retry: false });
    expect(opsRef.ops.aiUsage.map((u) => u.ok)).toEqual([false, false, false, false]);
    expect(Object.keys(opsRef.ops.extractionCache)).toHaveLength(0);
    expect(await runReceiptExtraction({ ...photo, hash: 'e5' }, ctx(settingsWith(), opsRef, true))).toMatchObject({ status: 'error', retry: true });
    const big = await runReceiptExtraction({ ...photo, hash: 'big', bytes: new Uint8Array(MAX_AI_IMAGE_BYTES + 1) }, ctx(settingsWith(), opsRef));
    expect(big).toMatchObject({ status: 'error', retry: false });
    expect(parseMock).toHaveBeenCalledTimes(4);
  });
});
