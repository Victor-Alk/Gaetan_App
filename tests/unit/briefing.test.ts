import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import { emptyDb } from '@/lib/domain/schemas';
import { briefingText, buildBriefing, NOTHING_TO_REPORT } from '@/lib/engine/briefing';
import { buildIndex } from '@/lib/engine/dbIndex';
import { previousWorkingDay, recentDevelopments, taskText } from '@/lib/engine/developments';
import { isOpen, reconcileTasks } from '@/lib/engine/reminders';
import { readSettings } from '@/lib/settings';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-01'; // a Tuesday

function demo() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  const settings = readSettings(store.getDb().settings, TODAY);
  reconcileTasks(store, TODAY, settings);
  const index = buildIndex(store.getDb());
  return { store, settings, index, briefing: buildBriefing(index, settings, TODAY) };
}

const section = (b: ReturnType<typeof buildBriefing>, key: string) => b.sections.find((s) => s.key === key)!;

describe('daily briefing on the demo workspace', () => {
  it('counts active deals (archived deal excluded)', () => {
    const { briefing } = demo();
    expect(briefing.activeDeals).toBe(13);
    expect(briefing.since).toBe('2026-11-30');
    expect(briefing.title.en).toBe('TRADEDESK — DAILY BRIEFING');
    expect(briefing.title.fr).toBe('TRADEDESK — BRIEFING DU JOUR');
  });

  it('lists the overdue CNSL customer payment of DEMO-2026-0039', () => {
    const { briefing } = demo();
    const urgent = section(briefing, 'urgent').lines.map((l) => l.text.en);
    expect(urgent.some((t) => t.includes('DEMO-2026-0039') && t.includes('30,283.20') && t.includes('Rhine Chemical Trading BV (Demo)'))).toBe(true);
    const payments = section(briefing, 'payments').lines.map((l) => l.text.en);
    expect(payments.some((t) => t.startsWith('Overdue') && t.includes('DEMO-2026-0039') && t.includes('USD 30,283.20'))).toBe(true);
  });

  it('lists the booking follow-up of DEMO-2026-0034 with whom to contact and why', () => {
    const { briefing } = demo();
    const line = section(briefing, 'urgent').lines.find((l) => l.text.en.includes('DEMO-2026-0034') && l.text.en.includes('booking'));
    expect(line).toBeDefined();
    expect(line!.text.en).toContain('Contact Ebrié Logistics (Demo)');
    expect(line!.details.map((d) => d.en).join(' ')).toContain('Jean-Marc Aké (Demo)');
    expect(line!.details.map((d) => d.en).join(' ')).toMatch(/Booking requested \d+ working days? ago/);
    expect(line!.text.fr).toContain('Contacter Ebrié Logistics (Demo)');
    // the forwarder chase is also an overdue supply-side action
    expect(section(briefing, 'supplier_overdue').lines.some((l) => l.text.en.includes('DEMO-2026-0034'))).toBe(true);
  });

  it('reports documents and approvals from the checklists', () => {
    const { briefing } = demo();
    const missing = section(briefing, 'missing_documents').lines.map((l) => l.text.en);
    expect(missing.some((t) => t.startsWith('DEMO-2026-0043-1') && t.includes('4 draft document(s) not received'))).toBe(true);
    expect(missing.some((t) => t.startsWith('DEMO-2026-0038-1') && t.includes('corrected bill of lading'))).toBe(true);
    expect(missing.some((t) => t.startsWith('DEMO-2026-0044-1') && t.includes('final document(s) awaited'))).toBe(true);
    const approval = section(briefing, 'awaiting_approval').lines.map((l) => l.text.en);
    expect(approval.some((t) => t.startsWith('DEMO-2026-0036-1') && t.includes('Hanse Nut Import GmbH (Demo)'))).toBe(true);
  });

  it('counts recent developments from real activity-log rows only', () => {
    const { briefing, index, settings } = demo();
    const devs = recentDevelopments(index, settings, TODAY);
    expect(devs.every((d) => d.logRows > 0 && d.at.slice(0, 10) >= '2026-11-30')).toBe(true);
    const lines = section(briefing, 'developments').lines.map((l) => l.text.en);
    expect(lines).toContain('3 documents awaiting classification');
    expect(lines.some((t) => t.includes('PC-DEMO-0042'))).toBe(true);
  });

  it('includes tasks closed automatically by an event', () => {
    const { store, settings } = demo();
    const booking = store.getDb().bookings.find((b) => b.booking_status === 'requested')!;
    store.update('bookings', booking.booking_id, { booking_status: 'confirmed', booking_reference: 'DMB-260034', confirmation_date: TODAY }, { actor: 'user', source: 'test' });
    reconcileTasks(store, TODAY, settings);
    const index = buildIndex(store.getDb());
    const devs = recentDevelopments(index, settings, TODAY);
    expect(devs.some((d) => d.kind === 'booking_confirmed' && d.text.en.includes('DMB-260034'))).toBe(true);
    expect(devs.some((d) => d.kind === 'task_auto_closed' && d.text.en.includes('DEMO-2026-0034'))).toBe(true);
    const b = buildBriefing(index, settings, TODAY);
    expect(section(b, 'developments').lines.map((l) => l.text.en)).toContain('1 booking confirmed');
  });

  it('words every open rule task in French', () => {
    const { store, index, settings } = demo();
    for (const t of store.getDb().tasks.filter(isOpen)) {
      const text = taskText(t, index, settings);
      expect(text.fr.length).toBeGreaterThan(5);
      if (t.source === 'rule') expect(text.fr).not.toBe(t.description);
    }
  });

  it('produces plain text with every section', () => {
    const { briefing } = demo();
    const en = briefingText(briefing, 'en');
    const fr = briefingText(briefing, 'fr');
    for (const s of briefing.sections) {
      expect(en).toContain(s.title.en);
      expect(fr).toContain(s.title.fr);
    }
    expect(en).toContain('Active deals: 13');
    expect(fr).toContain('Affaires actives : 13');
  });
});

describe('daily briefing on an empty workspace', () => {
  it('invents nothing: every section is empty and says so', () => {
    const settings = readSettings([], TODAY);
    const index = buildIndex(emptyDb());
    const b = buildBriefing(index, settings, TODAY);
    expect(b.activeDeals).toBe(0);
    expect(b.attentionDeals).toBe(0);
    for (const s of b.sections) expect(s.lines).toEqual([]);
    const text = briefingText(b, 'en');
    expect(text.split(NOTHING_TO_REPORT.en).length - 1).toBe(b.sections.length);
    expect(briefingText(b, 'fr').split(NOTHING_TO_REPORT.fr).length - 1).toBe(b.sections.length);
    expect(recentDevelopments(index, settings, TODAY)).toEqual([]);
  });

  it('counts developments from the previous working day (Monday → Friday)', () => {
    const settings = readSettings([], TODAY);
    expect(previousWorkingDay('2026-12-07', settings)).toBe('2026-12-04');
    expect(previousWorkingDay('2026-12-01', settings)).toBe('2026-11-30');
  });

  it('prints the demo briefing for manual inspection', () => {
    const { briefing } = demo();
    console.log(briefingText(briefing, 'fr'));
    console.log(briefingText(briefing, 'en'));
  });
});
