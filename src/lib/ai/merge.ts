/**
 * Merges Claude's extraction into the deterministic facts.
 *  - The AI never overrides an explicit deterministic value: disagreements become ambiguities and
 *    the AI reading is kept as an alternative.
 *  - The AI fills only what the text-based reading could not find (scans, unusual layouts).
 *  - Events the AI reports without an explicit sentence found by TradeDesk stay "inferred".
 */
import { isISODate } from '../dates';
import type { Db } from '../domain/schemas';
import { findKnownValues, findLabelledReferences, isValidContainerNumber, normaliseContainerNumber } from '../engine/identifiers';
import { findPort } from '../tracking/ports';
import type { AppSettings } from '../settings';
import { detectCommodity, knownReferences, type Fact, type Facts } from '../pipeline/facts';
import { clip } from '../pipeline/text';
import type { DetectedEvent } from '../pipeline/types';
import type { AiExtraction } from './schema';

type AiField = AiExtraction['document_reference'];

function f<T>(value: T, excerpt: string | null, page: number | null, certainty: 'explicit' | 'inferred' = 'explicit'): Fact<T> {
  return { value, evidence: excerpt ? `AI: “${clip(excerpt, 200)}”` : 'AI reading', page, certainty, confidence: certainty === 'explicit' ? 'medium' : 'low' };
}

function fromField(x: AiField | null | undefined): Fact<string> | null {
  if (!x || !x.value || !x.value.trim()) return null;
  return f(x.value.trim(), x.source_excerpt, x.page, x.certainty);
}

function kg(value: number | null, unit: string | null): number | null {
  if (value === null) return null;
  const u = (unit ?? '').toLowerCase();
  if (/^(?:kg|kgs|kilo)/.test(u)) return value;
  if (/^(?:mt|t|ton|tonne|metric)/.test(u)) return Math.round(value * 1000 * 1000) / 1000;
  return null;
}

function unitOf(unit: string | null): string | null {
  const u = (unit ?? '').toLowerCase().trim();
  if (/^(?:mt|metric\s+tons?|tonnes?|m\/t)$/.test(u)) return 'MT';
  if (/^(?:kg|kgs|kilograms?)$/.test(u)) return 'kg';
  if (/^(?:lb|lbs|pounds?)$/.test(u)) return 'lb';
  return null;
}

