/**
 * Steps 6–11 of the pipeline as one pure function: classify, extract, (merge AI), match the deal,
 * compare with stored values and detect commercial events. Nothing is written.
 */
import type { DocumentType } from '../domain/enums';
import type { Db } from '../domain/schemas';
import type { AppSettings } from '../settings';
import { nextDealReference } from '../store/store';
import type { AiExtraction } from '../ai/schema';
import { aiToFacts, aiEvents, mergeFacts } from '../ai/merge';
import { classify, detectStage } from './classify';
import { findCompanies, mentionsUs } from './companies';
import { detectEvents, primaryEvent } from './events';
import { extractFacts } from './facts';
import { detectInjection, withoutInjection } from './injection';
import { matchDeal } from './matching';
import { buildProposals, contractRelation, paymentDirection } from './proposals';
import { dealById } from './records';
import { toLines } from './text';
import type { Analysis, ExtractedText, SourceMeta } from './types';

export type AnalyseInput = {
  text: ExtractedText;
  meta: SourceMeta;
  db: Db;
  settings: AppSettings;
  today: string;
  preassignedDealId?: string | null;
  /** Reviewer's correction of the document type. */
  forcedType?: DocumentType | null;
  ai?: { extraction: AiExtraction; model: string } | null;
};

export function dealPrefixes(settings: AppSettings): string[] {
  return [...new Set([settings.reference_prefix, 'TD', 'DEMO'].filter(Boolean))];
}

function isExcludedSender(address: string | null | undefined, settings: AppSettings): boolean {
  if (!address) return false;
  const a = address.toLowerCase();
  return settings.email.excluded_senders.some((x) => {
    const v = x.trim().toLowerCase();
    return !!v && (a === v || a.endsWith(`@${v.replace(/^@/, '')}`));
  });
}

