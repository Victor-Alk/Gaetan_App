/**
 * Controlled vocabularies used across TradeDesk, with English and French labels.
 * Values are stable identifiers stored in Google Sheets; labels are for display only.
 */

export type Label = { en: string; fr: string };
export type Vocabulary<K extends string> = Record<K, Label>;

function vocab<K extends string>(v: Vocabulary<K>) {
  return { labels: v, values: Object.keys(v) as [K, ...K[]] };
}

export const DealType = vocab({
  back_to_back: { en: 'Purchase and sale', fr: 'Achat et vente' },
  purchase: { en: 'Purchase only', fr: 'Achat seul' },
  sale: { en: 'Sale only', fr: 'Vente seule' },
  intermediary: { en: 'Intermediary (commission)', fr: 'Intermédiaire (commission)' },
});
export type DealType = keyof typeof DealType.labels;

export const CommercialStatus = vocab({
  initial_enquiry: { en: 'Initial enquiry', fr: 'Demande initiale' },
  offer_preparation: { en: 'Offer preparation', fr: "Préparation de l'offre" },
  offer_sent: { en: 'Offer sent', fr: 'Offre envoyée' },
  counteroffer_received: { en: 'Counteroffer received', fr: 'Contre-offre reçue' },
  negotiation: { en: 'Negotiation in progress', fr: 'Négociation en cours' },
  agreement_reached: { en: 'Commercial agreement reached', fr: 'Accord commercial conclu' },
  cancelled: { en: 'Cancelled', fr: 'Annulé' },
  disputed: { en: 'Disputed', fr: 'Litige' },
});
export type CommercialStatus = keyof typeof CommercialStatus.labels;

/** Overall stage, derived from the independent tracks (see engine/workflow.ts). */
export const ExecutionStage = vocab({
  negotiation: { en: 'Negotiation', fr: 'Négociation' },
  contracts: { en: 'Contracts', fr: 'Contrats' },
  booking: { en: 'Booking', fr: 'Réservation' },
  shipment: { en: 'Supplier and shipment', fr: 'Fournisseur et expédition' },
  draft_documents: { en: 'Draft documents', fr: 'Documents provisoires' },
  final_documents: { en: 'Final documents', fr: 'Documents définitifs' },
  payments: { en: 'Payments', fr: 'Paiements' },
  completion: { en: 'Outstanding admin actions', fr: 'Actions administratives' },
  completed: { en: 'Completed', fr: 'Terminé' },
  cancelled: { en: 'Cancelled', fr: 'Annulé' },
  disputed: { en: 'Disputed', fr: 'Litige' },
});
export type ExecutionStage = keyof typeof ExecutionStage.labels;

export const Priority = vocab({
  low: { en: 'Low', fr: 'Basse' },
  normal: { en: 'Normal', fr: 'Normale' },
  high: { en: 'High', fr: 'Haute' },
  urgent: { en: 'Urgent', fr: 'Urgente' },
});
export type Priority = keyof typeof Priority.labels;

export const ContractDirection = vocab({
  purchase: { en: 'Purchase', fr: 'Achat' },
  sale: { en: 'Sale', fr: 'Vente' },
});
export type ContractDirection = keyof typeof ContractDirection.labels;

export const ContractType = vocab({
  contract: { en: 'Contract', fr: 'Contrat' },
  amendment: { en: 'Amendment', fr: 'Avenant' },
  addendum: { en: 'Addendum', fr: 'Addendum' },
});
export type ContractType = keyof typeof ContractType.labels;

export const OriginatingParty = vocab({
  us: { en: 'Prepared by us', fr: 'Préparé par nous' },
  counterparty: { en: 'Prepared by counterparty', fr: 'Préparé par la contrepartie' },
});
export type OriginatingParty = keyof typeof OriginatingParty.labels;

