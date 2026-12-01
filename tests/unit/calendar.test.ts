import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyDb } from '@/lib/domain/schemas';
import { buildCalendar, filterEvents, upcomingDeadlines } from '@/lib/engine/calendar';
import { buildIndex } from '@/lib/engine/dbIndex';
import { reconcileTasks } from '@/lib/engine/reminders';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01';

function demo() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  const index = buildIndex(store.getDb());
  return { index, settings, events: buildCalendar(index, settings, TODAY) };
}

describe('calendar on the demo workspace', () => {
  it('contains the cargo cut-off of booking DMB-260037B', () => {
    const { events } = demo();
    const e = events.find((x) => x.type === 'cargo_cutoff' && x.title.en.includes('DMB-260037B'));
    expect(e).toBeDefined();
    expect(e!.date).toBe('2026-12-03');
    expect(e!.status).toBe('upcoming');
    expect(e!.dealRef).toBe('DEMO-2026-0037');
    const doc = events.find((x) => x.type === 'doc_cutoff' && x.title.en.includes('DMB-260037B'));
    expect(doc?.date).toBe('2026-12-04');
  });

  it('contains public holidays as non-working days', () => {
    const { events } = demo();
    const xmas = events.find((x) => x.type === 'holiday' && x.date === '2026-12-25');
    expect(xmas).toBeDefined();
    expect(xmas!.nonWorking).toBe(true);
    expect(xmas!.title.en).toBe('Christmas Day');
    expect(xmas!.title.fr).toBe('Noël');
  });

  it('derives loading, departure, arrival, documents, payments and follow-ups', () => {
    const { events } = demo();
    const types = new Set(events.map((e) => e.type));
    for (const t of ['loading', 'departure', 'arrival', 'docs_deadline', 'payment_due', 'contract_follow_up', 'approval_follow_up', 'task_due'] as const) expect(types.has(t)).toBe(true);
    // ETA that slipped by 3 days keeps the first ETA in the detail
    const eta = events.find((e) => e.type === 'arrival' && e.title.en.includes('DEMO-2026-0031-1'));
    expect(eta?.date).toBe('2026-12-22');
    expect(eta?.detail?.en).toContain('first ETA');
    // the overdue customer payment is red, the paid ones are done
    const overdue = events.find((e) => e.type === 'payment_due' && e.dealRef === 'DEMO-2026-0039' && e.status === 'overdue');
    expect(overdue?.title.en).toContain('USD 30,283.20');
    expect(events.some((e) => e.type === 'payment_due' && e.status === 'done')).toBe(true);
    // drafts missing on DEMO-2026-0043-1 are overdue
    const drafts = events.find((e) => e.type === 'docs_deadline' && e.title.en.includes('DEMO-2026-0043-1'));
    expect(drafts?.status).toBe('overdue');
    // no event of the archived deal
    expect(events.some((e) => e.dealRef === 'DEMO-2026-0028')).toBe(false);
  });

  it('lists upcoming hard deadlines and filters by deal and type', () => {
    const { events, index } = demo();
    const next = upcomingDeadlines(events, TODAY, 14);
    expect(next.every((e) => e.date >= TODAY && e.date <= '2026-12-15' && e.status !== 'done' && e.type !== 'holiday')).toBe(true);
    expect(next.some((e) => e.type === 'cargo_cutoff')).toBe(true);
    const deal = index.db.deals.find((d) => d.deal_reference === 'DEMO-2026-0037')!;
    const scoped = filterEvents(events, { dealId: deal.deal_id, types: ['cargo_cutoff', 'holiday'] });
    expect(scoped.filter((e) => e.type !== 'holiday').every((e) => e.dealId === deal.deal_id && e.type === 'cargo_cutoff')).toBe(true);
    expect(scoped.some((e) => e.type === 'holiday')).toBe(true);
  });
});

describe('calendar on an empty workspace', () => {
  it('shows only the configured holidays, nothing invented', () => {
    const settings = readSettings([], TODAY);
    const events = buildCalendar(buildIndex(emptyDb()), settings, TODAY);
    expect(events.length).toBe(settings.holidays.length);
    expect(events.every((e) => e.type === 'holiday')).toBe(true);
    expect(upcomingDeadlines(events, TODAY, 14)).toEqual([]);
  });
});