export function aiToFacts(ai: AiExtraction, db: Db, settings: AppSettings): Facts {
  const excerpts = [
    ai.document_reference.source_excerpt,
    ...ai.field_evidence.map((x) => `${x.source_excerpt ?? ''} ${x.value ?? ''}`),
    ...ai.contract_references.map((r) => r.value),
    ...ai.booking_references.map((r) => r.value),
    ...ai.bill_of_lading_references.map((r) => r.value),
  ]
    .filter(Boolean)
    .join('\n');
  const prefixes = [...new Set([settings.reference_prefix, 'TD', 'DEMO'])];
  const dealRefs = findLabelledReferences(excerpts, prefixes)
    .filter((r) => r.kind === 'deal')
    .map((r) => f(r.value.toUpperCase(), r.excerpt, null));
  const labelledRefs: Facts['labelledRefs'] = [
    ...ai.contract_references.map((r) => ({ kind: 'contract' as const, value: r.value, evidence: r.source_excerpt ?? r.value })),
    ...ai.booking_references.map((r) => ({ kind: 'booking' as const, value: r.value, evidence: r.source_excerpt ?? r.value })),
    ...ai.bill_of_lading_references.map((r) => ({ kind: 'bill_of_lading' as const, value: r.value, evidence: r.source_excerpt ?? r.value })),
  ];
  const known = knownReferences(db);
  const knownRefs: Facts['knownRefs'] = findKnownValues(`${excerpts}\n${labelledRefs.map((r) => r.value).join('\n')}`, [...new Set(known.map((k) => k.value))]).flatMap((v) =>
    known.filter((k) => k.value === v.value).map((k) => ({ kind: k.kind, value: k.value, evidence: v.excerpt })),
  );
  const date = (kind: AiExtraction['shipment_dates'][number]['kind']): Fact<string> | null => {
    const d = ai.shipment_dates.find((x) => x.kind === kind && x.date_iso && !x.approximate && isISODate(x.date_iso));
    return d ? f(d.date_iso as string, d.source_excerpt ?? d.raw_text, d.page) : null;
  };
  const loc = (kind: AiExtraction['locations'][number]['kind']): Fact<string> | null => {
    const l = ai.locations.find((x) => x.kind === kind);
    if (!l) return null;
    const p = findPort(l.name);
    return f(p?.code ?? l.name, l.source_excerpt, null);
  };
  const qty = ai.quantities.find((q) => (q.kind === 'contract_quantity' || q.kind === 'shipped_quantity') && q.value !== null && !q.approximate && unitOf(q.unit));
  const net = ai.quantities.find((q) => q.kind === 'net_weight' && kg(q.value, q.unit) !== null);
  const gross = ai.quantities.find((q) => q.kind === 'gross_weight' && kg(q.value, q.unit) !== null);
  const pk = ai.quantities.find((q) => q.kind === 'packages' && q.value !== null);
  const eq = ai.quantities.find((q) => q.kind === 'containers' && q.value !== null);
  const price = ai.prices.find((p) => p.kind === 'unit_price' && p.amount !== null && p.currency);
  const total = ai.prices.find((p) => p.kind === 'total_value' && p.amount !== null && p.currency);
  const balance = ai.prices.find((p) => p.kind === 'balance_due' && p.amount !== null && p.currency);
  const inc = ai.incoterms[0];
  const party = (...roles: AiExtraction['companies'][number]['role'][]): Fact<string> | null => {
    const c = ai.companies.find((x) => roles.includes(x.role));
    return c ? f([c.name, c.address].filter(Boolean).join(', '), c.source_excerpt, c.page) : null;
  };
  const pay = ai.payment_information.find((p) => (p.kind === 'payment_made' || p.kind === 'payment_received') && p.amount !== null && p.currency);
  const terms = ai.payment_information.find((p) => p.kind === 'payment_terms' && p.text);
  const commodity = fromField(ai.commodity);
  const containers: Facts['containers'] = ai.container_numbers.map((c) => {
    const number = normaliseContainerNumber(c.number);
    return { number, valid: isValidContainerNumber(number), evidence: c.source_excerpt ? `AI: “${clip(c.source_excerpt, 160)}”` : 'AI reading', page: c.page, seal: c.seal_number, packages: c.packages, netKg: c.net_weight_kg, grossKg: c.gross_weight_kg };
  });
  return {
    documentReference: fromField(ai.document_reference),
    documentDate: ai.document_date.value && isISODate(ai.document_date.value) ? fromField(ai.document_date) : null,
    dealRefs,
    labelledRefs,
    knownRefs,
    containers,
    vessel: fromField(ai.transport.vessel_name),
    voyage: fromField(ai.transport.voyage_number),
    imo: null,
    shippingLine: fromField(ai.transport.shipping_line),
    pol: loc('port_of_loading'),
    pod: loc('port_of_discharge'),
    etd: date('etd'),
    eta: date('eta'),
    atd: date('actual_departure'),
    cargoCutoff: date('cargo_cutoff'),
    docCutoff: date('documentation_cutoff'),
    periodStart: date('shipment_period_start'),
    periodEnd: date('shipment_period_end'),
    equipment: eq && eq.value !== null ? f({ count: eq.value, type: eq.unit ?? '' }, eq.source_excerpt, eq.page) : null,
    quantity: qty ? f({ value: qty.value as number, unit: unitOf(qty.unit) as string }, qty.source_excerpt, qty.page) : null,
    tolerancePct: null,
    netKg: net ? f(kg(net.value, net.unit) as number, net.source_excerpt, net.page) : null,
    grossKg: gross ? f(kg(gross.value, gross.unit) as number, gross.source_excerpt, gross.page) : null,
    packages: pk ? f({ count: pk.value as number, type: pk.package_type }, pk.source_excerpt, pk.page) : null,
    unitPrice: price ? f({ amount: price.amount as number, currency: (price.currency as string).toUpperCase(), perUnit: unitOf(price.per_unit) }, price.source_excerpt, price.page) : null,
    totalAmount: total ? f({ amount: total.amount as number, currency: (total.currency as string).toUpperCase() }, total.source_excerpt, total.page) : null,
    balanceDue: balance ? f({ amount: balance.amount as number, currency: (balance.currency as string).toUpperCase() }, balance.source_excerpt, balance.page) : null,
    incoterm: inc ? f({ incoterm: inc.incoterm.toUpperCase(), place: inc.named_place }, inc.source_excerpt, null) : null,
    paymentTerms: terms ? f(terms.text as string, terms.source_excerpt, null) : null,
    quality: ai.quality_specifications.length ? f(ai.quality_specifications.map((q) => `${q.parameter} ${q.value}${q.unit ? ` ${q.unit}` : ''}`).join('; '), ai.quality_specifications[0].source_excerpt, null) : null,
    commodityText: commodity,
    commodityId: commodity && detectCommodity(commodity.value) ? f(detectCommodity(commodity.value) as string, ai.commodity.source_excerpt, ai.commodity.page) : null,
    originCountry: loc('country_of_origin'),
    requiredDocs: ai.required_documents.length ? f(ai.required_documents.map((d) => d.document_type), ai.required_documents[0].source_excerpt, null) : null,
    seller: party('seller'),
    buyer: party('buyer'),
    shipper: party('shipper'),
    consignee: party('consignee'),
    notify: party('notify_party'),
    payer: pay?.payer ? f(pay.payer, pay.source_excerpt, null) : party('payer'),
    payee: pay?.payee ? f(pay.payee, pay.source_excerpt, null) : party('payee'),
    paymentAmount: pay ? f({ amount: pay.amount as number, currency: (pay.currency as string).toUpperCase() }, pay.source_excerpt, null) : null,
    valueDate: pay?.date_iso && isISODate(pay.date_iso) ? f(pay.date_iso, pay.source_excerpt, null) : null,
    bankReference: pay?.bank_reference ? f(pay.bank_reference, pay.source_excerpt, null) : null,
    ambiguities: [],
  };
}