export const ContractStatus = vocab({
  required: { en: 'Contract required', fr: 'Contrat requis' },
  being_prepared: { en: 'Being prepared', fr: 'En préparation' },
  received: { en: 'Received', fr: 'Reçu' },
  awaiting_internal_approval: { en: 'Awaiting internal approval', fr: 'Approbation interne en attente' },
  awaiting_manager_signature: { en: "Awaiting manager's signature", fr: 'Signature du responsable en attente' },
  sent_to_counterparty: { en: 'Sent to counterparty', fr: 'Envoyé à la contrepartie' },
  awaiting_counterparty_signature: { en: 'Awaiting counterparty signature', fr: 'Signature de la contrepartie en attente' },
  signed: { en: 'Signed', fr: 'Signé' },
  amendment_pending: { en: 'Amendment pending', fr: 'Avenant en attente' },
  superseded: { en: 'Superseded', fr: 'Remplacé' },
  cancelled: { en: 'Cancelled', fr: 'Annulé' },
});
export type ContractStatus = keyof typeof ContractStatus.labels;

export const SignatureStatus = vocab({
  not_required: { en: 'Not required', fr: 'Non requise' },
  pending: { en: 'Pending', fr: 'En attente' },
  signed: { en: 'Signed', fr: 'Signée' },
  unknown: { en: 'Unknown', fr: 'Inconnue' },
});
export type SignatureStatus = keyof typeof SignatureStatus.labels;

export const BookingStatus = vocab({
  not_required: { en: 'Not required', fr: 'Non requise' },
  required: { en: 'Booking required', fr: 'Réservation requise' },
  request_pending: { en: 'Request to send', fr: 'Demande à envoyer' },
  requested: { en: 'Requested', fr: 'Demandée' },
  awaiting_forwarder: { en: 'Awaiting forwarder', fr: 'En attente du transitaire' },
  received: { en: 'Booking received', fr: 'Réservation reçue' },
  confirmed: { en: 'Confirmed', fr: 'Confirmée' },
  amended: { en: 'Amended', fr: 'Modifiée' },
  cancelled: { en: 'Cancelled', fr: 'Annulée' },
  replaced: { en: 'Replaced', fr: 'Remplacée' },
});
export type BookingStatus = keyof typeof BookingStatus.labels;

export const ShipmentStatus = vocab({
  awaiting_supplier_preparation: { en: 'Awaiting supplier preparation', fr: 'Préparation fournisseur en attente' },
  goods_being_prepared: { en: 'Goods being prepared', fr: 'Marchandise en préparation' },
  awaiting_loading: { en: 'Awaiting loading', fr: 'Chargement en attente' },
  loading_scheduled: { en: 'Loading scheduled', fr: 'Chargement planifié' },
  container_loaded: { en: 'Containers loaded', fr: 'Conteneurs chargés' },
  awaiting_departure: { en: 'Awaiting departure', fr: 'Départ en attente' },
  departed: { en: 'Vessel departed', fr: 'Navire parti' },
  in_transit: { en: 'In transit', fr: 'En transit' },
  arrived: { en: 'Arrival confirmed', fr: 'Arrivée confirmée' },
  delivered: { en: 'Delivered', fr: 'Livré' },
});
export type ShipmentStatus = keyof typeof ShipmentStatus.labels;

export const DocumentType = vocab({
  purchase_contract: { en: 'Purchase contract', fr: "Contrat d'achat" },
  sales_contract: { en: 'Sales contract', fr: 'Contrat de vente' },
  contract_amendment: { en: 'Contract amendment', fr: 'Avenant au contrat' },
  booking_request: { en: 'Booking request', fr: 'Demande de réservation' },
  booking_confirmation: { en: 'Booking confirmation', fr: 'Confirmation de réservation' },
  proforma_invoice: { en: 'Proforma invoice', fr: 'Facture proforma' },
  commercial_invoice: { en: 'Commercial invoice', fr: 'Facture commerciale' },
  packing_list: { en: 'Packing list', fr: 'Liste de colisage' },
  bill_of_lading: { en: 'Bill of lading', fr: 'Connaissement' },
  certificate_of_origin: { en: 'Certificate of origin', fr: "Certificat d'origine" },
  phytosanitary_certificate: { en: 'Phytosanitary certificate', fr: 'Certificat phytosanitaire' },
  fumigation_certificate: { en: 'Fumigation certificate', fr: 'Certificat de fumigation' },
  weight_certificate: { en: 'Weight certificate', fr: 'Certificat de poids' },
  quality_certificate: { en: 'Quality certificate', fr: 'Certificat de qualité' },
  inspection_certificate: { en: 'Inspection certificate', fr: "Certificat d'inspection" },
  certificate_of_analysis: { en: 'Certificate of analysis', fr: "Certificat d'analyse" },
  insurance_certificate: { en: 'Insurance certificate', fr: "Certificat d'assurance" },
  export_declaration: { en: 'Export declaration', fr: "Déclaration d'exportation" },
  safety_data_sheet: { en: 'Safety data sheet', fr: 'Fiche de données de sécurité' },
  payment_proof: { en: 'Payment confirmation', fr: 'Confirmation de paiement' },
  bank_document: { en: 'Banking document', fr: 'Document bancaire' },
  correspondence: { en: 'Correspondence', fr: 'Correspondance' },
  other: { en: 'Other document', fr: 'Autre document' },
  unknown: { en: 'Unidentified document', fr: 'Document non identifié' },
});
export type DocumentType = keyof typeof DocumentType.labels;

