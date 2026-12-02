/**
 * Turns Activity Log rows into readable lines:
 * "Booking DMB-260034 — status: requested → confirmed — AI extraction (reviewed) — 2 Dec 09:12".
 * Changes written in the same instant to the same record are grouped.
 */
import {
  Actor,
  BookingStatus,
  CommercialStatus,
  CommunicationChannel,
  ContractDirection,
  ContractStatus,
  CostCategory,
  DealType,
  DocumentStage,
  DocumentStatus,
  DocumentType,
  ExecutionStage,
  FigureStatus,
  PaymentDirection,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  Priority,
  RequirementStatus,
  ReviewStatus,
  ShipmentStatus,
  SignatureStatus,
  TaskStatus,
  TrackingEventType,
  label,
  type Actor as ActorKey,
  type Label,
} from '@/lib/domain/enums';
import type { ActivityLog, Task } from '@/lib/domain/schemas';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { formatDate } from '@/lib/dates';
import type { AppSettings } from '@/lib/settings';
import { describeTask } from '@/lib/engine/developments';

type Vocab = { labels: Record<string, Label> };

const FIELD_VOCAB: Record<string, Vocab> = {
  booking_status: BookingStatus,
  contract_status: ContractStatus,
  internal_signature_status: SignatureStatus,
  counterparty_signature_status: SignatureStatus,
  shipment_status: ShipmentStatus,
  document_status: DocumentStatus,
  document_stage: DocumentStage,
  document_type: DocumentType,
  payment_status: PaymentStatus,
  payment_direction: PaymentDirection,
  payment_method: PaymentMethod,
  payment_type: PaymentType,
  commercial_status: CommercialStatus,
  stage_override: ExecutionStage,
  execution_status: ExecutionStage,
  priority: Priority,
  figure_status: FigureStatus,
  category: CostCategory,
  channel: CommunicationChannel,
  requirement_status: RequirementStatus,
  review_status: ReviewStatus,
  deal_type: DealType,
  contract_direction: ContractDirection,
  event_type: TrackingEventType,
};

