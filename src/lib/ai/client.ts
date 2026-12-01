/**
 * Claude extraction, called from the browser with the key held in memory for this tab only
 * (see session.ts). Guard rails: session key AND consent, monthly budget, cache by
 * file hash + model + schema version, size and page limits, typed error handling.
 */
import Anthropic, { APIConnectionError, APIError, AnthropicError, AuthenticationError, BadRequestError, NotFoundError, PermissionDeniedError, RateLimitError } from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { monthToDateUsd, type AiUsageRecord, type Ops } from '../ops';
import type { AiPricing, AppSettings } from '../settings';
import type { FileKind } from '../pipeline/extractText';
import type { ExtractedText, SourceKind } from '../pipeline/types';
import { SYSTEM_PROMPT, userInstruction } from './prompt';
import { AI_SCHEMA_VERSION, AiExtractionSchema, type AiExtraction } from './schema';
import { getSessionApiKey, hasAiConsent, hasSessionApiKey } from './session';

export const MAX_AI_PDF_PAGES = 100;
const MAX_BASE64_CHARS = 30 * 1024 * 1024;

export type AiRequest = {
  hash: string;
  kind: SourceKind;
  fileKind: FileKind | null;
  filename: string | null;
  bytes: Uint8Array | null;
  text: ExtractedText;
  documentId?: string | null;
};

export type AiOutcome =
  | { status: 'ok'; extraction: AiExtraction; model: string; cached: boolean; costUsd: number }
  | { status: 'skipped'; reason: string }
  | { status: 'budget'; message: string }
  | { status: 'error'; retry: boolean; message: string };

export type AiAvailability = { ready: boolean; reason: 'no_key' | 'no_consent' | 'budget' | null; monthToDate: number; budget: number };

export function aiAvailability(settings: AppSettings, ops: Ops, today: string): AiAvailability {
  const monthToDate = monthToDateUsd(ops, today);
  const budget = settings.ai.monthly_budget_usd;
  if (!hasSessionApiKey()) return { ready: false, reason: 'no_key', monthToDate, budget };
  if (!hasAiConsent()) return { ready: false, reason: 'no_consent', monthToDate, budget };
  if (monthToDate >= budget) return { ready: false, reason: 'budget', monthToDate, budget };
  return { ready: true, reason: null, monthToDate, budget };
}

/** Estimated cost in USD from the price table in Settings (long-context tier above the threshold). */
export function estimateCostUsd(usage: { input_tokens: number; output_tokens: number }, pricing: AiPricing): number {
  const long = usage.input_tokens > pricing.long_threshold_tokens;
  const inRate = long ? pricing.input_per_mtok_long : pricing.input_per_mtok;
  const outRate = long ? pricing.output_per_mtok_long : pricing.output_per_mtok;
  return (usage.input_tokens / 1_000_000) * inRate + (usage.output_tokens / 1_000_000) * outRate;
}