/** Shipping documents that can appear on a required-documents checklist. */
export const SHIPPING_DOCUMENT_TYPES: DocumentType[] = [
  'commercial_invoice',
  'packing_list',
  'bill_of_lading',
  'certificate_of_origin',
  'phytosanitary_certificate',
  'fumigation_certificate',
  'weight_certificate',
  'quality_certificate',
  'inspection_certificate',
  'certificate_of_analysis',
  'insurance_certificate',
  'export_declaration',
  'safety_data_sheet',
  'other',
];

export const DocumentStage = vocab({
  draft: { en: 'Draft', fr: 'Provisoire' },
  final: { en: 'Final', fr: 'Définitif' },
  signed: { en: 'Signed', fr: 'Signé' },
  copy: { en: 'Copy', fr: 'Copie' },
  unknown: { en: 'Not stated', fr: 'Non précisé' },
});
export type DocumentStage = keyof typeof DocumentStage.labels;

export const DocumentStatus = vocab({
  expected: { en: 'Expected', fr: 'Attendu' },
  received: { en: 'Received', fr: 'Reçu' },
  sent_to_customer: { en: 'Sent to customer', fr: 'Envoyé au client' },
  corrections_requested: { en: 'Corrections requested', fr: 'Corrections demandées' },
  approved: { en: 'Approved by customer', fr: 'Approuvé par le client' },
  sent_to_bank: { en: 'Sent to bank', fr: 'Envoyé à la banque' },
  received_by_bank: { en: 'Received by bank', fr: 'Reçu par la banque' },
  released: { en: 'Originals released', fr: 'Originaux libérés' },
  superseded: { en: 'Superseded by newer version', fr: 'Remplacé par une version plus récente' },
  unrelated: { en: 'Marked unrelated', fr: 'Marqué non pertinent' },
  rejected: { en: 'Rejected', fr: 'Rejeté' },
});
export type DocumentStatus = keyof typeof DocumentStatus.labels;

export const ExtractionStatus = vocab({
  not_started: { en: 'Not started', fr: 'Non commencée' },
  pending: { en: 'Pending', fr: 'En attente' },
  extracted: { en: 'Extracted', fr: 'Extraite' },
  failed: { en: 'Failed', fr: 'Échec' },
  skipped: { en: 'Skipped', fr: 'Ignorée' },
});
export type ExtractionStatus = keyof typeof ExtractionStatus.labels;

export const ReviewStatus = vocab({
  not_required: { en: 'Not required', fr: 'Non requise' },
  pending: { en: 'Awaiting review', fr: 'À vérifier' },
  approved: { en: 'Approved', fr: 'Approuvée' },
  partially_approved: { en: 'Partly approved', fr: 'Partiellement approuvée' },
  rejected: { en: 'Rejected', fr: 'Rejetée' },
  unrelated: { en: 'Unrelated', fr: 'Non pertinent' },
});
export type ReviewStatus = keyof typeof ReviewStatus.labels;

export const RequirementStatus = vocab({
  required: { en: 'Required', fr: 'Requis' },
  waived: { en: 'Waived', fr: 'Dispensé' },
});
export type RequirementStatus = keyof typeof RequirementStatus.labels;

export const RequirementSource = vocab({
  commodity_default: { en: 'Commodity default', fr: 'Défaut de la marchandise' },
  contract: { en: 'Contract', fr: 'Contrat' },
  destination: { en: 'Destination', fr: 'Destination' },
  manual: { en: 'Added manually', fr: 'Ajouté manuellement' },
});
export type RequirementSource = keyof typeof RequirementSource.labels;

