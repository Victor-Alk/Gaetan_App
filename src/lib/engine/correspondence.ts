/**
 * Follow-up message drafts, built from known facts only. The language follows the contact's
 * preferred language (French or English). Nothing is ever sent automatically: the user copies
 * the text or opens their own mail program.
 */
import { DocumentType, label } from '../domain/enums';
import type { Contact, Deal, Task } from '../domain/schemas';
import { formatDate } from '../dates';
import type { AppSettings } from '../settings';
import { shipmentChecklists } from './checklist';
import { companyName, primaryContact, type DbIndex } from './dbIndex';
import type { MessageKind } from './reminders';

export type Draft = { to: string | null; contactName: string | null; subject: string; body: string; lang: 'fr' | 'en'; facts: string[] };

export const MESSAGE_KINDS: { kind: MessageKind; en: string; fr: string }[] = [
  { kind: 'supplier_loading_update', en: 'Follow up with supplier', fr: 'Relancer le fournisseur' },
  { kind: 'request_booking', en: 'Request a booking', fr: 'Demander une réservation' },
  { kind: 'request_booking_confirmation', en: 'Request booking confirmation', fr: 'Demander la confirmation de réservation' },
  { kind: 'request_contract_signature', en: 'Request contract signature', fr: 'Demander la signature du contrat' },
  { kind: 'request_draft_documents', en: 'Request draft shipping documents', fr: "Demander les documents d'expédition provisoires" },
  { kind: 'send_drafts_to_customer', en: 'Send the drafts to the customer', fr: 'Envoyer les documents provisoires au client' },
  { kind: 'request_customer_approval', en: 'Request customer approval', fr: "Demander l'approbation du client" },
  { kind: 'request_corrected_documents', en: 'Request corrected documents', fr: 'Demander les documents corrigés' },
  { kind: 'request_final_documents', en: 'Request final documents', fr: 'Demander les documents définitifs' },
  { kind: 'send_documents_to_bank', en: 'Originals to the bank', fr: 'Originaux à la banque' },
  { kind: 'request_bank_receipt', en: 'Has the bank received the originals?', fr: 'La banque a-t-elle reçu les originaux ?' },
  { kind: 'request_payment_confirmation', en: 'Request payment confirmation', fr: 'Demander la confirmation de paiement' },
  { kind: 'internal_signature', en: 'Internal signature reminder', fr: 'Rappel de signature interne' },
  { kind: 'general_follow_up', en: 'General follow-up', fr: 'Relance générale' },
];

/** Who a message of this kind goes to by default. */
export function defaultRecipient(kind: MessageKind, deal: Deal, index: DbIndex): string | null {
  switch (kind) {
    case 'request_booking':
    case 'request_booking_confirmation': {
      const b = (index.bookingsByDeal.get(deal.deal_id) ?? []).find((x) => !x.archived && x.freight_forwarder_id);
      return b?.freight_forwarder_id ?? null;
    }
    case 'send_drafts_to_customer':
    case 'request_customer_approval':
    case 'request_payment_confirmation':
      return deal.customer_id;
    case 'internal_signature': // his manager, who is not in the address book
    case 'request_bank_receipt': // chosen in the message window
      return null;
    case 'request_contract_signature':
      return deal.customer_id ?? deal.supplier_id;
    default:
      return deal.supplier_id;
  }
}

/** The record a message is about, when it is not prepared from a task. */
export type DraftFocus = { shipmentId: string | null; entityType: string | null; entityId: string | null };

