'use client';
/**
 * Add / edit forms for the records of a deal. Every save goes through src/lib/actions/deals.ts.
 */
import { saveBooking, saveCommunication, saveContainer, saveContract, saveCost, savePayment, saveShipment, type WriteOpts } from '@/lib/actions/deals';
import { createTask } from '@/lib/actions/tasks';
import {
  BookingStatus,
  CommunicationChannel,
  ContractStatus,
  ContractType,
  CostCategory,
  FigureStatus,
  OriginatingParty,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  Priority,
  ShipmentStatus,
  SignatureStatus,
  TaskType,
  type ContractDirection as Direction,
  type PaymentDirection as PayDirection,
} from '@/lib/domain/enums';
import type { Booking, Communication, Container, Contract, Cost, Deal, Payment, Shipment } from '@/lib/domain/schemas';
import { isValidContainerNumber, normaliseContainerNumber } from '@/lib/engine/identifiers';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { Badge } from '../ui/ui';
import { RecordFormModal, vocabOptions, type FieldDef } from './RecordForm';

const SRC = 'deal-workspace';
const opts = (expectedVersion: number | undefined): WriteOpts => ({ source: SRC, expectedVersion });

// ---------------------------------------------------------------- contracts

export function ContractForm({ deal, record, initial, onClose }: { deal: Deal; record: Contract | null; initial?: Partial<Contract>; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const direction: Direction = (record?.contract_direction ?? initial?.contract_direction ?? 'sale') as Direction;
  const purchase = direction === 'purchase';
  const fields: FieldDef[] = [
    { key: 'contract_reference', en: 'Contract reference', fr: 'Référence du contrat', kind: 'text', mono: true },
    { key: 'contract_type', en: 'Type', fr: 'Type', kind: 'select', options: vocabOptions(ContractType), required: true },
    { key: 'contract_status', en: 'Status', fr: 'Statut', kind: 'select', options: vocabOptions(ContractStatus), required: true },
    { key: 'originating_party', en: 'Prepared by', fr: 'Préparé par', kind: 'select', options: vocabOptions(OriginatingParty) },
    { key: 'contract_date', en: 'Contract date', fr: 'Date du contrat', kind: 'date' },
    purchase ? { key: 'supplier_id', en: 'Supplier', fr: 'Fournisseur', kind: 'company', roles: ['supplier'] } : { key: 'customer_id', en: 'Customer', fr: 'Client', kind: 'company', roles: ['customer'] },
    { key: 'commodity', en: 'Commodity (as written)', fr: 'Marchandise (telle que rédigée)', kind: 'text' },
    { key: 'quality_specifications', en: 'Quality and specifications', fr: 'Qualité et spécifications', kind: 'textarea', rows: 2 },
    { key: 'quantity', en: 'Quantity', fr: 'Quantité', kind: 'number' },
    { key: 'quantity_unit', en: 'Unit', fr: 'Unité', kind: 'text' },
    { key: 'quantity_tolerance_pct', en: 'Quantity tolerance', fr: 'Tolérance de quantité', kind: 'number', suffix: '%' },
    { key: 'unit_price', en: 'Unit price', fr: 'Prix unitaire', kind: 'number' },
    { key: 'currency', en: 'Currency', fr: 'Devise', kind: 'currency' },
    { key: 'total_value', en: 'Total value', fr: 'Valeur totale', kind: 'number', hint: { en: 'Follows quantity × price unless you type another amount.', fr: 'Suit quantité × prix sauf si vous saisissez un autre montant.' } },
    { key: 'incoterm', en: 'Incoterm', fr: 'Incoterm', kind: 'incoterm' },
    { key: 'incoterm_named_place', en: 'Named place', fr: 'Lieu convenu', kind: 'text' },
    { key: 'shipment_period_start', en: 'Shipment period from', fr: 'Période d’expédition du', kind: 'date' },
    { key: 'shipment_period_end', en: 'Shipment period to', fr: 'Période d’expédition au', kind: 'date' },
    { key: 'payment_terms', en: 'Payment terms', fr: 'Conditions de paiement', kind: 'text', wide: true },
    { key: 'signature_required', en: 'A signature is required', fr: 'Une signature est requise', kind: 'checkbox' },
    { key: 'internal_signature_status', en: 'Our signature', fr: 'Notre signature', kind: 'select', options: vocabOptions(SignatureStatus), required: true },
    { key: 'counterparty_signature_status', en: 'Counterparty signature', fr: 'Signature de la contrepartie', kind: 'select', options: vocabOptions(SignatureStatus), required: true },
    { key: 'sent_date', en: 'Sent on', fr: 'Envoyé le', kind: 'date' },
    { key: 'signed_date', en: 'Signed on', fr: 'Signé le', kind: 'date' },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea' },
  ];
  const defaults: Partial<Contract> = {
    contract_direction: direction,
    contract_type: 'contract',
    contract_status: 'being_prepared',
    originating_party: purchase ? 'counterparty' : 'us',
    supplier_id: purchase ? deal.supplier_id : null,
    customer_id: purchase ? null : deal.customer_id,
    commodity: deal.product_description,
    quantity: purchase ? deal.contracted_purchase_quantity : deal.contracted_sales_quantity,
    quantity_unit: deal.quantity_unit,
    quantity_tolerance_pct: deal.quantity_tolerance_pct,
    unit_price: purchase ? deal.purchase_price_per_unit : deal.selling_price_per_unit,
    currency: deal.currency,
    incoterm: purchase ? deal.purchase_incoterm : deal.sales_incoterm,
    incoterm_named_place: purchase ? deal.purchase_named_place : deal.sales_named_place,
    payment_terms: deal.payment_terms,
    signature_required: true,
    internal_signature_status: 'pending',
    counterparty_signature_status: 'pending',
    ...initial,
  };
  return (
    <RecordFormModal
      table="contracts"
      record={record}
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t(`Edit contract ${record.contract_reference ?? ''}`, `Modifier le contrat ${record.contract_reference ?? ''}`) : purchase ? t('Add a purchase contract', "Ajouter un contrat d'achat") : t('Add a sales contract', 'Ajouter un contrat de vente')}
      onSubmit={(v, ver) => {
        saveContract(store, { ...(record ? {} : { ...defaults, deal_id: deal.deal_id }), ...(v as Partial<Contract>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------- bookings

export function BookingForm({ deal, record, initial, onClose, onSave }: { deal: Deal; record: Booking | null; initial?: Partial<Booking>; onClose: () => void; onSave?: (values: Partial<Booking>, expectedVersion: number | undefined) => void }) {
  const { store, index } = useWorkspace();
  const { t } = useT();
  const shipments = (index.shipmentsByDeal.get(deal.deal_id) ?? []).filter((s) => !s.archived);
  const fields: FieldDef[] = [
    { key: 'booking_reference', en: 'Booking reference', fr: 'Référence de réservation', kind: 'text', mono: true },
    { key: 'booking_status', en: 'Status', fr: 'Statut', kind: 'select', options: vocabOptions(BookingStatus), required: true },
    { key: 'freight_forwarder_id', en: 'Freight forwarder', fr: 'Transitaire', kind: 'company', roles: ['freight_forwarder'] },
    { key: 'shipping_line', en: 'Shipping line', fr: 'Compagnie maritime', kind: 'text' },
    { key: 'shipment_id', en: 'Lot', fr: 'Lot', kind: 'select', options: shipments.map((s) => ({ value: s.shipment_id, label: { en: s.shipment_reference ?? s.shipment_id, fr: s.shipment_reference ?? s.shipment_id } })) },
    { key: 'request_date', en: 'Requested on', fr: 'Demandée le', kind: 'date' },
    { key: 'confirmation_date', en: 'Confirmed on', fr: 'Confirmée le', kind: 'date' },
    { key: 'vessel_name', en: 'Vessel', fr: 'Navire', kind: 'text' },
    { key: 'voyage_number', en: 'Voyage', fr: 'Voyage', kind: 'text', mono: true },
    { key: 'port_of_loading', en: 'Port of loading', fr: 'Port de chargement', kind: 'port' },
    { key: 'port_of_discharge', en: 'Port of discharge', fr: 'Port de déchargement', kind: 'port' },
    { key: 'estimated_departure', en: 'ETD', fr: 'ETD (départ estimé)', kind: 'date' },
    { key: 'estimated_arrival', en: 'ETA', fr: 'ETA (arrivée estimée)', kind: 'date' },
    { key: 'cargo_cutoff_date', en: 'Cargo cut-off', fr: 'Clôture marchandise', kind: 'date' },
    { key: 'documentation_cutoff_date', en: 'Documentation cut-off', fr: 'Clôture documentaire', kind: 'date' },
    { key: 'container_type', en: 'Container type', fr: 'Type de conteneur', kind: 'text', placeholder: "40' HC" },
    { key: 'number_of_containers', en: 'Number of containers', fr: 'Nombre de conteneurs', kind: 'number' },
    { key: 'freight_cost', en: 'Freight cost', fr: 'Coût du fret', kind: 'number' },
    { key: 'currency', en: 'Currency', fr: 'Devise', kind: 'currency' },
    { key: 'last_follow_up_date', en: 'Last follow-up', fr: 'Dernière relance', kind: 'date' },
    { key: 'next_follow_up_date', en: 'Next follow-up', fr: 'Prochaine relance', kind: 'date' },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea' },
  ];
  const defaults: Partial<Booking> = {
    deal_id: deal.deal_id,
    booking_status: 'requested',
    booking_required: true,
    port_of_loading: deal.port_of_loading,
    port_of_discharge: deal.port_of_discharge,
    shipment_id: shipments.length === 1 ? shipments[0].shipment_id : null,
    currency: deal.currency,
    ...initial,
  };
  return (
    <RecordFormModal
      table="bookings"
      record={record}
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t(`Edit booking ${record.booking_reference ?? ''}`, `Modifier la réservation ${record.booking_reference ?? ''}`) : initial?.replaces_booking_id ? t('Replacement booking', 'Réservation de remplacement') : t('Add a booking', 'Ajouter une réservation')}
      onSubmit={(v, ver) => {
        if (onSave) onSave(v as Partial<Booking>, ver);
        else saveBooking(store, { ...(record ? {} : defaults), ...(v as Partial<Booking>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------- shipments and containers

export function ShipmentForm({ deal, record, onClose }: { deal: Deal; record: Shipment | null; onClose: () => void }) {
  const { store, index } = useWorkspace();
  const { t } = useT();
  const bookings = (index.bookingsByDeal.get(deal.deal_id) ?? []).filter((b) => !b.archived);
  const count = (index.shipmentsByDeal.get(deal.deal_id) ?? []).length;
  const fields: FieldDef[] = [
    { key: 'shipment_reference', en: 'Lot reference', fr: 'Référence du lot', kind: 'text', mono: true, required: true },
    { key: 'shipment_status', en: 'Status', fr: 'Statut', kind: 'select', options: vocabOptions(ShipmentStatus), required: true },
    { key: 'booking_id', en: 'Booking', fr: 'Réservation', kind: 'select', options: bookings.map((b) => ({ value: b.booking_id, label: { en: `${b.booking_reference ?? '(no reference)'} (${BookingStatus.labels[b.booking_status].en.toLowerCase()})`, fr: `${b.booking_reference ?? '(sans référence)'} (${BookingStatus.labels[b.booking_status].fr.toLowerCase()})` } })) },
    { key: 'commodity', en: 'Goods', fr: 'Marchandise', kind: 'text' },
    { key: 'expected_quantity', en: 'Expected quantity', fr: 'Quantité prévue', kind: 'number' },
    { key: 'shipped_quantity', en: 'Shipped quantity', fr: 'Quantité expédiée', kind: 'number' },
    { key: 'quantity_unit', en: 'Unit', fr: 'Unité', kind: 'text' },
    { key: 'container_count', en: 'Number of containers', fr: 'Nombre de conteneurs', kind: 'number' },
    { key: 'expected_loading_date', en: 'Expected loading', fr: 'Chargement prévu', kind: 'date' },
    { key: 'actual_loading_date', en: 'Loaded on', fr: 'Chargé le', kind: 'date' },
    { key: 'estimated_departure', en: 'ETD', fr: 'ETD (départ estimé)', kind: 'date' },
    { key: 'actual_departure', en: 'Departed on (ATD)', fr: 'Parti le (ATD)', kind: 'date' },
    { key: 'estimated_arrival', en: 'ETA', fr: 'ETA (arrivée estimée)', kind: 'date', hint: { en: 'The first ETA is kept to measure delays.', fr: 'La première ETA est conservée pour mesurer les retards.' } },
    { key: 'actual_arrival', en: 'Arrived on (ATA)', fr: 'Arrivé le (ATA)', kind: 'date' },
    { key: 'vessel_name', en: 'Vessel', fr: 'Navire', kind: 'text' },
    { key: 'voyage_number', en: 'Voyage', fr: 'Voyage', kind: 'text', mono: true },
    { key: 'vessel_imo', en: 'IMO number', fr: 'Numéro IMO', kind: 'text', mono: true },
    { key: 'shipping_line', en: 'Shipping line', fr: 'Compagnie maritime', kind: 'text' },
    { key: 'bill_of_lading_reference', en: 'B/L number', fr: 'Numéro de B/L', kind: 'text', mono: true },
    { key: 'port_of_loading', en: 'Port of loading', fr: 'Port de chargement', kind: 'port' },
    { key: 'port_of_discharge', en: 'Port of discharge', fr: 'Port de déchargement', kind: 'port' },
    { key: 'transhipment_port', en: 'Transhipment port', fr: 'Port de transbordement', kind: 'port' },
    { key: 'free_time_days', en: 'Free days at destination', fr: 'Jours de franchise à destination', kind: 'number' },
    { key: 'supplier_last_contact_date', en: 'Last supplier contact', fr: 'Dernier contact fournisseur', kind: 'date' },
    { key: 'tracking_url', en: 'Tracking link', fr: 'Lien de suivi', kind: 'text', wide: true },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea' },
  ];
  const defaults: Partial<Shipment> = {
    deal_id: deal.deal_id,
    shipment_reference: `${deal.deal_reference}-${count + 1}`,
    shipment_status: 'awaiting_supplier_preparation',
    supplier_id: deal.supplier_id,
    customer_id: deal.customer_id,
    commodity: deal.product_description,
    quantity_unit: deal.quantity_unit,
    port_of_loading: deal.port_of_loading,
    port_of_discharge: deal.port_of_discharge,
  };
  return (
    <RecordFormModal
      table="shipments"
      record={record}
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t(`Edit lot ${record.shipment_reference ?? ''}`, `Modifier le lot ${record.shipment_reference ?? ''}`) : t('Add a lot (shipment)', 'Ajouter un lot (expédition)')}
      onSubmit={(v, ver) => {
        saveShipment(store, { ...(record ? {} : defaults), ...(v as Partial<Shipment>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

export function ContainerForm({ shipment, record, onClose }: { shipment: Shipment; record: Container | null; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const fields: FieldDef[] = [
    { key: 'container_number', en: 'Container number', fr: 'Numéro de conteneur', kind: 'text', mono: true, required: true, placeholder: 'ABCU1234567' },
    { key: 'seal_number', en: 'Seal number', fr: 'Numéro de scellé', kind: 'text', mono: true },
    { key: 'container_type', en: 'Type', fr: 'Type', kind: 'text', placeholder: "40' HC" },
    { key: 'packages', en: 'Packages', fr: 'Colis', kind: 'number' },
    { key: 'package_type', en: 'Package type', fr: 'Type de colis', kind: 'text', placeholder: 'jute bags' },
    { key: 'net_weight_kg', en: 'Net weight', fr: 'Poids net', kind: 'number', suffix: 'kg' },
    { key: 'gross_weight_kg', en: 'Gross weight', fr: 'Poids brut', kind: 'number', suffix: 'kg' },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea', rows: 2 },
  ];
  return (
    <RecordFormModal
      table="containers"
      record={record}
      width="md"
      initial={{ shipment_id: shipment.shipment_id, deal_id: shipment.deal_id }}
      fields={fields}
      title={record ? t(`Edit container ${record.container_number}`, `Modifier le conteneur ${record.container_number}`) : t(`Add a container to ${shipment.shipment_reference ?? 'this lot'}`, `Ajouter un conteneur au lot ${shipment.shipment_reference ?? ''}`)}
      extra={(v) => {
        const n = typeof v.container_number === 'string' ? normaliseContainerNumber(v.container_number) : '';
        if (!n) return null;
        return isValidContainerNumber(n) ? (
          <Badge tone="ok">{t('Valid ISO 6346 check digit', 'Chiffre de contrôle ISO 6346 valide')}</Badge>
        ) : (
          <Badge tone="wait">{t('Check digit does not match ISO 6346: verify the number (it can still be saved)', 'Le chiffre de contrôle ne correspond pas à ISO 6346 : vérifiez le numéro (enregistrement possible)')}</Badge>
        );
      }}
      onSubmit={(v, ver) => {
        saveContainer(store, { ...(record ? {} : { shipment_id: shipment.shipment_id, deal_id: shipment.deal_id }), ...(v as Partial<Container>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------- payments and costs

export function PaymentForm({ deal, record, direction, onClose }: { deal: Deal; record: Payment | null; direction?: PayDirection; onClose: () => void }) {
  const { store, index } = useWorkspace();
  const { t } = useT();
  const dir = record?.payment_direction ?? direction ?? 'incoming';
  const contracts = (index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived);
  const fields: FieldDef[] = [
    { key: 'counterparty_id', en: dir === 'incoming' ? 'Paid by' : 'Paid to', fr: dir === 'incoming' ? 'Payé par' : 'Payé à', kind: 'company', roles: dir === 'incoming' ? ['customer'] : ['supplier', 'freight_forwarder', 'service_provider', 'inspection_company'] },
    { key: 'payment_type', en: 'Type', fr: 'Type', kind: 'select', options: vocabOptions(PaymentType) },
    { key: 'payment_reference', en: 'Invoice or payment reference', fr: 'Référence facture ou paiement', kind: 'text', mono: true },
    { key: 'amount_due', en: 'Amount due', fr: 'Montant dû', kind: 'number' },
    { key: 'currency', en: 'Currency', fr: 'Devise', kind: 'currency', required: true },
    { key: 'due_date', en: 'Due date', fr: 'Échéance', kind: 'date', hint: { en: 'Reminders start a few days before.', fr: 'Les rappels commencent quelques jours avant.' } },
    { key: 'payment_method', en: 'Method', fr: 'Mode', kind: 'select', options: vocabOptions(PaymentMethod) },
    { key: 'payment_status', en: 'Status', fr: 'Statut', kind: 'select', options: vocabOptions(PaymentStatus), required: true },
    { key: 'amount_paid', en: 'Amount paid so far', fr: 'Montant déjà payé', kind: 'number' },
    { key: 'payment_date', en: 'Paid on', fr: 'Payé le', kind: 'date' },
    { key: 'bank_reference', en: 'Bank reference (MT103…)', fr: 'Référence bancaire (MT103…)', kind: 'text', mono: true },
    { key: 'contract_id', en: 'Contract', fr: 'Contrat', kind: 'select', options: contracts.map((c) => ({ value: c.contract_id, label: { en: `${c.contract_reference ?? '(no reference)'} v${c.version_number}`, fr: `${c.contract_reference ?? '(sans référence)'} v${c.version_number}` } })) },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea', rows: 2 },
  ];
  const defaults: Partial<Payment> = { deal_id: deal.deal_id, payment_direction: dir, payment_status: 'expected', currency: deal.currency, counterparty_id: dir === 'incoming' ? deal.customer_id : deal.supplier_id, payment_method: deal.payment_method };
  return (
    <RecordFormModal
      table="payments"
      record={record}
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t('Edit payment', 'Modifier le paiement') : dir === 'incoming' ? t('Add an incoming payment', 'Ajouter un paiement entrant') : t('Add an outgoing payment', 'Ajouter un paiement sortant')}
      onSubmit={(v, ver) => {
        savePayment(store, { ...(record ? {} : defaults), ...(v as Partial<Payment>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

export function CostForm({ deal, record, onClose }: { deal: Deal; record: Cost | null; onClose: () => void }) {
  const { store, index } = useWorkspace();
  const { t } = useT();
  const shipments = (index.shipmentsByDeal.get(deal.deal_id) ?? []).filter((s) => !s.archived);
  const fields: FieldDef[] = [
    { key: 'category', en: 'Category', fr: 'Catégorie', kind: 'select', options: vocabOptions(CostCategory), required: true },
    { key: 'figure_status', en: 'Figure', fr: 'Montant', kind: 'select', options: vocabOptions(FigureStatus), required: true },
    { key: 'amount', en: 'Amount', fr: 'Montant', kind: 'number', hint: { en: 'Leave empty if not known yet: it is never counted as zero.', fr: "Laissez vide s'il n'est pas encore connu : il n'est jamais compté comme zéro." } },
    { key: 'currency', en: 'Currency', fr: 'Devise', kind: 'currency', required: true },
    { key: 'description', en: 'Description', fr: 'Description', kind: 'text', wide: true },
    { key: 'counterparty_id', en: 'Paid to', fr: 'Payé à', kind: 'company', roles: ['freight_forwarder', 'service_provider', 'inspection_company', 'bank', 'shipping_line', 'broker'] },
    { key: 'shipment_id', en: 'Lot', fr: 'Lot', kind: 'select', options: shipments.map((s) => ({ value: s.shipment_id, label: { en: s.shipment_reference ?? s.shipment_id, fr: s.shipment_reference ?? s.shipment_id } })) },
    { key: 'notes', en: 'Notes', fr: 'Notes', kind: 'textarea', rows: 2 },
  ];
  const defaults: Partial<Cost> = { deal_id: deal.deal_id, figure_status: 'estimated', currency: deal.currency };
  return (
    <RecordFormModal
      table="costs"
      record={record}
      width="md"
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t('Edit cost', 'Modifier le coût') : t('Add a cost', 'Ajouter un coût')}
      onSubmit={(v, ver) => {
        saveCost(store, { ...(record ? {} : defaults), ...(v as Partial<Cost>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------- communications and tasks

export function CommunicationForm({ deal, record, onClose }: { deal: Deal; record: Communication | null; onClose: () => void }) {
  const { store } = useWorkspace();
  const { t } = useT();
  const fields: FieldDef[] = [
    { key: 'channel', en: 'Channel', fr: 'Canal', kind: 'select', options: vocabOptions(CommunicationChannel), required: true },
    { key: 'communication_direction', en: 'Direction', fr: 'Sens', kind: 'select', required: true, options: [
      { value: 'incoming', label: { en: 'Received', fr: 'Reçu' } },
      { value: 'outgoing', label: { en: 'Sent / made by us', fr: 'Envoyé / fait par nous' } },
      { value: 'internal', label: { en: 'Internal note', fr: 'Note interne' } },
    ] },
    { key: 'company_id', en: 'Company', fr: 'Société', kind: 'company' },
    { key: 'contact_id', en: 'Contact', fr: 'Contact', kind: 'contact', companyKey: 'company_id' },
    { key: 'timestamp', en: 'When', fr: 'Quand', kind: 'datetime', required: true },
    { key: 'subject', en: 'Subject', fr: 'Objet', kind: 'text' },
    { key: 'short_summary', en: 'Summary', fr: 'Résumé', kind: 'textarea', required: true },
    { key: 'identified_action', en: 'Action to take', fr: 'Action à mener', kind: 'text', wide: true },
    { key: 'follow_up_date', en: 'Follow up on', fr: 'Relancer le', kind: 'date', hint: { en: 'Creates a reminder on that date.', fr: 'Crée un rappel à cette date.' } },
  ];
  const defaults: Partial<Communication> = { deal_id: deal.deal_id, channel: 'call', communication_direction: 'outgoing', timestamp: new Date().toISOString(), company_id: deal.supplier_id ?? deal.customer_id };
  return (
    <RecordFormModal
      table="communications"
      record={record}
      initial={defaults as Record<string, unknown>}
      fields={fields}
      title={record ? t('Edit entry', "Modifier l'entrée") : t('Add a call, message or note', 'Ajouter un appel, message ou note')}
      onSubmit={(v, ver) => {
        saveCommunication(store, { ...(record ? {} : defaults), ...(v as Partial<Communication>) }, record, opts(ver));
      }}
      onClose={onClose}
    />
  );
}

export function TaskForm({ deal, onClose }: { deal: Deal; onClose: () => void }) {
  const { store, index, today } = useWorkspace();
  const { t } = useT();
  const shipments = (index.shipmentsByDeal.get(deal.deal_id) ?? []).filter((s) => !s.archived);
  const fields: FieldDef[] = [
    { key: 'description', en: 'What needs doing', fr: 'Ce qu’il faut faire', kind: 'text', required: true, wide: true },
    { key: 'due_date', en: 'Due date', fr: 'Échéance', kind: 'date', required: true },
    { key: 'priority', en: 'Priority', fr: 'Priorité', kind: 'select', options: vocabOptions(Priority), required: true },
    { key: 'task_type', en: 'Type', fr: 'Type', kind: 'select', options: vocabOptions(TaskType), required: true },
    { key: 'related_company_id', en: 'Company', fr: 'Société', kind: 'company' },
    { key: 'shipment_id', en: 'Lot', fr: 'Lot', kind: 'select', options: shipments.map((s) => ({ value: s.shipment_id, label: { en: s.shipment_reference ?? s.shipment_id, fr: s.shipment_reference ?? s.shipment_id } })) },
  ];
  return (
    <RecordFormModal
      table="tasks"
      record={null}
      width="md"
      initial={{ due_date: today, priority: 'normal', task_type: 'other' }}
      fields={fields}
      title={t('Add a task', 'Ajouter une tâche')}
      onSubmit={(v) => {
        createTask(
          store,
          {
            description: String(v.description),
            due_date: (v.due_date as string) ?? null,
            priority: (v.priority as never) ?? 'normal',
            task_type: (v.task_type as never) ?? 'other',
            deal_id: deal.deal_id,
            related_company_id: (v.related_company_id as string) ?? null,
            shipment_id: (v.shipment_id as string) ?? null,
          },
          today,
        );
      }}
      onClose={onClose}
    />
  );
}