const FIELD_LABELS: Record<string, Label> = {
  booking_status: { en: 'status', fr: 'statut' },
  contract_status: { en: 'status', fr: 'statut' },
  shipment_status: { en: 'status', fr: 'statut' },
  document_status: { en: 'status', fr: 'statut' },
  payment_status: { en: 'status', fr: 'statut' },
  status: { en: 'status', fr: 'statut' },
  commercial_status: { en: 'commercial status', fr: 'statut commercial' },
  internal_signature_status: { en: 'our signature', fr: 'notre signature' },
  counterparty_signature_status: { en: 'counterparty signature', fr: 'signature contrepartie' },
  stage_override: { en: 'manual stage', fr: 'étape manuelle' },
  stage_override_reason: { en: 'reason for manual stage', fr: "motif de l'étape manuelle" },
  estimated_departure: { en: 'ETD', fr: 'ETD' },
  estimated_arrival: { en: 'ETA', fr: 'ETA' },
  actual_departure: { en: 'departed on', fr: 'parti le' },
  actual_arrival: { en: 'arrived on', fr: 'arrivé le' },
  actual_loading_date: { en: 'loaded on', fr: 'chargé le' },
  expected_loading_date: { en: 'expected loading', fr: 'chargement prévu' },
  cargo_cutoff_date: { en: 'cargo cut-off', fr: 'clôture marchandise' },
  documentation_cutoff_date: { en: 'documentation cut-off', fr: 'clôture documentaire' },
  vessel_name: { en: 'vessel', fr: 'navire' },
  voyage_number: { en: 'voyage', fr: 'voyage' },
  booking_reference: { en: 'reference', fr: 'référence' },
  contract_reference: { en: 'reference', fr: 'référence' },
  bill_of_lading_reference: { en: 'B/L', fr: 'B/L' },
  sent_date: { en: 'sent on', fr: 'envoyé le' },
  signed_date: { en: 'signed on', fr: 'signé le' },
  sent_to_customer_date: { en: 'sent to customer', fr: 'envoyé au client' },
  customer_approval_date: { en: 'approved by customer', fr: 'approuvé par le client' },
  corrections_requested_date: { en: 'corrections requested', fr: 'corrections demandées' },
  correction_details: { en: 'corrections', fr: 'corrections' },
  sent_to_bank_date: { en: 'sent to bank', fr: 'envoyé à la banque' },
  bank_receipt_date: { en: 'received by bank', fr: 'reçu par la banque' },
  original_document_released_date: { en: 'originals released', fr: 'originaux libérés' },
  amount_due: { en: 'amount due', fr: 'montant dû' },
  amount_paid: { en: 'amount paid', fr: 'montant payé' },
  payment_date: { en: 'paid on', fr: 'payé le' },
  due_date: { en: 'due date', fr: 'échéance' },
  bank_reference: { en: 'bank reference', fr: 'référence bancaire' },
  last_follow_up_date: { en: 'last follow-up', fr: 'dernière relance' },
  next_reminder_date: { en: 'reminder', fr: 'rappel' },
  completion_date: { en: 'completed on', fr: 'terminée le' },
  closed_reason: { en: 'closed because', fr: 'fermée car' },
  requirement_status: { en: 'requirement', fr: 'exigence' },
  waived_reason: { en: 'waiver reason', fr: 'motif de dispense' },
  supplier_last_contact_date: { en: 'last supplier contact', fr: 'dernier contact fournisseur' },
  container_count: { en: 'containers', fr: 'conteneurs' },
  number_of_containers: { en: 'containers', fr: 'conteneurs' },
  quantity: { en: 'quantity', fr: 'quantité' },
  unit_price: { en: 'unit price', fr: 'prix unitaire' },
  total_value: { en: 'total value', fr: 'valeur totale' },
  priority: { en: 'priority', fr: 'priorité' },
  archived: { en: 'archived', fr: 'archivé' },
  last_update: { en: 'last update', fr: 'dernière mise à jour' },
  original_eta: { en: 'original ETA', fr: 'ETA initiale' },
  shipment_id: { en: 'lot', fr: 'lot' },
  booking_id: { en: 'booking', fr: 'réservation' },
};

const CLOSED: Record<string, Label> = {
  completed: { en: 'completed', fr: 'terminée' },
  resolved_by_event: { en: 'resolved automatically', fr: 'résolue automatiquement' },
  waived: { en: 'waived', fr: 'dispensée' },
  cancelled: { en: 'cancelled', fr: 'annulée' },
};

export type ActivityChange = { field: string; fieldLabel: string; from: string; to: string };

export type ActivityLine = {
  key: string;
  timestamp: string;
  actor: ActorKey;
  actorLabel: string;
  source: string | null;
  entityType: string;
  entityLabel: string;
  action: 'created' | 'updated' | 'archived' | 'restored' | 'other';
  actionLabel: string | null;
  changes: ActivityChange[];
  notes: string | null;
};

function humanise(field: string): string {
  return field.replace(/_/g, ' ');
}

