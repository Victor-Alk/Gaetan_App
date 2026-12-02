/**
 * The curated list of TradeDesk fields a spreadsheet column can be imported into, with English
 * and French labels and the header synonyms used to suggest a mapping.
 *
 * Synonyms are written plainly; they are normalised like headers (lower case, no accents,
 * punctuation and short French/English articles removed). A synonym starting with "=" only
 * matches a header that is exactly that word (generic words such as "Date" or "Prix").
 */
import type { Label } from '../domain/enums';
import type { ImportFieldKey } from './types';

export type ImportFieldGroup = 'deal' | 'parties' | 'product' | 'prices' | 'delivery' | 'references' | 'logistics' | 'payment' | 'other';

export type ImportFieldDef = {
  key: ImportFieldKey;
  label: Label;
  group: ImportFieldGroup;
  /** Several columns may feed this field (their values are combined). */
  multiple?: boolean;
  /** Generic header: the suggestion is never "high" confidence. */
  generic?: boolean;
  synonyms: string[];
  help?: Label;
};

export const IMPORT_FIELDS: ImportFieldDef[] = [
  // ------------------------------------------------------------------ deal
  { key: 'deal_reference', group: 'deal', label: { en: 'Deal reference', fr: 'Référence du dossier' }, synonyms: ['=ref', '=reference', 'ref dossier', 'reference dossier', 'dossier', 'ref affaire', 'affaire', 'deal', 'deal ref', 'deal reference', 'file', 'file ref', 'ref interne', 'internal ref', 'code dossier', '=code', '=id'] },
  { key: 'deal_type', group: 'deal', label: { en: 'Deal type (purchase / sale)', fr: "Type d'opération (achat / vente)" }, synonyms: ['=type', 'type operation', 'nature operation', '=operation', '=sens', 'achat vente', 'deal type', 'type deal', 'type affaire'] },
  { key: 'agreement_date', group: 'deal', generic: true, label: { en: 'Deal date (agreement)', fr: "Date de l'accord" }, synonyms: ['=date', 'date accord', 'date affaire', 'date operation', 'deal date', 'agreement date', 'trade date', 'date contrat', 'contract date', 'date signature', 'date conclusion', 'date transaction', 'date vente', 'date achat'] },
  // ------------------------------------------------------------------ parties
  { key: 'supplier', group: 'parties', label: { en: 'Supplier (seller)', fr: 'Fournisseur (vendeur)' }, synonyms: ['fournisseur', 'vendeur', 'supplier', 'seller', 'vendor', 'nom fournisseur', 'supplier name', 'cooperative', 'producteur', 'exportateur origine'] },
  { key: 'customer', group: 'parties', label: { en: 'Customer (buyer)', fr: 'Client (acheteur)' }, synonyms: ['client', 'acheteur', 'buyer', 'customer', 'nom client', 'customer name', 'importateur', 'importer', 'acquereur'] },
  // ------------------------------------------------------------------ product
  { key: 'commodity', group: 'product', label: { en: 'Commodity / product', fr: 'Produit / marchandise' }, synonyms: ['produit', 'marchandise', 'commodity', 'product', 'designation', 'article', 'nature marchandise', 'goods', 'description marchandise', 'type produit', 'description goods', 'description'] },
  { key: 'quality', group: 'product', multiple: true, label: { en: 'Quality / specifications', fr: 'Qualité / spécifications' }, synonyms: ['qualite', 'specifications', 'specification', 'specs', 'quality', 'kor', 'outturn', 'out turn', 'rendement', 'grainage', 'nut count', 'humidite', 'moisture', 'defauts', 'taux defauts', 'defective', 'grade', 'calibre', 'acidite', 'acidity', 'viscosite', 'viscosity'] },
  { key: 'quantity', group: 'product', label: { en: 'Quantity', fr: 'Quantité' }, synonyms: ['qte', 'quantite', 'quantity', 'qty', 'tonnage', '=mt', '=tm', '=t', 'tonnes', 'tons', 'poids', 'poids net', 'net weight', 'volume', 'quantite contractuelle', 'contract quantity', 'quantite totale', 'total quantity'] },
  { key: 'quantity_unit', group: 'product', label: { en: 'Unit', fr: 'Unité' }, synonyms: ['unite', 'unit', 'uom', 'unite mesure', 'unit measure'] },
  // ------------------------------------------------------------------ prices
  { key: 'purchase_price', group: 'prices', label: { en: 'Purchase price per unit', fr: "Prix d'achat unitaire" }, synonyms: ['prix achat', 'pu achat', 'prix unitaire achat', 'prix fournisseur', 'purchase price', 'buy price', 'buying price', 'cost price', '=pa', 'price purchase', 'achat prix'] },
  { key: 'selling_price', group: 'prices', label: { en: 'Selling price per unit', fr: 'Prix de vente unitaire' }, synonyms: ['prix vente', 'pu vente', 'prix unitaire vente', 'prix client', 'selling price', 'sale price', 'sales price', 'sell price', '=pv', 'price sale', 'vente prix'] },
  { key: 'price_unspecified', group: 'prices', generic: true, label: { en: 'Price (purchase or sale not stated)', fr: 'Prix (achat ou vente non précisé)' }, help: { en: 'Used for purchase-only or sale-only deals. For purchase-and-sale deals, map the column to the purchase or the selling price.', fr: "Utilisé pour les dossiers d'achat seul ou de vente seule. Pour un achat-vente, choisissez prix d'achat ou prix de vente." }, synonyms: ['=prix', '=price', '=pu', 'prix unitaire', 'unit price'] },
  { key: 'purchase_value', group: 'prices', label: { en: 'Purchase contract value', fr: "Montant de l'achat" }, synonyms: ['montant achat', 'valeur achat', 'total achat', 'purchase value', 'purchase amount', 'montant fournisseur', 'cout achat'] },
  { key: 'sales_value', group: 'prices', label: { en: 'Sales contract value', fr: 'Montant de la vente' }, synonyms: ['montant vente', 'valeur vente', 'total vente', 'sales value', 'sales amount', 'sale value', 'montant client', 'chiffre affaires'] },
  { key: 'currency', group: 'prices', label: { en: 'Currency', fr: 'Devise' }, synonyms: ['devise', 'monnaie', 'currency', 'ccy', '=cur', '=dev'] },
  // ------------------------------------------------------------------ delivery terms
  { key: 'purchase_incoterm', group: 'delivery', label: { en: 'Purchase Incoterm', fr: "Incoterm d'achat" }, synonyms: ['incoterm achat', 'incoterms achat', 'purchase incoterm', 'base achat', 'conditions livraison achat'] },
  { key: 'purchase_named_place', group: 'delivery', label: { en: 'Purchase Incoterm place', fr: "Lieu de l'Incoterm d'achat" }, synonyms: ['lieu achat', 'lieu livraison achat', 'purchase place', 'lieu incoterm achat', 'purchase delivery place'] },
  { key: 'sales_incoterm', group: 'delivery', label: { en: 'Sales Incoterm', fr: 'Incoterm de vente' }, synonyms: ['incoterm vente', 'incoterms vente', 'sales incoterm', 'sale incoterm', 'base vente', 'conditions livraison vente'] },
  { key: 'sales_named_place', group: 'delivery', label: { en: 'Sales Incoterm place', fr: "Lieu de l'Incoterm de vente" }, synonyms: ['lieu vente', 'lieu livraison vente', 'sales place', 'lieu incoterm vente', 'sales delivery place'] },
  { key: 'incoterm_unspecified', group: 'delivery', generic: true, label: { en: 'Incoterm (purchase or sale not stated)', fr: 'Incoterm (achat ou vente non précisé)' }, help: { en: 'Used for purchase-only or sale-only deals. For purchase-and-sale deals, map the column to the purchase or the sales Incoterm.', fr: "Utilisé pour les dossiers d'achat seul ou de vente seule. Pour un achat-vente, choisissez l'Incoterm d'achat ou de vente." }, synonyms: ['incoterm', 'incoterms', '=base', '=basis', 'conditions livraison', 'delivery terms', 'terms delivery'] },
  { key: 'origin', group: 'delivery', label: { en: 'Origin (country)', fr: "Origine (pays)" }, synonyms: ['origine', 'pays origine', 'origin', 'country origin', 'provenance'] },
  { key: 'destination', group: 'delivery', label: { en: 'Destination (country)', fr: 'Destination (pays)' }, synonyms: ['destination', 'pays destination', 'destination country', 'country destination'] },
  { key: 'port_of_loading', group: 'delivery', label: { en: 'Port of loading', fr: 'Port de chargement' }, synonyms: ['pol', 'port chargement', 'port embarquement', 'port loading', 'loading port', 'port depart', 'port departure', 'port of shipment', 'port expedition'] },
  { key: 'port_of_discharge', group: 'delivery', label: { en: 'Port of discharge', fr: 'Port de déchargement' }, synonyms: ['pod', 'port dechargement', 'port destination', 'port discharge', 'discharge port', 'destination port', 'port arrivee', 'port debarquement'] },
  { key: 'shipment_period', group: 'delivery', label: { en: 'Shipment period', fr: "Période d'embarquement" }, synonyms: ['periode embarquement', 'embarquement', 'shipment period', 'shipment', 'mois embarquement', 'shipment month', 'periode chargement', 'periode expedition', '=periode', '=period', 'shipping period'] },
  { key: 'expected_shipment_date', group: 'delivery', label: { en: 'Expected shipment date', fr: "Date d'embarquement prévue" }, synonyms: ['date embarquement', 'date embarquement prevue', 'date chargement', 'date chargement prevue', 'expected shipment date', 'shipment date', 'loading date', 'date expedition', 'expected loading date'] },
  { key: 'bl_date', group: 'delivery', label: { en: 'B/L date (shipped on board)', fr: 'Date du connaissement (mise à bord)' }, synonyms: ['date bl', 'bl date', 'date connaissement', 'on board date', 'date on board', 'date mise bord', 'shipped on board', 'date embarquement effectif', 'actual shipment date'] },
  // ------------------------------------------------------------------ references
  { key: 'purchase_contract_ref', group: 'references', label: { en: 'Purchase contract reference', fr: "Référence du contrat d'achat" }, synonyms: ['contrat achat', 'contrat fournisseur', 'purchase contract', '=pc', 'ref contrat achat', 'purchase contract ref'] },
  { key: 'sales_contract_ref', group: 'references', label: { en: 'Sales contract reference', fr: 'Référence du contrat de vente' }, synonyms: ['contrat vente', 'contrat client', 'sales contract', 'sale contract', '=sc', 'ref contrat vente', 'sales contract ref'] },
  { key: 'contract_ref_unspecified', group: 'references', generic: true, label: { en: 'Contract reference (purchase or sale not stated)', fr: 'Référence de contrat (achat ou vente non précisé)' }, synonyms: ['contrat', 'contract', 'ref contrat', 'contract ref'] },
  { key: 'booking_reference', group: 'references', label: { en: 'Booking reference', fr: 'Référence du booking' }, synonyms: ['booking', 'reservation', 'ref booking', 'booking ref', 'booking reference', 'reservation fret'] },
  { key: 'bl_number', group: 'references', label: { en: 'B/L number', fr: 'Numéro de connaissement (B/L)' }, synonyms: ['bl', 'connaissement', 'bill lading', '=bol', 'bl number', 'ref bl'] },
  // ------------------------------------------------------------------ logistics
  { key: 'shipping_line', group: 'logistics', label: { en: 'Shipping line', fr: 'Compagnie maritime' }, synonyms: ['compagnie', 'compagnie maritime', 'armateur', 'shipping line', 'carrier', '=ligne', '=line', 'shipping company'] },
  { key: 'vessel', group: 'logistics', label: { en: 'Vessel', fr: 'Navire' }, synonyms: ['navire', 'vessel', 'bateau', 'nom navire', 'vessel name', 'navire voyage', 'vessel voyage', '=ship', '=mv'] },
  { key: 'voyage', group: 'logistics', label: { en: 'Voyage number', fr: 'Numéro de voyage' }, synonyms: ['voyage', 'voy', 'voyage number'] },
  { key: 'container_numbers', group: 'logistics', label: { en: 'Container numbers', fr: 'Numéros de conteneurs' }, synonyms: ['conteneurs', 'conteneur', 'containers', 'container', '=tc', 'container numbers', 'numeros conteneurs', 'container no', 'ctr', 'cntr'] },
  { key: 'container_count', group: 'logistics', label: { en: 'Number of containers', fr: 'Nombre de conteneurs' }, synonyms: ['nombre conteneurs', 'nb conteneurs', 'nbre conteneurs', 'nb tc', 'nbre tc', 'nombre tc', 'qte conteneurs', 'number containers', 'no containers', 'containers count', 'nb ctr', 'nb fcl', '=fcl', 'nb containers'] },
  { key: 'etd', group: 'logistics', label: { en: 'ETD (estimated departure)', fr: 'ETD (départ prévu)' }, synonyms: ['etd', 'date depart', 'depart prevu', 'date depart prevue', 'estimated departure', 'departure date', 'estimated time departure'] },
  { key: 'eta', group: 'logistics', label: { en: 'ETA (estimated arrival)', fr: 'ETA (arrivée prévue)' }, synonyms: ['eta', 'date arrivee', 'arrivee prevue', 'date arrivee prevue', 'estimated arrival', 'arrival date', 'estimated time arrival'] },
  // ------------------------------------------------------------------ payment
  { key: 'payment_terms', group: 'payment', label: { en: 'Payment terms', fr: 'Conditions de paiement' }, synonyms: ['paiement', 'conditions paiement', 'modalites paiement', 'payment terms', 'terms payment', 'termes paiement', 'mode paiement', '=payment', 'reglement', 'conditions reglement', 'mode reglement'] },
  { key: 'payment_status', group: 'payment', label: { en: 'Payment status', fr: 'Statut du paiement' }, synonyms: ['statut paiement', 'etat paiement', 'payment status', 'statut reglement', 'paye ?', '=paye', '=regle', 'situation paiement'] },
  { key: 'amount_paid', group: 'payment', label: { en: 'Amount paid to the supplier', fr: 'Montant payé au fournisseur' }, synonyms: ['montant paye', 'avance payee', 'avance versee', 'amount paid', '=paid', 'paye fournisseur', 'montant regle', 'acompte verse', 'acompte paye', 'paid supplier'] },
  { key: 'amount_received', group: 'payment', label: { en: 'Amount received from the customer', fr: 'Montant reçu du client' }, synonyms: ['montant recu', 'recu client', 'encaisse', 'montant encaisse', 'amount received', '=received', 'paiement recu', 'acompte recu', 'avance recue', 'encaissement'] },
  // ------------------------------------------------------------------ other
  { key: 'status', group: 'other', label: { en: 'Status (kept in notes)', fr: 'Statut (gardé dans les notes)' }, synonyms: ['statut', 'etat', 'status', 'situation', 'avancement', 'etat avancement', 'stade', 'stage', 'statut dossier'] },
  { key: 'notes', group: 'other', multiple: true, label: { en: 'Notes', fr: 'Notes' }, synonyms: ['observations', 'observation', 'remarques', 'remarque', 'commentaires', 'commentaire', 'notes', 'note', 'comments', 'comment', 'remarks', '=obs', '=rq', '=info', '=infos', 'divers', 'memo'] },
];

export const IMPORT_FIELD_BY_KEY: Record<ImportFieldKey, ImportFieldDef> = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.key, f])) as Record<ImportFieldKey, ImportFieldDef>;

/** Label of a target for the UI ("Ignore" for unmapped columns). */
export function importFieldLabel(key: ImportFieldKey | 'ignore', lang: 'en' | 'fr'): string {
  if (key === 'ignore') return lang === 'fr' ? 'Ignorer' : 'Ignore';
  return IMPORT_FIELD_BY_KEY[key].label[lang];
}

/** Fields that identify a deal: a row with none of them is not imported. */
export const IDENTITY_FIELDS: ImportFieldKey[] = ['deal_reference', 'supplier', 'customer', 'commodity', 'purchase_contract_ref', 'sales_contract_ref', 'contract_ref_unspecified', 'booking_reference', 'bl_number', 'vessel', 'container_numbers'];
