/**
 * The recap parser (src/lib/engine/recap.ts) writes its ambiguities, notes and company match
 * reasons in English, the record language. This shows them in French, phrase by phrase, for every
 * template it writes (and the company match reasons of src/lib/importer/matching.ts and the period
 * notes of src/lib/importer/periods.ts). Text quoted from the message is left as it is; anything
 * unknown falls back to the English text.
 */
import { PaymentMethod } from '@/lib/domain/enums';

type Rule = [RegExp, string | ((...m: string[]) => string)];

const SIDE_FR: Record<string, string> = { purchase: 'd’achat', sale: 'de vente' };
const ROLE_FR: Record<string, string> = { supplier: 'fournisseur', customer: 'client' };

/** "cad, letter_of_credit" → "paiement contre documents (CAD), lettre de crédit". */
function methodsFr(list: string): string {
  return list
    .split(/,\s*/)
    .map((m) => {
      const l = (PaymentMethod.labels as Record<string, { fr: string }>)[m];
      return l ? l.fr.charAt(0).toLowerCase() + l.fr.slice(1) : m;
    })
    .join(', ');
}

function methodsEn(list: string): string {
  return list
    .split(/,\s*/)
    .map((m) => {
      const l = (PaymentMethod.labels as Record<string, { en: string }>)[m];
      return l ? l.en.charAt(0).toLowerCase() + l.en.slice(1) : m;
    })
    .join(', ');
}

/** "1,190" stays as written; a decimal point in figures listed by the parser becomes a comma. */
const num = (s: string) => s.replace(/(\d)\.(\d)/g, '$1,$2');