export function analyse(input: AnalyseInput): Analysis {
  const { db, settings, meta, text } = input;
  const lines = toLines(text.pages);
  const injection = detectInjection(lines);
  const clean = withoutInjection(lines, injection);
  const injectionWarnings = injection.map((f) => f.warning);
  const ambiguities: string[] = [];

  const classification = classify(clean, meta.kind, db, settings);
  if (input.ai && classification.type === 'unknown' && input.ai.extraction.document_type !== 'unknown') {
    classification.type = input.ai.extraction.document_type;
    classification.reason = 'Read by AI (no machine-readable title)';
    if (input.ai.extraction.document_stage) classification.stage = input.ai.extraction.document_stage;
  }
  if (input.forcedType && input.forcedType !== classification.type) {
    classification.type = input.forcedType;
    classification.reason = 'Type chosen by you';
    classification.stage = meta.kind === 'document' ? detectStage(clean, input.forcedType) : 'unknown';
  }
  const type = classification.type;

  let facts = extractFacts(clean, db, { dealPrefixes: dealPrefixes(settings), type });
  if (input.ai) {
    const merged = mergeFacts(facts, aiToFacts(input.ai.extraction, db, settings));
    facts = merged.facts;
    ambiguities.push(...merged.disagreements);
    for (const w of input.ai.extraction.injection_warnings) if (w.trim()) injectionWarnings.push(`AI: ${w.trim()}`);
    for (const a of input.ai.extraction.ambiguities) if (a.trim()) ambiguities.push(`AI: ${a.trim()}`);
    for (const c of input.ai.extraction.conflicts) ambiguities.push(`AI: ${c.field} has conflicting values in the document (${c.values.join(' / ')})`);
  }
  const companies = findCompanies(clean, db, settings, meta.email?.from.address);
  // An e-mail imported from Gmail is stored under its Gmail thread id: match on it as well.
  const mailboxThreadIds = meta.email && meta.sourceThreadId ? [meta.sourceThreadId] : [];
  const match = matchDeal({ facts, companies, email: meta.email, db, dealPrefixes: dealPrefixes(settings), preassignedDealId: input.preassignedDealId, threadIds: mailboxThreadIds });
  const deal = match.level === 'strong' || match.level === 'probable' ? dealById(db, match.dealId) : null;

  const isContract = type === 'purchase_contract' || type === 'sales_contract' || type === 'contract_amendment';
  const relation = isContract ? contractRelation(db, deal, type, facts, classification) : null;
  const proposesNewDeal = isContract && !deal && match.level === 'none' && relation?.kind === 'new';
  const newDealRef = proposesNewDeal ? (match.unknownDealRefs.find((r) => r.startsWith(`${settings.reference_prefix}-`)) ?? nextDealReference(db, settings.reference_prefix, Number(input.today.slice(0, 4)))) : null;

  const from = meta.email?.from;
  const fromUs = !!from && ((!!from.address && !!settings.company.email && from.address.toLowerCase() === settings.company.email.toLowerCase()) || (!!from.name && mentionsUs(from.name, db, settings)));
  const senderIsBank = companies.some((c) => c.via === 'email_domain' && c.company.roles.includes('bank'));
  const events = detectEvents(clean, {
    kind: meta.kind,
    type,
    stage: classification.stage,
    signatures: classification.signatures,
    fromUs,
    senderIsBank,
    hasBookingReference: !!facts.documentReference && (type === 'booking_confirmation' || type === 'booking_request'),
  });
  if (input.ai) {
    for (const e of aiEvents(input.ai.extraction)) {
      if (!events.some((x) => x.event === e.event)) {
        events.push(e);
        ambiguities.push(`AI suggests “${e.event.replace(/_/g, ' ')}” but TradeDesk found no explicit sentence for it: check the document before ticking it.`);
      }
    }
  }
  const pay = events.find((e) => e.event === 'payment_received' || e.event === 'payment_made');
  if (pay) pay.event = paymentDirection({ facts, db, settings, companies }, deal) === 'outgoing' ? 'payment_made' : 'payment_received';

  const proposals = buildProposals({ db, settings, type, classification, facts, events, deal, relation, meta, companies, newDealRef, lines: clean });

  // ---- notes for the reviewer
  if (!text.hasText) ambiguities.push(input.ai ? 'Scanned document: everything was read by AI. Check each value against the image.' : 'No machine-readable text. Run AI extraction (scanned documents need it) or classify by hand.');
  ambiguities.push(...facts.ambiguities, ...proposals.ambiguities);
  if (match.level === 'multiple') ambiguities.push('The document could belong to more than one deal. Choose the deal before anything is updated.');
  if (match.level === 'probable') ambiguities.push(`Deal ${deal?.deal_reference ?? ''} was chosen from company and quantity clues only; confirm it is the right deal.`);
  if (match.level === 'none' && !proposesNewDeal && proposals.fields.some((f) => f.target !== 'document')) ambiguities.push('No deal identified. Choose a deal or create one.');

  const relevant = (() => {
    if (isExcludedSender(from?.address, settings)) return false;
    if (!text.hasText) return true;
    if (type !== 'unknown' && type !== 'correspondence') return true;
    return facts.knownRefs.length > 0 || facts.dealRefs.length > 0 || companies.length > 0 || !!facts.commodityId || events.length > 0 || facts.containers.length > 0;
  })();
  if (!relevant) ambiguities.push('Nothing in this text relates to your trade (no reference, company, commodity or event). Mark it unrelated if that is right.');

  return {
    classification,
    fields: relevant ? proposals.fields : [],
    match,
    events,
    primaryEvent: primaryEvent(events),
    ambiguities: [...new Set(ambiguities)],
    injectionWarnings: [...new Set(injectionWarnings)],
    relevant,
    contractRelation: relation,
    proposedNewDealReference: newDealRef,
    modelVersion: input.ai ? `deterministic+${input.ai.model}` : 'deterministic',
  };
}

/** Relevance check before any AI call: never send content that is clearly unrelated. */
export function isRelevantForAi(input: Omit<AnalyseInput, 'ai'>): boolean {
  return analyse({ ...input, ai: null }).relevant;
}
