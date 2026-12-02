/**
 * From a parsed recap (src/lib/engine/recap.ts) to a new deal, without React: the initial form
 * values, the evidence behind each value, the checks before creating, and the creation itself
 * (new companies and the deal in one store transaction). Used by RecapDealDialog and the tests.
 */
import { createCompany, createDeal, draftContractsForDeal, type DealInput } from '@/lib/actions/deals';
import type { CompanyRole, DealType } from '@/lib/domain/enums';
import type { Deal } from '@/lib/domain/schemas';
import type { RecapCertainty, RecapParty, RecapProposal, RecapValue } from '@/lib/engine/recap';
import type { TradeStore } from '@/lib/store/store';
import { partyNoteRole, translateRecapNotes } from './recapText';

/** The deal fields the confirmation step shows, in order. */
export const RECAP_FIELDS = [
  'deal_type',
  'commercial_status',
  'commodity_id',
  'product_description',
  'contracted_purchase_quantity',
  'contracted_sales_quantity',
  'quantity_unit',
  'quantity_tolerance_pct',
  'purchase_price_per_unit',
  'selling_price_per_unit',
  'currency',
  'purchase_incoterm',
  'purchase_named_place',
  'sales_incoterm',
  'sales_named_place',
  'port_of_loading',
  'port_of_discharge',
  'country_of_origin',
  'country_of_destination',
  'expected_shipment_date',
  'payment_terms',
  'payment_method',
  'booking_required',
  'responsible_person',
  'notes',
] as const satisfies readonly (keyof DealInput)[];

export type RecapFieldKey = (typeof RECAP_FIELDS)[number];
export type RecapValues = { [K in RecapFieldKey]?: DealInput[K] | null };

/** A company decision for one side of the deal. 'undecided': similar names exist, the trader must choose. */
export type PartyChoice = { mode: 'none' } | { mode: 'undecided' } | { mode: 'existing'; companyId: string } | { mode: 'new'; name: string; country: string | null };

/** `named`: a seller or buyer the recap names but TradeDesk does not know (kept in the notes if left unlinked). */
export type RecapForm = { values: RecapValues; supplier: PartyChoice; customer: PartyChoice; named: { supplier: string | null; customer: string | null } };

/** Where a value comes from: the words of the message, whether it was written or deduced, and how. */
export type Evidence = { evidence: string; certainty: RecapCertainty; note: string | null };

type FieldEvidenceKey = RecapFieldKey | 'supplier' | 'customer';

