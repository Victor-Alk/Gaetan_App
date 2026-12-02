/**
 * Plain-language labels (English / French) for the pipeline screens.
 */
import type { Label } from '@/lib/domain/enums';
import type { FieldTarget } from '@/lib/domain/schemas';
import type { JobStatus } from '@/lib/ops';
import type { Tone } from '@/components/ui/ui';

const L = (en: string, fr: string): Label => ({ en, fr });

export const TARGET_LABELS: Record<FieldTarget, Label> = {
  deal: L('Deal', 'Affaire'),
  contract: L('Contract', 'Contrat'),
  booking: L('Booking', 'Réservation'),
  shipment: L('Shipment', 'Expédition'),
  container: L('Container', 'Conteneur'),
  document: L('Document', 'Document'),
  payment: L('Payment', 'Paiement'),
  tracking: L('Tracking', 'Suivi'),
  company: L('Company', 'Société'),
};

export const FIELD_LABELS: Record<string, Label> = {
  // deal
  deal_reference: L('Deal reference', 'Référence de l’affaire'),
  deal_type: L('Deal type', 'Type d’affaire'),
  commercial_status: L('Commercial status', 'Statut commercial'),
  commodity_id: L('Commodity', 'Marchandise'),
  product_description: L('Product description', 'Description du produit'),
  supplier_id: L('Supplier', 'Fournisseur'),
  customer_id: L('Customer', 'Client'),
  currency: L('Currency', 'Devise'),
  quantity_unit: L('Unit', 'Unité'),
  payment_terms: L('Payment terms', 'Conditions de paiement'),
  quantity_tolerance_pct: L('Tolerance (%)', 'Tolérance (%)'),
  contracted_purchase_quantity: L('Purchase quantity', 'Quantité achetée'),
  contracted_sales_quantity: L('Sales quantity', 'Quantité vendue'),
  purchase_price_per_unit: L('Purchase price per unit', 'Prix d’achat unitaire'),
  selling_price_per_unit: L('Selling price per unit', 'Prix de vente unitaire'),
  purchase_incoterm: L('Purchase Incoterm', 'Incoterm d’achat'),
  purchase_named_place: L('Purchase named place', 'Lieu (achat)'),
  sales_incoterm: L('Sales Incoterm', 'Incoterm de vente'),
  sales_named_place: L('Sales named place', 'Lieu (vente)'),
  country_of_origin: L('Country of origin', 'Pays d’origine'),
  country_of_destination: L('Country of destination', 'Pays de destination'),
  // contract
  contract_reference: L('Contract reference', 'Référence du contrat'),
  contract_direction: L('Purchase or sale', 'Achat ou vente'),
  contract_type: L('Contract type', 'Type de contrat'),
  contract_date: L('Contract date', 'Date du contrat'),
  commodity: L('Commodity', 'Marchandise'),
  quality_specifications: L('Quality specifications', 'Spécifications qualité'),
  quantity: L('Quantity', 'Quantité'),
  unit_price: L('Unit price', 'Prix unitaire'),
  total_value: L('Total value', 'Valeur totale'),
  incoterm: L('Incoterm', 'Incoterm'),
  incoterm_named_place: L('Incoterm place', 'Lieu Incoterm'),
  shipment_period_start: L('Shipment from', 'Embarquement du'),
  shipment_period_end: L('Shipment until', 'Embarquement au'),
  required_documents: L('Required documents', 'Documents requis'),
  counterparty_signature_status: L('Counterparty signature', 'Signature de la contrepartie'),
  internal_signature_status: L('Our signature', 'Notre signature'),
  // booking & shipment
  booking_reference: L('Booking number', 'N° de réservation'),
  booking_status: L('Booking status', 'Statut de la réservation'),
  confirmation_date: L('Confirmation date', 'Date de confirmation'),
  vessel_name: L('Vessel', 'Navire'),
  voyage_number: L('Voyage', 'Voyage'),
  shipping_line: L('Shipping line', 'Compagnie maritime'),
  port_of_loading: L('Port of loading', 'Port de chargement'),
  port_of_discharge: L('Port of discharge', 'Port de déchargement'),
  estimated_departure: L('ETD (estimated departure)', 'ETD (départ prévu)'),
  estimated_arrival: L('ETA (estimated arrival)', 'ETA (arrivée prévue)'),
  actual_departure: L('Actual departure', 'Départ effectif'),
  cargo_cutoff_date: L('Cargo cut-off', 'Clôture marchandises'),
  documentation_cutoff_date: L('Documentation cut-off', 'Clôture documentaire'),
  container_type: L('Container type', 'Type de conteneur'),
  number_of_containers: L('Number of containers', 'Nombre de conteneurs'),
  freight_cost: L('Freight cost', 'Coût du fret'),
  freight_forwarder_id: L('Freight forwarder', 'Transitaire'),
  bill_of_lading_reference: L('B/L number', 'N° de connaissement'),
  shipment_status: L('Shipment status', 'Statut de l’expédition'),
  // containers
  container_number: L('Container number', 'N° de conteneur'),
  seal_number: L('Seal', 'Scellé'),
  packages: L('Packages', 'Colis'),
  package_type: L('Package type', 'Type de colis'),
  net_weight_kg: L('Net weight (kg)', 'Poids net (kg)'),
  gross_weight_kg: L('Gross weight (kg)', 'Poids brut (kg)'),
  // documents
  document_reference: L('Document reference', 'Référence du document'),
  document_date: L('Document date', 'Date du document'),
  document_status: L('Document status', 'Statut du document'),
  customer_approval_date: L('Customer approval date', 'Date d’approbation du client'),
  corrections_requested_date: L('Corrections requested on', 'Corrections demandées le'),
  correction_details: L('Requested corrections', 'Corrections demandées'),
  sent_to_bank_date: L('Sent to bank on', 'Envoyé à la banque le'),
  bank_receipt_date: L('Received by bank on', 'Reçu par la banque le'),
  original_document_released_date: L('Originals released on', 'Originaux libérés le'),
  consignee: L('Consignee', 'Destinataire'),
  notify_party: L('Notify party', 'Partie à notifier'),
  shipper: L('Shipper', 'Chargeur'),
  container_numbers: L('Containers', 'Conteneurs'),
  total_amount: L('Total amount', 'Montant total'),
  balance_due: L('Balance due', 'Solde dû'),
  email_from: L('From', 'De'),
  email_to: L('To', 'À'),
  email_subject: L('Subject', 'Objet'),
  email_direction: L('Direction', 'Sens'),
  // payments
  amount_paid: L('Amount paid', 'Montant payé'),
  payment_date: L('Payment date', 'Date de paiement'),
  payment_status: L('Payment status', 'Statut du paiement'),
  bank_reference: L('Bank reference', 'Référence bancaire'),
  payment_direction: L('Received or paid', 'Reçu ou payé'),
  counterparty_id: L('Counterparty', 'Contrepartie'),
  payment_reference: L('Payment reference', 'Référence du paiement'),
};

