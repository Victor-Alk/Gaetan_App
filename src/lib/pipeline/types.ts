/**
 * Shared types of the document pipeline. Everything here is plain data so the pipeline core
 * can run in the browser and in Node (unit tests) alike.
 */
import type { DocumentStage, DocumentType } from '../domain/enums';
import type { ExtractionReview, FieldTarget, ProposedField } from '../domain/schemas';

/** Version of the extraction output (deterministic + AI). Stored on each review. */
export const PIPELINE_SCHEMA_VERSION = '2';

export type SourceKind = ExtractionReview['source_kind'];

export type Mailbox = { name: string | null; address: string | null };

export type EmailMeta = {
  messageId: string | null;
  threadId: string | null;
  inReplyTo: string | null;
  from: Mailbox;
  to: Mailbox[];
  subject: string | null;
  /** ISO date (YYYY-MM-DD) of the Date header, when readable. */
  date: string | null;
};

/** Text of a source, one string per page (a single page for e-mails, spreadsheets, pasted text). */
export type ExtractedText = {
  pages: string[];
  pageCount: number | null;
  /** False for scans and images: only AI extraction can read them. */
  hasText: boolean;
  email: EmailMeta | null;
};

export type SourceMeta = {
  kind: SourceKind;
  filename: string | null;
  mime: string | null;
  size: number | null;
  /** ISO date the document arrived (e-mail date when known, else today). */
  receivedDate: string;
  email: EmailMeta | null;
  /** Message-ID of the e-mail this file was attached to. */
  parentEmailId?: string | null;
  parentThreadId?: string | null;
  /**
   * Mailbox identifiers of the e-mail (or, for an attachment, of the e-mail it came with), e.g.
   * the Gmail message and thread ids from google/gmail.ts. When present they are stored as the
   * document's source_email_id / source_thread_id instead of the RFC Message-ID, so the Gmail
   * importer can tell which messages are already in TradeDesk.
   */
  sourceEmailId?: string | null;
  sourceThreadId?: string | null;
  /** 'outgoing' when the trader sent the e-mail (Gmail label SENT); null or absent = unknown. */
  direction?: EmailDirection | null;
};

export type EmailDirection = 'incoming' | 'outgoing';

export type Line = { text: string; page: number; index: number };

export type MatchLevel = ExtractionReview['match_level'];

export type MatchResult = {
  level: MatchLevel;
  dealId: string | null;
  candidates: string[];
  reasons: string[];
  /** Deal references written in the document that do not exist in TradeDesk. */
  unknownDealRefs: string[];
};

export type CommercialEvent =
  | 'approval'
  | 'corrections_requested'
  | 'booking_confirmed'
  | 'contract_signed'
  | 'documents_sent_to_bank'
  | 'documents_received_by_bank'
  | 'documents_released'
  | 'payment_received'
  | 'payment_made'
  | 'vessel_departed'
  | 'draft_documents_received'
  | 'final_documents_received'
  | 'contract_received';

export type DetectedEvent = {
  event: CommercialEvent;
  evidence: string;
  page: number | null;
  /** Requested changes (corrections) or other free-text detail. */
  details: string | null;
  /** Reported by the AI only: proposals stay "inferred" and are never applied automatically. */
  aiOnly?: boolean;
};

export type SignatureParty = { role: 'seller' | 'buyer' | 'shipper' | 'other'; name: string; evidence: string; page: number };

export type Classification = {
  type: DocumentType;
  stage: DocumentStage;
  /** Why this type was chosen, for the review screen. */
  reason: string | null;
  signatures: SignatureParty[];
  /** 'purchase' when our company is the buyer, 'sale' when it is the seller. */
  ourRole: 'buyer' | 'seller' | null;
};

export type ContractRelation = {
  kind: 'new' | 'new_version' | 'amendment' | 'other_leg' | 'duplicate' | 'conflicting_leg';
  existingContractId: string | null;
  note: string;
};

export type Analysis = {
  classification: Classification;
  fields: ProposedField[];
  match: MatchResult;
  events: DetectedEvent[];
  primaryEvent: CommercialEvent | null;
  ambiguities: string[];
  injectionWarnings: string[];
  /** False when nothing in the text relates to trade (never sent to AI, nothing proposed). */
  relevant: boolean;
  contractRelation: ContractRelation | null;
  /** Reference a new deal would get, when the document starts a new deal. */
  proposedNewDealReference: string | null;
  modelVersion: string;
};

export type { ProposedField, FieldTarget };
