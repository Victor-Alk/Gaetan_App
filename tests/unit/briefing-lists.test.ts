import { describe, expect, it } from 'vitest';
import { bookingMatches, contractMatches, currentContractIds, delayReason, documentMatches, missingDocuments, paymentMatches, shipmentMatches, shipmentsWithoutBooking } from '@/components/lists/data';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyDb } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks } from '@/lib/engine/reminders';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';

function demo() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  return { db: store.getDb(), index: buildIndex(store.getDb()), settings };
}

describe('list filters behind the overview tiles (demo)', () => {
  it('finds the unsigned current contracts', () => {
    const { db, index } = demo();
    const current = currentContractIds(index);
    const unsigned = db.contracts.filter((c) => !c.archived && contractMatches(c, 'unsigned', current, index)).map((c) => c.contract_reference).sort();
    expect(unsigned).toEqual(['PC-DEMO-0042', 'SC-DEMO-0035', 'SC-DEMO-0042']);
    expect(db.contracts.filter((c) => contractMatches(c, 'internal', current, index)).map((c) => c.contract_reference).sort()).toEqual(['PC-DEMO-0042', 'SC-DEMO-0035']);
  });

  it('finds the pending booking, the cut-off within 7 days and shipments without booking', () => {
    const { db, index } = demo();
    expect(db.bookings.filter((b) => bookingMatches(b, 'pending', index, TODAY)).length).toBe(1);
    expect(db.bookings.filter((b) => bookingMatches(b, 'cutoff7', index, TODAY)).map((b) => b.booking_reference)).toEqual(['DMB-260037B']);
    expect(shipmentsWithoutBooking(index).map((s) => s.shipment_reference).sort()).toEqual(['DEMO-2026-0035-1', 'DEMO-2026-0037-C']);
  });

  it('finds shipments at sea and the delayed one', () => {
    const { db, index, settings } = demo();
    const delayed = db.shipments.filter((s) => shipmentMatches(s, 'delayed', index, TODAY, settings));
    expect(delayed.map((s) => s.shipment_reference)).toEqual(['DEMO-2026-0031-1']);
    expect(delayReason(delayed[0], TODAY, settings)?.en).toBe('ETA moved +3 d');
    const atSea = db.shipments.filter((s) => shipmentMatches(s, 'at_sea', index, TODAY, settings)).map((s) => s.shipment_reference).sort();
    expect(atSea).toEqual(['DEMO-2026-0031-1', 'DEMO-2026-0036-1', 'DEMO-2026-0037-A', 'DEMO-2026-0038-1', 'DEMO-2026-0043-1', 'DEMO-2026-0044-1']);
  });

  it('finds documents awaiting approval, corrections and missing documents', () => {
    const { db, index } = demo();
    expect(db.documents.filter((d) => documentMatches(d, 'awaiting_approval', index)).length).toBe(6);
    expect(db.documents.filter((d) => documentMatches(d, 'corrections', index)).length).toBe(1);
    const missing = missingDocuments(index);
    expect(missing.length).toBe(4);
    expect(new Set(missing.map((m) => m.shipment?.shipment_reference))).toEqual(new Set(['DEMO-2026-0043-1']));
  });

  it('finds the overdue payment', () => {
    const { db, index } = demo();
    const overdue = db.payments.filter((p) => paymentMatches(p, 'overdue', index, TODAY));
    expect(overdue.length).toBe(1);
    expect(overdue[0].amount_due).toBe(30283.2);
  });

  it('finds nothing on an empty workspace', () => {
    const index = buildIndex(emptyDb());
    expect(missingDocuments(index)).toEqual([]);
    expect(shipmentsWithoutBooking(index)).toEqual([]);
  });
});
