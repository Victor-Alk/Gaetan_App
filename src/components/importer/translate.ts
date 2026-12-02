/**
 * The spreadsheet importer (src/lib/importer) writes its messages in English, the record
 * language: file errors, header and mapping reasons, skipped rows, row warnings, value notes and
 * company match reasons. This shows them in French, template by template. Text quoted from the
 * file (headers, cell values, company names) is kept as written; anything not recognised is shown
 * in English rather than guessed.
 */
import { IMPORT_FIELDS } from '@/lib/importer';

type Rule = [RegExp, string | ((...m: string[]) => string)];

const MONTHS: Record<string, string> = {
  January: 'janvier',
  February: 'février',
  March: 'mars',
  April: 'avril',
  May: 'mai',
  June: 'juin',
  July: 'juillet',
  August: 'août',
  September: 'septembre',
  October: 'octobre',
  November: 'novembre',
  December: 'décembre',
};

const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s);

/** "purchase price per unit" (label.en lower-cased, as the library writes it) → "prix d’achat unitaire". */
const FIELD_FR = new Map<string, string>(IMPORT_FIELDS.map((f) => [f.label.en.toLowerCase(), lowerFirst(f.label.fr)]));
const field = (en: string) => FIELD_FR.get(en) ?? en;

const METHOD_SHORT: Record<string, { en: string; fr: string }> = {
  bank_transfer: { en: 'bank transfer (T/T)', fr: 'virement (T/T)' },
  cad: { en: 'cash against documents (CAD)', fr: 'paiement contre documents (CAD)' },
  documentary_collection: { en: 'documentary collection', fr: 'remise documentaire' },
  letter_of_credit: { en: 'letter of credit', fr: 'lettre de crédit' },
  other: { en: 'other', fr: 'autre' },
};

/** "bank_transfer, cad" → "virement (T/T) et paiement contre documents (CAD)". */
function methods(list: string, lang: 'en' | 'fr'): string {
  const names = list.split(/,\s*/).map((m) => METHOD_SHORT[m]?.[lang] ?? m);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')}${lang === 'fr' ? ' et ' : ' and '}${names[names.length - 1]}` : names.join('');
}

/** French quotation marks around a quoted value. */
const q = (s: string) => `« ${s} »`;