function trunc(s: string, n = 90): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function formatValue(field: string, raw: string | null, lang: 'en' | 'fr', index: DbIndex): string {
  if (raw === null || raw === undefined || raw === '' || raw === 'null') return '—';
  const v = FIELD_VOCAB[field];
  if (v && raw in v.labels) return v.labels[raw][lang];
  if (field === 'status' && raw in TaskStatus.labels) return TaskStatus.labels[raw as keyof typeof TaskStatus.labels][lang];
  if (field === 'closed_reason' && raw in CLOSED) return CLOSED[raw][lang];
  if (raw === 'true') return lang === 'fr' ? 'oui' : 'yes';
  if (raw === 'false') return lang === 'fr' ? 'non' : 'no';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatDate(raw, lang);
  if ((field === 'shipment_id' || field === 'booking_id' || field.endsWith('company_id') || field === 'supplier_id' || field === 'customer_id' || field === 'counterparty_id') && raw) {
    return index.shipments.get(raw)?.shipment_reference ?? index.bookings.get(raw)?.booking_reference ?? index.companies.get(raw)?.company_name ?? raw;
  }
  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw) as unknown[];
      if (Array.isArray(arr)) return trunc(arr.map((x) => (typeof x === 'string' && x in DocumentType.labels ? DocumentType.labels[x as keyof typeof DocumentType.labels][lang] : String(x))).join(', ') || '—');
    } catch {
      /* show as written */
    }
  }
  return trunc(raw.replace(/\s+/g, ' '));
}

function entityLabel(index: DbIndex, type: string, id: string | null, lang: 'en' | 'fr', lookups: Lookups): string {
  const T = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  if (!id) return T('Record', 'Enregistrement');
  switch (type) {
    case 'deals':
      return `${T('Deal', 'Affaire')} ${index.deals.get(id)?.deal_reference ?? ''}`.trim();
    case 'contracts': {
      const c = index.contracts.get(id);
      return c ? `${T('Contract', 'Contrat')} ${c.contract_reference ?? label(ContractDirection, c.contract_direction, lang).toLowerCase()} v${c.version_number}` : T('Contract', 'Contrat');
    }
    case 'bookings': {
      const b = index.bookings.get(id);
      return `${T('Booking', 'Réservation')} ${b?.booking_reference ?? T('(no reference)', '(sans référence)')}`;
    }
    case 'shipments':
      return `${T('Lot', 'Lot')} ${index.shipments.get(id)?.shipment_reference ?? ''}`.trim();
    case 'containers':
      return `${T('Container', 'Conteneur')} ${lookups.containers.get(id)?.container_number ?? ''}`.trim();
    case 'documents': {
      const d = index.documents.get(id);
      return d ? `${label(DocumentType, d.document_type, lang)}${d.document_reference ? ` ${d.document_reference}` : ''} (${label(DocumentStage, d.document_stage, lang).toLowerCase()} v${d.document_version})` : T('Document', 'Document');
    }
    case 'requiredDocuments': {
      const r = lookups.required.get(id);
      return `${T('Required document', 'Document requis')}${r ? ` « ${label(DocumentType, r.document_type, lang)} »` : ''}`;
    }
    case 'payments': {
      const p = index.payments.get(id);
      return p ? `${T('Payment', 'Paiement')} ${p.payment_reference ?? (p.payment_direction === 'incoming' ? T('from customer', 'du client') : T('to supplier', 'au fournisseur'))}` : T('Payment', 'Paiement');
    }
    case 'costs': {
      const c = lookups.costs.get(id);
      return `${T('Cost', 'Coût')}${c ? ` « ${label(CostCategory, c.category, lang)} »` : ''}`;
    }
    case 'tasks': {
      const tk = lookups.tasks.get(id);
      const text = tk ? (lookups.settings ? describeTask(tk, index, lookups.settings, lang) : tk.description) : null;
      return `${T('Task', 'Tâche')}${text ? ` « ${trunc(text, 70)} »` : ''}`;
    }
    case 'communications': {
      const c = lookups.comms.get(id);
      return c ? `${label(CommunicationChannel, c.channel, lang)}${c.subject ? ` « ${trunc(c.subject, 60)} »` : ''}` : T('Communication', 'Échange');
    }
    case 'trackingEvents': {
      const e = lookups.tracking.get(id);
      return `${T('Tracking', 'Suivi')}${e ? `${T(': ', ' : ')}${label(TrackingEventType, e.event_type, lang)}` : ''}`;
    }
    case 'extractionReviews':
      return T('Document review', 'Vérification de document');
    default:
      return humanise(type);
  }
}

