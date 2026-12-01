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

import { RateLimitError, AuthenticationError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { cacheKey, estimateCostUsd, runAiExtraction } from '@/lib/ai/client';
import { AiExtractionSchema, type AiExtraction } from '@/lib/ai/schema';
import { setAiConsent, setSessionApiKey } from '@/lib/ai/session';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyOps, type Ops } from '@/lib/ops';
import { analyse } from '@/lib/pipeline/analyse';
import { emlText } from '@/lib/pipeline/extractText';
import { readSettings, type AppSettings } from '@/lib/settings';
import { translateNote } from '@/components/documents/translate';
import { pdfText, sampleDocuments } from '../fixtures/demo-documents';

const TODAY = '2026-12-01';

function field(value: string | null, excerpt: string | null = null): AiExtraction['document_reference'] {
  return { value, source_excerpt: excerpt, page: 1, certainty: 'explicit', uncertainty: null, alternatives: [] };
}

function extraction(patch: Partial<AiExtraction> = {}): AiExtraction {
  return AiExtractionSchema.parse({
    document_type: 'booking_confirmation',
    document_stage: null,
    signature_status: 'not_applicable',
    document_reference: field('DMB-260034', 'Booking No: DMB-260034'),
    language: 'en',
    commercial_event: 'booking_confirmed',
    document_date: field('2026-12-01'),
    companies: [],
    contacts: [],
    contract_references: [],
    booking_references: [{ value: 'DMB-260034', source_excerpt: 'Booking No: DMB-260034', page: 1 }],
    bill_of_lading_references: [],
    container_numbers: [],
    transport: { vessel_name: field('DEMO KAPOK'), voyage_number: field('034E'), shipping_line: field(null) },
    commodity: field('Raw cashew nuts'),
    quality_specifications: [],
    quantities: [],
    prices: [],
    currencies: ['USD'],
    incoterms: [],
    locations: [],
    shipment_dates: [],
    payment_information: [],
    required_documents: [],
    approval_information: [],
    requested_actions: [],
    field_evidence: [],
    ambiguities: [],
    conflicts: [],
    injection_warnings: [],
    requires_human_review: false,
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

const req = { hash: 'abc', kind: 'document' as const, fileKind: 'pdf' as const, filename: 'x.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3]), text: { pages: ['text'], pageCount: 1, hasText: true, email: null } };

describe('structured output schema', () => {
  it('converts to a JSON schema without length or numeric constraints', () => {
    const fmt = zodOutputFormat(AiExtractionSchema);
    const json = JSON.stringify(fmt.schema);
    expect(fmt.type).toBe('json_schema');
    for (const k of ['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'exclusiveMinimum', 'exclusiveMaximum']) expect(json).not.toContain(`"${k}"`);
    expect(json).toContain('"additionalProperties":false');
  });
});

describe('Claude client', () => {
  beforeEach(() => {
    parseMock.mockReset();
    ctorArgs.length = 0;
    setSessionApiKey(null);
  });

  it('does nothing without a session key or consent', async () => {
    const opsRef = { ops: emptyOps() };
    expect((await runAiExtraction(req, ctx(settingsWith(), opsRef))).status).toBe('skipped');
    setSessionApiKey('sk-test');
    expect((await runAiExtraction(req, ctx(settingsWith(), opsRef))).status).toBe('skipped');
    expect(parseMock).not.toHaveBeenCalled();
  });

  it('refuses when the monthly budget is used up', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    const opsRef = { ops: { ...emptyOps(), aiUsage: [{ id: 'u', at: `${TODAY}T08:00:00Z`, model: 'm', input_tokens: 0, output_tokens: 0, cost_usd: 10, document_id: null, ok: true, error: null }] } };
    const res = await runAiExtraction(req, ctx(settingsWith({ monthly_budget_usd: 10 }), opsRef));
    expect(res.status).toBe('budget');
    expect(parseMock).not.toHaveBeenCalled();
  });

  it('sends the PDF before the text, uses structured outputs, records usage and caches the result', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    parseMock.mockResolvedValue({ stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 500 }, parsed_output: extraction() });
    const settings = settingsWith();
    const opsRef = { ops: emptyOps() };
    const res = await runAiExtraction(req, ctx(settings, opsRef));
    expect(res.status).toBe('ok');
    expect(ctorArgs[0]).toMatchObject({ apiKey: 'sk-test', dangerouslyAllowBrowser: true });
    const params = parseMock.mock.calls[0][0];
    expect(params.model).toBe(settings.ai.model);
    expect(params.max_tokens).toBe(4096);
    expect(params.temperature).toBeUndefined();
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0].content[0]).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } });
    expect(params.messages[0].content[1].type).toBe('text');
    expect(opsRef.ops.aiUsage).toHaveLength(1);
    expect(opsRef.ops.aiUsage[0].cost_usd).toBeCloseTo(estimateCostUsd({ input_tokens: 2000, output_tokens: 500 }, settings.ai.pricing), 10);
    expect(opsRef.ops.extractionCache[cacheKey('abc', settings.ai.model)]).toBeTruthy();
    const again = await runAiExtraction(req, ctx(settings, opsRef));
    expect(again.status === 'ok' && again.cached).toBe(true);
    expect(parseMock).toHaveBeenCalledTimes(1);
  });

  it('maps errors: rate limit → retry, bad key → no retry, refusal → no retry, simulated outage → retry', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    const opsRef = { ops: emptyOps() };
    parseMock.mockRejectedValueOnce(new RateLimitError(429, undefined, 'rate limited', new Headers()));
    const r1 = await runAiExtraction({ ...req, hash: 'h1' }, ctx(settingsWith(), opsRef));
    expect(r1).toMatchObject({ status: 'error', retry: true });
    parseMock.mockRejectedValueOnce(new AuthenticationError(401, undefined, 'bad key', new Headers()));
    const r2 = await runAiExtraction({ ...req, hash: 'h2' }, ctx(settingsWith(), opsRef));
    expect(r2).toMatchObject({ status: 'error', retry: false });
    parseMock.mockResolvedValueOnce({ stop_reason: 'refusal', usage: { input_tokens: 10, output_tokens: 0 }, parsed_output: null });
    const r3 = await runAiExtraction({ ...req, hash: 'h3' }, ctx(settingsWith(), opsRef));
    expect(r3).toMatchObject({ status: 'error', retry: false });
    const r4 = await runAiExtraction({ ...req, hash: 'h4' }, ctx(settingsWith(), opsRef, true));
    expect(r4).toMatchObject({ status: 'error', retry: true });
  });

  it('refuses PDFs above 100 pages without calling the API', async () => {
    setSessionApiKey('sk-test');
    setAiConsent(true);
    const res = await runAiExtraction({ ...req, hash: 'big', text: { ...req.text, pageCount: 140 } }, ctx(settingsWith(), { ops: emptyOps() }));
    expect(res).toMatchObject({ status: 'error', retry: false });
    expect(parseMock).not.toHaveBeenCalled();
  });
});