export function buildDraft(args: {
  kind: MessageKind;
  index: DbIndex;
  deal: Deal | null;
  companyId: string | null;
  contact?: Contact | null;
  task?: Task | null;
  focus?: DraftFocus | null;
  settings: AppSettings;
  today: string;
}): Draft {
  const { kind, index, deal, settings, today } = args;
  const focus: DraftFocus = args.focus ?? { shipmentId: args.task?.shipment_id ?? null, entityType: args.task?.related_entity_type ?? null, entityId: args.task?.related_entity_id ?? null };
  const toManager = kind === 'internal_signature';
  const companyId = toManager ? null : (args.companyId ?? (deal ? defaultRecipient(kind, deal, index) : null));
  const contact = toManager ? null : (args.contact ?? primaryContact(index, companyId));
  const company = companyName(index, companyId);
  const lang: 'fr' | 'en' = toManager ? settings.expenses.manager_language : contact?.preferred_language ?? index.companies.get(companyId ?? '')?.preferred_language ?? settings.language;
  const fr = lang === 'fr';
  const T = (en: string, frText: string) => (fr ? frText : en);
  const d = (iso: string | null | undefined) => (iso ? formatDate(iso, lang) : '');
  const facts: string[] = [];

  const contracts = deal ? (index.contractsByDeal.get(deal.deal_id) ?? []).filter((c) => !c.archived && c.contract_status !== 'superseded') : [];
  const sale = contracts.find((c) => c.contract_direction === 'sale');
  const purchase = contracts.find((c) => c.contract_direction === 'purchase');
  const focused = focus.entityType === 'contracts' ? contracts.find((c) => c.contract_id === focus.entityId) : undefined;
  const theirContract = focused ? focused : companyId && companyId === deal?.customer_id ? sale : companyId && companyId === deal?.supplier_id ? purchase : (sale ?? purchase);
  const contractRef = theirContract?.contract_reference ?? null;
  const shipment = deal ? ((focus.shipmentId && index.shipments.get(focus.shipmentId)) || (index.shipmentsByDeal.get(deal.deal_id) ?? []).find((s) => !s.archived) || null) : null;
  const focusedBooking = focus.entityType === 'bookings' && focus.entityId ? index.bookings.get(focus.entityId) : undefined;
  const booking = focusedBooking ? focusedBooking : shipment?.booking_id ? index.bookings.get(shipment.booking_id) : deal ? (index.bookingsByDeal.get(deal.deal_id) ?? []).find((b) => !b.archived) : undefined;
  const refLine = [deal?.deal_reference, contractRef].filter(Boolean).join(' / ');
  if (deal) facts.push(`${T('Deal', 'Affaire')}: ${deal.deal_reference}`);
  if (contractRef) facts.push(`${T('Contract', 'Contrat')}: ${contractRef}`);
  if (booking?.booking_reference) facts.push(`${T('Booking', 'Réservation')}: ${booking.booking_reference}`);
  if (shipment?.vessel_name) facts.push(`${T('Vessel', 'Navire')}: ${shipment.vessel_name}${shipment.voyage_number ? ` / ${shipment.voyage_number}` : ''}`);
  if (shipment?.bill_of_lading_reference) facts.push(`B/L: ${shipment.bill_of_lading_reference}`);

  const manager = settings.manager_name.replace(/\s*\([^)]*\)/g, '').trim();
  const greeting = toManager ? `${T('Hello', 'Bonjour')}${manager && !/^manager$/i.test(manager) ? ` ${manager.split(' ')[0]}` : ''},` : contact?.full_name ? `${T('Dear', 'Bonjour')} ${contact.full_name.replace(/\s*\(Demo\)\s*/i, '').split(' ')[0]},` : T('Dear Sir or Madam,', 'Madame, Monsieur,');
  const sign = `${T('Best regards,', 'Bien cordialement,')}\n\n${settings.user_name}${settings.company.name ? `\n${settings.company.name}` : ''}`;
  const qty = deal?.contracted_sales_quantity ?? deal?.contracted_purchase_quantity;
  const product = deal?.product_description ?? '';

  const missingDocs = (finals: boolean) => {
    if (!deal) return [] as string[];
    const cl = shipmentChecklists(index, deal.deal_id).find((c) => !shipment || c.shipment?.shipment_id === shipment.shipment_id);
    return (cl?.items ?? []).filter((i) => i.status !== 'waived' && (finals ? !i.latestFinal : !i.latestDraft && !i.latestFinal)).map((i) => label(DocumentType, i.type, lang));
  };

  let subject = '';
  let body = '';
  switch (kind) {
    case 'request_booking':
      subject = `${T('Booking request', 'Demande de réservation')} — ${refLine}`;
      body = T(
        `Could you please arrange a booking for the shipment below and confirm the vessel, ETD, ETA and cut-off dates?\n\n- Product: ${product}\n- Quantity: ${qty ?? ''} ${deal?.quantity_unit ?? ''}\n- Port of loading: ${shipment?.port_of_loading ?? deal?.port_of_loading ?? ''}\n- Port of discharge: ${shipment?.port_of_discharge ?? deal?.port_of_discharge ?? ''}\n- Expected loading: ${d(shipment?.expected_loading_date)}`,
        `Pourriez-vous organiser une réservation pour l'expédition ci-dessous et nous confirmer le navire, l'ETD, l'ETA et les dates de clôture ?\n\n- Produit : ${product}\n- Quantité : ${qty ?? ''} ${deal?.quantity_unit ?? ''}\n- Port de chargement : ${shipment?.port_of_loading ?? deal?.port_of_loading ?? ''}\n- Port de déchargement : ${shipment?.port_of_discharge ?? deal?.port_of_discharge ?? ''}\n- Chargement prévu : ${d(shipment?.expected_loading_date)}`,
      );
      break;
    case 'request_booking_confirmation':
      subject = `${T('Follow-up — Booking confirmation', 'Relance — Confirmation de réservation')} — ${refLine}`;
      body = T(
        `Could you please provide an update on the booking confirmation for the shipment associated with ${contractRef ? `contract ${contractRef}` : deal?.deal_reference}?${booking?.request_date ? ` We sent the request on ${d(booking.request_date)}.` : ''}\n\n${shipment?.expected_loading_date ? `The expected loading date is ${d(shipment.expected_loading_date)}. ` : ''}Please confirm the booking details and applicable cut-off dates as soon as available.`,
        `Pourriez-vous nous donner des nouvelles de la confirmation de réservation pour l'expédition liée ${contractRef ? `au contrat ${contractRef}` : `à l'affaire ${deal?.deal_reference}`} ?${booking?.request_date ? ` Notre demande date du ${d(booking.request_date)}.` : ''}\n\n${shipment?.expected_loading_date ? `Le chargement est prévu le ${d(shipment.expected_loading_date)}. ` : ''}Merci de nous confirmer les détails de la réservation et les dates de clôture dès que possible.`,
      );
      break;
    case 'request_contract_signature':
      subject = `${T('Signed contract', 'Contrat signé')} — ${refLine}`;
      body = T(
        `Could you please return the signed copy of contract ${contractRef ?? ''}${theirContract?.sent_date ? `, sent on ${d(theirContract.sent_date)}` : ''}? Please let us know if any point needs clarification.`,
        `Pourriez-vous nous retourner l'exemplaire signé du contrat ${contractRef ?? ''}${theirContract?.sent_date ? `, envoyé le ${d(theirContract.sent_date)}` : ''} ? N'hésitez pas à nous indiquer tout point à clarifier.`,
      );
      break;
    case 'supplier_loading_update':
      subject = `${T('Loading update', 'Point sur le chargement')} — ${refLine}`;
      body = T(
        `Could you please give us an update on the preparation and loading of ${qty ?? ''} ${deal?.quantity_unit ?? ''} ${product} under ${contractRef ? `contract ${contractRef}` : deal?.deal_reference}?${shipment?.expected_loading_date ? `\n\nThe expected loading date is ${d(shipment.expected_loading_date)}.` : ''}${booking?.cargo_cutoff_date ? ` The cargo cut-off is ${d(booking.cargo_cutoff_date)}.` : ''}`,
        `Pourriez-vous nous faire un point sur la préparation et le chargement de ${qty ?? ''} ${deal?.quantity_unit ?? ''} ${product} au titre ${contractRef ? `du contrat ${contractRef}` : `de l'affaire ${deal?.deal_reference}`} ?${shipment?.expected_loading_date ? `\n\nLe chargement est prévu le ${d(shipment.expected_loading_date)}.` : ''}${booking?.cargo_cutoff_date ? ` La clôture marchandise est le ${d(booking.cargo_cutoff_date)}.` : ''}`,
      );
      break;
    case 'request_draft_documents': {
      const missing = missingDocs(false);
      subject = `${T('Draft shipping documents', "Documents d'expédition provisoires")} — ${refLine}`;
      body = T(
        `${shipment?.actual_departure ? `The vessel ${shipment.vessel_name ?? ''} departed on ${d(shipment.actual_departure)}. ` : ''}Could you please send the draft shipping documents for our verification?${missing.length ? `\n\nStill missing:\n${missing.map((m) => `- ${m}`).join('\n')}` : ''}`,
        `${shipment?.actual_departure ? `Le navire ${shipment.vessel_name ?? ''} est parti le ${d(shipment.actual_departure)}. ` : ''}Pourriez-vous nous envoyer les documents d'expédition provisoires pour vérification ?${missing.length ? `\n\nDocuments manquants :\n${missing.map((m) => `- ${m}`).join('\n')}` : ''}`,
      );
      break;
    }
    case 'send_drafts_to_customer': {
      const cl = deal ? shipmentChecklists(index, deal.deal_id).find((c) => !shipment || c.shipment?.shipment_id === shipment.shipment_id) : undefined;
      const ready = (cl?.items ?? []).filter((i) => i.status === 'draft_received').map((i) => label(DocumentType, i.type, lang));
      subject = `${T('Draft shipping documents for your approval', "Documents d'expédition provisoires pour approbation")} — ${refLine}`;
      body = T(
        `Please find attached the draft shipping documents${shipment?.vessel_name ? ` for the shipment on ${shipment.vessel_name}` : ''}${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''}:${ready.length ? `\n\n${ready.map((m) => `- ${m}`).join('\n')}` : ''}\n\nCould you please confirm that they are approved, or let us know the corrections required, so that the originals can be issued?`,
        `Veuillez trouver ci-joint les documents d'expédition provisoires${shipment?.vessel_name ? ` pour l'expédition sur ${shipment.vessel_name}` : ''}${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''} :${ready.length ? `\n\n${ready.map((m) => `- ${m}`).join('\n')}` : ''}\n\nPourriez-vous nous confirmer qu'ils sont approuvés, ou nous indiquer les corrections nécessaires, afin que les originaux puissent être émis ?`,
      );
      break;
    }
    case 'request_customer_approval':
      subject = `${T('Draft documents for your approval', 'Documents provisoires pour approbation')} — ${refLine}`;
      body = T(
        `Could you please confirm whether the draft shipping documents we sent${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''} are approved, or let us know the corrections required? We need your confirmation before the documents are finalised.`,
        `Pourriez-vous nous confirmer si les documents d'expédition provisoires envoyés${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''} sont approuvés, ou nous indiquer les corrections nécessaires ? Nous avons besoin de votre confirmation avant de finaliser les documents.`,
      );
      break;
    case 'request_corrected_documents': {
      const doc = focus.entityType === 'documents' ? index.documents.get(focus.entityId ?? '') : undefined;
      subject = `${T('Corrections required', 'Corrections demandées')} — ${refLine}`;
      body = T(
        `Our customer has asked for corrections to the ${doc ? label(DocumentType, doc.document_type, 'en').toLowerCase() : 'draft documents'}${doc?.document_reference ? ` ${doc.document_reference}` : ''}:\n\n${doc?.correction_details ?? '[corrections]'}\n\nCould you please send the corrected version as soon as possible?`,
        `Notre client demande des corrections sur ${doc ? `le document « ${label(DocumentType, doc.document_type, 'fr')} »` : 'les documents provisoires'}${doc?.document_reference ? ` ${doc.document_reference}` : ''} :\n\n${doc?.correction_details ?? '[corrections]'}\n\nPourriez-vous nous envoyer la version corrigée dès que possible ?`,
      );
      break;
    }
    case 'request_final_documents': {
      const missing = missingDocs(true);
      subject = `${T('Final shipping documents', "Documents d'expédition définitifs")} — ${refLine}`;
      body = T(
        `The customer has approved the draft documents. Could you please issue the final documents and confirm when the originals will be dispatched?${missing.length ? `\n\nFinal documents still expected:\n${missing.map((m) => `- ${m}`).join('\n')}` : ''}`,
        `Le client a approuvé les documents provisoires. Pourriez-vous émettre les documents définitifs et nous confirmer la date d'envoi des originaux ?${missing.length ? `\n\nDocuments définitifs attendus :\n${missing.map((m) => `- ${m}`).join('\n')}` : ''}`,
      );
      break;
    }
    case 'send_documents_to_bank':
      subject = `${T('Original documents', 'Documents originaux')} — ${refLine}`;
      body = T(
        `Could you please confirm that the original documents have been sent to the bank, with the courier tracking number?`,
        `Pourriez-vous nous confirmer l'envoi des documents originaux à la banque, avec le numéro de suivi du courrier ?`,
      );
      break;
    case 'request_bank_receipt': {
      const sent = (index.documentsByDeal.get(deal?.deal_id ?? '') ?? []).filter((x) => !x.archived && x.sent_to_bank_date && (!shipment || !x.shipment_id || x.shipment_id === shipment.shipment_id)).map((x) => x.sent_to_bank_date!).sort().pop();
      subject = `${T('Original documents: receipt', 'Documents originaux : réception')} — ${refLine}`;
      body = T(
        `Could you please confirm that the original documents${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''}${sent ? `, sent on ${d(sent)},` : ''} have been received, and when they will be presented for payment?`,
        `Pourriez-vous nous confirmer la bonne réception des documents originaux${shipment?.bill_of_lading_reference ? ` (B/L ${shipment.bill_of_lading_reference})` : ''}${sent ? `, envoyés le ${d(sent)},` : ''} et la date de leur présentation au paiement ?`,
      );
      break;
    }
    case 'internal_signature':
      subject = `${T('Contract to sign', 'Contrat à signer')} — ${refLine}`;
      body = T(
        `Could you please review and sign ${contractRef ? `contract ${contractRef}` : 'the contract'} for ${deal?.deal_reference ?? ''}? The counterparty is waiting for it.`,
        `Pourriez-vous relire et signer ${contractRef ? `le contrat ${contractRef}` : 'le contrat'} de l'affaire ${deal?.deal_reference ?? ''} ? La contrepartie l'attend.`,
      );
      break;
    case 'request_payment_confirmation': {
      const p = focus.entityType === 'payments' ? index.payments.get(focus.entityId ?? '') : (index.paymentsByDeal.get(deal?.deal_id ?? '') ?? []).find((x) => x.payment_direction === 'incoming' && x.payment_status !== 'paid');
      const amount = p ? `${p.currency ?? ''} ${(p.amount_due ?? 0) - (p.amount_paid ?? 0)}` : '';
      subject = `${T('Payment', 'Paiement')} — ${refLine}`;
      body = T(
        `Could you please confirm the payment of ${amount}${p?.due_date ? `, due on ${d(p.due_date)}` : ''}, and send us the bank transfer reference (MT103)?`,
        `Pourriez-vous nous confirmer le paiement de ${amount}${p?.due_date ? `, dû le ${d(p.due_date)}` : ''}, et nous transmettre la référence du virement (MT103) ?`,
      );
      break;
    }
    default:
      subject = `${T('Follow-up', 'Relance')}${refLine ? ` — ${refLine}` : ''}`;
      body = T(`I am following up on ${args.task?.description ? args.task.description.charAt(0).toLowerCase() + args.task.description.slice(1) : 'our recent exchange'}. Could you please let me know where things stand?`, `Je reviens vers vous au sujet de ${args.task?.description ? args.task.description.charAt(0).toLowerCase() + args.task.description.slice(1) : 'notre dernier échange'}. Pourriez-vous me dire où en sont les choses ?`);
  }

  return { to: toManager ? settings.expenses.manager_email || null : (contact?.email ?? null), contactName: toManager ? settings.manager_name || null : (contact?.full_name ?? company ?? null), subject, body: `${greeting}\n\n${body}\n\n${sign}`, lang, facts };
}

/** mailto: link (opens the user's own mail program; nothing is sent by TradeDesk). */
export function mailtoHref(d: Draft): string {
  return `mailto:${encodeURIComponent(d.to ?? '')}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.body)}`;
}