export const PaymentDirection = vocab({
  incoming: { en: 'Incoming (from customer)', fr: 'Entrant (du client)' },
  outgoing: { en: 'Outgoing (to supplier or provider)', fr: 'Sortant (vers fournisseur ou prestataire)' },
});
export type PaymentDirection = keyof typeof PaymentDirection.labels;

export const PaymentType = vocab({
  advance: { en: 'Advance payment', fr: 'Avance' },
  balance: { en: 'Balance', fr: 'Solde' },
  partial: { en: 'Partial payment', fr: 'Paiement partiel' },
  full: { en: 'Full payment', fr: 'Paiement intégral' },
  commission: { en: 'Commission', fr: 'Commission' },
  service: { en: 'Service provider invoice', fr: 'Facture de prestataire' },
});
export type PaymentType = keyof typeof PaymentType.labels;

export const PaymentMethod = vocab({
  bank_transfer: { en: 'Bank transfer (T/T)', fr: 'Virement (T/T)' },
  cad: { en: 'Cash against documents (CAD)', fr: 'Paiement contre documents (CAD)' },
  documentary_collection: { en: 'Documentary collection', fr: 'Remise documentaire' },
  letter_of_credit: { en: 'Letter of credit', fr: 'Lettre de crédit' },
  other: { en: 'Other', fr: 'Autre' },
});
export type PaymentMethod = keyof typeof PaymentMethod.labels;

export const PaymentStatus = vocab({
  expected: { en: 'Expected', fr: 'Prévu' },
  partially_paid: { en: 'Partly paid', fr: 'Partiellement payé' },
  paid: { en: 'Paid', fr: 'Payé' },
  cancelled: { en: 'Cancelled', fr: 'Annulé' },
});
export type PaymentStatus = keyof typeof PaymentStatus.labels;

export const CompanyRole = vocab({
  supplier: { en: 'Supplier', fr: 'Fournisseur' },
  customer: { en: 'Customer', fr: 'Client' },
  freight_forwarder: { en: 'Freight forwarder', fr: 'Transitaire' },
  shipping_line: { en: 'Shipping company', fr: 'Compagnie maritime' },
  bank: { en: 'Bank', fr: 'Banque' },
  broker: { en: 'Broker', fr: 'Courtier' },
  inspection_company: { en: 'Inspection company', fr: "Société d'inspection" },
  service_provider: { en: 'Other service provider', fr: 'Autre prestataire' },
  internal: { en: 'Internal (our company)', fr: 'Interne (notre société)' },
});
export type CompanyRole = keyof typeof CompanyRole.labels;

export const TaskStatus = vocab({
  open: { en: 'Open', fr: 'Ouverte' },
  snoozed: { en: 'Snoozed', fr: 'Reportée' },
  done: { en: 'Done', fr: 'Terminée' },
  cancelled: { en: 'Cancelled', fr: 'Annulée' },
});
export type TaskStatus = keyof typeof TaskStatus.labels;

export const TaskSource = vocab({
  rule: { en: 'Automatic rule', fr: 'Règle automatique' },
  user: { en: 'Created by you', fr: 'Créée par vous' },
  extraction: { en: 'From a document', fr: "Issue d'un document" },
  email: { en: 'From an email', fr: "Issue d'un e-mail" },
});
export type TaskSource = keyof typeof TaskSource.labels;

export const TaskType = vocab({
  follow_up_supplier: { en: 'Follow up with supplier', fr: 'Relancer le fournisseur' },
  follow_up_customer: { en: 'Follow up with customer', fr: 'Relancer le client' },
  follow_up_forwarder: { en: 'Follow up with forwarder', fr: 'Relancer le transitaire' },
  follow_up_bank: { en: 'Follow up with bank', fr: 'Relancer la banque' },
  internal: { en: 'Internal action', fr: 'Action interne' },
  send_document: { en: 'Send a document', fr: 'Envoyer un document' },
  review: { en: 'Review', fr: 'Vérification' },
  payment: { en: 'Payment follow-up', fr: 'Suivi de paiement' },
  other: { en: 'Other', fr: 'Autre' },
});
export type TaskType = keyof typeof TaskType.labels;

