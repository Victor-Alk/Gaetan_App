import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { TABLES, type TableName } from '@/lib/domain/schemas';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks, isOpen } from '@/lib/engine/reminders';
import { allDealViews } from '@/lib/engine/workflow';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01'; // a Tuesday

function setup() {
  const db = buildDemoDb(TODAY);
  const store = new TradeStore(db, { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  const first = reconcileTasks(store, TODAY, settings);
  const index = buildIndex(store.getDb());
  const views = allDealViews(index, TODAY, settings, { includeArchived: true });
  const byRef = (n: number) => views.find((v) => v.deal.deal_reference === `DEMO-2026-${String(n).padStart(4, '0')}`)!;
  return { store, settings, first, index, views, byRef };
}

describe('demo workspace', () => {
  it('every seeded row satisfies its schema', () => {
    const db = buildDemoDb(TODAY);
    for (const t of Object.keys(TABLES) as TableName[]) {
      for (const row of db[t]) {
        const r = TABLES[t].schema.safeParse(row);
        if (!r.success) throw new Error(`${t}: ${JSON.stringify(r.error.issues)}`);
      }
    }
    expect(db.deals).toHaveLength(14);
  });

  it('derives the intended state of each deal', () => {
    const { byRef } = setup();
    expect(byRef(28).stage).toBe('completed');
    expect(byRef(31).tracks.shipment.state).toBe('waiting'); // ETA slipped by 3 days
    expect(byRef(31).tracks.finals.label.en).toBe('Sent to bank');
    expect(byRef(34).tracks.booking.state).toBe('attention'); // booking follow-up overdue
    expect(byRef(35).tracks.contract.state).toBe('attention'); // manager signature overdue
    expect(byRef(36).tracks.approval.state).toBe('attention'); // customer approval chase overdue
    expect(byRef(37).shipments).toHaveLength(3);
    expect(byRef(37).tracks.booking.state).toBe('attention'); // cut-off in 1 day
    expect(byRef(38).tracks.approval.state).toBe('attention'); // corrections requested
    expect(byRef(39).tracks.payment.state).toBe('attention'); // customer overdue
    expect(byRef(40).stage).toBe('negotiation');
    expect(byRef(41).tracks.booking.state).toBe('na');
    expect(byRef(43).tracks.drafts.state).toBe('attention'); // drafts missing after departure
    expect(byRef(44).tracks.finals.state).toBe('attention'); // finals missing after approval
    expect(byRef(30).tracks.approval.state).toBe('na'); // purchase only
  });

  it('creates follow-up tasks once and is idempotent', () => {
    const { store, settings, first } = setup();
    expect(first.created).toBeGreaterThan(10);
    const second = reconcileTasks(store, TODAY, settings);
    expect(second).toEqual({ created: 0, updated: 0, closed: 0 });
    const keys = store.getDb().tasks.filter((t) => t.dedupe_key).map((t) => t.dedupe_key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('closes a task automatically when its condition is resolved', () => {
    const { store, settings } = setup();
    const booking = store.getDb().bookings.find((b) => b.booking_status === 'requested')!;
    const before = store.getDb().tasks.find((t) => t.related_entity_id === booking.booking_id && isOpen(t));
    expect(before).toBeDefined();
    store.update('bookings', booking.booking_id, { booking_status: 'confirmed', booking_reference: 'DMB-260034', confirmation_date: TODAY }, { actor: 'user', source: 'test' });
    const res = reconcileTasks(store, TODAY, settings);
    expect(res.closed).toBeGreaterThanOrEqual(1);
    const after = store.getDb().tasks.find((t) => t.task_id === before!.task_id)!;
    expect(after.status).toBe('done');
    expect(after.closed_reason).toBe('resolved_by_event');
  });

  it('prints a summary for manual inspection', () => {
    const { views, store } = setup();
    const lines = views.map((v) => `${v.deal.deal_reference} ${v.stage.padEnd(16)} ${Object.values(v.tracks).map((c) => `${c.key}:${c.state}`).join(' ')} | next: ${v.nextTask?.description ?? '-'}`);
    const open = store.getDb().tasks.filter(isOpen).map((t) => `${t.due_date} ${t.priority.padEnd(6)} ${t.description}`);
    console.log([...lines, '', ...open.sort()].join('\n'));
  });
});
