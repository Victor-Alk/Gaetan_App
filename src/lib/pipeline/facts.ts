/**
 * Deterministic fact extraction from labelled text ("Booking No: …", "Port of discharge: …").
 * Every fact keeps the line it came from. Nothing is guessed: ambiguous dates, units and
 * currencies are reported in `ambiguities` and left empty.
 */
import { INCOTERMS, type DocumentType } from '../domain/enums';
import type { Db } from '../domain/schemas';
import { findAmounts, findContainerNumbers, findImoNumbers, findKnownValues, findLabelledReferences, findQuantities, parseNumber } from '../engine/identifiers';
import { findPort } from '../tracking/ports';
import { allLabelValues, clip, labelValue, readDate, readDates, round } from './text';
import type { Line } from './types';

export type Fact<T> = { value: T; evidence: string; page: number | null; certainty: 'explicit' | 'inferred'; confidence: 'high' | 'medium' | 'low'; note?: string; alternatives?: string[] };

export type ContainerFact = { number: string; valid: boolean; evidence: string; page: number | null; seal: string | null; packages: number | null; netKg: number | null; grossKg: number | null };

export type KnownRefKind = 'deal' | 'contract' | 'booking' | 'bill_of_lading' | 'document' | 'payment';

export type Facts = {
  documentReference: Fact<string> | null;
  documentDate: Fact<string> | null;
  dealRefs: Fact<string>[];
  labelledRefs: { kind: 'contract' | 'booking' | 'bill_of_lading' | 'invoice' | 'deal'; value: string; evidence: string }[];
  knownRefs: { kind: KnownRefKind; value: string; evidence: string }[];
  containers: ContainerFact[];
  vessel: Fact<string> | null;
  voyage: Fact<string> | null;
  imo: Fact<string> | null;
  shippingLine: Fact<string> | null;
  pol: Fact<string> | null;
  pod: Fact<string> | null;
  etd: Fact<string> | null;
  eta: Fact<string> | null;
  atd: Fact<string> | null;
  cargoCutoff: Fact<string> | null;
  docCutoff: Fact<string> | null;
  periodStart: Fact<string> | null;
  periodEnd: Fact<string> | null;
  equipment: Fact<{ count: number; type: string }> | null;
  quantity: Fact<{ value: number; unit: string }> | null;
  tolerancePct: Fact<number> | null;
  netKg: Fact<number> | null;
  grossKg: Fact<number> | null;
  packages: Fact<{ count: number; type: string | null }> | null;
  unitPrice: Fact<{ amount: number; currency: string; perUnit: string | null }> | null;
  totalAmount: Fact<{ amount: number; currency: string }> | null;
  balanceDue: Fact<{ amount: number; currency: string }> | null;
  incoterm: Fact<{ incoterm: string; place: string | null }> | null;
  paymentTerms: Fact<string> | null;
  quality: Fact<string> | null;
  commodityText: Fact<string> | null;
  commodityId: Fact<string> | null;
  originCountry: Fact<string> | null;
  requiredDocs: Fact<DocumentType[]> | null;
  seller: Fact<string> | null;
  buyer: Fact<string> | null;
  shipper: Fact<string> | null;
  consignee: Fact<string> | null;
  notify: Fact<string> | null;
  payer: Fact<string> | null;
  payee: Fact<string> | null;
  paymentAmount: Fact<{ amount: number; currency: string }> | null;
  valueDate: Fact<string> | null;
  bankReference: Fact<string> | null;
  ambiguities: string[];
};

function fact<T>(value: T, line: Line | null, certainty: 'explicit' | 'inferred' = 'explicit', confidence: 'high' | 'medium' | 'low' = 'high', note?: string): Fact<T> {
  return { value, evidence: line ? clip(line.text) : '', page: line?.page ?? null, certainty, confidence, ...(note ? { note } : {}) };
}