type Lookups = {
  containers: Map<string, { container_number: string }>;
  required: Map<string, { document_type: keyof typeof DocumentType.labels }>;
  costs: Map<string, { category: keyof typeof CostCategory.labels }>;
  tasks: Map<string, Task>;
  settings: AppSettings | null;
  comms: Map<string, { channel: keyof typeof CommunicationChannel.labels; subject: string | null }>;
  tracking: Map<string, { event_type: keyof typeof TrackingEventType.labels }>;
};

export function sourceLabel(source: string | null, lang: 'en' | 'fr'): string | null {
  if (!source) return null;
  const T = (en: string, fr: string) => (lang === 'fr' ? fr : en);
  if (source.startsWith('rule:') || source === 'reminder-engine') return T('reminder engine', 'moteur de rappels');
  if (source === 'demo-seed') return T('demo data', 'données de démonstration');
  if (source.startsWith('document:')) return T(`from document ${source.slice(9)}`, `depuis le document ${source.slice(9)}`);
  return source;
}

/** Readable activity lines for a deal, newest first. */
export function activityLines(index: DbIndex, dealId: string, lang: 'en' | 'fr', settings: AppSettings | null = null): ActivityLine[] {
  const db = index.db;
  const lookups: Lookups = {
    containers: new Map(db.containers.filter((c) => c.deal_id === dealId).map((c) => [c.container_id, c])),
    required: new Map(db.requiredDocuments.filter((r) => r.deal_id === dealId).map((r) => [r.required_document_id, r])),
    costs: new Map(db.costs.filter((c) => c.deal_id === dealId).map((c) => [c.cost_id, c])),
    tasks: new Map(db.tasks.filter((t) => t.deal_id === dealId).map((t) => [t.task_id, t])),
    comms: new Map(db.communications.filter((c) => c.deal_id === dealId).map((c) => [c.communication_id, c])),
    tracking: new Map(db.trackingEvents.filter((e) => e.deal_id === dealId).map((e) => [e.event_id, e])),
    settings,
  };
  const logs = db.activityLog.filter((l) => l.deal_id === dealId);
  const groups = new Map<string, ActivityLog[]>();
  for (const l of logs) {
    const k = `${l.timestamp}|${l.entity_type}|${l.entity_id}|${l.actor}|${l.source}|${l.action === 'created' ? 'c' : 'u'}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const out: ActivityLine[] = [];
  for (const [key, entries] of groups) {
    const first = entries[0];
    const T = (en: string, fr: string) => (lang === 'fr' ? fr : en);
    const archivedChange = entries.find((e) => e.field === 'archived');
    let action: ActivityLine['action'] = first.action === 'created' ? 'created' : 'updated';
    let actionLabel: string | null = null;
    if (first.action === 'created') actionLabel = T('created', 'créé');
    if (archivedChange && entries.length === 1) {
      action = archivedChange.new_value === 'true' ? 'archived' : 'restored';
      actionLabel = archivedChange.new_value === 'true' ? T('archived', 'archivé') : T('restored', 'restauré');
    }
    const changes: ActivityChange[] =
      action === 'updated'
        ? entries
            .filter((e) => e.field)
            .map((e) => ({
              field: e.field!,
              fieldLabel: FIELD_LABELS[e.field!]?.[lang] ?? humanise(e.field!),
              from: formatValue(e.field!, e.previous_value, lang, index),
              to: formatValue(e.field!, e.new_value, lang, index),
            }))
        : [];
    out.push({
      key,
      timestamp: first.timestamp,
      actor: first.actor,
      actorLabel: label(Actor, first.actor, lang),
      source: sourceLabel(first.source, lang),
      entityType: first.entity_type,
      entityLabel: entityLabel(index, first.entity_type, first.entity_id, lang, lookups),
      action,
      actionLabel,
      changes,
      notes: entries.map((e) => e.notes).find(Boolean) ?? null,
    });
  }
  return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