/** Notes on one value (values.ts, plan.ts readRow, periods.ts). Shown after the column name. */
const NOTE_RULES: Rule[] = [
  [/^“(.+)” could be (.+) or (.+): the file does not show which decimal separator it uses$/, (_, c, a, b) => `${q(c)} peut valoir ${a} ou ${b} : le fichier ne montre pas quel séparateur décimal il utilise`],
  [/^read as (.+) \(the file writes decimals with “(.)”\)$/, (_, v, s) => `lu ${v} (le fichier écrit les décimales avec ${q(s)})`],
  [/^“(.+)” is not a number TradeDesk can read$/, (_, c) => `${q(c)} n’est pas un nombre lisible par TradeDesk`],
  [/^“(.+)” is not a number$/, (_, c) => `${q(c)} n’est pas un nombre`],
  [/^two currencies in “(.+)”$/, (_, c) => `deux devises dans ${q(c)}`],
  [/^“(.+)” contains text that is not part of a number \(“(.+)”\)$/, (_, c, r) => `${q(c)} contient du texte qui ne fait pas partie du nombre (${q(r)})`],
  [/^“(.+)” is approximate: not imported as an exact figure$/, (_, c) => `${q(c)} est approximatif : il n’est pas importé comme un chiffre exact`],
  [/^Excel date number (.+) read as (\S+)$/, (_, n, d) => `nombre de date Excel ${n} lu comme ${d}`],
  [/^“(.+)” is not a valid date$/, (_, c) => `${q(c)} n’est pas une date valide`],
  [/^“(.+)” is not a date TradeDesk can read$/, (_, c) => `${q(c)} n’est pas une date lisible par TradeDesk`],
  [/^written month\/day\/year$/, 'écrit mois/jour/année'],
  [/^read as day\/month\/year, as chosen for this file$/, 'lu jour/mois/année, comme choisi pour ce fichier'],
  [/^read as month\/day\/year, as chosen for this file$/, 'lu mois/jour/année, comme choisi pour ce fichier'],
  [/^“(.+)”: day and month order cannot be determined \((\d+) (\w+) or (\d+) (\w+)\)$/, (_, c, a, ma, b, mb) => `${q(c)} : impossible de savoir quel nombre est le jour (${a} ${MONTHS[ma] ?? ma} ou ${b} ${MONTHS[mb] ?? mb})`],
  [/^“(.+)”: day and month order cannot be determined$/, (_, c) => `${q(c)} : impossible de savoir quel nombre est le jour`],
  [/^“(.+)”: the year is written with two digits; enter the full date$/, (_, c) => `${q(c)} : l’année est écrite sur deux chiffres ; saisissez la date complète`],
  [/^“(.+)” gives a month, not a date$/, (_, c) => `${q(c)} donne un mois, pas une date`],
  [/^“(.+)” is an approximate date$/, (_, c) => `${q(c)} est une date approximative`],
  [/^“(.+)” read as CFR \(same term, older name\)$/, (_, c) => `${q(c)} lu comme CFR (même terme, ancien nom)`],
  [/^“(.+)” is not an Incoterm \(FOB, CFR, CIF…\)$/, (_, c) => `${q(c)} n’est pas un Incoterm (FOB, CFR, CIF…)`],
  [/^a count of containers, not container numbers$/, 'un nombre de conteneurs, pas des numéros de conteneurs'],
  [/^(.+) is not a container number$/, (_, c) => `${c} n’est pas un numéro de conteneur`],
  [/^check digit does not match for (.+) \(imported as written\)$/, (_, c) => `la clé de contrôle ne correspond pas pour ${c} (importé tel qu’écrit)`],
  [/^no container number recognised in “(.+)”$/, (_, c) => `aucun numéro de conteneur reconnu dans ${q(c)}`],
  [/^placeholder, read as empty$/, 'valeur d’attente, lue comme vide'],
  [/^not a number$/, 'pas un nombre'],
  [/^negative amount$/, 'montant négatif'],
  [/^negative quantity$/, 'quantité négative'],
  [/^“(.+)” is not a deal type TradeDesk recognises$/, (_, c) => `${q(c)} n’est pas un type d’opération reconnu par TradeDesk`],
  [/^commodity not recognised: kept as the product description$/, 'marchandise non reconnue : gardée comme description du produit'],
  [/^“(.+)” is not a unit TradeDesk recognises \(MT, kg, bags…\)$/, (_, c) => `${q(c)} n’est pas une unité reconnue par TradeDesk (MT, kg, sacs…)`],
  [/^“(.+)” is not a currency code$/, (_, c) => `${q(c)} n’est pas un code de devise`],
  [/^kept as written \(not in the country list\)$/, 'gardé tel qu’écrit (absent de la liste des pays)'],
  [/^not in the port list: kept as written$/, 'absent de la liste des ports : gardé tel qu’écrit'],
  [/^an exact date: used as the expected shipment date$/, 'une date exacte : utilisée comme date d’embarquement prévue'],
  [/^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/, (_, a, b) => `du ${a} au ${b}`],
  [/^kept as text$/, 'gardé en texte'],
  [/^kept as the shipment period$/, 'gardé comme période d’embarquement'],
  [/^voyage (.+) read from the same cell$/, (_, v) => `voyage ${v} lu dans la même cellule`],
  [/^“(.+)” is not a number of containers$/, (_, c) => `${q(c)} n’est pas un nombre de conteneurs`],
  [/^approximate period: no dates set$/, 'période approximative : aucune date fixée'],
  [/^year written with two digits: no dates set$/, 'année écrite sur deux chiffres : aucune date fixée'],
  [/^no year written: no dates set$/, 'aucune année écrite : aucune date fixée'],
  [/^the year of each month is not clear: no dates set$/, 'l’année de chaque mois n’est pas claire : aucune date fixée'],
  [/^(.+) \(from “(.+)”\)$/, (_, n, c) => `${n} (d’après ${q(c)})`],
];

/** Why two company names might be the same (matching.ts weakSimilarity). */
function similarity(why: string): string | null {
  const rules: Rule[] = [
    [/^same name apart from the legal form$/, 'même nom, hors forme juridique'],
    [/^same name but a different legal form$/, 'même nom mais une autre forme juridique'],
    [/^one name contains the other$/, 'un nom contient l’autre'],
    [/^similar spelling \((\d+)% alike\)$/, (_, n) => `orthographe proche (${n} % de ressemblance)`],
    [/^same first word “(.+)”$/, (_, w) => `même premier mot ${q(w)}`],
  ];
  return apply(rules, why);
}