const L = {
  contractNo: [String.raw`contract\s*(?:no\.?|n[°o]\.?|number|ref(?:erence)?\.?)`, String.raw`(?:sales|purchase)\s+contract\s*(?:no\.?|n[°o]\.?|number)`, String.raw`contrat\s*(?:n[°o]\.?|num[ée]ro|r[ée]f[ée]rence)`, String.raw`r[ée]f[ée]rence\s+du\s+contrat`],
  bookingNo: [String.raw`booking\s*(?:no\.?|n[°o]\.?|number|ref(?:erence)?\.?|#)`, String.raw`(?:n[°o]\.?|num[ée]ro)\s+de\s+r[ée]servation`, String.raw`r[ée]servation\s*(?:n[°o]\.?|num[ée]ro)`],
  blNo: [String.raw`(?:B\/L|BL|bill\s+of\s+lading)\s*(?:no\.?|n[°o]\.?|number|ref(?:erence)?\.?|#)`, String.raw`(?:n[°o]\.?|num[ée]ro)\s+(?:de\s+|du\s+)?connaissement`, String.raw`connaissement\s*(?:n[°o]\.?|num[ée]ro)`],
  invoiceNo: [String.raw`(?:commercial\s+|proforma\s+)?invoice\s*(?:no\.?|n[°o]\.?|number|#)`, String.raw`facture\s*(?:commerciale\s*)?(?:n[°o]\.?|num[ée]ro)`],
  certificateNo: [String.raw`certificate\s*(?:no\.?|n[°o]\.?|number)`, String.raw`(?:n[°o]\.?|num[ée]ro)\s+(?:du\s+)?certificat`, String.raw`certificat\s*(?:n[°o]\.?|num[ée]ro)`, String.raw`packing\s+list\s*(?:no\.?|n[°o]\.?|number)`, String.raw`(?:document|reference|ref)\s*(?:no\.?|n[°o]\.?|number)`],
  date: [String.raw`date`, String.raw`dated`, String.raw`date\s+of\s+issue`, String.raw`issue\s+date`, String.raw`date\s+of\s+contract`, String.raw`contract\s+date`, String.raw`invoice\s+date`, String.raw`date\s+d['’][ée]mission`, String.raw`date\s+du\s+contrat`, String.raw`date\s+de\s+la\s+facture`, String.raw`fait\s+(?:à\s+[A-Za-zÀ-ÿ' -]+,\s*)?le`],
  vessel: [String.raw`vessel\s*\/\s*voy(?:age)?\.?`, String.raw`vessel\s+and\s+voyage`, String.raw`(?:ocean\s+)?vessel(?:\s+name)?`, String.raw`navire\s*\/\s*voyage`, String.raw`(?:nom\s+du\s+)?navire`],
  voyage: [String.raw`voy(?:age)?\.?\s*(?:no\.?|n[°o]\.?|number)?`, String.raw`(?:n[°o]\.?|num[ée]ro)\s+de\s+voyage`],
  shippingLine: [String.raw`shipping\s+line`, String.raw`carrier`, String.raw`ocean\s+carrier`, String.raw`compagnie\s+maritime`, String.raw`armateur`],
  pol: [String.raw`port\s+of\s+loading`, String.raw`POL`, String.raw`loading\s+port`, String.raw`port\s+de\s+chargement`, String.raw`port\s+d['’]embarquement`],
  pod: [String.raw`port\s+of\s+discharge`, String.raw`POD`, String.raw`discharge\s+port`, String.raw`port\s+of\s+destination`, String.raw`port\s+de\s+d[ée]chargement`, String.raw`port\s+de\s+destination`, String.raw`port\s+de\s+d[ée]barquement`],
  etd: [String.raw`ETD(?:\s+[A-Za-zÀ-ÿ'’ ]{1,30})?`, String.raw`estimated\s+(?:time\s+of\s+)?departure(?:\s+[A-Za-zÀ-ÿ ]{1,30})?`, String.raw`date\s+de\s+d[ée]part\s+pr[ée]vue`, String.raw`d[ée]part\s+pr[ée]vu`],
  eta: [String.raw`ETA(?:\s+[A-Za-zÀ-ÿ'’ ]{1,30})?`, String.raw`estimated\s+(?:time\s+of\s+)?arrival(?:\s+[A-Za-zÀ-ÿ ]{1,30})?`, String.raw`date\s+d['’]arriv[ée]e\s+pr[ée]vue`, String.raw`arriv[ée]e\s+pr[ée]vue`],
  atd: [String.raw`ATD(?:\s+[A-Za-zÀ-ÿ ]{1,30})?`, String.raw`actual\s+(?:time\s+of\s+)?departure`, String.raw`sailed(?:\s+on)?`, String.raw`date\s+de\s+d[ée]part\s+effectif`],
  cargoCutoff: [String.raw`cargo\s+cut-?\s?off`, String.raw`CY\s+cut-?\s?off`, String.raw`cut-?\s?off\s+(?:cargo|CY|marchandises?)`, String.raw`cl[ôo]ture\s+(?:des\s+)?marchandises`, String.raw`cl[ôo]ture\s+CY`],
  docCutoff: [String.raw`(?:VGM\s*\/\s*)?(?:documentation|documents?|doc|SI|shipping\s+instructions?)\s+cut-?\s?off`, String.raw`VGM\s+cut-?\s?off`, String.raw`cut-?\s?off\s+(?:documentaire|documents?|VGM|SI)`, String.raw`cl[ôo]ture\s+documentaire`],
  period: [String.raw`shipment\s+period`, String.raw`period\s+of\s+shipment`, String.raw`time\s+of\s+shipment`, String.raw`shipment`, String.raw`p[ée]riode\s+d['’]embarquement`, String.raw`p[ée]riode\s+d['’]exp[ée]dition`, String.raw`embarquement`],
  equipment: [String.raw`equipment`, String.raw`containers?`, String.raw`container\s+type`, String.raw`number\s+of\s+containers`, String.raw`[ée]quipement`, String.raw`conteneurs?`],
  quantity: [String.raw`(?:contract\s+|total\s+|net\s+)?quantity(?:\s+shipped)?`, String.raw`qty`, String.raw`quantit[ée](?:\s+totale)?`],
  netWeight: [String.raw`(?:total\s+)?net{1,2}\s+weight`, String.raw`net\s+wt\.?`, String.raw`poids\s+net(?:\s+total)?`],
  grossWeight: [String.raw`(?:total\s+)?gross\s+weight`, String.raw`gross\s+wt\.?`, String.raw`poids\s+brut(?:\s+total)?`],
  packages: [String.raw`(?:total\s+)?(?:number\s+of\s+)?packages`, String.raw`no\.?\s+of\s+packages`, String.raw`(?:nombre\s+de\s+)?colis`, String.raw`(?:number\s+of\s+)?(?:bags|cartons)`],
  price: [String.raw`(?:unit\s+|contract\s+)?price`, String.raw`prix(?:\s+unitaire)?`],
  total: [String.raw`total\s+(?:contract\s+|invoice\s+)?(?:value|amount)`, String.raw`contract\s+value`, String.raw`invoice\s+total`, String.raw`total`, String.raw`montant\s+total`, String.raw`valeur\s+totale`, String.raw`total\s+facture`],
  balance: [String.raw`balance\s+(?:due|payable)`, String.raw`amount\s+due`, String.raw`solde\s+(?:d[ûu]|[àa]\s+payer)`, String.raw`montant\s+d[ûu]`],
  paymentTerms: [String.raw`payment\s+terms?`, String.raw`terms\s+of\s+payment`, String.raw`payment`, String.raw`conditions\s+de\s+paiement`, String.raw`modalit[ée]s\s+de\s+paiement`, String.raw`paiement`],
  quality: [String.raw`quality(?:\s+specifications?)?`, String.raw`specifications?`, String.raw`qualit[ée]`, String.raw`sp[ée]cifications?`],
  commodity: [String.raw`commodity`, String.raw`goods`, String.raw`description\s+of\s+goods`, String.raw`product`, String.raw`description`, String.raw`cargo`, String.raw`marchandises?`, String.raw`produit`, String.raw`d[ée]signation`],
  documents: [String.raw`(?:required\s+|shipping\s+)?documents(?:\s+required)?`, String.raw`documents\s+requis`],
  seller: [String.raw`seller`, String.raw`vendor`, String.raw`vendeur`],
  buyer: [String.raw`buyer`, String.raw`purchaser`, String.raw`acheteur`],
  shipper: [String.raw`shipper`, String.raw`exporter`, String.raw`chargeur`, String.raw`exportateur`, String.raw`exp[ée]diteur`],
  consignee: [String.raw`consignee`, String.raw`destinataire`, String.raw`importer`, String.raw`importateur`],
  notify: [String.raw`notify(?:\s+party)?`, String.raw`partie\s+[àa]\s+notifier`],
  payer: [String.raw`ordering\s+customer`, String.raw`payer`, String.raw`remitter`, String.raw`donneur\s+d['’]ordre`],
  payee: [String.raw`beneficiary(?:\s+customer)?`, String.raw`payee`, String.raw`b[ée]n[ée]ficiaire`],
  paymentAmount: [String.raw`(?:transfer\s+|instructed\s+|payment\s+)?amount(?:\s+paid)?`, String.raw`montant(?:\s+du\s+virement|\s+pay[ée])?`],
  valueDate: [String.raw`value\s+date`, String.raw`payment\s+date`, String.raw`date\s+of\s+payment`, String.raw`execution\s+date`, String.raw`date\s+de\s+valeur`, String.raw`date\s+d['’]ex[ée]cution`],
  bankRef: [String.raw`MT\s?103\s+(?:reference|ref\.?)`, String.raw`(?:bank|transaction|swift|payment)\s+reference`, String.raw`UETR`, String.raw`r[ée]f[ée]rence\s+(?:du\s+virement|bancaire|swift)`],
};