const RULES: Rule[] = [
  // ---------------------------------------------------------------- ambiguities
  [/^“(.+)” cannot be read as one figure: it is left empty\.$/, (_, n) => `« ${n} » ne se lit pas comme un seul nombre : laissé vide.`],
  [/^“(.+)” can be read two ways: the quantity is left empty\.$/, (_, q) => `« ${q} » peut se lire de deux façons : la quantité est laissée vide.`],
  [/^Several quantities are written \((.+)\): the quantity is left empty\.$/, (_, l) => `Plusieurs quantités sont écrites (${num(l)}) : la quantité est laissée vide.`],
  [/^No quantity is stated\.$/, 'Aucune quantité n’est indiquée.'],
  [/^“(.+)” is not a known company but resembles (.+): choose the company or create a new one\.$/, (_, n, l) => `« ${n} » n’est pas une société connue, mais ressemble à ${l.replace(/“([^”]+)”/g, '« $1 »')} : choisissez la société ou créez-en une nouvelle.`],
  [/^Several sellers are named \((.+)\)\.$/, (_, l) => `Plusieurs vendeurs sont cités (${l}).`],
  [/^Several buyers are named \((.+)\)\.$/, (_, l) => `Plusieurs acheteurs sont cités (${l}).`],
  [/^No commodity is named \(RCN, kernels, CNSL…\)\.$/, 'Aucune marchandise n’est citée (RCN, amandes, CNSL…).'],
  [/^The recap does not say whether we buy or sell\.$/, 'Le message ne dit pas si nous achetons ou vendons.'],
  [/^Several purchase prices are written \((.+)\): the purchase price is left empty\.$/, (_, l) => `Plusieurs prix d’achat sont écrits (${num(l)}) : le prix d’achat est laissé vide.`],
  [/^Several selling prices are written \((.+)\): the selling price is left empty\.$/, (_, l) => `Plusieurs prix de vente sont écrits (${num(l)}) : le prix de vente est laissé vide.`],
  [/^Several prices are written \((.+)\) without saying which is the purchase or the selling price: the price is left empty\.$/, (_, l) => `Plusieurs prix sont écrits (${num(l)}) sans préciser lequel est le prix d’achat ou de vente : le prix est laissé vide.`],
  [/^The price (\S+) (\S+) is not said to be a purchase or a selling price: it is left empty\.$/, (_, a, c) => `Le prix ${num(a)} ${c} n’est pas présenté comme un prix d’achat ou de vente : il est laissé vide.`],
  [/^A price is written without saying whether it is the purchase or the selling price \((.+)\): it is not used\.$/, (_, l) => `Un prix est écrit sans préciser s’il s’agit du prix d’achat ou de vente (${num(l)}) : il n’est pas utilisé.`],
  [/^The prices are in different currencies \((.+)\): a deal holds one currency\.$/, (_, l) => `Les prix sont dans des devises différentes (${l}) : une affaire n’a qu’une devise.`],
  [/^Several (purchase|sale) Incoterms are written \((.+)\)\.$/, (_, s, l) => `Plusieurs Incoterms ${SIDE_FR[s]} sont écrits (${l}).`],
  [/^Several Incoterms are written \((.+)\) without saying which side each belongs to\.$/, (_, l) => `Plusieurs Incoterms sont écrits (${l}) sans préciser lequel concerne l’achat ou la vente.`],
  [/^The Incoterm (\S+) is not said to be the purchase or the sale term\.$/, (_, i) => `L’Incoterm ${i} n’est pas rattaché à l’achat ou à la vente.`],
  [/^Several shipment periods are written \((.+)\)\.$/, (_, l) => `Plusieurs périodes d’embarquement sont écrites (${l}).`],
  [/^A month is written \((.+)\) without saying what it refers to: no shipment period is set\.$/, (_, l) => `Un mois est écrit (${l}) sans préciser à quoi il se rapporte : aucune période d’embarquement n’est fixée.`],
  [/^Several shipment dates are written \((.+)\)\.$/, (_, l) => `Plusieurs dates d’embarquement sont écrites (${l}).`],
  [/^“(.+)”: day and month order cannot be determined, so no shipment date is set\.$/, (_, d) => `« ${d} » : l’ordre du jour et du mois ne peut pas être déterminé, aucune date d’embarquement n’est fixée.`],
  [/^Several payment methods are named \((.+)\): the method is left empty; the terms are kept as written\.$/, (_, l) => `Plusieurs modes de paiement sont cités (${methodsFr(l)}) : le mode est laissé vide ; les conditions sont gardées telles qu’écrites.`],
  [/^(.+)\. Check the price\.$/, (_, n) => `${translateRecapText(n, 'fr')}. Vérifiez le prix.`],

  // ---------------------------------------------------------------- notes (how a value was deduced)
  [/^also written: (.+)$/, (_, l) => `aussi écrit : ${num(l)}`],
  [/^“(.+)” read as raw cashew nuts$/, (_, w) => `« ${w} » lu comme noix de cajou brutes`],
  [/^“(.+)” read as CFR$/, (_, w) => `« ${w} » lu comme CFR`],
  [/^not found in TradeDesk: nothing is created automatically$/, 'absente de TradeDesk : rien n’est créé automatiquement'],
  [/^the recap does not say whether this company sells or buys$/, 'le message ne dit pas si cette société vend ou achète'],
  [/^role taken from the company record \((supplier|customer)\)$/, (_, r) => `rôle repris de la fiche de la société (${ROLE_FR[r]})`],
  [/^country written right after the commodity$/, 'pays écrit juste après la marchandise'],
  [/^we are named as the seller, so we sell$/, 'nous sommes cités comme vendeur, donc nous vendons'],
  [/^the seller is another company, so we buy$/, 'le vendeur est une autre société, donc nous achetons'],
  [/^we are named as the buyer, so we buy$/, 'nous sommes cités comme acheteur, donc nous achetons'],
  [/^the buyer is another company, so we sell$/, 'l’acheteur est une autre société, donc nous vendons'],
  [/^the recap describes a purchase and a sale$/, 'le message décrit un achat et une vente'],
  [/^(.+) is recorded as a supplier, so the recap is read as a purchase$/, (_, n) => `${n} est enregistré comme fournisseur : le message est lu comme un achat`],
  [/^(.+) is recorded as a customer, so the recap is read as a sale$/, (_, n) => `${n} est enregistré comme client : le message est lu comme une vente`],
  [/^a commission or brokerage is mentioned$/, 'une commission ou un courtage est mentionné'],
  [/^a purchase and a sale are described$/, 'un achat et une vente sont décrits'],
  [/^unit of the price not written: taken as per (\S+), the unit of the quantity$/, (_, u) => `unité du prix non écrite : prise par ${u}, l’unité de la quantité`],
  [/^price of the purchase described in the recap$/, 'prix de l’achat décrit dans le message'],
  [/^price of the sale described in the recap$/, 'prix de la vente décrite dans le message'],
  [/^Incoterm of the (purchase|sale) described in the recap$/, (_, s) => (s === 'purchase' ? 'Incoterm de l’achat décrit dans le message' : 'Incoterm de la vente décrite dans le message')],
  [/^not in the port list: kept as written$/, 'absent de la liste des ports : gardé tel qu’écrit'],
  [/^the place named after (\S+) is where the goods are loaded$/, (_, i) => `le lieu cité après ${i} est celui du chargement`],
  [/^the place named after (\S+) is the destination$/, (_, i) => `le lieu cité après ${i} est la destination`],
  [/^country of the port of discharge \((.+)\)$/, (_, p) => `pays du port de déchargement (${p})`],
  [/^approximate period: no dates set$/, 'période approximative : aucune date fixée'],
  [/^year written with two digits: no dates set$/, 'année écrite sur deux chiffres : aucune date fixée'],
  [/^no year written: no dates set$/, 'aucune année écrite : aucune date fixée'],
  [/^the year of each month is not clear: no dates set$/, 'l’année de chaque mois n’est pas claire : aucune date fixée'],
  [/^method named outside a payment clause$/, 'mode cité en dehors des conditions de paiement'],
  [/^only the payment method is written$/, 'seul le mode de paiement est écrit'],
  [/^the recap says it is still to be confirmed$/, 'le message indique que c’est encore à confirmer'],

  // ---------------------------------------------------------------- company match reasons
  [/^named in the recap \(“(.+)”\)$/, (_, n) => `cité dans le message (« ${n} »)`],
  [/^same name as “(.+)” apart from the legal form$/, (_, n) => `même nom que « ${n} », à la forme juridique près`],
  [/^same name as “(.+)”$/, (_, n) => `même nom que « ${n} »`],
  [/^known alternative name of “(.+)”$/, (_, n) => `autre nom connu de « ${n} »`],
  [/^same name apart from the legal form \(“(.+)”\)$/, (_, n) => `même nom, à la forme juridique près (« ${n} »)`],
  [/^same name but a different legal form \(“(.+)”\)$/, (_, n) => `même nom mais une autre forme juridique (« ${n} »)`],
  [/^one name contains the other \(“(.+)”\)$/, (_, n) => `un nom contient l’autre (« ${n} »)`],
  [/^similar spelling \((\d+)% alike\) \(“(.+)”\)$/, (_, p, n) => `orthographe proche, ${p} % de ressemblance (« ${n} »)`],
  [/^same first word “(.+)” \(“(.+)”\)$/, (_, w, n) => `même premier mot « ${w} » (« ${n} »)`],
];