/** The reasons weakSimilarity gives, as a pattern. */
const SIMILAR = String.raw`same name apart from the legal form|same name but a different legal form|one name contains the other|similar spelling \(\d+% alike\)|same first word “[^”]+”`;

const MESSAGE_RULES: Rule[] = [
  // ---- reading the file (table.ts, xlsx.ts, csv.ts)
  [/^“(.+)” is empty\.$/, (_, f) => `${q(f)} est vide.`],
  [/^“(.+)” is ([\d.]+) MB\. The limit is 25 MB\.$/, (_, f, n) => `${q(f)} pèse ${n.replace('.', ',')} Mo. La limite est de 25 Mo.`],
  [/^“(.+)” is an old Excel file \(\.xls\)\. Open it in Excel and save it as \.xlsx or CSV, then import it again\.$/, (_, f) => `${q(f)} est un ancien fichier Excel (.xls). Ouvrez-le dans Excel, enregistrez-le en .xlsx ou en CSV, puis importez-le de nouveau.`],
  [/^“(.+)” is not an Excel file\. Export it as \.xlsx or CSV, then import it again\.$/, (_, f) => `${q(f)} n’est pas un fichier Excel. Exportez-le en .xlsx ou en CSV, puis importez-le de nouveau.`],
  [/^“(.+)” has no data\.$/, (_, f) => `${q(f)} ne contient aucune donnée.`],
  [/^“(.+)” is a PDF, not a spreadsheet\. Add it from the inbox instead\.$/, (_, f) => `${q(f)} est un PDF, pas un tableur. Ajoutez-le plutôt depuis Documents, À traiter.`],
  [/^“(.+)” has a format the importer does not read\. Accepted: \.xlsx, \.csv, \.tsv\.$/, (_, f) => `${q(f)} a un format que l’import ne lit pas. Formats acceptés : .xlsx, .csv, .tsv.`],
  [/^“(.+)” could not be read \((.*)\)\.$/, (_, f, d) => `${q(f)} n’a pas pu être lu (${d}).`],
  [/^This Excel file is damaged and cannot be opened\.$/, 'Ce fichier Excel est endommagé et ne peut pas être ouvert.'],
  [/^This file is not an Excel workbook \(\.xlsx\) that TradeDesk can read\.$/, 'Ce fichier n’est pas un classeur Excel (.xlsx) que TradeDesk sait lire.'],
  [/^Sheet “(.+)”: only the first (\d+) rows were read\.$/, (_, s, n) => `Feuille ${q(s)} : seules les ${n} premières lignes ont été lues.`],
  [/^Sheet “(.+)”: only the first (\d+) columns were read\.$/, (_, s, n) => `Feuille ${q(s)} : seules les ${n} premières colonnes ont été lues.`],
  [/^A quotation mark is never closed: the end of the file was read as one cell\. Check the last rows\.$/, 'Un guillemet n’est jamais fermé : la fin du fichier a été lue comme une seule cellule. Vérifiez les dernières lignes.'],
  [/^The file has no sheet number (\d+)\.$/, (_, n) => `Le fichier n’a pas de feuille numéro ${n}.`],
  [/^The file has no sheet named “(.+)”\.$/, (_, s) => `Le fichier n’a pas de feuille nommée ${q(s)}.`],

  // ---- header row (header.ts)
  [/^Row (\d+) holds (\d+) recognised headings\.$/, (_, r, n) => `La ligne ${r} contient ${n} intitulés reconnus.`],
  [/^Row (\d+) is the first row made mostly of text\.$/, (_, r) => `La ligne ${r} est la première ligne composée surtout de texte.`],
  [/^No clear header row: row (\d+) was taken\. Choose the header row if this is wrong\.$/, (_, r) => `Pas de ligne d’en-têtes évidente : la ligne ${r} a été retenue. Choisissez la bonne ligne si ce n’est pas elle.`],

  // ---- column suggestions (mapping.ts)
  [/^“(.*)” is a usual heading for (.+?)\.( The heading is generic: check it\.)?$/, (_, h, f, g) => `${q(h)} est un intitulé habituel pour : ${field(f)}.${g ? ' L’intitulé est général : vérifiez-le.' : ''}`],
  [/^“(.*)” contains “(.+?)”\.( The heading is generic: check it\.)?$/, (_, h, s, g) => `${q(h)} contient ${q(s)}.${g ? ' L’intitulé est général : vérifiez-le.' : ''}`],
  [/^“(.*)” holds amounts: read as the amount paid to the supplier\. Check whether it is money paid or received\.$/, (_, h) => `${q(h)} contient des montants : lu comme le montant payé au fournisseur. Vérifiez s’il s’agit d’argent payé ou reçu.`],
  [/^“(.*)” holds words rather than amounts: read as a payment status\.$/, (_, h) => `${q(h)} contient des mots plutôt que des montants : lu comme un statut de paiement.`],
  [/^“(.*)” holds numbers of containers, not container numbers\.$/, (_, h) => `${q(h)} contient des nombres de conteneurs, pas des numéros de conteneurs.`],
  [/^“(.*)” is not a known heading\. (.+)$/, (_, h, r) => `${q(h)} n’est pas un intitulé connu. ${valueReason(r)}`],
  [/^Column without a heading\. (.+)$/, (_, r) => `Colonne sans intitulé. ${valueReason(r)}`],
  [/^Empty column\.$/, 'Colonne vide.'],
  [/^Column without a heading\.$/, 'Colonne sans intitulé.'],
  [/^No TradeDesk field recognised in “(.*)”\.$/, (_, h) => `Aucun champ TradeDesk reconnu dans ${q(h)}.`],
  [/^Also looks like (.+), already taken by column “(.+)”\.$/, (_, f, c) => `Ressemble aussi à : ${field(f)}, déjà pris par la colonne ${q(c)}.`],

  // ---- whole-file remarks (plan.ts)
  [/^(\d+) columns are mapped to (.+) \((.+)\): in each row the first filled one is used\.$/, (_, n, f, cols) => `${n} colonnes donnent : ${field(f)} (${cols.replace(/“([^”]*)”/g, (_m: string, x: string) => q(x))}) : dans chaque ligne, la première remplie est utilisée.`],
  [/^No column is mapped to the supplier or the customer: the deals will have no counterparty\.$/, 'Aucune colonne ne donne le fournisseur ou le client : les affaires n’auront pas de contrepartie.'],
  [/^Column “(.+)” mixes “1,5” and “1\.5” style numbers: numbers such as 1,500 are left empty there\.$/, (_, c) => `La colonne ${q(c)} mélange des nombres écrits « 1,5 » et « 1.5 » : les nombres comme 1,500 y sont laissés vides.`],
  [
    /^(\d+) date\(s\) such as 04\/03\/2026 could be read two ways and were left empty\.(?: Other dates in the file are written (day\/month\/year|month\/day\/year): you can tell TradeDesk to read the file that way\.)?$/,
    (_, n, order) =>
      `${n} date(s) comme 04/03/2026 peuvent se lire de deux façons et ont été laissées vides.${order ? ` Les autres dates du fichier sont écrites ${order === 'day/month/year' ? 'jour/mois/année' : 'mois/jour/année'} : vous pouvez demander à TradeDesk de lire le fichier ainsi.` : ''}`,
  ],

  // ---- rows not imported (plan.ts)
  [/^Empty row\.$/, 'Ligne vide.'],
  [/^This row repeats the headings\.$/, 'Cette ligne répète les intitulés.'],
  [/^Totals row \(“(.+)”\)\.$/, (_, c) => `Ligne de total (${q(c)}).`],
  [/^Totals row: (.+) is the sum of the rows above\.$/, (_, n) => `Ligne de total : ${n} est la somme des lignes au-dessus.`],
  [/^A single cell of text \(a note or a title\): not a deal\.$/, 'Une seule cellule de texte (une note ou un titre) : pas une affaire.'],
  [/^Nothing identifies a deal in this row \(no reference, company, product, contract, booking, B\/L or vessel\)\.$/, 'Rien dans cette ligne n’identifie une affaire (ni référence, ni société, ni produit, ni contrat, ni réservation, ni connaissement, ni navire).'],
  [/^Unticked: not imported\.$/, 'Décochée : pas importée.'],
  [/^Already imported from (.+) \(row (\d+)\)\.$/, (_, f, r) => `Déjà importée depuis ${f} (ligne ${r}).`],
  [/^This row cannot be imported as it is\.$/, 'Cette ligne ne peut pas être importée telle quelle.'],

  // ---- row remarks (plan.ts)
  [/^Two columns give (.+): “(.*)” is used, “(.*)” \((.*)\) is kept in the notes\.$/, (_, f, a, b, v) => `Deux colonnes donnent : ${field(f)}. ${q(a)} est utilisée, ${q(b)} (${v}) est gardée dans les notes.`],
  [/^“(.+)” appears more than once in this file: a new reference is given; the sheet reference is kept in the notes\.$/, (_, r) => `${q(r)} apparaît plusieurs fois dans ce fichier : une nouvelle référence est donnée ; celle du tableur est gardée dans les notes.`],
  [/^“(.+)” is already the reference of a deal in TradeDesk: a new reference is given; the sheet reference is kept in the notes\.$/, (_, r) => `${q(r)} est déjà la référence d’une affaire dans TradeDesk : une nouvelle référence est donnée ; celle du tableur est gardée dans les notes.`],
  [/^The supplier and the customer are the same company\.$/, 'Le fournisseur et le client sont la même société.'],
  [
    /^The (price|Incoterm|contract reference) does not say purchase or sale and this is a (commission|purchase-and-sale) deal: not imported \(kept in the notes\)\. Map the column to the purchase or the sale side\.$/,
    (_, w, kind) =>
      `${w === 'price' ? 'Le prix' : w === 'Incoterm' ? 'L’Incoterm' : 'La référence de contrat'} ne dit pas achat ou vente, et c’est une affaire ${kind === 'commission' ? 'à la commission' : 'd’achat et vente'} : ${w === 'contract reference' ? 'elle n’est pas importée' : 'il n’est pas importé'} (gardé dans les notes). Rattachez la colonne au côté achat ou au côté vente.`,
  ],
  [/^The currency column says (\S+) but a figure is written in (.+): the currency is left empty\.$/, (_, a, b) => `La colonne devise indique ${a} mais un montant est écrit en ${b} : la devise est laissée vide.`],
  [/^Figures are written in several currencies \((.+)\): a deal holds one currency, so it is left empty\.$/, (_, c) => `Les montants sont écrits dans plusieurs devises (${c}) : une affaire n’a qu’une devise, elle est donc laissée vide.`],
  [/^No currency is stated for the prices or amounts: the currency is left empty\.$/, 'Aucune devise n’est indiquée pour les prix ou les montants : la devise est laissée vide.'],
  [/^The unit column says (\S+) but the quantity is written in (\S+): (\S+) is used\.$/, (_, a, b, c) => `La colonne unité indique ${a} mais la quantité est écrite en ${b} : ${c} est utilisé.`],
  [/^No unit is written for the quantity: TradeDesk uses (\S+), the usual unit of the commodity\. Check it\.$/, (_, u) => `Aucune unité n’est écrite pour la quantité : TradeDesk utilise ${u}, l’unité habituelle de la marchandise. Vérifiez-la.`],
  [/^No unit is written for the quantity\.$/, 'Aucune unité n’est écrite pour la quantité.'],
  [/^The (purchase price|selling price) is per (\S+) but the quantity is in (\S+): nothing is converted\. Check the figures\.$/, (_, p, a, b) => `Le ${p === 'purchase price' ? 'prix d’achat' : 'prix de vente'} est exprimé par ${a} mais la quantité en ${b} : rien n’est converti. Vérifiez les chiffres.`],
  [/^The (purchase value|sales value) \((.+)\) differs from quantity × price \((.+)\)\. The value written in the sheet is kept\.$/, (_, v, a, b) => `Le ${v === 'purchase value' ? 'montant de l’achat' : 'montant de la vente'} (${a}) diffère de quantité × prix (${b}). La valeur écrite dans le tableur est gardée.`],
  [/^The payment terms name several methods \((.+)\): the payment method is left empty\.$/, (_, m) => `Les conditions de paiement citent plusieurs modes : ${methods(m, 'fr')}. Le mode de paiement est laissé vide.`],
  [/^(\d+) containers are announced but (\d+) container numbers are listed\.$/, (_, a, b) => `${a} conteneurs sont annoncés mais ${b} numéros de conteneurs sont listés.`],
  [/^The amount (paid to the supplier|received from the customer) is in (\S+), the deal in (\S+)\.$/, (_, w, a, b) => `Le montant ${w === 'paid to the supplier' ? 'payé au fournisseur' : 'reçu du client'} est en ${a}, l’affaire en ${b}.`],
  [/^The amount due is unknown: the (.+) (paid to the supplier|received from the customer) is recorded as paid for that amount\.$/, (_, n, w) => `Le montant dû est inconnu : les ${n} ${w === 'paid to the supplier' ? 'payés au fournisseur' : 'reçus du client'} sont enregistrés comme payés pour ce montant.`],
  [/^The payment status says “(.+)” but an amount (paid to the supplier|received from the customer) is written: the amount is recorded\.$/, (_, s, w) => `Le statut de paiement indique ${q(s)} mais un montant ${w === 'paid to the supplier' ? 'payé au fournisseur' : 'reçu du client'} est écrit : le montant est enregistré.`],

  // ---- companies (plan.ts, matching.ts)
  [/^chosen by you$/, 'choisie par vous'],
  [/^same name as “(.+)” apart from the legal form$/, (_, n) => `même nom que ${q(n)}, hors forme juridique`],
  [/^same name as “(.+)”$/, (_, n) => `même nom que ${q(n)}`],
  [/^known alternative name of “(.+)”$/, (_, n) => `autre nom connu de ${q(n)}`],
  [/^The company chosen for this name no longer exists: it will be created\.$/, 'La société choisie pour ce nom n’existe plus : elle sera créée.'],
  [/^Other companies have the same name: (.+)\. Linked to “(.+)”\.$/, (_, o, n) => `D’autres sociétés portent le même nom : ${o}. Rattachée à ${q(n)}.`],
  [new RegExp(`^(${SIMILAR})$`), (_, why) => similarity(why) ?? why],
  [new RegExp(`^(${SIMILAR}) \\(“(.+)”\\)$`), (_, why, n) => `${similarity(why) ?? why} (${q(n)})`],
  [new RegExp(`^(${SIMILAR}); also in this file \\(rows (.+)\\)$`), (_, why, rows) => `${similarity(why) ?? why} ; aussi dans ce fichier (lignes ${rows})`],

  // ---- writing (apply.ts)
  [/^“(.+)”: the company chosen no longer exists, so it was created\.$/, (_, n) => `${q(n)} : la société choisie n’existe plus, elle a donc été créée.`],
  [/^Row (\d+): “(.+)” was taken in the meantime; a new reference was given\.$/, (_, r, ref) => `Ligne ${r} : ${q(ref)} a été prise entre-temps ; une nouvelle référence a été donnée.`],
  [/^A company name is required\.$/, 'Un nom de société est obligatoire.'],
];