export const CommunicationChannel = vocab({
  email: { en: 'Email', fr: 'E-mail' },
  whatsapp: { en: 'WhatsApp', fr: 'WhatsApp' },
  call: { en: 'Phone call', fr: 'Appel' },
  meeting: { en: 'Meeting', fr: 'Réunion' },
  note: { en: 'Note', fr: 'Note' },
});
export type CommunicationChannel = keyof typeof CommunicationChannel.labels;

/** A price quote is for buying (a supplier's offer) or selling (a customer's bid or our offer to a customer). */
export const QuoteSide = vocab({
  buy: { en: 'Purchase price', fr: "Prix d'achat" },
  sell: { en: 'Selling price', fr: 'Prix de vente' },
  freight: { en: 'Freight rate', fr: 'Taux de fret' },
});
export type QuoteSide = keyof typeof QuoteSide.labels;

export const QuoteDirection = vocab({
  received: { en: 'Received', fr: 'Reçue' },
  sent: { en: 'Sent by us', fr: 'Envoyée par nous' },
});
export type QuoteDirection = keyof typeof QuoteDirection.labels;

export const LotStatus = vocab({
  in_warehouse: { en: 'In warehouse', fr: 'En entrepôt' },
  allocated: { en: 'Allocated to a shipment', fr: 'Affecté à une expédition' },
  stuffed: { en: 'Stuffed in containers', fr: 'Empoté' },
  shipped: { en: 'Shipped', fr: 'Expédié' },
  sold_locally: { en: 'Sold locally', fr: 'Vendu localement' },
  written_off: { en: 'Written off', fr: 'Sorti du stock' },
});
export type LotStatus = keyof typeof LotStatus.labels;

export const FacilityType = vocab({
  pre_export: { en: 'Pre-export finance', fr: 'Préfinancement export' },
  trade_line: { en: 'Trade finance line', fr: 'Ligne de financement du négoce' },
  overdraft: { en: 'Overdraft', fr: 'Découvert' },
  lc_line: { en: 'Letter of credit line', fr: 'Ligne de crédits documentaires' },
  other: { en: 'Other', fr: 'Autre' },
});
export type FacilityType = keyof typeof FacilityType.labels;

export const DrawingStatus = vocab({
  planned: { en: 'Planned', fr: 'Prévu' },
  drawn: { en: 'Drawn', fr: 'Tiré' },
  repaid: { en: 'Repaid', fr: 'Remboursé' },
  cancelled: { en: 'Cancelled', fr: 'Annulé' },
});
export type DrawingStatus = keyof typeof DrawingStatus.labels;

export const ExpenseCategory = vocab({
  travel: { en: 'Flights and trains', fr: 'Avion et train' },
  lodging: { en: 'Hotel', fr: 'Hôtel' },
  meals: { en: 'Meals', fr: 'Repas' },
  local_transport: { en: 'Taxi and car hire', fr: 'Taxi et location de voiture' },
  fuel: { en: 'Fuel', fr: 'Carburant' },
  telecom: { en: 'Phone and internet', fr: 'Téléphone et internet' },
  samples: { en: 'Samples and lab tests', fr: 'Échantillons et analyses' },
  fees: { en: 'Visas and admin fees', fr: 'Visas et frais administratifs' },
  entertainment: { en: 'Client entertainment', fr: 'Invitations clients' },
  office: { en: 'Office supplies', fr: 'Fournitures' },
  other: { en: 'Other', fr: 'Autre' },
});
export type ExpenseCategory = keyof typeof ExpenseCategory.labels;

export const ExpensePaidWith = vocab({
  personal_card: { en: 'Personal card', fr: 'Carte personnelle' },
  cash: { en: 'Cash', fr: 'Espèces' },
  mobile_money: { en: 'Mobile money', fr: 'Mobile money' },
  bank_transfer: { en: 'Bank transfer', fr: 'Virement' },
  company_card: { en: 'Company card (not to claim)', fr: "Carte de l'entreprise (à ne pas réclamer)" },
});
export type ExpensePaidWith = keyof typeof ExpensePaidWith.labels;

export const ExpenseStatus = vocab({
  to_claim: { en: 'To claim', fr: 'À réclamer' },
  claimed: { en: 'Claimed', fr: 'Demandée' },
  reimbursed: { en: 'Reimbursed', fr: 'Remboursée' },
  partly_reimbursed: { en: 'Partly reimbursed', fr: 'Remboursée en partie' },
  rejected: { en: 'Refused', fr: 'Refusée' },
  not_claimable: { en: 'Not to claim', fr: 'À ne pas réclamer' },
});
export type ExpenseStatus = keyof typeof ExpenseStatus.labels;

