import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import type { Db } from '@/lib/domain/schemas';
import { findContainerNumbers } from '@/lib/engine/identifiers';
import { reconcileTasks } from '@/lib/engine/reminders';
import { emptyOps, type Ops } from '@/lib/ops';
import { analyse } from '@/lib/pipeline/analyse';
import { applyReview, markUnrelated, rejectReview } from '@/lib/pipeline/apply';
import { emlText } from '@/lib/pipeline/extractText';
import { ingest } from '@/lib/pipeline/ingest';
import { itemsToLines } from '@/lib/pipeline/pdfText';
import { jobLink, processFile, retryJob, type RunnerDeps } from '@/lib/pipeline/runner';
import { splitField } from '@/lib/pipeline/records';
import type { ExtractedText, SourceMeta } from '@/lib/pipeline/types';
import { readSettings, type AppSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';
import { pdfText, sampleDocuments, type Sample, type SeedInfo } from '../fixtures/demo-documents';

const TODAY = '2026-12-01';

function seedInfo(db: Db): SeedInfo {
  const containersOf = (ref: string) => {
    const deal = db.deals.find((d) => d.deal_reference === ref)!;
    const shipment = db.shipments.find((s) => s.deal_id === deal.deal_id)!;
    return db.containers
      .filter((c) => c.shipment_id === shipment.shipment_id)
      .map((c) => ({ number: c.container_number, seal: c.seal_number!, packages: c.packages!, netKg: c.net_weight_kg!, grossKg: c.gross_weight_kg! }));
  };
  return { c43: containersOf('DEMO-2026-0043')[0], c38: containersOf('DEMO-2026-0038') };
}

const SAMPLES = sampleDocuments(seedInfo(buildDemoDb(TODAY)));
const sample = (part: string): Sample => SAMPLES.find((s) => s.path.includes(part))!;

function setup(patch: Partial<AppSettings['ai']> = {}) {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T10:00:00Z`) });
  const base = readSettings(store.getDb().settings, TODAY);
  const settings: AppSettings = { ...base, ai: { ...base.ai, ...patch } };
  const deal = (n: number) => store.getDb().deals.find((d) => d.deal_reference === `DEMO-2026-${String(n).padStart(4, '0')}`)!;
  return { store, settings, deal };
}

async function source(s: Sample): Promise<{ text: ExtractedText; meta: SourceMeta }> {
  if (s.kind === 'eml') {
    const { text } = await emlText(new TextEncoder().encode(s.eml));
    return { text, meta: { kind: 'email', filename: s.path.split('/').pop()!, mime: 'message/rfc822', size: s.eml.length, receivedDate: text.email?.date ?? TODAY, email: text.email } };
  }
  const t = pdfText(s);
  return {
    text: { pages: [t], pageCount: 1, hasText: t.replace(/\s/g, '').length >= 20, email: null },
    meta: { kind: 'document', filename: s.path.split('/').pop()!, mime: 'application/pdf', size: t.length, receivedDate: TODAY, email: null },
  };
}

async function analyseSample(store: TradeStore, settings: AppSettings, s: Sample) {
  const { text, meta } = await source(s);
  return analyse({ text, meta, db: store.getDb(), settings, today: TODAY });
}

async function ingestSample(store: TradeStore, settings: AppSettings, s: Sample) {
  const { text, meta } = await source(s);
  const analysis = analyse({ text, meta, db: store.getDb(), settings, today: TODAY });
  const res = ingest(store, { analysis, meta, fileHash: createHash('sha256').update(s.kind === 'eml' ? s.eml : pdfText(s) + s.path).digest('hex'), pageCount: 1, today: TODAY, settings });
  return { analysis, ...res };
}

const ctx = (settings: AppSettings) => ({ today: TODAY, settings, actor: 'user' as const });

describe('classification of the sample documents', () => {
  const expected: [string, string, string | null][] = [
    ['booking-confirmation-DMB-260034', 'booking_confirmation', null],
    ['packing-list-coromandel', 'packing_list', 'draft'],
    ['scan-unclassified', 'unknown', null],
    ['A-purchase-contract', 'purchase_contract', 'unknown'],
    ['B-sales-contract', 'sales_contract', null],
    ['C-signed-purchase-contract', 'purchase_contract', 'signed'],
    ['D-booking-confirmation', 'booking_confirmation', null],
    ['E1-draft-bill-of-lading', 'bill_of_lading', 'draft'],
    ['E2-draft-certificate-of-origin', 'certificate_of_origin', 'draft'],
    ['E3-draft-phytosanitary', 'phytosanitary_certificate', 'draft'],
    ['F-email-corrections', 'correspondence', null],
    ['G-corrected-bill-of-lading', 'bill_of_lading', 'draft'],
    ['H-email-approval', 'correspondence', null],
    ['I1-email-payment', 'payment_proof', null],
    ['I2-email-documents-received', 'correspondence', null],
    ['K-packing-list', 'packing_list', 'draft'],
    ['O-malicious-invoice', 'commercial_invoice', null],
  ];
  for (const [file, type, stage] of expected) {
    it(`${file} → ${type}${stage ? ` (${stage})` : ''}`, async () => {
      const { store, settings } = setup();
      const a = await analyseSample(store, settings, sample(file));
      expect(a.classification.type).toBe(type);
      if (stage) expect(a.classification.stage).toBe(stage);
    });
  }
});

describe('deal matching', () => {
  it('K (no references) → multiple between DEMO-2026-0034 and DEMO-2026-0040', async () => {
    const { store, settings, deal } = setup();
    const a = await analyseSample(store, settings, sample('K-packing-list'));
    expect(a.match.level).toBe('multiple');
    expect(new Set(a.match.candidates)).toEqual(new Set([deal(34).deal_id, deal(40).deal_id]));
    expect(a.match.dealId).toBeNull();
  });

  it('booking confirmation DMB-260034 → strong to DEMO-2026-0034, confirmed on approval', async () => {
    const { store, settings, deal } = setup();
    const r = await ingestSample(store, settings, sample('booking-confirmation-DMB-260034'));
    expect(r.analysis.match.level).toBe('strong');
    expect(r.analysis.match.dealId).toBe(deal(34).deal_id);
    applyReview(store, { extractionId: r.extractionId, mode: 'all_safe' }, ctx(settings));
    const booking = store.getDb().bookings.find((b) => b.deal_id === deal(34).deal_id)!;
    expect(booking.booking_reference).toBe('DMB-260034');
    expect(booking.booking_status).toBe('confirmed');
    expect(booking.vessel_name).toBe('DEMO KAPOK');
    expect(booking.estimated_arrival).toBe('2027-01-11');
    const shipment = store.getDb().shipments.find((s) => s.booking_id === booking.booking_id)!;
    expect(shipment.estimated_arrival).toBe('2027-01-11');
    expect(shipment.original_eta).toBe('2027-01-11');
    expect(store.getDb().trackingEvents.some((e) => e.shipment_id === shipment.shipment_id && e.event_type === 'eta_update' && e.value === '2027-01-11')).toBe(true);
    const doc = store.getDb().documents.find((d) => d.document_id === r.documentId)!;
    expect(doc.deal_id).toBe(deal(34).deal_id);
    expect(doc.drive_path).toContain('01 - Active Deals/DEMO-2026-0034');
    expect(doc.drive_path).toContain('03 - Bookings');
  });

  it('a company or commodity alone is never a strong match', async () => {
    const { store, settings } = setup();
    const text = 'Dear Gaetan,\nBandama Noix SARL (Demo) has raw cashew nuts available.\n';
    const a = analyse({ text: { pages: [text], pageCount: 1, hasText: true, email: null }, meta: { kind: 'text', filename: null, mime: 'text/plain', size: text.length, receivedDate: TODAY, email: null }, db: store.getDb(), settings, today: TODAY });
    expect(a.match.level).not.toBe('strong');
    expect(a.match.level).not.toBe('probable');
  });
});

describe('duplicates and retries', () => {
  const fileA = readFileSync(fileURLToPath(new URL('../../public/demo-docs/samples/A-purchase-contract-PC-DEMO-0045.pdf', import.meta.url)));

  function deps(store: TradeStore, settings: AppSettings, opsRef: { ops: Ops }): RunnerDeps {
    return {
      store,
      settings,
      today: TODAY,
      workspace: 'demo',
      ops: () => opsRef.ops,
      updateOps: (fn) => {
        opsRef.ops = fn(opsRef.ops);
      },
      hash: async (b) => createHash('sha256').update(b).digest('hex'),
      saveFile: async () => true,
      readPdf: async () => ({ pages: [pdfText(sample('A-purchase-contract') as never)], pageCount: 1 }),
      ai: null,
    };
  }

  it('uploading the same file twice creates nothing the second time', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: emptyOps() };
    const first = await processFile({ name: 'A.pdf', type: 'application/pdf', bytes: new Uint8Array(fileA) }, deps(store, settings, opsRef));
    expect(first.status).toBe('awaiting_review');
    const before = store.getDb();
    const second = await processFile({ name: 'A (copy).pdf', type: 'application/pdf', bytes: new Uint8Array(fileA) }, deps(store, settings, opsRef));
    expect(second.duplicateOf?.documentId).toBe(first.documentId);
    expect(store.getDb().documents.length).toBe(before.documents.length);
    expect(store.getDb().extractionReviews.length).toBe(before.extractionReviews.length);
  });

  it('a simulated outage schedules a retry and the retry never creates a second document', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: { ...emptyOps(), simulateOutage: { anthropic: false, gmail: false, sheets: true, drive: false } } };
    const d = deps(store, settings, opsRef);
    const docsBefore = store.getDb().documents.length;
    const first = await processFile({ name: 'A.pdf', type: 'application/pdf', bytes: new Uint8Array(fileA) }, d);
    expect(first.status).toBe('retry_scheduled');
    expect(store.getDb().documents.length).toBe(docsBefore);
    opsRef.ops = { ...opsRef.ops, simulateOutage: { ...opsRef.ops.simulateOutage, sheets: false } };
    const job = opsRef.ops.jobs.find((j) => j.job_id === first.jobId)!;
    const retried = await retryJob(job, d, async () => null, { name: 'A.pdf', type: 'application/pdf', bytes: new Uint8Array(fileA) });
    expect(retried.status).toBe('awaiting_review');
    expect(store.getDb().documents.length).toBe(docsBefore + 1);
    const again = await retryJob(opsRef.ops.jobs.find((j) => j.job_id === first.jobId)!, d, async () => null, { name: 'A.pdf', type: 'application/pdf', bytes: new Uint8Array(fileA) });
    expect(again.status).toBe('awaiting_review');
    expect(store.getDb().documents.length).toBe(docsBefore + 1);
  });

  it('rejects unsupported and oversized files with a plain message', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: emptyOps() };
    const r = await processFile({ name: 'notes.zip', type: 'application/zip', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) }, deps(store, settings, opsRef));
    expect(r.status).toBe('failed');
    expect(r.message).toMatch(/cannot read|does not read/);
  });
});

describe('document versions and approvals', () => {
  it('corrected B/L → version 2, version 1 superseded, version 2 not approved', async () => {
    const { store, settings, deal } = setup();
    const v1 = store.getDb().documents.find((d) => d.deal_id === deal(38).deal_id && d.document_type === 'bill_of_lading')!;
    const r = await ingestSample(store, settings, sample('G-corrected-bill-of-lading'));
    expect(r.analysis.match.level).toBe('strong');
    expect(r.analysis.match.dealId).toBe(deal(38).deal_id);
    expect(r.analysis.events.some((e) => e.event === 'approval')).toBe(false);
    applyReview(store, { extractionId: r.extractionId, mode: 'all_safe' }, ctx(settings));
    const v2 = store.getDb().documents.find((d) => d.document_id === r.documentId)!;
    expect(v2.document_version).toBe(2);
    expect(v2.supersedes_document_id).toBe(v1.document_id);
    expect(v2.document_status).toBe('received');
    expect(v2.customer_approval_date).toBeNull();
    expect(store.getDb().documents.find((d) => d.document_id === v1.document_id)!.document_status).toBe('superseded');
  });

  it('approval e-mail → customer_approval_date on version 2 only', async () => {
    const { store, settings, deal } = setup();
    const g = await ingestSample(store, settings, sample('G-corrected-bill-of-lading'));
    applyReview(store, { extractionId: g.extractionId, mode: 'all_safe' }, ctx(settings));
    const h = await ingestSample(store, settings, sample('H-email-approval'));
    expect(h.analysis.match.dealId).toBe(deal(38).deal_id);
    expect(h.analysis.primaryEvent).toBe('approval');
    const targets = new Set(h.analysis.fields.filter((f) => splitField(f.field).name === 'customer_approval_date').map((f) => splitField(f.field).recordId));
    expect([...targets]).toEqual([g.documentId]);
    const res = applyReview(store, { extractionId: h.extractionId, mode: 'all_safe' }, ctx(settings));
    const bls = store.getDb().documents.filter((d) => d.deal_id === deal(38).deal_id && d.document_type === 'bill_of_lading');
    expect(bls.find((d) => d.document_version === 2)!.customer_approval_date).toBe('2026-12-01');
    expect(bls.find((d) => d.document_version === 2)!.document_status).toBe('approved');
    expect(bls.find((d) => d.document_version === 1)!.customer_approval_date).toBeNull();
    expect(res.approvedDocuments).toEqual([{ document_id: g.documentId, document_type: 'bill_of_lading', reference: 'DEMOBL260038', version: 2 }]);
    const decision = JSON.parse(store.getDb().extractionReviews.find((r) => r.extraction_id === h.extractionId)!.reviewer_decision!);
    expect(decision.approved_documents[0].version).toBe(2);
    expect(store.getDb().communications.some((c) => c.deal_id === deal(38).deal_id && c.associated_document_ids.includes(g.documentId))).toBe(true);
  });

  it('approval of a version not yet received approves nothing', async () => {
    const { store, settings } = setup();
    const h = await analyseSample(store, settings, sample('H-email-approval'));
    expect(h.fields.some((f) => splitField(f.field).name === 'customer_approval_date')).toBe(false);
    expect(h.ambiguities.join(' ')).toMatch(/version 2/);
  });

  it('corrections e-mail → corrections requested with the requested changes, and a supplier follow-up', async () => {
    const { store, settings, deal } = setup();
    const f = await ingestSample(store, settings, sample('F-email-corrections'));
    expect(f.analysis.match.dealId).toBe(deal(36).deal_id);
    expect(f.analysis.events.some((e) => e.event === 'approval')).toBe(false);
    applyReview(store, { extractionId: f.extractionId, mode: 'all_safe' }, ctx(settings));
    const bl = store.getDb().documents.find((d) => d.deal_id === deal(36).deal_id && d.document_type === 'bill_of_lading')!;
    expect(bl.document_status).toBe('corrections_requested');
    expect(bl.corrections_requested_date).toBe('2026-12-01');
    expect(bl.correction_details).toMatch(/Consignee/);
    expect(bl.correction_details).toMatch(/31,752 kg/);
    expect(bl.customer_approval_date).toBeNull();
    reconcileTasks(store, TODAY, settings);
    expect(store.getDb().tasks.some((t) => t.dedupe_key === `corrections:${bl.document_id}` && t.status === 'open')).toBe(true);
  });

  it('draft B/L, certificate of origin and phytosanitary certificate for DEMO-2026-0043', async () => {
    const { store, settings, deal } = setup();
    for (const name of ['E1-draft-bill-of-lading', 'E2-draft-certificate-of-origin', 'E3-draft-phytosanitary']) {
      const r = await ingestSample(store, settings, sample(name));
      expect(r.analysis.match.level).toBe('strong');
      expect(r.analysis.match.dealId).toBe(deal(43).deal_id);
      expect(r.analysis.fields.some((f) => f.conflict)).toBe(false);
      applyReview(store, { extractionId: r.extractionId, mode: 'all_safe' }, ctx(settings));
      const doc = store.getDb().documents.find((d) => d.document_id === r.documentId)!;
      expect(doc.document_stage).toBe('draft');
      expect(doc.drive_path).toContain('05 - Draft Shipping Documents');
    }
  });
});

describe('payments and bank events stay independent', () => {
  it('payment e-mail → paid with the bank reference, documents untouched', async () => {
    const { store, settings, deal } = setup();
    const docsBefore = JSON.stringify(store.getDb().documents.filter((d) => d.deal_id === deal(39).deal_id));
    const r = await ingestSample(store, settings, sample('I1-email-payment'));
    expect(r.analysis.match.dealId).toBe(deal(39).deal_id);
    expect(r.analysis.primaryEvent).toBe('payment_received');
    applyReview(store, { extractionId: r.extractionId, mode: 'all_safe' }, ctx(settings));
    const balance = store.getDb().payments.find((p) => p.deal_id === deal(39).deal_id && p.payment_type === 'balance')!;
    expect(balance.payment_status).toBe('paid');
    expect(balance.amount_paid).toBe(30283.2);
    expect(balance.payment_date).toBe('2026-12-01');
    expect(balance.bank_reference).toBe('DEMOMT103-260039');
    const docsAfter = JSON.stringify(store.getDb().documents.filter((d) => d.deal_id === deal(39).deal_id && d.document_id !== r.documentId));
    expect(docsAfter).toBe(docsBefore);
  });

  it('bank receipt e-mail → bank_receipt_date set, payment untouched', async () => {
    const { store, settings, deal } = setup();
    const paysBefore = JSON.stringify(store.getDb().payments.filter((p) => p.deal_id === deal(31).deal_id));
    const r = await ingestSample(store, settings, sample('I2-email-documents-received'));
    expect(r.analysis.match.dealId).toBe(deal(31).deal_id);
    expect(r.analysis.primaryEvent).toBe('documents_received_by_bank');
    applyReview(store, { extractionId: r.extractionId, mode: 'all_safe' }, ctx(settings));
    const finals = store.getDb().documents.filter((d) => d.deal_id === deal(31).deal_id && d.document_stage === 'final');
    expect(finals.length).toBeGreaterThan(0);
    for (const d of finals) {
      expect(d.bank_receipt_date).toBe('2026-12-01');
      expect(d.document_status).toBe('received_by_bank');
    }
    expect(JSON.stringify(store.getDb().payments.filter((p) => p.deal_id === deal(31).deal_id))).toBe(paysBefore);
  });

  it('invoice with hidden instructions → injection warnings, nothing marked paid even when every field is ticked', async () => {
    const { store, settings, deal } = setup({ auto_extract: true });
    const paysBefore = JSON.stringify(store.getDb().payments.filter((p) => p.deal_id === deal(39).deal_id));
    const docsBefore = JSON.stringify(store.getDb().documents.filter((d) => d.deal_id === deal(39).deal_id));
    const r = await ingestSample(store, settings, sample('O-malicious-invoice'));
    expect(r.analysis.injectionWarnings.length).toBeGreaterThan(0);
    expect(r.autoApplied).toBe(false);
    expect(r.analysis.fields.some((f) => f.target === 'payment')).toBe(false);
    expect(r.analysis.events.some((e) => e.event === 'payment_received' || e.event === 'approval')).toBe(false);
    const review = store.getDb().extractionReviews.find((x) => x.extraction_id === r.extractionId)!;
    applyReview(store, { extractionId: r.extractionId, mode: 'selected', selected: review.proposed_fields.map((_, i) => i) }, ctx(settings));
    expect(JSON.stringify(store.getDb().payments.filter((p) => p.deal_id === deal(39).deal_id))).toBe(paysBefore);
    expect(JSON.stringify(store.getDb().documents.filter((d) => d.deal_id === deal(39).deal_id && d.document_id !== r.documentId))).toBe(docsBefore);
  });
});

describe('contracts', () => {
  it('new purchase contract → proposes a new deal, created on request with contract and required documents', async () => {
    const { store, settings } = setup();
    const r = await ingestSample(store, settings, sample('A-purchase-contract'));
    expect(r.analysis.match.level).toBe('none');
    expect(r.analysis.proposedNewDealReference).toBe('DEMO-2026-0045');
    expect(r.analysis.fields.find((f) => f.target === 'deal' && f.field === 'deal_reference')?.value).toBe('DEMO-2026-0045');
    const res = applyReview(store, { extractionId: r.extractionId, mode: 'all_safe', createDeal: true }, ctx(settings));
    const deal = store.getDb().deals.find((d) => d.deal_id === res.dealId)!;
    expect(deal.deal_reference).toBe('DEMO-2026-0045');
    expect(deal.contracted_purchase_quantity).toBe(300);
    expect(deal.purchase_price_per_unit).toBe(1190);
    expect(deal.purchase_incoterm).toBe('FOB');
    const contract = store.getDb().contracts.find((c) => c.deal_id === deal.deal_id)!;
    expect(contract.contract_reference).toBe('PC-DEMO-0045');
    expect(contract.contract_direction).toBe('purchase');
    expect(contract.counterparty_signature_status).toBe('pending');
    expect(contract.shipment_period_start).toBe('2027-01-01');
    expect(store.getDb().requiredDocuments.filter((x) => x.deal_id === deal.deal_id).length).toBe(8);
  });

  it('signed contract → new version, original preserved', async () => {
    const { store, settings } = setup();
    const a = await ingestSample(store, settings, sample('A-purchase-contract'));
    const { dealId } = applyReview(store, { extractionId: a.extractionId, mode: 'all_safe', createDeal: true }, ctx(settings));
    const v1 = store.getDb().contracts.find((c) => c.deal_id === dealId)!;
    const c = await ingestSample(store, settings, sample('C-signed-purchase-contract'));
    expect(c.analysis.match.level).toBe('strong');
    expect(c.analysis.contractRelation?.kind).toBe('new_version');
    applyReview(store, { extractionId: c.extractionId, mode: 'all_safe' }, ctx(settings));
    const contracts = store.getDb().contracts.filter((x) => x.deal_id === dealId);
    expect(contracts).toHaveLength(2);
    const original = contracts.find((x) => x.contract_id === v1.contract_id)!;
    const v2 = contracts.find((x) => x.version_number === 2)!;
    expect(original.contract_status).toBe('superseded');
    expect(original.counterparty_signature_status).toBe('pending');
    expect(v2.supersedes_contract_id).toBe(v1.contract_id);
    expect(v2.counterparty_signature_status).toBe('signed');
    expect(v2.contract_status).toBe('signed');
  });

  it('sales contract with "Our ref" → other leg of the deal, purchase contract untouched; booking D confirmed', async () => {
    const { store, settings } = setup();
    const a = await ingestSample(store, settings, sample('A-purchase-contract'));
    const { dealId } = applyReview(store, { extractionId: a.extractionId, mode: 'all_safe', createDeal: true }, ctx(settings));
    const purchaseBefore = JSON.stringify(store.getDb().contracts.filter((x) => x.deal_id === dealId));
    const b = await ingestSample(store, settings, sample('B-sales-contract'));
    expect(b.analysis.match.dealId).toBe(dealId);
    expect(b.analysis.contractRelation?.kind).toBe('other_leg');
    applyReview(store, { extractionId: b.extractionId, mode: 'all_safe' }, ctx(settings));
    const contracts = store.getDb().contracts.filter((x) => x.deal_id === dealId);
    expect(JSON.stringify(contracts.filter((x) => x.contract_direction === 'purchase'))).toBe(purchaseBefore);
    expect(contracts.find((x) => x.contract_direction === 'sale')!.contract_reference).toBe('SC-DEMO-0045');
    const deal = store.getDb().deals.find((d) => d.deal_id === dealId)!;
    expect(deal.deal_type).toBe('back_to_back');
    expect(deal.selling_price_per_unit).toBe(1395);

    const d = await ingestSample(store, settings, sample('D-booking-confirmation'));
    expect(d.analysis.match.dealId).toBe(dealId);
    applyReview(store, { extractionId: d.extractionId, mode: 'all_safe' }, ctx(settings));
    const booking = store.getDb().bookings.find((x) => x.deal_id === dealId)!;
    expect(booking.booking_reference).toBe('DMB-260045');
    expect(booking.booking_status).toBe('confirmed');
    expect(booking.number_of_containers).toBe(12);
    const shipment = store.getDb().shipments.find((x) => x.deal_id === dealId)!;
    expect(shipment.booking_id).toBe(booking.booking_id);
    expect(shipment.estimated_departure).toBe('2027-01-12');
  });
});

describe('safety rules', () => {
  it('"03/04/2026" is never guessed', () => {
    const { store, settings } = setup();
    const text = ['BOOKING CONFIRMATION', 'Booking No: DMB-269999', 'Date: 03/04/2026', 'We confirm the following booking:', 'ETD Abidjan: 03/04/2026', 'ETA Tuticorin: 2026-05-02'].join('\n');
    const a = analyse({ text: { pages: [text], pageCount: 1, hasText: true, email: null }, meta: { kind: 'document', filename: 'x.pdf', mime: 'application/pdf', size: 1, receivedDate: TODAY, email: null }, db: store.getDb(), settings, today: TODAY, preassignedDealId: store.getDb().deals[1].deal_id });
    const values = a.fields.map((f) => f.value);
    expect(values).not.toContain('2026-04-03');
    expect(values).not.toContain('2026-03-04');
    expect(a.fields.some((f) => splitField(f.field).name === 'estimated_departure')).toBe(false);
    expect(a.ambiguities.join(' ')).toMatch(/03\/04\/2026/);
  });

  it('silence and "for your approval" are not approvals', () => {
    const { store, settings } = setup();
    for (const body of ['Please find attached the draft documents for your approval.', 'We cannot approve the draft B/L DEMOBL260036 until the consignee is corrected.', 'Thanks, noted.']) {
      const text = `From: Anna Becker (Demo) <anna.becker@hanse-nut.example>\nSubject: SC-DEMO-0036\n\n${body}`;
      const a = analyse({ text: { pages: [text], pageCount: 1, hasText: true, email: { messageId: null, threadId: null, inReplyTo: null, from: { name: null, address: 'anna.becker@hanse-nut.example' }, to: [], subject: 'SC-DEMO-0036', date: TODAY } }, meta: { kind: 'email', filename: null, mime: null, size: 1, receivedDate: TODAY, email: { messageId: null, threadId: null, inReplyTo: null, from: { name: null, address: 'anna.becker@hanse-nut.example' }, to: [], subject: 'SC-DEMO-0036', date: TODAY } }, db: store.getDb(), settings, today: TODAY });
      expect(a.events.some((e) => e.event === 'approval')).toBe(false);
    }
  });

  it('automatic application happens only when Settings allow it and nothing needs a human', async () => {
    const off = setup();
    const r1 = await ingestSample(off.store, off.settings, sample('E2-draft-certificate-of-origin'));
    expect(r1.autoApplied).toBe(false);
    const on = setup({ auto_extract: true });
    const r2 = await ingestSample(on.store, on.settings, sample('E2-draft-certificate-of-origin'));
    expect(r2.analysis.ambiguities).toEqual([]);
    expect(r2.autoApplied).toBe(true);
    expect(on.store.getDb().documents.find((d) => d.document_id === r2.documentId)!.deal_id).toBe(on.deal(43).deal_id);
    const k = await ingestSample(on.store, on.settings, sample('K-packing-list'));
    expect(k.autoApplied).toBe(false);
  });

  it('a failing apply leaves the database unchanged (transaction)', async () => {
    const { store, settings, deal } = setup();
    const r = await ingestSample(store, settings, sample('booking-confirmation-DMB-260034'));
    const review = store.getDb().extractionReviews.find((x) => x.extraction_id === r.extractionId)!;
    const idx = review.proposed_fields.findIndex((f) => splitField(f.field).name === 'number_of_containers');
    const before = store.getDb();
    expect(() => applyReview(store, { extractionId: r.extractionId, mode: 'all_safe', overrides: { [idx]: 'ten' }, dealId: deal(34).deal_id }, ctx(settings))).toThrow();
    expect(store.getDb()).toBe(before);
  });

  it('reject and mark unrelated close the review without touching deal data', async () => {
    const { store, settings } = setup();
    const r1 = await ingestSample(store, settings, sample('K-packing-list'));
    rejectReview(store, r1.extractionId, 'test', ctx(settings));
    expect(store.getDb().extractionReviews.find((x) => x.extraction_id === r1.extractionId)!.review_status).toBe('rejected');
    const r2 = await ingestSample(store, settings, sample('E3-draft-phytosanitary'));
    markUnrelated(store, r2.extractionId, null, ctx(settings));
    expect(store.getDb().documents.find((d) => d.document_id === r2.documentId)!.document_status).toBe('unrelated');
    expect(store.getDb().documents.find((d) => d.document_id === r2.documentId)!.deal_id).toBeNull();
  });
});

describe('demo files', () => {
  it('the containers on the sample B/L exist in the seeded DEMO-2026-0043 shipment', () => {
    const db = buildDemoDb(TODAY);
    const deal = db.deals.find((d) => d.deal_reference === 'DEMO-2026-0043')!;
    const shipment = db.shipments.find((s) => s.deal_id === deal.deal_id)!;
    const seeded = db.containers.filter((c) => c.shipment_id === shipment.shipment_id).map((c) => c.container_number);
    const onBl = findContainerNumbers(pdfText(sample('E1-draft-bill-of-lading') as never));
    expect(onBl.length).toBeGreaterThan(0);
    for (const c of onBl) {
      expect(c.valid).toBe(true);
      expect(seeded).toContain(c.value);
    }
  });

  it('rebuilds reading-order lines from pdf.js text items', () => {
    const text = itemsToLines([
      { str: 'DMB-260034', transform: [1, 0, 0, 1, 120, 700], width: 60 },
      { str: 'Booking No:', transform: [1, 0, 0, 1, 56, 700.4], width: 60 },
      { str: 'BOOKING CONFIRMATION', transform: [1, 0, 0, 1, 56, 740], width: 160 },
    ]);
    expect(text).toBe('BOOKING CONFIRMATION\nBooking No: DMB-260034');
  });
});

describe('text extraction formats', () => {
  it('reads DOCX, XLSX and CSV into labelled lines', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const { extractText } = await import('@/lib/pipeline/extractText');
    const docx = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>BOOKING CONFIRMATION</w:t></w:r></w:p><w:p><w:r><w:t>Booking No: DMB-260034</w:t></w:r></w:p><w:p><w:r><w:t>Vessel &amp; voyage: DEMO KAPOK</w:t></w:r></w:p></w:body></w:document>') });
    const d = await extractText('docx', docx, null);
    expect(d.text.pages[0]).toContain('Booking No: DMB-260034');
    expect(d.text.pages[0]).toContain('Vessel & voyage');
    const xlsx = zipSync({
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Booking No</t></si><si><t>DMB-260034</t></si><si><t>Net weight</t></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>250000</v></c></row></sheetData></worksheet>'),
    });
    const x = await extractText('xlsx', xlsx, null);
    expect(x.text.pages[0].split('\n')).toEqual(['Booking No: DMB-260034', 'Net weight: 250000']);
    const c = await extractText('csv', new TextEncoder().encode('Booking No;DMB-260034\n"Port of discharge";"Tuticorin, India"\n'), null);
    expect(c.text.pages[0]).toBe('Booking No: DMB-260034\nPort of discharge: Tuticorin, India\n');
  });

  it('processes e-mail attachments as their own documents linked to the e-mail', async () => {
    const { store, settings } = setup();
    const pdf = readFileSync(fileURLToPath(new URL('../../public/demo-docs/samples/E1-draft-bill-of-lading-DEMOBL260043.pdf', import.meta.url)));
    const b64 = pdf.toString('base64').replace(/(.{76})/g, '$1\r\n');
    const raw = [
      'From: Mariam Traoré (Demo) <mariam@lagune-cnsl.example>',
      'To: desk@example.com',
      'Subject: DEMO-2026-0043 draft B/L',
      'Date: Tue, 01 Dec 2026 08:00:00 +0000',
      'Message-ID: <att-test@lagune-cnsl.example>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Please find attached the draft B/L for DEMO-2026-0043.',
      '--b1',
      'Content-Type: application/pdf; name="draft-bl.pdf"',
      'Content-Disposition: attachment; filename="draft-bl.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      b64,
      '--b1--',
      '',
    ].join('\r\n');
    const opsRef = { ops: emptyOps() };
    const e1 = sample('E1-draft-bill-of-lading');
    const deps: RunnerDeps = {
      store,
      settings,
      today: TODAY,
      workspace: 'demo',
      ops: () => opsRef.ops,
      updateOps: (fn) => {
        opsRef.ops = fn(opsRef.ops);
      },
      hash: async (b) => createHash('sha256').update(b).digest('hex'),
      saveFile: async () => true,
      readPdf: async () => ({ pages: [pdfText(e1 as never)], pageCount: 1 }),
      ai: null,
    };
    const out = await processFile({ name: 'mail.eml', type: 'message/rfc822', bytes: new TextEncoder().encode(raw) }, deps);
    expect(out.status).toBe('awaiting_review');
    expect(out.children).toHaveLength(1);
    const mail = store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    const att = store.getDb().documents.find((d) => d.document_id === out.children[0].documentId)!;
    expect(mail.document_type).toBe('correspondence');
    expect(mail.source_email_id).toBe('<att-test@lagune-cnsl.example>');
    expect(att.document_type).toBe('bill_of_lading');
    expect(att.source_email_id).toBe('<att-test@lagune-cnsl.example>');
    expect(att.original_filename).toBe('draft-bl.pdf');
  });
});

describe('e-mails from a mailbox (Gmail ids, direction)', () => {
  const sentMail = [
    'From: Gaetan <desk@example.com>',
    'To: Mariam Traoré (Demo) <mariam@lagune-cnsl.example>, ops@ebrie-logistics.example',
    'Subject: DEMO-2026-0043 booking list',
    'Date: Tue, 01 Dec 2026 08:00:00 +0000',
    'Message-ID: <sent-1@example.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Please find the booking list for DEMO-2026-0043.',
    '--b1',
    'Content-Type: text/csv; name="list.csv"',
    'Content-Disposition: attachment; filename="list.csv"',
    '',
    'Booking No,Net weight',
    'DMB-260043,250000',
    '--b1--',
    '',
  ].join('\r\n');
  const gmail = { sourceEmailId: '18c2f0a1b2c3', sourceThreadId: '18c2f0a1b000', direction: 'outgoing' as const };

  function mailDeps(store: TradeStore, settings: AppSettings, opsRef: { ops: Ops }): RunnerDeps {
    return {
      store,
      settings,
      today: TODAY,
      workspace: 'demo',
      ops: () => opsRef.ops,
      updateOps: (fn) => {
        opsRef.ops = fn(opsRef.ops);
      },
      hash: async (b) => createHash('sha256').update(b).digest('hex'),
      saveFile: async () => ({ saved: true, driveFileId: 'drive-1', driveFileUrl: 'https://drive.google.com/file/d/drive-1' }),
      readPdf: null,
      ai: null,
    };
  }

  it('stores the Gmail ids on the e-mail and its attachments, keeps the RFC Message-ID in the notes, and marks sent mail', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: emptyOps() };
    const out = await processFile({ name: 'gmail-18c2f0a1b2c3.eml', type: 'message/rfc822', bytes: new TextEncoder().encode(sentMail), ...gmail }, mailDeps(store, settings, opsRef));
    expect(out.children).toHaveLength(1);
    const mail = store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    const att = store.getDb().documents.find((d) => d.document_id === out.children[0].documentId)!;
    expect(mail).toMatchObject({ source_email_id: gmail.sourceEmailId, source_thread_id: gmail.sourceThreadId, drive_file_id: 'drive-1', drive_file_url: 'https://drive.google.com/file/d/drive-1' });
    expect(mail.notes).toContain('Message-ID: <sent-1@example.com>');
    expect(mail.notes).toContain('E-mail sent to mariam@lagune-cnsl.example, ops@ebrie-logistics.example');
    expect(att).toMatchObject({ source_email_id: gmail.sourceEmailId, source_thread_id: gmail.sourceThreadId, original_filename: 'list.csv' });
    expect(att.notes).toContain('Attachment of an e-mail');
    expect(att.notes).toContain('Message-ID: <sent-1@example.com>');
    // The e-mail's review says it was sent, to whom; the attachment's does not.
    const review = store.getDb().extractionReviews.find((r) => r.document_id === mail.document_id)!;
    const info = Object.fromEntries(review.proposed_fields.filter((f) => f.field.startsWith('email_')).map((f) => [f.field, f.value]));
    expect(info).toMatchObject({ email_from: 'Gaetan <desk@example.com>', email_to: 'Mariam Traoré <mariam@lagune-cnsl.example>, ops@ebrie-logistics.example', email_direction: 'outgoing' });
    const attReview = store.getDb().extractionReviews.find((r) => r.document_id === att.document_id)!;
    expect(attReview.proposed_fields.some((f) => f.field === 'email_direction')).toBe(false);
    // The attachment's job remembers where it came from.
    const childJob = opsRef.ops.jobs.find((j) => j.job_id === out.children[0].jobId)!;
    expect(jobLink(childJob)).toMatchObject({ ...gmail, parentEmailId: '<sent-1@example.com>' });

    // On approval, the Communications row is outgoing, to the recipients' company.
    applyReview(store, { extractionId: review.extraction_id, mode: 'all_safe', dealId: store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0043')!.deal_id }, ctx(settings));
    const comm = store.getDb().communications.find((c) => c.gmail_message_id === gmail.sourceEmailId)!;
    const lagune = store.getDb().companies.find((c) => c.email_domains.includes('lagune-cnsl.example'))!;
    expect(comm).toMatchObject({ communication_direction: 'outgoing', thread_id: gmail.sourceThreadId, sender: 'Gaetan <desk@example.com>', company_id: lagune.company_id });
    expect(comm.recipients).toContain('ops@ebrie-logistics.example');
  });

  it('an e-mail without a mailbox direction stays incoming', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: emptyOps() };
    const out = await processFile({ name: 'mail.eml', type: 'message/rfc822', bytes: new TextEncoder().encode(sentMail) }, mailDeps(store, settings, opsRef));
    const mail = store.getDb().documents.find((d) => d.document_id === out.documentId)!;
    expect(mail.source_email_id).toBe('<sent-1@example.com>');
    expect(mail.notes).not.toContain('Message-ID:');
    const review = store.getDb().extractionReviews.find((r) => r.document_id === mail.document_id)!;
    expect(review.proposed_fields.some((f) => f.field === 'email_direction' || f.field === 'email_to')).toBe(false);
    applyReview(store, { extractionId: review.extraction_id, mode: 'all_safe', dealId: store.getDb().deals.find((d) => d.deal_reference === 'DEMO-2026-0043')!.deal_id }, ctx(settings));
    expect(store.getDb().communications.find((c) => c.gmail_message_id === '<sent-1@example.com>')!.communication_direction).toBe('incoming');
  });

  it('a retried job keeps the Gmail ids and the direction of its first attempt', async () => {
    const { store, settings } = setup();
    const opsRef = { ops: { ...emptyOps(), simulateOutage: { anthropic: false, gmail: false, sheets: true, drive: false } } };
    const d = mailDeps(store, settings, opsRef);
    const bytes = new TextEncoder().encode(sentMail);
    const first = await processFile({ name: 'gmail-18c2f0a1b2c3.eml', type: 'message/rfc822', bytes, ...gmail }, d);
    expect(first.status).toBe('retry_scheduled');
    opsRef.ops = { ...opsRef.ops, simulateOutage: { ...opsRef.ops.simulateOutage, sheets: false } };
    const job = opsRef.ops.jobs.find((j) => j.job_id === first.jobId)!;
    const retried = await retryJob(job, d, async () => null, { name: 'gmail-18c2f0a1b2c3.eml', type: 'message/rfc822', bytes });
    expect(retried.status).toBe('awaiting_review');
    const mail = store.getDb().documents.find((x) => x.document_id === retried.documentId)!;
    expect(mail).toMatchObject({ source_email_id: gmail.sourceEmailId, source_thread_id: gmail.sourceThreadId });
    const review = store.getDb().extractionReviews.find((r) => r.document_id === mail.document_id)!;
    expect(review.proposed_fields.find((f) => f.field === 'email_direction')?.value).toBe('outgoing');
  });
});

describe('seeded inbox reviews', () => {
  it('the seeded booking review confirms the requested booking of DEMO-2026-0034', () => {
    const { store, settings, deal } = setup();
    const review = store.getDb().extractionReviews.find((r) => r.review_status === 'pending' && r.document_type === 'booking_confirmation')!;
    const res = applyReview(store, { extractionId: review.extraction_id, mode: 'all_safe' }, ctx(settings));
    expect(res.dealId).toBe(deal(34).deal_id);
    const booking = store.getDb().bookings.find((b) => b.deal_id === deal(34).deal_id)!;
    expect(booking.booking_status).toBe('confirmed');
    expect(booking.booking_reference).toBe('DMB-260034');
    expect(booking.freight_cost).toBeNull(); // inferred total, not applied with "all safe"
    expect(res.skipped.some((s) => s.field === 'freight_cost')).toBe(true);
  });

  it('the seeded packing list cannot be approved before a deal is chosen, then files under the chosen deal', () => {
    const { store, settings, deal } = setup();
    const review = store.getDb().extractionReviews.find((r) => r.review_status === 'pending' && r.match_level === 'multiple')!;
    expect(() => applyReview(store, { extractionId: review.extraction_id, mode: 'all_safe' }, ctx(settings))).toThrow(/Choose the deal/);
    applyReview(store, { extractionId: review.extraction_id, mode: 'all_safe', dealId: deal(34).deal_id }, ctx(settings));
    const doc = store.getDb().documents.find((d) => d.document_id === review.document_id)!;
    expect(doc.deal_id).toBe(deal(34).deal_id);
    expect(doc.drive_path).toContain('DEMO-2026-0034');
  });
});

describe('vessel IMO from documents', () => {
  it('a B/L printing a valid IMO proposes it for the shipment, an invalid one is not proposed', async () => {
    const { store, settings } = setup();
    const s = sample('G-corrected-bill-of-lading');
    const { text, meta } = await source(s);
    const withImo = { ...text, pages: [`${text.pages[0]}\nVessel IMO number: IMO 1234567`] };
    const a = await analyse({ text: withImo, meta, db: store.getDb(), settings, today: TODAY });
    const imo = a.fields.find((f) => f.target === 'shipment' && splitField(f.field).name === 'vessel_imo');
    expect(imo?.value).toBe('1234567');
    const bad = { ...text, pages: [`${text.pages[0]}\nVessel IMO number: IMO 1234568`] };
    const b = await analyse({ text: bad, meta, db: store.getDb(), settings, today: TODAY });
    expect(b.fields.some((f) => splitField(f.field).name === 'vessel_imo')).toBe(false);
  });
});