/** Ways a figure may be written in the message: 1190, 1,190, 1.190, 1 190. */
function numberForms(n: number): string[] {
  const plain = String(n);
  const [int, dec] = plain.split('.');
  const group = (sep: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const forms = [group(','), group('.'), group(' '), int].map((x) => (dec ? `${x}${x.includes(',') ? '.' : ','}${dec}` : x));
  return [...new Set([plain, ...forms])];
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * A short excerpt around the words that matter (the parser keeps 30 characters on each side of a
 * match). The needle is searched in the excerpt; without one, the excerpt is shortened around its
 * middle, where the parser put the match.
 */
export function focusExcerpt(evidence: string, needles: (string | null | undefined)[] = [], max = 46): string {
  const lead = evidence.startsWith('…');
  const trail = evidence.endsWith('…');
  let core = evidence.replace(/^…/, '').replace(/…$/, '');
  // The parser cuts at a fixed width: drop the half words at the cuts.
  if (lead) {
    const sp = core.indexOf(' ');
    if (sp > 0 && sp <= 12) core = core.slice(sp + 1);
  }
  if (trail) {
    const sp = core.lastIndexOf(' ');
    if (sp > 0 && core.length - sp <= 12) core = core.slice(0, sp);
  }
  core = core.replace(/^[\s,;:.]+|[\s,;:]+$/g, '');
  if (core.length <= max) return `${lead ? '…' : ''}${core}${trail ? '…' : ''}`;
  const hay = fold(core);
  let at = -1;
  let len = 0;
  for (const n of needles) {
    if (!n || n.length < 2) continue;
    const i = hay.indexOf(fold(n));
    if (i >= 0 && (at < 0 || i < at)) {
      at = i;
      len = n.length;
    }
  }
  if (at < 0) {
    if (!lead) {
      at = 0;
      len = 0;
    } else {
      at = Math.floor(core.length / 2);
      len = 0;
    }
  }
  const pad = Math.max(8, Math.floor((max - len) / 2));
  let from = Math.max(0, at - pad);
  let to = Math.min(core.length, at + len + pad);
  if (at === 0 && !lead) to = Math.min(core.length, max);
  // Snap to word boundaries.
  if (from > 0) {
    const sp = core.indexOf(' ', from);
    if (sp >= 0 && sp < at) from = sp + 1;
  }
  if (to < core.length) {
    const sp = core.lastIndexOf(' ', to);
    if (sp > at + len) to = sp;
  }
  const piece = core.slice(from, to).replace(/^[\s,;:.]+|[\s,;:]+$/g, '').trim();
  return `${from > 0 || lead ? '…' : ''}${piece}${to < core.length || trail ? '…' : ''}`;
}

function evOf(v: Pick<RecapValue<unknown>, 'evidence' | 'certainty' | 'note'> | null | undefined, needles: (string | null | undefined)[] = []): Evidence | undefined {
  return v ? { evidence: focusExcerpt(v.evidence, needles), certainty: v.certainty, note: v.note } : undefined;
}

/** For a company not yet in TradeDesk the dialog says so itself, next to the choice it offers. */
function partyEvidence(p: RecapParty | null): Evidence | undefined {
  return p ? { evidence: focusExcerpt(p.evidence, [p.name]), certainty: p.certainty, note: p.company ? (p.matchReason ?? p.note) : null } : undefined;
}

/** Where each understood value comes from: the excerpt, whether it was written or deduced, and how. */
export function recapEvidence(p: RecapProposal): Partial<Record<FieldEvidenceKey, Evidence>> {
  const out: Partial<Record<FieldEvidenceKey, Evidence>> = {};
  const put = (k: FieldEvidenceKey, e: Evidence | undefined, present: boolean) => {
    if (e && present) out[k] = e;
  };
  const d = p.deal;
  const qty = p.quantity ? numberForms(p.quantity.value.amount) : [];
  const price = (x: RecapProposal['purchasePrice']) => (x ? numberForms(x.value.amount) : []);
  const term = (x: RecapProposal['purchaseIncoterm']) => (x ? [x.value.incoterm, x.value.place] : []);
  const port = (x: RecapProposal['portOfLoading']) => (x ? [x.value.name, x.value.code] : []);
  put('deal_type', evOf(p.dealType), d.deal_type != null);
  put('commercial_status', evOf(p.status), d.commercial_status != null);
  put('commodity_id', evOf(p.commodity, [p.commodity?.value.description]), d.commodity_id != null);
  put('product_description', evOf(p.commodity, [p.commodity?.value.description]), d.product_description != null);
  put('contracted_purchase_quantity', evOf(p.quantity, qty), d.contracted_purchase_quantity != null);
  put('contracted_sales_quantity', evOf(p.quantity, qty), d.contracted_sales_quantity != null);
  put('quantity_unit', evOf(p.quantity, qty), d.quantity_unit != null);
  put('quantity_tolerance_pct', evOf(p.tolerancePct, p.tolerancePct ? numberForms(p.tolerancePct.value) : []), d.quantity_tolerance_pct != null);
  put('purchase_price_per_unit', evOf(p.purchasePrice, price(p.purchasePrice)), d.purchase_price_per_unit != null);
  put('selling_price_per_unit', evOf(p.sellingPrice, price(p.sellingPrice)), d.selling_price_per_unit != null);
  put('currency', evOf(p.currency, [p.currency?.value, ...price(p.purchasePrice ?? p.sellingPrice)]), d.currency != null);
  put('purchase_incoterm', evOf(p.purchaseIncoterm, term(p.purchaseIncoterm)), d.purchase_incoterm != null);
  put('purchase_named_place', evOf(p.purchaseIncoterm, term(p.purchaseIncoterm)), d.purchase_named_place != null);
  put('sales_incoterm', evOf(p.salesIncoterm, term(p.salesIncoterm)), d.sales_incoterm != null);
  put('sales_named_place', evOf(p.salesIncoterm, term(p.salesIncoterm)), d.sales_named_place != null);
  put('port_of_loading', evOf(p.portOfLoading, port(p.portOfLoading)), d.port_of_loading != null);
  put('port_of_discharge', evOf(p.portOfDischarge, port(p.portOfDischarge)), d.port_of_discharge != null);
  put('country_of_origin', evOf(p.origin, [p.origin?.value]), d.country_of_origin != null);
  put('country_of_destination', evOf(p.destination, [p.destination?.value]), d.country_of_destination != null);
  put('expected_shipment_date', evOf(p.expectedShipmentDate), d.expected_shipment_date != null);
  put('payment_terms', evOf(p.paymentTerms, [p.paymentTerms?.value]), d.payment_terms != null);
  put('payment_method', evOf(p.paymentMethod, [p.paymentTerms?.value]), d.payment_method != null);
  put('supplier', partyEvidence(p.supplier), !!p.supplier);
  put('customer', partyEvidence(p.customer), !!p.customer);
  return out;
}

/** Values the recap gave that have no deal field: they go into the notes. */
export function keptInNotes(p: RecapProposal): { key: 'period' | 'quality' | 'advance' | 'containers'; value: string; evidence: Evidence }[] {
  const out: ReturnType<typeof keptInNotes> = [];
  if (p.shipmentPeriod) out.push({ key: 'period', value: p.shipmentPeriod.value.description, evidence: evOf(p.shipmentPeriod, [p.shipmentPeriod.value.description])! });
  const q = [p.quality.kor, p.quality.nutCount, p.quality.moisture, p.quality.defective, p.quality.grade].filter((x): x is RecapValue<string> => !!x);
  if (q.length) out.push({ key: 'quality', value: q.map((x) => x.value).join('; '), evidence: evOf(q[0], [q[0].value])! });
  if (p.advancePct) out.push({ key: 'advance', value: `${p.advancePct.value} %`, evidence: evOf(p.advancePct, numberForms(p.advancePct.value).map((n) => `${n}%`).concat(numberForms(p.advancePct.value).map((n) => `${n} %`)))! });
  if (p.containers) out.push({ key: 'containers', value: `${p.containers.value.count}${p.containers.value.type ? ` × ${p.containers.value.type}` : ''}`, evidence: evOf(p.containers, [String(p.containers.value.count)])! });
  return out;
}

function choiceFor(p: RecapParty | null): PartyChoice {
  if (!p) return { mode: 'none' };
  if (p.company) return { mode: 'existing', companyId: p.company.company_id };
  if (p.possibleMatches.length) return { mode: 'undecided' };
  return { mode: 'new', name: p.name, country: null };
}

/** The confirmation form, prefilled with what the recap says (and the usual new-deal defaults). */
export function initialRecapForm(p: RecapProposal, opts: { baseCurrency: string; userName: string; lang: 'en' | 'fr'; fmtDay?: (iso: string) => string }): RecapForm {
  const values: RecapValues = {};
  for (const k of RECAP_FIELDS) {
    const v = (p.deal as Record<string, unknown>)[k];
    (values as Record<string, unknown>)[k] = v === undefined ? null : v;
  }
  values.commercial_status ??= 'agreement_reached';
  values.currency ??= opts.baseCurrency || null;
  values.booking_required = true;
  values.responsible_person = opts.userName || null;
  // The lines about unknown companies are added back at creation only if they stay unlinked.
  values.notes =
    translateRecapNotes(p.deal.notes, opts.lang, opts.fmtDay)
      .split('\n')
      .filter((line) => !partyNoteRole(line))
      .join('\n') || null;
  // The parser describes the product in English ("RCN, Côte d'Ivoire origin").
  if (opts.lang === 'fr' && values.product_description) values.product_description = values.product_description.replace(/(^|, )([^,]+) origin$/, '$1origine $2');
  const unknown = (x: RecapParty | null) => (x && !x.company ? x.name : null);
  return { values, supplier: choiceFor(p.supplier), customer: choiceFor(p.customer), named: { supplier: unknown(p.supplier), customer: unknown(p.customer) } };
}

/** Which legs the form shows: from the chosen deal type, else from what the recap describes. */
export function legsOf(type: DealType | null | undefined, side: RecapProposal['side']): { buys: boolean; sells: boolean } {
  if (type) return { buys: type !== 'sale', sells: type !== 'purchase' };
  const s = side?.value ?? null;
  return { buys: s !== 'sale', sells: s !== 'purchase' };
}

export type RecapErrors = Partial<Record<'deal_type' | 'commodity_id' | 'supplier' | 'customer', { en: string; fr: string }>>;

/** What must be decided before the deal can be created. */
export function checkRecapForm(form: RecapForm): RecapErrors {
  const e: RecapErrors = {};
  const type = form.values.deal_type ?? null;
  if (!type) e.deal_type = { en: 'Choose the type of deal.', fr: 'Choisissez le type d’affaire.' };
  if (!form.values.commodity_id) e.commodity_id = { en: 'Choose the commodity.', fr: 'Choisissez la marchandise.' };
  const { buys, sells } = legsOf(type, null);
  const party = (c: PartyChoice) =>
    c.mode === 'undecided'
      ? { en: 'Choose the company: link a similar one or create a new one.', fr: 'Choisissez la société : liez une société proche ou créez-en une.' }
      : c.mode === 'new' && !c.name.trim()
        ? { en: 'Give the name of the new company.', fr: 'Indiquez le nom de la nouvelle société.' }
        : c.mode === 'existing' && !c.companyId
          ? { en: 'Choose the company.', fr: 'Choisissez la société.' }
          : null;
  if (buys) {
    const s = party(form.supplier);
    if (s) e.supplier = s;
  }
  if (sells) {
    const c = party(form.customer);
    if (c) e.customer = c;
  }
  return e;
}

/**
 * Creates the new companies chosen in the form and the deal, in one transaction (nothing is kept
 * if anything fails). Fields of a leg the deal does not have are cleared, as in the new-deal form.
 */
export function createDealFromRecap(store: TradeStore, form: RecapForm, opts: { today: string; prefix: string; source?: string; lang?: 'en' | 'fr' }): Deal {
  const type = form.values.deal_type;
  if (!type) throw new Error('A deal type is required.');
  const source = opts.source ?? 'recap';
  const { buys, sells } = legsOf(type, null);
  return store.transaction((s) => {
    const resolve = (c: PartyChoice, role: CompanyRole): { id: string | null; name: string | null } => {
      if (c.mode === 'existing') return { id: c.companyId, name: s.get('companies', c.companyId)?.company_name ?? null };
      if (c.mode === 'new') {
        const created = createCompany(s, { company_name: c.name, roles: [role], country: c.country }, { source });
        return { id: created.company_id, name: c.name };
      }
      return { id: null, name: null };
    };
    const supplier = buys ? resolve(form.supplier, 'supplier') : { id: null, name: null };
    const customer = sells ? resolve(form.customer, 'customer') : { id: null, name: null };
    const fr = opts.lang === 'fr';
    const lines = (form.values.notes ?? '').split('\n').filter((line) => {
      const role = partyNoteRole(line);
      return !(role === 'supplier' && supplier.id) && !(role === 'customer' && customer.id);
    });
    const unlinked = (role: 'supplier' | 'customer', id: string | null, leg: boolean) => {
      const name = form.named[role];
      if (!name || id || !leg || lines.some((l) => partyNoteRole(l) === role)) return;
      if (role === 'supplier') lines.push(fr ? `Vendeur cité dans le message, absent de TradeDesk : ${name}` : `Seller named in the recap, not in TradeDesk: ${name}`);
      else lines.push(fr ? `Acheteur cité dans le message, absent de TradeDesk : ${name}` : `Buyer named in the recap, not in TradeDesk: ${name}`);
    };
    unlinked('supplier', supplier.id, buys);
    unlinked('customer', customer.id, sells);
    const notes = lines.join('\n').trim();
    const input: DealInput = { ...(form.values as Partial<DealInput>), deal_type: type, supplier_id: supplier.id, customer_id: customer.id, notes: notes || null };
    if (!buys) Object.assign(input, { contracted_purchase_quantity: null, purchase_price_per_unit: null, purchase_incoterm: null, purchase_named_place: null });
    if (!sells) Object.assign(input, { contracted_sales_quantity: null, selling_price_per_unit: null, sales_incoterm: null, sales_named_place: null });
    for (const [k, v] of Object.entries(input)) if (v === undefined) delete (input as Record<string, unknown>)[k];
    const deal = createDeal(s, input, { today: opts.today, prefix: opts.prefix, source });
    // Like a trading desk: the confirmation also gives the contract(s) to check and send.
    draftContractsForDeal(s, deal, { source, today: opts.today, origin: fr ? 'le message de confirmation' : 'the confirmation message' });
    return deal;
  });
}