export function cacheKey(hash: string, model: string): string {
  return `${hash}:${model}:${AI_SCHEMA_VERSION}`;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function errorOutcome(e: unknown, model: string): AiOutcome {
  if (e instanceof RateLimitError) return { status: 'error', retry: true, message: 'The AI service is busy (too many requests). TradeDesk will try again shortly.' };
  if (e instanceof AuthenticationError) return { status: 'error', retry: false, message: 'The Anthropic API key was refused. Enter a valid key in Settings → AI.' };
  if (e instanceof PermissionDeniedError) return { status: 'error', retry: false, message: 'This API key is not allowed to use the AI model. Check your Anthropic account.' };
  if (e instanceof NotFoundError) return { status: 'error', retry: false, message: `The AI model “${model}” is not available. Choose another model in Settings → AI.` };
  if (e instanceof BadRequestError) return { status: 'error', retry: false, message: `The AI service could not process this document (${e.message}).` };
  if (e instanceof APIConnectionError) return { status: 'error', retry: true, message: 'No connection to the AI service. TradeDesk will try again.' };
  if (e instanceof APIError) {
    const s = e.status ?? 0;
    if (s >= 500 || s === 408 || s === 409) return { status: 'error', retry: true, message: 'The AI service is temporarily unavailable. TradeDesk will try again.' };
    return { status: 'error', retry: false, message: `The AI service returned an error (${s}).` };
  }
  if (e instanceof AnthropicError) return { status: 'error', retry: false, message: 'The AI answer could not be read (incomplete or invalid). Review the document by hand or try again later.' };
  return { status: 'error', retry: false, message: e instanceof Error ? e.message : String(e) };
}

export type AiRunContext = {
  settings: AppSettings;
  today: string;
  ops: () => Ops;
  updateOps: (fn: (o: Ops) => Ops) => void;
  simulateOutage: boolean;
};

export async function runAiExtraction(req: AiRequest, ctx: AiRunContext): Promise<AiOutcome> {
  const model = ctx.settings.ai.model;
  const cached = ctx.ops().extractionCache[cacheKey(req.hash, model)];
  if (cached) {
    const parsed = AiExtractionSchema.safeParse(JSON.parse(cached));
    if (parsed.success) return { status: 'ok', extraction: parsed.data, model, cached: true, costUsd: 0 };
  }
  const avail = aiAvailability(ctx.settings, ctx.ops(), ctx.today);
  if (avail.reason === 'no_key') return { status: 'skipped', reason: 'No API key in this session' };
  if (avail.reason === 'no_consent') return { status: 'skipped', reason: 'Sending documents to Anthropic is not allowed in this session' };
  if (avail.reason === 'budget') return { status: 'budget', message: `Monthly AI budget reached (USD ${avail.monthToDate.toFixed(2)} of ${avail.budget.toFixed(2)}). Raise it in Settings → AI, or continue without AI.` };
  if (ctx.simulateOutage) return { status: 'error', retry: true, message: 'Simulated AI outage (Settings → Reliability). Retry once the switch is off.' };

  // Build the content: the file itself for PDFs and images, extracted text otherwise.
  const content: Anthropic.Messages.ContentBlockParam[] = [];
  let attached = false;
  if (req.fileKind === 'pdf' && req.bytes) {
    if ((req.text.pageCount ?? 0) > MAX_AI_PDF_PAGES) return { status: 'error', retry: false, message: `AI reading is limited to ${MAX_AI_PDF_PAGES} pages; this PDF has ${req.text.pageCount}. Split it, or review it by hand.` };
    const data = toBase64(req.bytes);
    if (data.length > MAX_BASE64_CHARS) return { status: 'error', retry: false, message: 'This PDF is too large to send to the AI service in one request.' };
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
    attached = true;
  } else if ((req.fileKind === 'jpeg' || req.fileKind === 'png') && req.bytes) {
    const data = toBase64(req.bytes);
    if (data.length > MAX_BASE64_CHARS) return { status: 'error', retry: false, message: 'This image is too large to send to the AI service.' };
    content.push({ type: 'image', source: { type: 'base64', media_type: req.fileKind === 'png' ? 'image/png' : 'image/jpeg', data } });
    attached = true;
  }
  const instruction = userInstruction({ filename: req.filename, kind: req.kind, hasAttachedFile: attached, today: ctx.today });
  const body = attached ? instruction : `${instruction}\n\n<document>\n${req.text.pages.map((p, i) => (req.text.pages.length > 1 ? `[Page ${i + 1}]\n${p}` : p)).join('\n\n')}\n</document>`;
  content.push({ type: 'text', text: body });

  const apiKey = getSessionApiKey();
  if (!apiKey) return { status: 'skipped', reason: 'No API key in this session' };
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const record = (usage: { input_tokens: number; output_tokens: number } | null, ok: boolean, error: string | null) => {
    const cost = usage ? estimateCostUsd(usage, ctx.settings.ai.pricing) : 0;
    const rec: AiUsageRecord = {
      id: `AI-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      at: new Date().toISOString(),
      model,
      input_tokens: usage?.input_tokens ?? 0,
      output_tokens: usage?.output_tokens ?? 0,
      cost_usd: cost,
      document_id: req.documentId ?? null,
      ok,
      error,
    };
    ctx.updateOps((o) => ({ ...o, aiUsage: [...o.aiUsage, rec] }));
    return cost;
  };

  try {
    const response = await client.messages.parse({
      model,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'low', format: zodOutputFormat(AiExtractionSchema) },
    });
    const usage = { input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens };
    if (response.stop_reason === 'refusal') {
      record(usage, false, 'refusal');
      return { status: 'error', retry: false, message: 'The AI service declined to read this document. Review it by hand.' };
    }
    if (response.stop_reason === 'max_tokens') {
      record(usage, false, 'max_tokens');
      return { status: 'error', retry: false, message: 'The document holds more than the AI can return in one answer. Review it by hand.' };
    }
    // Validate again: the AI output is untrusted until it passes the schema.
    const checked = AiExtractionSchema.safeParse(response.parsed_output);
    if (!checked.success) {
      record(usage, false, 'invalid_output');
      return { status: 'error', retry: false, message: 'The AI answer did not match the expected structure. Review the document by hand.' };
    }
    const cost = record(usage, true, null);
    ctx.updateOps((o) => ({ ...o, extractionCache: { ...o.extractionCache, [cacheKey(req.hash, model)]: JSON.stringify(checked.data) } }));
    return { status: 'ok', extraction: checked.data, model, cached: false, costUsd: cost };
  } catch (e) {
    const out = errorOutcome(e, model);
    record(null, false, out.status === 'error' ? out.message : 'error');
    return out;
  }
}
