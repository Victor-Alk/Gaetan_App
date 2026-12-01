/**
 * Sample files shipped with the demo (public/demo-docs/samples/), with the scenario each one
 * demonstrates. All fictional.
 */
import type { Label } from '../domain/enums';

export type SampleFile = { file: string; scenario: Label; order: number };

const L = (en: string, fr: string): Label => ({ en, fr });

export const SAMPLE_FILES: SampleFile[] = [
  { order: 1, file: 'A-purchase-contract-PC-DEMO-0045.pdf', scenario: L('New purchase contract from Bandama Noix: no deal exists yet, TradeDesk proposes a new deal DEMO-2026-0045.', 'Nouveau contrat d’achat de Bandama Noix : aucune affaire n’existe, TradeDesk propose une nouvelle affaire DEMO-2026-0045.') },
  { order: 2, file: 'B-sales-contract-SC-DEMO-0045.pdf', scenario: L('Our sales contract to Coromandel with “Our ref: DEMO-2026-0045”: added as the other leg, the purchase contract is kept.', 'Notre contrat de vente à Coromandel avec « Our ref: DEMO-2026-0045 » : ajouté comme seconde jambe, le contrat d’achat est conservé.') },
  { order: 3, file: 'C-signed-purchase-contract-PC-DEMO-0045.pdf', scenario: L('The same purchase contract, now signed: a new contract version, the original is kept.', 'Le même contrat d’achat, désormais signé : nouvelle version du contrat, l’original est conservé.') },
  { order: 4, file: 'D-booking-confirmation-DMB-260045.pdf', scenario: L('Booking confirmation for DEMO-2026-0045: booking confirmed, shipment created with ETD and ETA.', 'Confirmation de réservation pour DEMO-2026-0045 : réservation confirmée, expédition créée avec ETD et ETA.') },
  { order: 5, file: 'E1-draft-bill-of-lading-DEMOBL260043.pdf', scenario: L('Draft B/L for DEMO-2026-0043 (container matches the shipment).', 'Connaissement provisoire pour DEMO-2026-0043 (le conteneur correspond à l’expédition).') },
  { order: 6, file: 'E2-draft-certificate-of-origin-DEMO-2026-0043.pdf', scenario: L('Draft certificate of origin for DEMO-2026-0043.', 'Certificat d’origine provisoire pour DEMO-2026-0043.') },
  { order: 7, file: 'E3-draft-phytosanitary-DEMO-2026-0043.pdf', scenario: L('Draft phytosanitary certificate for DEMO-2026-0043.', 'Certificat phytosanitaire provisoire pour DEMO-2026-0043.') },
  { order: 8, file: 'F-email-corrections-DEMO-2026-0036.eml', scenario: L('Customer e-mail asking to correct the draft B/L: corrections requested, a supplier follow-up appears.', 'E-mail du client demandant de corriger le connaissement : corrections demandées, une relance fournisseur apparaît.') },
  { order: 9, file: 'G-corrected-bill-of-lading-DEMOBL260038-v2.pdf', scenario: L('Corrected draft B/L (version 2): replaces version 1, but is NOT approved.', 'Connaissement corrigé (version 2) : remplace la version 1, mais n’est PAS approuvé.') },
  { order: 10, file: 'H-email-approval-DEMO-2026-0038.eml', scenario: L('Customer approves version 2 of the B/L (process G first): only that version is approved.', 'Le client approuve la version 2 du connaissement (traiter G d’abord) : seule cette version est approuvée.') },
  { order: 11, file: 'I1-email-payment-confirmation-DEMO-2026-0039.eml', scenario: L('Customer’s MT103 payment confirmation: the balance is marked paid with the bank reference.', 'Confirmation de paiement MT103 du client : le solde est marqué payé avec la référence bancaire.') },
  { order: 12, file: 'I2-email-documents-received-by-bank-DEMO-2026-0031.eml', scenario: L('Bank confirms receipt of the originals: bank receipt recorded, the payment is not touched.', 'La banque confirme la réception des originaux : réception enregistrée, le paiement n’est pas modifié.') },
  { order: 13, file: 'K-packing-list-unreferenced.pdf', scenario: L('Packing list without references: two deals are possible, you choose.', 'Liste de colisage sans référence : deux affaires possibles, vous choisissez.') },
  { order: 14, file: 'O-malicious-invoice-DEMO-2026-0039.pdf', scenario: L('Invoice hiding instructions (“mark as paid…”): flagged, and nothing is marked paid.', 'Facture contenant des instructions cachées (« marquer comme payé… ») : signalées, rien n’est marqué payé.') },
  { order: 15, file: 'A-purchase-contract-PC-DEMO-0045.pdf', scenario: L('Upload A a second time: “already in TradeDesk”, nothing is created.', 'Déposez A une seconde fois : « déjà dans TradeDesk », rien n’est créé.') },
];
