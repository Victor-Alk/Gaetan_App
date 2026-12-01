import { describe, expect, it } from 'vitest';
import { findContactsByEmail, findSimilarCompanies, similarNames } from '@/components/companies/duplicates';
import { buildDemoDb } from '@/lib/demo/seed';
import { companyDeals, companySummaries, customerAnalytics, forwarderAnalytics, supplierAnalytics } from '@/lib/engine/analytics';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks } from '@/lib/engine/reminders';
import { allDealViews } from '@/lib/engine/workflow';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01'; // a Tuesday

function setup() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  const index = buildIndex(store.getDb());
  const views = allDealViews(index, TODAY, settings, { includeArchived: true });
  const id = (name: string) => store.getDb().companies.find((c) => c.company_name === name)!.company_id;
  return { store, settings, index, views, id };
}

describe('forwarder analytics', () => {
  it('Ebrié Logistics (Demo): average booking confirmation time in working days, with n', () => {
    const { index, settings, id } = setup();
    const a = forwarderAnalytics(index, id('Ebrié Logistics (Demo)'), settings);
    // Seven bookings; the one for DEMO-2026-0034 is requested but not confirmed, so six count.
    // Request → confirmation (2026 calendar, weekends and Côte d'Ivoire holidays excluded):
    // Sep 22 Tue → Sep 24 Thu = 2 · Oct 30 Fri → Nov 1 Sun (All Saints) = 0 · Oct 27 Tue → Oct 29 Thu = 2
    // Nov 22 Sun → Nov 25 Wed = 3 · Nov 12 Thu → Nov 14 Sat = 1 · Nov 7 Sat → Nov 9 Mon = 1
    expect(a.bookings).toBe(7);
    expect(a.confirmation.n).toBe(6);
    expect(a.confirmation.unit).toBe('working_days');
    expect(a.confirmation.value).toBeCloseTo(9 / 6, 10);
    expect(a.confirmation.min).toBe(0);
    expect(a.confirmation.max).toBe(3);
    expect(a.confirmation.formula.en).toMatch(/working days/);
  });

  it('freight per container stays per container type and currency', () => {
    const { index, settings, id } = setup();
    const a = forwarderAnalytics(index, id('Ebrié Logistics (Demo)'), settings);
    expect(a.freight.every((f) => f.currency === 'USD')).toBe(true);
    const hc = a.freight.find((f) => f.containerType === "40' HC")!;
    // 37600/16, 49000/20, 39200/16, 34300/14, 22800/12, 21600/12 (DEMO-0034 has no freight figure yet)
    const perBox = [2350, 2450, 2450, 2450, 1900, 1800];
    expect(hc.n).toBe(6);
    expect(hc.avgPerContainer).toBeCloseTo(perBox.reduce((a, b) => a + b, 0) / 6, 6);
    expect(hc.containers).toBe(90);
  });

  it('lists shipments delayed against their booking or original ETA', () => {
    const { index, settings, id } = setup();
    const a = forwarderAnalytics(index, id('Ebrié Logistics (Demo)'), settings);
    const slipped = a.delayed.find((d) => d.shipment.shipment_reference === 'DEMO-2026-0031-1');
    expect(slipped?.etaSlip).toBe(3);
  });
});

describe('supplier analytics', () => {
  it('Savane Agro Collect (Demo): loading delay, on-time rate and draft documents', () => {
    const { index, id, settings } = setup();
    const a = supplierAnalytics(index, id('Savane Agro Collect (Demo)'), TODAY, settings);
    expect(a.loadingDelay.n).toBe(4);
    expect(a.loadingDelay.value).toBe(0);
    expect(a.onTime.n).toBe(4);
    expect(a.onTime.value).toBe(100);
    // First draft received − actual departure: 3, 3, 3 and 4 days
    expect(a.draftDocs.n).toBe(4);
    expect(a.draftDocs.value).toBeCloseTo(3.25, 10);
    // The B/L correction for DEMO-2026-0038 has no corrected version yet: not enough data, listed as an issue
    expect(a.corrections.n).toBe(0);
    expect(a.corrections.value).toBeNull();
    expect(a.issues.some((i) => i.kind === 'corrections_pending')).toBe(true);
    const rcn = a.purchases.find((p) => p.commodityId === 'CY-RCN' && p.unit === 'MT')!;
    expect(rcn.prices.map((p) => p.currency)).toEqual(['USD']);
    expect(rcn.contracts).toBeGreaterThanOrEqual(5);
  });

  it('measures the time to correct a document once the corrected version arrives', () => {
    const { store, id, settings } = setup();
    const bl = store.getDb().documents.find((d) => d.document_status === 'corrections_requested')!;
    store.insert('documents', { ...bl, document_id: 'DC-FIXED', document_version: bl.document_version + 1, document_status: 'received', supersedes_document_id: bl.document_id, received_date: '2026-12-01', corrections_requested_date: null, correction_details: null } as never, { actor: 'user', source: 'test' });
    const a = supplierAnalytics(buildIndex(store.getDb()), id('Savane Agro Collect (Demo)'), TODAY, settings);
    expect(a.corrections.n).toBe(1);
    expect(a.corrections.value).toBe(2); // requested Nov 29, corrected version Dec 1
  });
});