const SCALAR_KEYS = [
  'documentReference',
  'documentDate',
  'vessel',
  'voyage',
  'imo',
  'shippingLine',
  'pol',
  'pod',
  'etd',
  'eta',
  'atd',
  'cargoCutoff',
  'docCutoff',
  'periodStart',
  'periodEnd',
  'equipment',
  'quantity',
  'tolerancePct',
  'netKg',
  'grossKg',
  'packages',
  'unitPrice',
  'totalAmount',
  'balanceDue',
  'incoterm',
  'paymentTerms',
  'quality',
  'commodityText',
  'commodityId',
  'originCountry',
  'requiredDocs',
  'seller',
  'buyer',
  'shipper',
  'consignee',
  'notify',
  'payer',
  'payee',
  'paymentAmount',
  'valueDate',
  'bankReference',
] as const;

const LABELS: Partial<Record<(typeof SCALAR_KEYS)[number], string>> = {
  documentReference: 'the reference',
  documentDate: 'the document date',
  vessel: 'the vessel',
  voyage: 'the voyage',
  pol: 'the port of loading',
  pod: 'the port of discharge',
  etd: 'the ETD',
  eta: 'the ETA',
  quantity: 'the quantity',
  netKg: 'the net weight',
  grossKg: 'the gross weight',
  packages: 'the packages',
  unitPrice: 'the price',
  totalAmount: 'the total',
  incoterm: 'the Incoterm',
  paymentAmount: 'the payment amount',
  valueDate: 'the value date',
};

function show(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return String(v);
  const o = v as Record<string, unknown>;
  if ('amount' in o) return `${o.currency ?? ''} ${o.amount}${o.perUnit ? `/${o.perUnit}` : ''}`.trim();
  if ('incoterm' in o) return `${o.incoterm}${o.place ? ` ${o.place}` : ''}`;
  if ('count' in o) return `${o.count} ${o.type ?? ''}`.trim();
  if ('value' in o && 'unit' in o) return `${o.value} ${o.unit}`;
  if (Array.isArray(v)) return v.join(', ');
  return JSON.stringify(v);
}