export const ClaimStatus = vocab({
  draft: { en: 'Being prepared', fr: 'En préparation' },
  sent: { en: 'Sent, awaiting reimbursement', fr: 'Envoyée, en attente du remboursement' },
  reimbursed: { en: 'Reimbursed', fr: 'Remboursée' },
  partly_reimbursed: { en: 'Partly reimbursed', fr: 'Remboursée en partie' },
  rejected: { en: 'Refused', fr: 'Refusée' },
});
export type ClaimStatus = keyof typeof ClaimStatus.labels;

/** Stored status. "Expired" is not stored: it is derived from valid_until (see engine/quotes.ts). */
export const QuoteStatus = vocab({
  open: { en: 'Open', fr: 'En cours' },
  accepted: { en: 'Accepted', fr: 'Acceptée' },
  declined: { en: 'Declined', fr: 'Refusée' },
  withdrawn: { en: 'Withdrawn', fr: 'Retirée' },
});
export type QuoteStatus = keyof typeof QuoteStatus.labels;

export const CostCategory = vocab({
  freight: { en: 'Ocean freight', fr: 'Fret maritime' },
  inland_transport: { en: 'Inland transport', fr: 'Transport intérieur' },
  handling: { en: 'Handling', fr: 'Manutention' },
  inspection: { en: 'Inspection', fr: 'Inspection' },
  bank_charges: { en: 'Bank charges', fr: 'Frais bancaires' },
  financing: { en: 'Financing', fr: 'Financement' },
  commission: { en: 'Commission', fr: 'Commission' },
  export_duties: { en: 'Export duties and taxes', fr: "Droits et taxes à l'export" },
  insurance: { en: 'Insurance', fr: 'Assurance' },
  quantity_adjustment: { en: 'Quantity loss or adjustment', fr: 'Perte ou ajustement de quantité' },
  other: { en: 'Other', fr: 'Autre' },
});
export type CostCategory = keyof typeof CostCategory.labels;

export const FigureStatus = vocab({
  estimated: { en: 'Estimated', fr: 'Estimé' },
  confirmed: { en: 'Confirmed', fr: 'Confirmé' },
});
export type FigureStatus = keyof typeof FigureStatus.labels;

export const TrackingEventType = vocab({
  eta_update: { en: 'ETA update', fr: "Mise à jour de l'ETA" },
  etd_update: { en: 'ETD update', fr: "Mise à jour de l'ETD" },
  departure: { en: 'Departure', fr: 'Départ' },
  transhipment: { en: 'Transhipment', fr: 'Transbordement' },
  arrival: { en: 'Arrival', fr: 'Arrivée' },
  position_report: { en: 'Position report', fr: 'Position signalée' },
  discharge: { en: 'Discharged', fr: 'Déchargé' },
  note: { en: 'Note', fr: 'Note' },
});
export type TrackingEventType = keyof typeof TrackingEventType.labels;

export const Actor = vocab({
  user: { en: 'You', fr: 'Vous' },
  system: { en: 'TradeDesk', fr: 'TradeDesk' },
  ai_extraction: { en: 'AI extraction (reviewed)', fr: 'Extraction IA (vérifiée)' },
  import: { en: 'Import', fr: 'Import' },
  sheet_edit: { en: 'Spreadsheet edit', fr: 'Modification du tableur' },
});
export type Actor = keyof typeof Actor.labels;

/** Incoterms 2020. */
export const INCOTERMS = ['EXW', 'FCA', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP', 'FAS', 'FOB', 'CFR', 'CIF'] as const;
export type Incoterm = (typeof INCOTERMS)[number];

/** Currencies offered by default; others can be typed in. ISO 4217 codes. */
export const COMMON_CURRENCIES = ['USD', 'EUR', 'XOF', 'GBP', 'CNY', 'INR', 'VND', 'AED', 'CHF'] as const;

export function label<K extends string>(v: { labels: Vocabulary<K> }, key: K | null | undefined, lang: 'en' | 'fr'): string {
  if (!key) return '';
  return v.labels[key]?.[lang] ?? String(key);
}