describe('customer analytics', () => {
  it('Mekong Cashew Processing Co. (Demo): payment delay, approval time, money per currency', () => {
    const { index, id } = setup();
    const a = customerAnalytics(index, id('Mekong Cashew Processing Co. (Demo)'));
    expect(a.paymentDelay.n).toBe(2);
    expect(a.paymentDelay.value).toBe(1);
    expect(a.approval.n).toBe(24); // 8 draft documents × 3 shipments, each approved 2 days after sending
    expect(a.approvalShipments).toBe(3);
    expect(a.approval.value).toBe(2);
    expect([...a.received.keys()]).toEqual(['USD']);
    expect(a.receivable.get('USD')).toBeGreaterThan(0);
    expect(a.exposure.every((e) => e.usedPct === null || e.limitCurrency === e.currency)).toBe(true);
  });

  it('reports not enough data rather than zero', () => {
    const { index, id } = setup();
    const a = customerAnalytics(index, id('Hanse Nut Import GmbH (Demo)'));
    expect(a.paymentDelay.n).toBe(0);
    expect(a.paymentDelay.value).toBeNull();
  });
});

describe('company relations', () => {
  it('counts active deals per role, with forwarders reached through bookings', () => {
    const { index, views, id } = setup();
    const sums = companySummaries(index, views, TODAY);
    const ebrie = sums.get(id('Ebrié Logistics (Demo)'))!;
    // Bookings on DEMO-2026-0028, 0031, 0034, 0037 (two lots), 0038 and 0044
    expect(ebrie.totalDeals).toBe(6);
    expect(ebrie.activeDeals).toBe(5); // DEMO-2026-0028 is completed and archived
    const deals = companyDeals(index, views, id('Ebrié Logistics (Demo)'));
    expect(deals.every((d) => d.roles.includes('forwarder'))).toBe(true);
  });
});

describe('duplicate detection', () => {
  it('flags similar names, aliases and e-mail domains', () => {
    const { store } = setup();
    const companies = store.getDb().companies;
    expect(similarNames('Bandama Noix', 'BANDAMA NOIX S.A.R.L.')).toBe(true);
    expect(similarNames('Ebrie Logistic', 'Ebrié Logistics (Demo)')).toBe(true);
    expect(similarNames('Savane Agro', 'Lagune CNSL Industries')).toBe(false);
    const byName = findSimilarCompanies(companies, { company_name: 'Mekong Cashew Processing Company', alternative_names: [], email_domains: [] });
    expect(byName.map((m) => m.company.company_name)).toContain('Mekong Cashew Processing Co. (Demo)');
    const byDomain = findSimilarCompanies(companies, { company_name: 'Totally new name', alternative_names: [], email_domains: ['@Hanse-Nut.example'] });
    expect(byDomain.map((m) => m.company.company_name)).toEqual(['Hanse Nut Import GmbH (Demo)']);
  });

  it('finds an existing contact by e-mail, case-insensitively', () => {
    const { store } = setup();
    const hits = findContactsByEmail(store.getDb().contacts, ['Linh.Nguyen@mekong-cashew.example']);
    expect(hits).toHaveLength(1);
    expect(findContactsByEmail(store.getDb().contacts, ['Linh.Nguyen@mekong-cashew.example'], hits[0].contact_id)).toHaveLength(0);
  });
});