function valueReason(r: string): string {
  return (
    apply(
      [
        [/^The values look like container numbers\.$/, 'Les valeurs ressemblent à des numéros de conteneurs.'],
        [/^The values look like Incoterms; say whether they are the purchase or the sale terms\.$/, 'Les valeurs ressemblent à des Incoterms ; dites s’il s’agit de l’achat ou de la vente.'],
        [/^The values are currency codes\.$/, 'Les valeurs sont des codes de devise.'],
        [/^The values name a commodity \(RCN, kernels, CNSL\)\.$/, 'Les valeurs nomment une marchandise (RCN, amandes, CNSL).'],
      ],
      r,
    ) ?? r
  );
}

function apply(rules: Rule[], text: string): string | null {
  for (const [re, fr] of rules) {
    const m = re.exec(text);
    if (!m) continue;
    return typeof fr === 'string' ? text.replace(re, fr) : fr(...(m as unknown as string[]));
  }
  return null;
}

/** A value note, possibly several joined with "; " (e.g. "… ; kept as the shipment period"). */
function translateNote(note: string): string | null {
  const whole = apply(NOTE_RULES, note);
  if (whole) return whole;
  const parts = note.split('; ');
  if (parts.length < 2) return null;
  const fr = parts.map((p) => apply(NOTE_RULES, p));
  return fr.every(Boolean) ? fr.join(' ; ') : null;
}

/**
 * Any message of the importer, in the user's language. Unknown text is returned unchanged
 * (English) rather than guessed.
 */
export function importText(text: string | null | undefined, lang: 'en' | 'fr'): string {
  if (!text) return '';
  if (lang === 'en') {
    // Codes written by the library, shown with their English names.
    const m = /^The payment terms name several methods \((.+)\): the payment method is left empty\.$/.exec(text);
    return m ? `The payment terms name several methods: ${methods(m[1], 'en')}. The payment method is left empty.` : text;
  }
  const whole = apply(MESSAGE_RULES, text);
  if (whole) return whole;
  const note = translateNote(text);
  if (note) return note;
  // "<column>: <note>" (a value that could not be read).
  const i = text.indexOf(': ');
  if (i > 0) {
    const fr = translateNote(text.slice(i + 2));
    if (fr) return `${text.slice(0, i)} : ${fr}`;
  }
  return text;
}