/** One recap message (ambiguity, note or match reason) in the chosen language. */
export function translateRecapText(text: string, lang: 'en' | 'fr'): string {
  if (!text) return text;
  if (lang === 'en') {
    const m = /^Several payment methods are named \((.+)\): (.+)$/.exec(text);
    return m ? `Several payment methods are named (${methodsEn(m[1])}): ${m[2]}` : text;
  }
  for (const [re, out] of RULES) {
    const m = re.exec(text);
    if (m) return typeof out === 'string' ? out : out(...m);
  }
  // Notes are sometimes joined with "; " (e.g. a price note and the rule that placed it).
  const parts = text.split(/;\s(?=[a-z“])/);
  if (parts.length > 1) return parts.map((p) => translateRecapText(p, lang)).join(' ; ');
  return text;
}

/**
 * The deal notes written by the parser ("From a recap pasted on …", "Shipment period: …"),
 * line by line, in the chosen language. Quoted values are left as written.
 */
export function translateRecapNotes(notes: string | null | undefined, lang: 'en' | 'fr', fmtDay: (iso: string) => string = (d) => d): string {
  if (!notes) return '';
  if (lang === 'en') return notes;
  return notes
    .split('\n')
    .map((line) => {
      let m: RegExpExecArray | null;
      if ((m = /^From a recap pasted on (\d{4}-\d{2}-\d{2})\.$/.exec(line))) return `D’après un message collé le ${fmtDay(m[1])}.`;
      if ((m = /^Shipment period: (.+?) \((\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\)$/.exec(line))) return `Période d’embarquement : ${m[1]} (du ${fmtDay(m[2])} au ${fmtDay(m[3])})`;
      if ((m = /^Shipment period: (.+)$/.exec(line))) return `Période d’embarquement : ${m[1]}`;
      if ((m = /^Quality: (.+)$/.exec(line))) return `Qualité : ${m[1]}`;
      if ((m = /^Advance: (.+)%$/.exec(line))) return `Avance : ${num(m[1])} %`;
      if ((m = /^Containers: (.+)$/.exec(line))) return `Conteneurs : ${m[1]}`;
      if ((m = /^Seller named in the recap, not in TradeDesk: (.+)$/.exec(line))) return `Vendeur cité dans le message, absent de TradeDesk : ${m[1]}`;
      if ((m = /^Buyer named in the recap, not in TradeDesk: (.+)$/.exec(line))) return `Acheteur cité dans le message, absent de TradeDesk : ${m[1]}`;
      if ((m = /^Company named in the recap, not in TradeDesk: (.+)$/.exec(line))) return `Société citée dans le message, absente de TradeDesk : ${m[1]}`;
      return line;
    })
    .join('\n');
}

/**
 * A notes line that only says the recap named a seller or buyer unknown to TradeDesk: which side
 * it is about (it is dropped once the dialog links or creates that company), else null.
 */
export function partyNoteRole(line: string): 'supplier' | 'customer' | null {
  const l = line.trim();
  if (/^Seller named in the recap, not in TradeDesk: |^Vendeur cité dans le message, absent de TradeDesk : /.test(l)) return 'supplier';
  if (/^Buyer named in the recap, not in TradeDesk: |^Acheteur cité dans le message, absent de TradeDesk : /.test(l)) return 'customer';
  return null;
}