function same(a: unknown, b: unknown): boolean {
  const na = show(a).toUpperCase().replace(/\s+/g, ' ').trim();
  const nb = show(b).toUpperCase().replace(/\s+/g, ' ').trim();
  if (na === nb) return true;
  const x = Number(na.replace(/[^0-9.]/g, ''));
  const y = Number(nb.replace(/[^0-9.]/g, ''));
  return Number.isFinite(x) && Number.isFinite(y) && x !== 0 && Math.abs(x - y) < 0.001 && na.replace(/[0-9.,\s]/g, '') === nb.replace(/[0-9.,\s]/g, '');
}

export function mergeFacts(det: Facts, ai: Facts): { facts: Facts; disagreements: string[] } {
  const out = { ...det } as Facts;
  const disagreements: string[] = [];
  const rec = out as unknown as Record<string, Fact<unknown> | null>;
  const aiRec = ai as unknown as Record<string, Fact<unknown> | null>;
  for (const k of SCALAR_KEYS) {
    const d = rec[k];
    const a = aiRec[k];
    if (!a) continue;
    if (!d) {
      rec[k] = a;
      continue;
    }
    if (!same(d.value, a.value)) {
      rec[k] = { ...d, alternatives: [...(d.alternatives ?? []), `AI: ${show(a.value)}`] };
      disagreements.push(`AI read ${LABELS[k] ?? k} as “${show(a.value)}”; the text reads “${show(d.value)}”. The text reading is kept.`);
    }
  }
  const union = <T>(a: T[], b: T[], key: (x: T) => string) => {
    const seen = new Set(a.map(key));
    return [...a, ...b.filter((x) => !seen.has(key(x)))];
  };
  out.dealRefs = union(det.dealRefs, ai.dealRefs, (x) => x.value);
  out.labelledRefs = union(det.labelledRefs, ai.labelledRefs, (x) => `${x.kind}:${x.value.toUpperCase()}`);
  out.knownRefs = union(det.knownRefs, ai.knownRefs, (x) => `${x.kind}:${x.value}`);
  out.containers = union(det.containers, ai.containers, (x) => x.number);
  for (const c of ai.containers.filter((x) => !x.valid && !det.containers.some((d) => d.number === x.number))) disagreements.push(`AI read container ${c.number}, which fails the ISO 6346 check digit.`);
  out.ambiguities = det.ambiguities;
  return { facts: out, disagreements };
}

/** Events reported by the AI. They are only hints: TradeDesk keeps them "inferred". */
export function aiEvents(ai: AiExtraction): DetectedEvent[] {
  const out: DetectedEvent[] = [];
  for (const a of ai.approval_information) {
    const subject = [a.document_description, a.document_reference, a.document_version !== null ? `version ${a.document_version}` : null].filter(Boolean).join(' ');
    if (a.kind === 'approval_given') out.push({ event: 'approval', evidence: `${a.source_excerpt ?? ''} (${subject})`.trim(), page: null, details: null, aiOnly: true });
    if (a.kind === 'corrections_requested') out.push({ event: 'corrections_requested', evidence: `${a.source_excerpt ?? ''} (${subject})`.trim(), page: null, details: a.requested_changes, aiOnly: true });
  }
  for (const p of ai.payment_information) {
    if ((p.kind === 'payment_made' || p.kind === 'payment_received') && p.amount !== null) out.push({ event: p.kind, evidence: p.source_excerpt ?? 'AI reading', page: null, details: null, aiOnly: true });
  }
  const ev = ai.commercial_event;
  if (ev && ev !== 'none' && ev !== 'approval' && ev !== 'corrections_requested' && ev !== 'payment_made' && ev !== 'payment_received' && !out.some((e) => e.event === ev)) {
    out.push({ event: ev, evidence: 'Reported by AI', page: null, details: null, aiOnly: true });
  }
  return out;
}
