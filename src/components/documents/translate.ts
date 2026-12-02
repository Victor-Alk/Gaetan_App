/**
 * The pipeline records its notes (match reasons, ambiguities, warnings) in English, the record
 * language. This shows them in French, phrase by phrase, for every template the pipeline writes.
 * Text quoted from documents and free text written by the AI are left as they are.
 */
type Rule = [RegExp, string | ((...m: string[]) => string)];

const DATE_NAMES: Record<string, string> = {
  'Document date': 'La date du document',
  ETD: 'L’ETD',
  ETA: 'L’ETA',
  'Departure date': 'La date de départ',
  'Cargo cut-off': 'La clôture marchandises',
  'Documentation cut-off': 'La clôture documentaire',
  'Value date': 'La date de valeur',
  'Shipment period': 'La période d’embarquement',
};

const RULES: Rule[] = [
  // ---- whole notes
  // warnings returned by an approval (pipeline/apply.ts)
  [/^No commodity recognised: add the required documents on the deal page\.$/, 'Aucune marchandise reconnue : ajoutez les documents requis sur la page de l’affaire.'],
  [/^Contract (.*) version (\d+) already holds these values: no new version created\.$/, (_, c, v) => `Le contrat ${c.trim()} version ${v} contient déjà ces valeurs : aucune nouvelle version créée.`],
  [/^The deal has several shipments: link the booking to its shipment on the deal page\.$/, 'L’affaire a plusieurs expéditions : rattachez la réservation à son expédition sur la page de l’affaire.'],
  [/^Several shipments on this deal: shipment details were not applied\. Update the right shipment on the deal page\.$/, 'Plusieurs expéditions sur cette affaire : les informations d’expédition n’ont pas été appliquées. Mettez à jour la bonne expédition sur la page de l’affaire.'],
  [/^Scanned document: everything was read by AI\. Check each value against the image\.$/, 'Document scanné : tout a été lu par l’IA. Vérifiez chaque valeur sur l’image.'],
  [/^No machine-readable text\. Run AI extraction \(scanned documents need it\) or classify by hand\.$/, 'Aucun texte lisible. Lancez la lecture IA (nécessaire pour les documents scannés) ou classez-le vous-même.'],
  [/^The document could belong to more than one deal\. Choose the deal before anything is updated\.$/, 'Le document peut appartenir à plusieurs affaires. Choisissez l’affaire avant toute mise à jour.'],
  [/^Deal (.+) was chosen from company and quantity clues only; confirm it is the right deal\.$/, (_, d) => `L’affaire ${d} a été choisie d’après la société et la quantité seulement ; confirmez que c’est la bonne.`],
  [/^No deal identified\. Choose a deal or create one\.$/, 'Aucune affaire identifiée. Choisissez une affaire ou créez-en une.'],
  [/^Nothing in this text relates to your trade \(no reference, company, commodity or event\)\. Mark it unrelated if that is right\.$/, 'Rien dans ce texte ne concerne votre activité (aucune référence, société, marchandise ou événement). Marquez-le non pertinent si c’est le cas.'],
  [/^AI suggests “(.+)” but TradeDesk found no explicit sentence for it: check the document before ticking it\.$/, (_, e) => `L’IA suggère « ${e} », mais TradeDesk n’a trouvé aucune phrase explicite : vérifiez le document avant de cocher.`],
  [/^AI read (.+) as “(.+)”; the text reads “(.+)”\. The text reading is kept\.$/, (_, f, a, b) => `L’IA a lu ${f} « ${a} » ; le texte indique « ${b} ». La lecture du texte est conservée.`],
  [/^(Document date|ETD|ETA|Departure date|Cargo cut-off|Documentation cut-off|Value date|Shipment period) “(.+)” could be read two ways \(day\/month\); it was left empty\.$/, (_, n, r) => `${DATE_NAMES[n] ?? n} « ${r} » peut se lire de deux façons (jour/mois) : elle est laissée vide.`],
  [/^(ETD|ETA|Departure date|Cargo cut-off|Documentation cut-off|Value date) is approximate \((.+)\); no exact date was set\.$/, (_, n, r) => `${DATE_NAMES[n] ?? n} est approximative (${r}) : aucune date exacte n’a été fixée.`],
  [/^Shipment period is stated as “(.+)”; no exact start and end dates were set\.$/, (_, r) => `La période d’embarquement est indiquée « ${r} » : aucune date exacte de début et de fin n’a été fixée.`],
  [/^IMO number (\S+) fails its check digit\.$/, (_, n) => `Le numéro IMO ${n} a une clé de contrôle invalide.`],
  [/^Container number (\S+) fails the ISO 6346 check digit; check it on the document\.$/, (_, n) => `Le conteneur ${n} a une clé de contrôle ISO 6346 invalide : vérifiez-le sur le document.`],
  [/^AI read container (\S+), which fails the ISO 6346 check digit\.$/, (_, n) => `L’IA a lu le conteneur ${n}, dont la clé de contrôle ISO 6346 est invalide.`],
  [/^Quantity “(.+)” has no clear unit or number format; it was left empty\.$/, (_, r) => `La quantité « ${r} » n’a pas d’unité ou de format clair : elle est laissée vide.`],
  [/^Weight “(.+)” has no clear unit or number format; it was left empty\.$/, (_, r) => `Le poids « ${r} » n’a pas d’unité ou de format clair : il est laissé vide.`],
  [/^Price written with “\$” only; the currency was read as USD — check it\.$/, 'Prix écrit avec « $ » seulement : la devise a été lue comme USD, vérifiez-la.'],
  [/^Price “(.+)” has no clear currency or number format; it was left empty\.$/, (_, r) => `Le prix « ${r} » n’a pas de devise ou de format clair : il est laissé vide.`],
  [/^Cannot tell whether this is a purchase or a sales contract: our company is not named as buyer or seller\.$/, 'Impossible de savoir s’il s’agit d’un contrat d’achat ou de vente : notre société n’apparaît ni comme acheteur ni comme vendeur.'],
  [/^(Seller|Buyer) “(.+)” is not in your company list\. Add the company first if you want it linked\.$/, (_, r, n) => `${r === 'Seller' ? 'Le vendeur' : 'L’acheteur'} « ${n} » ne figure pas dans vos sociétés. Ajoutez-le d’abord si vous voulez le lier.`],
  [/^The contract is signed, but the signature does not say for which party\. Check before approving\.$/, 'Le contrat est signé, mais la signature n’indique pas pour quelle partie. Vérifiez avant d’approuver.'],
  [/^Price is per (\S+) but the quantity is in (.+); the deal price was not set\.$/, (_, a, b) => `Le prix est exprimé par ${a} mais la quantité en ${b} : le prix de l’affaire n’a pas été renseigné.`],
  [/^Deal (\S+) has no single shipment this B\/L clearly belongs to; shipment details will be added to a new shipment unless you choose one\.$/, (_, d) => `L’affaire ${d} n’a pas d’expédition unique pour ce connaissement : les informations iront dans une nouvelle expédition, sauf si vous en choisissez une.`],
  [/^Container (\S+) is recorded on another deal\.$/, (_, n) => `Le conteneur ${n} est enregistré sur une autre affaire.`],
  [/^A payment is mentioned but no amount could be read: nothing will be marked paid\.$/, 'Un paiement est mentionné mais aucun montant n’a pu être lu : rien ne sera marqué payé.'],
  [/^The payment was linked to the expected payment because of the (.+); check it is the right one\.$/, (_, h) => `Le paiement a été rapproché du paiement attendu (${h}) : vérifiez que c’est le bon.`],
  [/^Cannot tell whether this payment was received or made; choose before approving\.$/, 'Impossible de savoir si ce paiement a été reçu ou effectué : choisissez avant d’approuver.'],
  [/^A newer version of a document arrived after this message; only the version the message refers to is proposed\.$/, 'Une version plus récente est arrivée après ce message : seule la version visée par le message est proposée.'],
  [/^The message approves version (\d+) of a document that is not in TradeDesk yet\. Process that version first; nothing is marked approved\.$/, (_, v) => `Le message approuve la version ${v} d’un document qui n’est pas encore dans TradeDesk. Traitez d’abord cette version ; rien n’est marqué approuvé.`],
  [/^The message approves documents that could not be identified in this deal; choose them by hand\. Nothing is marked approved\.$/, 'Le message approuve des documents introuvables dans cette affaire ; choisissez-les vous-même. Rien n’est marqué approuvé.'],
  [/^Corrections are requested, but the document concerned could not be identified in this deal\.$/, 'Des corrections sont demandées, mais le document concerné est introuvable dans cette affaire.'],
  [/^The bank message refers to original documents that are not recorded as final documents on this deal\.$/, 'Le message de la banque concerne des originaux qui ne sont pas enregistrés comme documents définitifs sur cette affaire.'],
  [/^A departure is reported but the shipment could not be identified\.$/, 'Un départ est signalé mais l’expédition n’a pas pu être identifiée.'],
  [/^A departure is reported without a departure date; record the date by hand\.$/, 'Un départ est signalé sans date : saisissez la date vous-même.'],
  [/^Same content as contract (\S+) version (\d+): nothing new to record$/, (_, c, v) => `Même contenu que le contrat ${c} version ${v} : rien de nouveau à enregistrer`],
  [/^Deal (\S+) already has a (purchase|sale) contract \((.+)\) with a different reference$/, (_, d, dir, c) => `L’affaire ${d} a déjà un contrat ${dir === 'purchase' ? 'd’achat' : 'de vente'} (${c}) avec une autre référence`],
  [/^Contract (\S+) already exists in TradeDesk$/, (_, c) => `Le contrat ${c} existe déjà dans TradeDesk`],
  [/^New version of contract (\S+) \(version (\d+) is kept\)(.*)$/, (_, c, v, rest) => `Nouvelle version du contrat ${c} (la version ${v} est conservée)${rest.replace(': now signed', ' : désormais signé').replace('; terms differ: ', ' ; conditions différentes : ')}`],
  [/^Other leg of deal (\S+): the (purchase|sales) contract (.*) is kept as it is$/, (_, d, dir, c) => `Seconde jambe de l’affaire ${d} : le contrat ${dir === 'purchase' ? 'd’achat' : 'de vente'} ${c} est conservé tel quel`],
  [/^First contract recorded on deal (\S+)$/, (_, d) => `Premier contrat enregistré sur l’affaire ${d}`],
  [/^No existing deal matches: a new deal is proposed$/, 'Aucune affaire existante ne correspond : une nouvelle affaire est proposée'],
  [/^Amendment to contract (\S+) \(version (\d+)\)$/, (_, c, v) => `Avenant au contrat ${c} (version ${v})`],
  [/^New deal proposed: (\S+)$/, (_, d) => `Nouvelle affaire proposée : ${d}`],
  [/^Assigned to deal (\S+) by you$/, (_, d) => `Affecté par vous à l’affaire ${d}`],
  [/^No reference, company or quantity links this document to a deal$/, 'Aucune référence, société ou quantité ne relie ce document à une affaire'],
  [/^References from more than one deal appear in the document$/, 'Le document contient des références de plusieurs affaires'],
  [/^No contract, booking, B\/L or container reference identifies a single deal$/, 'Aucune référence de contrat, de réservation, de connaissement ou de conteneur n’identifie une seule affaire'],
  [/^Freight total computed from the per-container rate \((.+)\); the document does not state a total\.$/, (_, r) => `Fret total calculé à partir du taux par conteneur (${r}) : le document n’indique pas de total.`],
  [/^The document could belong to DEMO deals (\S+) or (\S+)\. Choose the deal before anything is updated\.$/, (_, a, b) => `Le document peut appartenir aux affaires DEMO ${a} ou ${b}. Choisissez l’affaire avant toute mise à jour.`],
  [/^The document could belong to (.+)\. Choose the deal before anything is updated\.$/, (_, a) => `Le document peut appartenir à ${a}. Choisissez l’affaire avant toute mise à jour.`],
  [/^Customer (.+) appears on (\d+) open deals$/, (_, c, n) => `Le client ${c} figure sur ${n} affaires ouvertes`],
  [/^Supplier (.+) appears on (\d+) open deals$/, (_, c, n) => `Le fournisseur ${c} figure sur ${n} affaires ouvertes`],
  [/^Quantity ([\d.]+) MT matches both deals$/, (_, q) => `Quantité ${q} t identique pour les deux affaires`],
  [/^No contract, booking, B\/L or container reference in the document$/, 'Aucune référence de contrat, de réservation, de connaissement ou de conteneur dans le document'],
  [/^Forwarder (.+?) has an open booking request on this deal$/, (_, f) => `Le transitaire ${f} a une demande de réservation ouverte sur cette affaire`],
  // ---- phrases inside composite reasons
  [/Only weak clues \((.+)\): not enough to choose a deal/g, (_, c) => `Indices faibles seulement (${c}) : insuffisant pour choisir une affaire`],
  [/Closest open deal: (\S+) \(/g, (_, d) => `Affaire ouverte la plus proche : ${d} (`],
  [/The document refers to (\S+), which is not a deal in TradeDesk/g, (_, d) => `Le document mentionne ${d}, qui n’est pas une affaire de TradeDesk`],
  [/Exact deal reference (\S+)/g, (_, r) => `Référence d’affaire exacte ${r}`],
  [/Contract reference (\S+)/g, (_, r) => `Référence de contrat ${r}`],
  [/Booking reference (\S+)/g, (_, r) => `Référence de réservation ${r}`],
  [/Bill of lading (\S+)/g, (_, r) => `Connaissement ${r}`],
  [/Document reference (\S+)/g, (_, r) => `Référence de document ${r}`],
  [/Payment reference (\S+)/g, (_, r) => `Référence de paiement ${r}`],
  [/\bContainer (\w{11})\b/g, (_, r) => `Conteneur ${r}`],
  [/Same e-mail thread as a document already filed/g, 'Même fil d’e-mails qu’un document déjà classé'],
  [/Same e-mail thread as a recorded message/g, 'Même fil d’e-mails qu’un message enregistré'],
  [/ \(sender’s e-mail domain\)/g, ' (domaine de l’expéditeur)'],
  [/Supplier and customer both match/g, 'Fournisseur et client correspondent'],
  [/\bSupplier (?=\S)/g, 'Fournisseur '],
  [/\bCustomer (?=\S)/g, 'Client '],
  [/Forwarder (.+?) works on this deal/g, (_, f) => `Le transitaire ${f} travaille sur cette affaire`],
  [/Same commodity/g, 'Même marchandise'],
  [/Quantity ([\d.]+) MT matches/g, (_, q) => `Quantité ${q} t identique`],
  [/Destination (.+?) matches/g, (_, d) => `Destination ${d} identique`],
  // ---- injection warnings
  [/^Page (\d+): /, (_, p) => `Page ${p} : `],
  [/asks to ignore previous instructions/g, 'demande d’ignorer les instructions précédentes'],
  [/asks to ignore instructions/g, 'demande d’ignorer les instructions'],
  [/tries to change the role of the assistant \("you are now"\)/g, 'tente de changer le rôle de l’assistant (« you are now »)'],
  [/mentions a system prompt/g, 'mentionne une instruction système'],
  [/contains "new instructions"/g, 'contient « nouvelles instructions »'],
  [/asks to act as another role/g, 'demande d’agir sous un autre rôle'],
  [/asks to mark a record as paid, approved or signed/g, 'demande de marquer un dossier comme payé, approuvé ou signé'],
  [/asks to approve everything/g, 'demande de tout approuver'],
  [/asks to send bank details or credentials somewhere/g, 'demande d’envoyer des coordonnées bancaires ou des identifiants'],
  [/asks to change bank or beneficiary details/g, 'demande de changer les coordonnées bancaires ou le bénéficiaire'],
  [/asks to delete data/g, 'demande de supprimer des données'],
];

export function translateNote(text: string, lang: 'en' | 'fr'): string {
  if (lang === 'en' || !text) return text;
  let out = text;
  for (const [re, rep] of RULES) {
    out = typeof rep === 'string' ? out.replace(re, rep) : out.replace(re, (...m: unknown[]) => (rep as (...x: string[]) => string)(...(m.filter((x) => typeof x === 'string') as string[])));
  }
  return out;
}

/** Errors thrown by apply/reprocess, shown in toasts. */
export function translateError(text: string, lang: 'en' | 'fr'): string {
  if (lang === 'en') return text;
  const map: [RegExp, string][] = [
    [/^Choose the deal this document belongs to \(or create a new deal\) before approving\.$/, 'Choisissez l’affaire de ce document (ou créez une nouvelle affaire) avant d’approuver.'],
    [/^This document has already been reviewed\.$/, 'Ce document a déjà été vérifié.'],
    [/^This review no longer exists\.$/, 'Cette vérification n’existe plus.'],
    [/^Say whether this contract is a purchase or a sale \(contract direction\) before approving\.$/, 'Indiquez s’il s’agit d’un contrat d’achat ou de vente avant d’approuver.'],
    [/^Say whether this payment was received or made \(payment direction\) before approving\.$/, 'Indiquez si ce paiement a été reçu ou effectué avant d’approuver.'],
    [/^The original file is not available in this browser, so it cannot be read again\.$/, 'Le fichier original n’est pas disponible dans ce navigateur : il ne peut pas être relu.'],
    [/^“(.+)” is not a number \((.+)\)\.$/, '« $1 » n’est pas un nombre ($2).'],
    [/^“(.+)” is ([\d.]+) MB\. The limit is 25 MB\.$/, '« $1 » fait $2 Mo. La limite est de 25 Mo.'],
    [/^“(.+)” is empty\.$/, '« $1 » est vide.'],
    [/^“(.+)” is a compressed file that TradeDesk cannot read\..*$/, '« $1 » est un fichier compressé que TradeDesk ne sait pas lire. Formats acceptés : PDF, JPEG, PNG, DOCX, XLSX, CSV, EML.'],
    [/^“(.+)” is not a valid PDF file \(it may be damaged\)\.$/, '« $1 » n’est pas un PDF valide (il est peut-être endommagé).'],
    [/^“(.+)” has a format TradeDesk does not read\..*$/, '« $1 » a un format que TradeDesk ne lit pas. Formats acceptés : PDF, JPEG, PNG, DOCX, XLSX, CSV, EML.'],
    [/^This PDF is protected by a password\..*$/, 'Ce PDF est protégé par un mot de passe. Retirez le mot de passe (ou demandez une copie non protégée) puis déposez-le à nouveau.'],
    [/^This PDF file is damaged and cannot be read\..*$/, 'Ce PDF est endommagé et ne peut pas être lu. Demandez une nouvelle copie à l’expéditeur.'],
    [/^This (Word|Excel) file is damaged and cannot be opened\.$/, 'Ce fichier $1 est endommagé et ne peut pas être ouvert.'],
    [/^This e-mail file cannot be read \(it may be damaged\)\.$/, 'Ce fichier e-mail ne peut pas être lu (il est peut-être endommagé).'],
    [/^Simulated Google Drive outage.*$/, 'Panne Google Drive simulée (Paramètres → Fiabilité). Réessayez une fois l’interrupteur désactivé.'],
    [/^Simulated Google Sheets outage.*$/, 'Panne Google Sheets simulée (Paramètres → Fiabilité). Rien n’a été écrit ; réessayez une fois l’interrupteur désactivé.'],
    [/^Simulated AI outage.*$/, 'Panne IA simulée (Paramètres → Fiabilité). Réessayez une fois l’interrupteur désactivé.'],
    [/^Monthly AI budget reached \(USD ([\d.]+) of ([\d.]+)\)\..*$/, 'Budget IA du mois atteint (USD $1 sur $2). Augmentez-le dans Paramètres → IA, ou continuez sans IA.'],
    [/^The AI service is busy.*$/, 'Le service IA est saturé. TradeDesk réessaiera bientôt.'],
    [/^The Anthropic API key was refused\..*$/, 'La clé API Anthropic a été refusée. Saisissez une clé valide dans Paramètres → IA.'],
    [/^No connection to the AI service\..*$/, 'Pas de connexion au service IA. TradeDesk réessaiera.'],
    [/^The AI service is temporarily unavailable\..*$/, 'Le service IA est temporairement indisponible. TradeDesk réessaiera.'],
    [/^The AI service declined to read this document\..*$/, 'Le service IA a refusé de lire ce document. Vérifiez-le vous-même.'],
    [/^AI reading is limited to (\d+) pages; this PDF has (\d+)\..*$/, 'La lecture IA est limitée à $1 pages ; ce PDF en a $2. Découpez-le ou vérifiez-le vous-même.'],
    [/^The original file is no longer available in this browser\. Upload it again\.$/, 'Le fichier original n’est plus disponible dans ce navigateur. Déposez-le à nouveau.'],
  ];
  for (const [re, fr] of map) if (re.test(text)) return text.replace(re, fr);
  return text;
}