export function fieldLabel(name: string): Label {
  return FIELD_LABELS[name] ?? L(name.replace(/_/g, ' '), name.replace(/_/g, ' '));
}

export const EVENT_LABELS: Record<string, Label> = {
  approval: L('Customer approval', 'Approbation du client'),
  corrections_requested: L('Corrections requested', 'Corrections demandées'),
  booking_confirmed: L('Booking confirmed', 'Réservation confirmée'),
  contract_signed: L('Contract signed', 'Contrat signé'),
  contract_received: L('Contract received', 'Contrat reçu'),
  documents_sent_to_bank: L('Documents sent to the bank', 'Documents envoyés à la banque'),
  documents_received_by_bank: L('Documents received by the bank', 'Documents reçus par la banque'),
  documents_released: L('Originals released', 'Originaux libérés'),
  payment_received: L('Payment received', 'Paiement reçu'),
  payment_made: L('Payment made', 'Paiement effectué'),
  vessel_departed: L('Vessel departed', 'Navire parti'),
  draft_documents_received: L('Draft document received', 'Document provisoire reçu'),
  final_documents_received: L('Final document received', 'Document définitif reçu'),
};

export const MATCH: Record<string, { label: Label; tone: Tone; hint: Label }> = {
  strong: { label: L('Sure match', 'Rattachement sûr'), tone: 'ok', hint: L('A reference identifies the deal.', 'Une référence identifie l’affaire.') },
  probable: { label: L('Probable match', 'Rattachement probable'), tone: 'info', hint: L('Chosen from company and quantity clues: confirm it.', 'Choisie d’après la société et la quantité : à confirmer.') },
  multiple: { label: L('Several possible deals', 'Plusieurs affaires possibles'), tone: 'wait', hint: L('Choose the deal yourself.', 'Choisissez vous-même l’affaire.') },
  none: { label: L('No deal found', 'Aucune affaire trouvée'), tone: 'na', hint: L('Choose a deal or create one.', 'Choisissez une affaire ou créez-en une.') },
};

export const STEP_ORDER = ['validate', 'fingerprint', 'duplicate_check', 'save_original', 'extract_text', 'ai_extraction', 'analyse', 'write_review'] as const;

export const STEP_LABELS: Record<string, Label> = {
  validate: L('File checked', 'Fichier vérifié'),
  fingerprint: L('Fingerprint', 'Empreinte'),
  duplicate_check: L('Duplicate check', 'Contrôle des doublons'),
  save_original: L('Original saved', 'Original enregistré'),
  extract_text: L('Text read', 'Texte lu'),
  ai_extraction: L('AI reading', 'Lecture IA'),
  analyse: L('Classified and matched', 'Classé et rattaché'),
  write_review: L('Recorded', 'Enregistré'),
};

export const JOB_STATUS: Record<JobStatus, { label: Label; tone: Tone }> = {
  pending: { label: L('On hold', 'En attente'), tone: 'wait' },
  processing: { label: L('Processing', 'En cours'), tone: 'info' },
  extracted: { label: L('Read', 'Lu'), tone: 'info' },
  awaiting_review: { label: L('Waiting for your review', 'À vérifier'), tone: 'wait' },
  synchronising: { label: L('Saving', 'Enregistrement'), tone: 'info' },
  completed: { label: L('Done', 'Terminé'), tone: 'ok' },
  failed: { label: L('Failed', 'Échec'), tone: 'alert' },
  retry_scheduled: { label: L('Will retry', 'Nouvel essai prévu'), tone: 'wait' },
};

/** Fields whose value is a code or a status: shown with labels and not edited as free text. */
export function isEditableField(name: string): boolean {
  if (name.endsWith('_id') || name.endsWith('_status')) return false;
  return !['deal_type', 'commercial_status', 'contract_direction', 'contract_type', 'payment_direction', 'deal_reference', 'email_from', 'email_to', 'email_subject', 'email_direction'].includes(name);
}

export function isDateField(name: string): boolean {
  return /(_date|_start|_end|^estimated_|^actual_)/.test(name) && !name.includes('status');
}