describe('merging the AI reading', () => {
  const db = buildDemoDb(TODAY);
  const settings = readSettings(db.settings, TODAY);
  const samples = sampleDocuments({ c43: { number: 'DMOU2600543', seal: 'X', packages: 1, netKg: 1, grossKg: 1 }, c38: [] });
  const booking = samples.find((s) => s.path.includes('booking-confirmation-DMB-260034'))!;
  const text = pdfText(booking as never);
  const meta = { kind: 'document' as const, filename: 'b.pdf', mime: 'application/pdf', size: 1, receivedDate: TODAY, email: null };

  it('never overrides an explicit text value; disagreements become ambiguities', () => {
    const ai = extraction({ transport: { vessel_name: field('DEMO KAPOC'), voyage_number: field('034E'), shipping_line: field(null) } });
    const a = analyse({ text: { pages: [text], pageCount: 1, hasText: true, email: null }, meta, db, settings, today: TODAY, ai: { extraction: ai, model: 'claude-haiku-5-5' } });
    const vessel = a.fields.find((f) => f.field.startsWith('vessel_name'))!;
    expect(vessel.value).toBe('DEMO KAPOK');
    expect(vessel.alternatives.join(' ')).toContain('DEMO KAPOC');
    expect(a.ambiguities.join(' ')).toMatch(/AI read the vessel as “DEMO KAPOC”/);
    expect(a.modelVersion).toBe('deterministic+claude-haiku-5-5');
  });

  it('fills a scanned document from the AI, kept for review, and an AI-only approval stays inferred', async () => {
    const ai = extraction({
      document_type: 'correspondence',
      commercial_event: 'approval',
      document_reference: field(null),
      booking_references: [],
      approval_information: [{ kind: 'approval_given', document_description: 'draft B/L', document_reference: 'DEMOBL260036', document_version: null, requested_changes: null, source_excerpt: 'ok for B/L' }],
    });
    const scan = analyse({ text: { pages: [''], pageCount: 1, hasText: false, email: null }, meta, db, settings, today: TODAY, ai: { extraction: ai, model: 'm' } });
    expect(scan.classification.type).toBe('correspondence');
    expect(scan.ambiguities.join(' ')).toMatch(/Scanned document/);
    const f = samples.find((s) => s.path.includes('F-email'))!;
    const { text: et } = await emlText(new TextEncoder().encode((f as { eml: string }).eml.replace(/please correct[^\n]*\n1\.[^\n]*\n2\.[^\n]*\n/i, '\n')));
    const withAi = analyse({ text: et, meta: { ...meta, kind: 'email', email: et.email }, db, settings, today: TODAY, ai: { extraction: ai, model: 'm' } });
    const approvals = withAi.fields.filter((x) => x.field.startsWith('document_status@') && x.value === 'approved');
    expect(approvals.length).toBeGreaterThan(0);
    expect(withAi.ambiguities.join(' ')).toMatch(/AI suggests/);
    for (const x of approvals) {
      expect(x.certainty).toBe('inferred');
      expect(x.confidence).toBe('low');
    }
  });
});

describe('French rendering of pipeline notes', () => {
  it('translates every match reason and point to check produced for the samples', async () => {
    const db = buildDemoDb(TODAY);
    const settings = readSettings(db.settings, TODAY);
    const samples = sampleDocuments({ c43: { number: 'DMOU2600543', seal: 'X', packages: 1, netKg: 1, grossKg: 1 }, c38: [] });
    const english = /\b(?:the|was|with|which|not|could|deal|matches|reference|Customer|Supplier|choose)\b/;
    for (const s of samples) {
      const t = s.kind === 'eml' ? (await emlText(new TextEncoder().encode(s.eml))).text : { pages: [pdfText(s)], pageCount: 1, hasText: pdfText(s).length > 20, email: null };
      const a = analyse({ text: t, meta: { kind: s.kind === 'eml' ? 'email' : 'document', filename: 'x', mime: null, size: 1, receivedDate: TODAY, email: t.email }, db, settings, today: TODAY });
      for (const note of [...a.match.reasons, ...a.ambiguities, ...(a.contractRelation ? [a.contractRelation.note] : [])]) {
        const fr = translateNote(note, 'fr');
        const leftover = fr.replace(/“[^”]*”|« [^»]* »|\([^)]*\)/g, '');
        expect(leftover, `${s.path}: ${note} → ${fr}`).not.toMatch(english);
      }
    }
  });
});
