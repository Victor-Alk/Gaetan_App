import { describe, expect, it } from 'vitest';
import {
  completeDeal,
  createDeal,
  markContractSigned,
  newContractVersion,
  recordDocumentEvent,
  recordPayment,
  saveContainer,
  saveShipment,
  setStageOverride,
  waiveRequirement,
} from '@/lib/actions/deals';
import { buildDemoDb } from '@/lib/demo/seed';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { dealConsistency } from '@/lib/engine/consistency';
import { builtInTemplate, compareClauses, composeTemplate, contractValues, diffWords, fillTemplate, splitClauses } from '@/lib/engine/contractTemplates';
import { buildIndex } from '@/lib/engine/dbIndex';
import { allDealViews } from '@/lib/engine/workflow';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';
import { resolveTab } from '@/components/deals/workspace/types';

const TODAY = '2026-12-01';

function setup() {
  const db = buildDemoDb(TODAY);
  const store = new TradeStore(db, { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  const ref = (n: number) => store.getDb().deals.find((d) => d.deal_reference === `DEMO-2026-${String(n).padStart(4, '0')}`)!;
  return { store, settings, ref };
}

describe('createDeal', () => {
  it('gives the next reference, the commodity checklist and a first lot', () => {
    const { store, settings, ref } = setup();
    const model = ref(31);
    const deal = createDeal(
      store,
      {
        deal_type: 'back_to_back',
        commodity_id: 'CY-RCN',
        supplier_id: model.supplier_id,
        customer_id: model.customer_id,
        contracted_purchase_quantity: 200,
        contracted_sales_quantity: 200,
        purchase_price_per_unit: 1190,
        selling_price_per_unit: 1370.5,
        currency: 'USD',
        port_of_loading: 'CIABJ',
        port_of_discharge: 'VNSGN',
        booking_required: true,
        priority: 'normal',
      },
      { today: TODAY, prefix: settings.reference_prefix },
    );
    expect(deal.deal_reference).toBe('DEMO-2026-0045');
    expect(deal.quantity_unit).toBe('MT');
    expect(deal.purchase_contract_value).toBe(238000);
    expect(deal.sales_contract_value).toBe(274100);
    expect(deal.creation_date).toBe(TODAY);

    const db = store.getDb();
    const shipments = db.shipments.filter((s) => s.deal_id === deal.deal_id);
    expect(shipments).toHaveLength(1);
    expect(shipments[0].shipment_reference).toBe('DEMO-2026-0045-1');
    expect(shipments[0].expected_quantity).toBe(200);
    expect(shipments[0].estimated_departure).toBeNull(); // never invented

    const reqs = db.requiredDocuments.filter((r) => r.deal_id === deal.deal_id);
    const expected = DEFAULT_COMMODITIES.find((c) => c.commodity_id === 'CY-RCN')!.default_required_documents;
    expect(reqs.map((r) => r.document_type).sort()).toEqual([...expected].sort());
    expect(reqs.every((r) => r.shipment_id === shipments[0].shipment_id && r.requirement_status === 'required' && r.required_for === 'customer')).toBe(true);

    // The creation is logged as the user's action.
    expect(db.activityLog.some((l) => l.entity_id === deal.deal_id && l.action === 'created' && l.actor === 'user')).toBe(true);

    // A second deal takes the following number.
    const second = createDeal(store, { deal_type: 'purchase', commodity_id: 'CY-CNSL', booking_required: false }, { today: TODAY, prefix: settings.reference_prefix });
    expect(second.deal_reference).toBe('DEMO-2026-0046');
    expect(store.getDb().shipments.some((s) => s.deal_id === second.deal_id)).toBe(false); // nothing known about the lot
  });

  it('does not create a document checklist for a broker deal', () => {
    const { store, settings } = setup();
    const deal = createDeal(store, { deal_type: 'intermediary', commodity_id: 'CY-RCN', booking_required: false, contracted_sales_quantity: 100 }, { today: TODAY, prefix: settings.reference_prefix });
    expect(store.getDb().requiredDocuments.filter((r) => r.deal_id === deal.deal_id)).toHaveLength(0);
  });
});

describe('deal actions', () => {
  it('requires a reason for a manual stage and keeps it', () => {
    const { store, ref } = setup();
    const d = ref(34);
    expect(() => setStageOverride(store, d, 'shipment', '   ', { source: 'test' })).toThrow();
    const next = setStageOverride(store, d, 'shipment', 'Booking confirmed by phone', { source: 'test' });
    expect(next.stage_override).toBe('shipment');
    expect(next.stage_override_reason).toBe('Booking confirmed by phone');
    const log = store.getDb().activityLog.filter((l) => l.entity_id === d.deal_id && l.field === 'stage_override');
    expect(log.at(-1)?.notes).toBe('Booking confirmed by phone');
  });

  it('rejects a stale edit with a conflict', () => {
    const { store, ref } = setup();
    const d = ref(34);
    setStageOverride(store, d, 'shipment', 'first', { source: 'test' });
    expect(() => setStageOverride(store, d, 'booking', 'second', { source: 'test', expectedVersion: d.record_version })).toThrow(/changed elsewhere/);
  });

  it('records document events with their dates', () => {
    const { store, ref } = setup();
    const d = ref(43);
    const inv = store.getDb().documents.find((x) => x.deal_id === d.deal_id && x.document_type === 'commercial_invoice')!;
    const sent = recordDocumentEvent(store, inv, 'sent_to_customer', TODAY, null, { source: 'test' });
    expect(sent.document_status).toBe('sent_to_customer');
    expect(sent.sent_to_customer_date).toBe(TODAY);
    expect(() => recordDocumentEvent(store, sent, 'corrections_requested', TODAY, '', { source: 'test' })).toThrow();
    const corr = recordDocumentEvent(store, sent, 'corrections_requested', TODAY, 'Net weight must read 15,876 kg', { source: 'test' });
    expect(corr.correction_details).toBe('Net weight must read 15,876 kg');
    expect(corr.document_status).toBe('corrections_requested');
  });

  it('waives a requirement only with a reason', () => {
    const { store, ref } = setup();
    const d = ref(43);
    const req = store.getDb().requiredDocuments.find((r) => r.deal_id === d.deal_id)!;
    expect(() => waiveRequirement(store, req, '', { source: 'test' })).toThrow();
    const w = waiveRequirement(store, req, 'Customer does not need it', { source: 'test' });
    expect(w.requirement_status).toBe('waived');
    expect(w.waived_reason).toBe('Customer does not need it');
  });

  it('records part and full payments', () => {
    const { store, ref } = setup();
    const d = ref(39);
    const p = store.getDb().payments.find((x) => x.deal_id === d.deal_id && x.payment_status === 'expected')!;
    const part = recordPayment(store, p, { amount: 10000, date: TODAY, bankReference: 'MT103-001' }, { source: 'test' });
    expect(part.payment_status).toBe('partially_paid');
    expect(part.amount_paid).toBe(10000);
    const full = recordPayment(store, part, { amount: 20283.2, date: TODAY, bankReference: 'MT103-002' }, { source: 'test' });
    expect(full.payment_status).toBe('paid');
    expect(full.bank_reference).toBe('MT103-001; MT103-002');
  });

  it('keeps a supersedes chain for contract versions', () => {
    const { store, ref } = setup();
    const d = ref(35);
    const sale = store.getDb().contracts.find((c) => c.deal_id === d.deal_id && c.contract_direction === 'sale')!;
    const v2 = newContractVersion(store, sale, { unit_price: 740 }, true, { source: 'test' });
    expect(v2.version_number).toBe(2);
    expect(v2.supersedes_contract_id).toBe(sale.contract_id);
    expect(v2.total_value).toBe(sale.quantity! * 740);
    expect(store.get('contracts', sale.contract_id)!.contract_status).toBe('superseded');
    const signedInternal = markContractSigned(store, v2, { date: TODAY, internal: true, counterparty: false }, { source: 'test' });
    expect(signedInternal.contract_status).toBe('awaiting_counterparty_signature');
    const signed = markContractSigned(store, signedInternal, { date: TODAY, internal: false, counterparty: true }, { source: 'test' });
    expect(signed.contract_status).toBe('signed');
    expect(signed.signed_date).toBe(TODAY);
  });

  it('keeps the first ETA and normalises container numbers', () => {
    const { store, ref } = setup();
    const d = ref(34);
    const s = store.getDb().shipments.find((x) => x.deal_id === d.deal_id)!;
    const a = saveShipment(store, { estimated_arrival: '2027-01-10' }, s, { source: 'test' });
    expect(a.original_eta).toBe('2027-01-10');
    const b = saveShipment(store, { estimated_arrival: '2027-01-14' }, a, { source: 'test' });
    expect(b.original_eta).toBe('2027-01-10');
    const c = saveContainer(store, { shipment_id: s.shipment_id, deal_id: d.deal_id, container_number: 'msku 123456-7' }, null, { source: 'test' });
    expect(c.container_number).toBe('MSKU1234567');
  });

  it('completes a deal only when each outstanding item is waived with a reason', () => {
    const { store, settings, ref } = setup();
    const d = ref(39);
    const view = allDealViews(buildIndex(store.getDb()), TODAY, settings, { includeArchived: true }).find((v) => v.deal.deal_id === d.deal_id)!;
    expect(view.completionBlockers.length).toBeGreaterThan(0);
    expect(() => completeDeal(store, d, [], view.completionBlockers, TODAY, { source: 'test' })).toThrow();
    const done = completeDeal(
      store,
      d,
      view.completionBlockers.map((b) => ({ blocker: b, reason: 'Settled offline' })),
      view.completionBlockers,
      TODAY,
      { source: 'test' },
    );
    expect(done.archived).toBe(true);
    expect(done.stage_override).toBe('completed');
    expect(done.stage_override_reason).toContain('Settled offline');
  });
});

describe('contract templates', () => {
  it('fills known values and leaves [MISSING: …] for unknown ones', () => {
    const r = fillTemplate('Seller: {{seller}}. Price {{currency}} {{price}}. Specs: {{specifications}}. Qty {{quantity}}{{quantity_tolerance}}', {
      seller: 'Demo Seller',
      currency: 'USD',
      price: null,
      specifications: '',
      quantity: '100',
      quantity_tolerance: null,
    });
    expect(r.text).toBe('Seller: Demo Seller. Price USD [MISSING: price]. Specs: [MISSING: specifications]. Qty 100');
    expect(r.missing.sort()).toEqual(['price', 'specifications']);
  });

  it('fills a template from a demo deal without inventing anything', () => {
    const { store, settings, ref } = setup();
    const index = buildIndex(store.getDb());
    const d = ref(40); // negotiation: no contract yet
    const values = contractValues({ index, deal: d, direction: 'sale', settings, lang: 'en' });
    const filled = fillTemplate(composeTemplate(builtInTemplate('en'), 'en'), values);
    expect(filled.text).toContain('[MISSING: contract_reference]');
    expect(filled.text).toContain('[MISSING: specifications]');
    expect(filled.text).toContain('Coromandel Kernels Pvt Ltd (Demo)');
    expect(filled.text).toContain('CFR Tuticorin');
    expect(filled.missing).not.toContain('price');
    // Without our company name in Settings, it stays missing.
    const noCompany = contractValues({ index, deal: d, direction: 'sale', settings: { ...settings, company: { ...settings.company, name: '' } }, lang: 'en' });
    expect(fillTemplate('{{our_company}}', noCompany).text).toBe('[MISSING: our_company]');
  });

  it('splits numbered clauses and ignores numbers that are not clause numbers', () => {
    const parts = splitClauses('Preamble line\nQuantity 15.876 MT\n1. QUALITY: good\nmore text\n2) PAYMENT: CAD\n2.1 Sub clause here');
    expect(parts.map((p) => p.key)).toEqual(['preamble', '1', '2', '2.1']);
    expect(parts[1].heading).toBe('QUALITY');
  });

  it('detects modified, missing and added clauses', () => {
    const tpl = settingsTemplate();
    const contract = tpl
      .replace('3. FORCE MAJEURE: Neither party shall be liable for delay or failure caused by events beyond its reasonable control, provided notice is given within 7 days.\n', '')
      .replace('The award shall be final and binding.', 'The award shall be final.')
      .concat('\n6. PENALTY: The Seller pays 2% per week of delay.');
    const results = compareClauses(tpl, contract);
    const by = (k: string) => results.find((r) => r.key === k)!;
    expect(by('1').status).toBe('same');
    expect(by('3').status).toBe('missing');
    expect(by('4').status).toBe('modified');
    expect(by('4').diff.some((d) => d.op === 'removed' && d.text.includes('and binding.'))).toBe(true);
    expect(by('6').status).toBe('added');
  });

  it('diffs words exactly', () => {
    expect(diffWords('a b c d', 'a x c d')).toEqual([
      { op: 'same', text: 'a' },
      { op: 'removed', text: 'b' },
      { op: 'added', text: 'x' },
      { op: 'same', text: 'c d' },
    ]);
  });
});

describe('cross-document consistency', () => {
  it('flags the DEMO-2026-0043 net weight mismatch and passes matching containers', () => {
    const { store, ref } = setup();
    const index = buildIndex(store.getDb());
    const groups = dealConsistency(index, ref(43).deal_id);
    expect(groups).toHaveLength(1);
    const checks = new Map(groups[0].checks.map((c) => [c.key, c]));
    const net = checks.get('net_weight_kg')!;
    expect(net.status).toBe('mismatch');
    expect(net.values.map((v) => v.value)).toEqual(expect.arrayContaining([15876, 15867]));
    expect(checks.get('container_numbers')!.status).toBe('pass');
    expect(checks.get('container_numbers')!.values.length).toBeGreaterThanOrEqual(3);
    expect(checks.get('vessel_name')!.status).toBe('pass');
    expect(checks.get('invoice_amount')!.status).toBe('pass');
    expect(checks.get('quantity')!.status).toBe('pass');
    expect(checks.get('packages')!.status).toBe('pass');
  });

  it('reports "not enough data" when no facts were approved', () => {
    const { store, ref } = setup();
    const index = buildIndex(store.getDb());
    const groups = dealConsistency(index, ref(34).deal_id);
    const net = groups[0].checks.find((c) => c.key === 'net_weight_kg')!;
    expect(net.status).toBe('insufficient');
  });
});

describe('deal page tabs', () => {
  it('opens the five tabs and maps the keys of the earlier page to them', () => {
    expect(resolveTab(null)).toEqual({ tab: 'overview' });
    expect(resolveTab('money')).toEqual({ tab: 'money' });
    expect(resolveTab('contracts').tab).toBe('contracts');
    expect(resolveTab('booking')).toEqual({ tab: 'contracts', anchor: 'deal-booking' });
    expect(resolveTab('shipments').tab).toBe('shipping');
    expect(resolveTab('documents')).toEqual({ tab: 'shipping', anchor: 'deal-documents' });
    expect(resolveTab('payments').tab).toBe('money');
    expect(resolveTab('communications')).toEqual({ tab: 'history', history: 'comms' });
    expect(resolveTab('activity').tab).toBe('history');
    expect(resolveTab('tasks')).toEqual({ tab: 'overview', anchor: 'deal-tasks' });
    expect(resolveTab('nonsense')).toEqual({ tab: 'overview' });
  });
});

function settingsTemplate(): string {
  const { settings } = setup();
  return settings.clause_templates[0].text;
}