const DOC_NAME_RULES: [DocumentType, RegExp][] = [
  ['commercial_invoice', /\b(?:commercial\s+)?invoice|facture/i],
  ['packing_list', /packing\s+list|colisage/i],
  ['bill_of_lading', /bill\s+of\s+lading|\bB\/L\b|connaissement/i],
  ['certificate_of_origin', /certificate\s+of\s+origin|certificat\s+d['’]origine/i],
  ['phytosanitary_certificate', /phyto/i],
  ['fumigation_certificate', /fumigation/i],
  ['weight_certificate', /weight\s+certificate|certificate\s+of\s+weight|certificat\s+de\s+poids/i],
  ['quality_certificate', /quality\s+certificate|certificate\s+of\s+quality|certificat\s+de\s+qualit/i],
  ['inspection_certificate', /inspection\s+certificate|certificat\s+d['’]inspection/i],
  ['certificate_of_analysis', /certificate\s+of\s+analysis|certificat\s+d['’]analyse/i],
  ['safety_data_sheet', /safety\s+data\s+sheet|MSDS|fiche\s+de\s+donn/i],
  ['insurance_certificate', /insurance|assurance/i],
];

export function documentTypesIn(value: string): DocumentType[] {
  const out: DocumentType[] = [];
  for (const part of value.split(/[,;]|\band\b|\bet\b/i)) {
    const t = DOC_NAME_RULES.find(([, re]) => re.test(part))?.[0];
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export function parseIncoterm(text: string): { incoterm: string; place: string | null } | null {
  const re = new RegExp(String.raw`\b(${INCOTERMS.join('|')})\b(?:\s+(?:Incoterms?\s*20\d\d\s*)?([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’\- ]{1,40}?))?(?=\s*(?:\(|,|;|\.|$|\bIncoterms\b|\bport\b|\bper\b))`);
  const m = re.exec(text);
  if (!m) return null;
  let place = m[2]?.trim() || null;
  if (place && /^(?:incoterms?|basis|terms?|price)$/i.test(place)) place = null;
  return { incoterm: m[1], place };
}

/** Commodity from the text, using the commodity catalogue ids of the default configuration. */
export function detectCommodity(text: string): string | null {
  if (/\bCNSL\b|cashew\s+nut\s+shell\s+liquid|baume\s+de\s+cajou/i.test(text)) return 'CY-CNSL';
  if (/raw\s+cashew|cashew\s+nuts?\s+in\s+shell|\bRCN\b|noix\s+de\s+cajou\s+brutes?/i.test(text)) return 'CY-RCN';
  if (/cashew\s+kernels?|amandes?\s+de\s+cajou|\bW{1,2}\d{3}\b/i.test(text)) return 'CY-KERNEL';
  return null;
}

function amountIn(value: string): { amount: number; currency: string; perUnit: string | null; raw: string } | null {
  const found = findAmounts(value);
  return found[0] ?? null;
}

function weightKg(value: string): { kg: number; converted: boolean } | null {
  const q = findQuantities(value);
  const kg = q.find((x) => x.unit === 'kg');
  if (kg) return { kg: kg.value, converted: false };
  const mt = q.find((x) => x.unit === 'MT');
  if (mt) return { kg: round(mt.value * 1000, 3), converted: true };
  return null;
}

function splitVessel(value: string): { vessel: string; voyage: string | null } {
  const v = value.replace(/\(IMO[^)]*\)/i, '').trim();
  const m = /^(.+?)\s*(?:\/|\bvoy(?:age)?\.?(?:\s*no\.?)?\b|\bV\.)\s*([A-Z0-9-]{2,12})\s*$/i.exec(v);
  if (m) return { vessel: m[1].trim().replace(/[,;/]+$/, ''), voyage: m[2].trim() };
  return { vessel: v.replace(/[,;]+$/, ''), voyage: null };
}

function cleanRef(v: string): string {
  return v.trim().replace(/^[#:\s]+/, '').split(/\s{2,}|\s+(?:dated|du|date)\b/i)[0].replace(/[.,;)]+$/, '').trim();
}

export function knownReferences(db: Db): { kind: KnownRefKind; value: string }[] {
  const out: { kind: KnownRefKind; value: string }[] = [];
  const add = (kind: KnownRefKind, v: string | null | undefined) => {
    if (v && v.trim().length >= 5) out.push({ kind, value: v.trim() });
  };
  for (const d of db.deals) add('deal', d.deal_reference);
  for (const c of db.contracts) add('contract', c.contract_reference);
  for (const b of db.bookings) add('booking', b.booking_reference);
  for (const s of db.shipments) add('bill_of_lading', s.bill_of_lading_reference);
  for (const d of db.documents) add('document', d.document_reference);
  for (const p of db.payments) add('payment', p.payment_reference);
  return out;
}

export function extractFacts(lines: Line[], db: Db, opts: { dealPrefixes: string[]; type: DocumentType }): Facts {
  const text = lines.map((l) => l.text).join('\n');
  const ambiguities: string[] = [];
  const lineOf = (needle: string): Line | null => lines.find((l) => l.text.includes(needle)) ?? null;
  const lv = (labels: string[], anywhere = false) => labelValue(lines, labels, { anywhere });

  // ---- references
  const labelledRefs = findLabelledReferences(text, opts.dealPrefixes).map((r) => ({ kind: r.kind, value: r.kind === 'deal' ? r.value.toUpperCase() : r.value, evidence: r.excerpt }));
  const dealRefs = labelledRefs.filter((r) => r.kind === 'deal').map((r) => fact(r.value, lineOf(r.value) ?? lines.find((l) => l.text.toUpperCase().includes(r.value)) ?? null));
  const knownMap = new Map<string, KnownRefKind[]>();
  for (const k of knownReferences(db)) knownMap.set(k.value, [...(knownMap.get(k.value) ?? []), k.kind]);
  const knownRefs: Facts['knownRefs'] = [];
  for (const f of findKnownValues(text, [...knownMap.keys()])) {
    for (const kind of new Set(knownMap.get(f.value) ?? [])) knownRefs.push({ kind, value: f.value, evidence: f.excerpt });
  }

  // ---- document reference by type
  const refLabels =
    opts.type === 'purchase_contract' || opts.type === 'sales_contract' || opts.type === 'contract_amendment'
      ? L.contractNo
      : opts.type === 'booking_confirmation' || opts.type === 'booking_request'
        ? L.bookingNo
        : opts.type === 'bill_of_lading'
          ? L.blNo
          : opts.type === 'commercial_invoice' || opts.type === 'proforma_invoice'
            ? L.invoiceNo
            : opts.type === 'payment_proof'
              ? L.bankRef
              : L.certificateNo;
  const refHit = lv(refLabels);
  const documentReference = refHit ? fact(cleanRef(refHit.value), refHit.line) : null;

  // ---- dates
  let documentDate: Fact<string> | null = null;
  const dateHit = lv(L.date);
  if (dateHit) {
    const d = readDate(dateHit.value);
    if (d.iso) documentDate = fact(d.iso, dateHit.line);
    else if (d.ambiguous) ambiguities.push(`Document date “${d.raw}” could be read two ways (day/month); it was left empty.`);
  }
  const dateFact = (labels: string[], name: string): Fact<string> | null => {
    const hit = lv(labels);
    if (!hit) return null;
    const d = readDate(hit.value);
    if (d.iso) return fact(d.iso, hit.line);
    if (d.ambiguous) ambiguities.push(`${name} “${d.raw}” could be read two ways (day/month); it was left empty.`);
    else if (d.approximate) ambiguities.push(`${name} is approximate (“${clip(hit.value, 60)}”); no exact date was set.`);
    return null;
  };
  const etd = dateFact(L.etd, 'ETD');
  const eta = dateFact(L.eta, 'ETA');
  const atd = dateFact(L.atd, 'Departure date');
  const cargoCutoff = dateFact(L.cargoCutoff, 'Cargo cut-off');
  const docCutoff = dateFact(L.docCutoff, 'Documentation cut-off');

  let periodStart: Fact<string> | null = null;
  let periodEnd: Fact<string> | null = null;
  const periodHit = lv(L.period);
  if (periodHit && !/\b(?:cut-?off|ETD|ETA)\b/i.test(periodHit.value)) {
    const dates = readDates(periodHit.value);
    if (dates.length >= 2) {
      periodStart = fact(dates[0], periodHit.line);
      periodEnd = fact(dates[dates.length - 1], periodHit.line);
    } else {
      const d = readDate(periodHit.value);
      if (d.ambiguous) ambiguities.push(`Shipment period “${d.raw}” could be read two ways (day/month); it was left empty.`);
      else if (d.approximate || dates.length === 1) ambiguities.push(`Shipment period is stated as “${clip(periodHit.value, 60)}”; no exact start and end dates were set.`);
    }
  }

  // ---- transport
  let vessel: Fact<string> | null = null;
  let voyage: Fact<string> | null = null;
  const vesselHit = lv(L.vessel);
  if (vesselHit) {
    const sv = splitVessel(vesselHit.value);
    if (sv.vessel) vessel = fact(sv.vessel.toUpperCase() === sv.vessel ? sv.vessel : sv.vessel, vesselHit.line);
    if (sv.voyage) voyage = fact(sv.voyage, vesselHit.line);
  }
  if (!voyage) {
    const voyHit = lv(L.voyage);
    if (voyHit) voyage = fact(cleanRef(voyHit.value), voyHit.line);
  }
  const imoFound = findImoNumbers(text);
  const imo = imoFound.length ? fact(imoFound[0].value, lineOf(imoFound[0].value), 'explicit', imoFound[0].valid ? 'high' : 'low') : null;
  if (imoFound.some((i) => !i.valid)) ambiguities.push(`IMO number ${imoFound.find((i) => !i.valid)!.value} fails its check digit.`);
  const lineHit = lv(L.shippingLine);
  const shippingLine = lineHit ? fact(lineHit.value, lineHit.line) : null;

  const portFact = (labels: string[]): Fact<string> | null => {
    const hit = lv(labels);
    if (!hit) return null;
    const p = findPort(hit.value);
    return p ? fact(p.code, hit.line) : fact(hit.value, hit.line, 'explicit', 'medium', 'port not in the catalogue');
  };
  const pol = portFact(L.pol);
  const pod = portFact(L.pod);

  // ---- equipment and containers
  let equipment: Facts['equipment'] = null;
  const eqRe = /(\d{1,3})\s*[x×]\s*(20|40|45)\s*['’′]?\s*(HC|HQ|GP|DV|RF|ST|FT|OT)?\b/i;
  const eqLine = lines.find((l) => eqRe.test(l.text));
  if (eqLine) {
    const m = eqRe.exec(eqLine.text)!;
    equipment = fact({ count: Number(m[1]), type: `${m[2]}'${m[3] ? ` ${m[3].toUpperCase() === 'HQ' ? 'HC' : m[3].toUpperCase()}` : ''}` }, eqLine);
  }
  const containers: ContainerFact[] = findContainerNumbers(text).map((c) => {
    const line = lines.find((l) => l.text.replace(/[\s-]/g, '').includes(c.value)) ?? null;
    let seal: string | null = null;
    let packages: number | null = null;
    let netKg: number | null = null;
    let grossKg: number | null = null;
    if (line) {
      const s = /\bseal(?:\s*(?:no\.?|n[°o]\.?|number))?\s*[:#]?\s*([A-Z0-9-]{4,20})/i.exec(line.text) ?? /\bscell[ée]\s*[:#]?\s*([A-Z0-9-]{4,20})/i.exec(line.text);
      if (s) seal = s[1];
      const pk = /(\d[\d,.\s]*)\s*(?:cartons|bags|jute\s+bags|sacs|packages|colis|flexitanks?)\b/i.exec(line.text);
      if (pk) packages = parseNumber(pk[1].trim());
      const nw = /\b(?:net|N\.?W\.?)\s*[:]?\s*(\d[\d,.\s]*)\s*kgs?\b/i.exec(line.text);
      if (nw) netKg = parseNumber(nw[1].trim());
      const gw = /\b(?:gross|G\.?W\.?)\s*[:]?\s*(\d[\d,.\s]*)\s*kgs?\b/i.exec(line.text);
      if (gw) grossKg = parseNumber(gw[1].trim());
    }
    return { number: c.value, valid: c.valid, evidence: line ? clip(line.text) : c.excerpt, page: line?.page ?? null, seal, packages, netKg, grossKg };
  });
  for (const c of containers.filter((x) => !x.valid)) ambiguities.push(`Container number ${c.number} fails the ISO 6346 check digit; check it on the document.`);

  // ---- quantities and weights
  let quantity: Facts['quantity'] = null;
  const qHit = lv(L.quantity);
  if (qHit) {
    const q = findQuantities(qHit.value);
    const best = q.find((x) => x.unit === 'MT') ?? q.find((x) => x.unit === 'kg') ?? q.find((x) => x.unit === 'lb') ?? null;
    if (best) quantity = fact({ value: best.value, unit: best.unit }, qHit.line);
    else if (/\d/.test(qHit.value)) ambiguities.push(`Quantity “${clip(qHit.value, 60)}” has no clear unit or number format; it was left empty.`);
  }
  let tolerancePct: Facts['tolerancePct'] = null;
  const tolRe = /(\d+(?:[.,]\d+)?)\s*%\s*(?:more\s+or\s+less|\+\/-|\+\/−|plus\s+ou\s+moins|MOL[SC]O)|(?:more\s+or\s+less|\+\/-|plus\s+ou\s+moins)\s*(\d+(?:[.,]\d+)?)\s*%/i;
  const tolLine = lines.find((l) => tolRe.test(l.text));
  if (tolLine) {
    const m = tolRe.exec(tolLine.text)!;
    tolerancePct = fact(Number((m[1] ?? m[2]).replace(',', '.')), tolLine);
  }
  const weightFact = (labels: string[]): Fact<number> | null => {
    const hit = lv(labels);
    if (!hit) return null;
    const w = weightKg(hit.value);
    if (!w) {
      if (/\d/.test(hit.value)) ambiguities.push(`Weight “${clip(hit.value, 60)}” has no clear unit or number format; it was left empty.`);
      return null;
    }
    return fact(w.kg, hit.line, 'explicit', 'high', w.converted ? 'converted from MT' : undefined);
  };
  const netKg = weightFact(L.netWeight);
  const grossKg = weightFact(L.grossWeight);
  let packages: Facts['packages'] = null;
  const pkHit = lv(L.packages);
  if (pkHit) {
    const m = /^(\d[\d,.\s]*?)\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s]*?)?(?:\s+(?:of|de)\s+.*)?$/.exec(pkHit.value);
    const n = m ? parseNumber(m[1].trim()) : null;
    if (n !== null) packages = fact({ count: n, type: m?.[2]?.trim() || null }, pkHit.line);
  }

  // ---- prices and amounts
  let unitPrice: Facts['unitPrice'] = null;
  let incoterm: Facts['incoterm'] = null;
  const priceHit = lv(L.price);
  if (priceHit) {
    const a = amountIn(priceHit.value);
    if (a) {
      unitPrice = fact({ amount: a.amount, currency: a.currency, perUnit: a.perUnit }, priceHit.line);
      if (/(?:^|[^A-Z])\$/.test(a.raw) && !/US\$|USD/.test(a.raw)) ambiguities.push(`Price written with “$” only; the currency was read as USD — check it.`);
    } else if (/\d/.test(priceHit.value)) ambiguities.push(`Price “${clip(priceHit.value, 60)}” has no clear currency or number format; it was left empty.`);
    const inc = parseIncoterm(priceHit.value);
    if (inc) incoterm = fact(inc, priceHit.line);
  }
  if (!incoterm) {
    const incLine = lines.find((l) => parseIncoterm(l.text) && /incoterm|basis|terms?|price|prix|delivery|livraison/i.test(l.text)) ?? lines.find((l) => parseIncoterm(l.text));
    if (incLine) incoterm = fact(parseIncoterm(incLine.text)!, incLine);
  }
  const amountFact = (labels: string[]): Fact<{ amount: number; currency: string }> | null => {
    const hit = lv(labels);
    if (!hit) return null;
    const a = amountIn(hit.value);
    return a ? fact({ amount: a.amount, currency: a.currency }, hit.line) : null;
  };
  const totalAmount = amountFact(L.total);
  const balanceDue = amountFact(L.balance);

  // ---- terms and descriptions
  const textFact = (labels: string[]): Fact<string> | null => {
    const hit = lv(labels);
    return hit ? fact(hit.value, hit.line) : null;
  };
  const paymentTerms = textFact(L.paymentTerms);
  const quality = textFact(L.quality);
  const commodityHit = lv(L.commodity);
  const commodityText = commodityHit ? fact(commodityHit.value, commodityHit.line) : null;
  const commodityId = (() => {
    const fromLabel = commodityHit ? detectCommodity(commodityHit.value) : null;
    if (fromLabel) return fact(fromLabel, commodityHit!.line, 'explicit', 'high');
    const any = detectCommodity(text);
    if (any) {
      const l = lines.find((x) => detectCommodity(x.text) === any) ?? null;
      return fact(any, l, 'explicit', 'medium');
    }
    return null;
  })();
  const originRe = /\b(C[ôo]te d['’]Ivoire|Ivory Coast|Ghana|Nigeria|Benin|B[ée]nin|Togo|Guinea-Bissau|Guin[ée]e-Bissau|Tanzania|Mozambique|Senegal|S[ée]n[ée]gal|Burkina Faso|Mali)\s+origin\b|\borigin\s*[:]?\s*(C[ôo]te d['’]Ivoire|Ivory Coast|Ghana|Nigeria|Benin|Togo|Guinea-Bissau|Tanzania)\b|\bcountry\s+of\s+origin\s*[:]\s*([A-Za-zÀ-ÿ'’ -]{3,40})|\borigine\s*[:]?\s*(C[ôo]te d['’]Ivoire|Ghana|Nigeria|B[ée]nin|Togo)/i;
  const originLine = lines.find((l) => originRe.test(l.text));
  let originCountry: Fact<string> | null = null;
  if (originLine) {
    const m = originRe.exec(originLine.text)!;
    let c = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (/^c[ôo]te d['’]ivoire$|^ivory coast$/i.test(c)) c = "Côte d'Ivoire";
    if (c) originCountry = fact(c, originLine);
  }
  let requiredDocs: Facts['requiredDocs'] = null;
  const docsHit = lv(L.documents);
  if (docsHit) {
    const types = documentTypesIn(docsHit.value);
    if (types.length) requiredDocs = fact(types, docsHit.line);
  }

  // ---- parties
  const seller = textFact(L.seller);
  const buyer = textFact(L.buyer);
  const shipper = textFact(L.shipper);
  const consignee = textFact(L.consignee);
  const notify = textFact(L.notify);
  const payer = textFact(L.payer);
  const payee = textFact(L.payee);

  // ---- payments
  let paymentAmount: Facts['paymentAmount'] = null;
  for (const hit of allLabelValues(lines, L.paymentAmount)) {
    const a = amountIn(hit.value);
    if (a) {
      paymentAmount = fact({ amount: a.amount, currency: a.currency }, hit.line);
      break;
    }
  }
  const valueDate = dateFact(L.valueDate, 'Value date');
  const brHit = lv(L.bankRef);
  const bankReference = brHit ? fact(cleanRef(brHit.value), brHit.line) : null;

  return {
    documentReference,
    documentDate,
    dealRefs,
    labelledRefs,
    knownRefs,
    containers,
    vessel,
    voyage,
    imo,
    shippingLine,
    pol,
    pod,
    etd,
    eta,
    atd,
    cargoCutoff,
    docCutoff,
    periodStart,
    periodEnd,
    equipment,
    quantity,
    tolerancePct,
    netKg,
    grossKg,
    packages,
    unitPrice,
    totalAmount,
    balanceDue,
    incoterm,
    paymentTerms,
    quality,
    commodityText,
    commodityId,
    originCountry,
    requiredDocs,
    seller,
    buyer,
    shipper,
    consignee,
    notify,
    payer,
    payee,
    paymentAmount,
    valueDate,
    bankReference,
    ambiguities,
  };
}
