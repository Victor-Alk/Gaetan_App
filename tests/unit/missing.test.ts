/**
 * "Ce qui manque": what is missing on each contract, with whom, since when (engine/missing.ts), and
 * what he can do on a line (actions/missing.ts). One test per fault found in the review of 2 December
 * 2026, plus Gaetan's own three examples. All records are fictional.
 */
import { describe, expect, it } from 'vitest';
import { createDeal, recordDocumentEvents, saveBooking, saveContract, saveShipment } from '@/lib/actions/deals';
import { dismissLine, messagePrepared, noteChased, resolveLine, resolveOptions, snoozeLine, type ResolveValues } from '@/lib/actions/missing';
import { completeTask } from '@/lib/actions/tasks';
import { addDays } from '@/lib/dates';
import { buildDemoDb } from '@/lib/demo/seed';
import { DEFAULT_COMMODITIES } from '@/lib/domain/catalog';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Db } from '@/lib/domain/schemas';
import { buildDraft } from '@/lib/engine/correspondence';
import { buildIndex } from '@/lib/engine/dbIndex';
import { chasedText, linesFor, missingItems, missingOverview, waitText, type MissingItem, type MissingOverview } from '@/lib/engine/missing';
import { isOpen, isOverdue, reconcileTasks } from '@/lib/engine/reminders';
import { dealSides, shortCompany } from '@/lib/engine/shortNames';
import { settingsOf } from '@/lib/settings';
import { InMemoryTransport, runSync, storeSink } from '@/lib/sheets/sync';
import { TradeStore } from '@/lib/store/store';

const TODAY = '2026-12-02'; // a Wednesday
const t = { source: 'test' };
const V = (date: string, patch: Partial<ResolveValues> = {}): ResolveValues => ({ date, types: [], amount: null, reference: null, forwarder: null, details: null, ...patch });

function demo() {
  const store = new TradeStore(buildDemoDb(TODAY), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  reconcileTasks(store, TODAY, settingsOf(store.getDb(), TODAY)); // as when the app opens
  return store;
}
function own() {
  const store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T08:00:00Z`) });
  for (const c of DEFAULT_COMMODITIES) store.insert('commodities', blankRow('commodities', c) as never, { actor: 'import', source: 'test' });
  const company = (company_name: string, roles: string[]) => store.insert('companies', blankRow('companies', { company_name, roles: roles as never }) as never, { actor: 'user', source: 'test' }).company_id;
  return { store, supplier: company('Fournisseur Fictif SARL', ['supplier']), customer: company('Client Fictif Ltd', ['customer']), forwarder: company('Transit Fictif', ['freight_forwarder']) };
}
const look = (store: TradeStore, today = TODAY): MissingOverview => {
  const settings = settingsOf(store.getDb(), today);
  return missingOverview(buildIndex(store.getDb()), today, settings);
};
const all = (store: TradeStore, today = TODAY): MissingItem[] => missingItems(buildIndex(store.getDb()), today, settingsOf(store.getDb(), today));
const line = (o: MissingOverview, n: number, lot?: string) => o.lines.find((l) => l.deal.deal_reference.endsWith(String(n)) && (!lot || l.shipment?.shipment_reference?.endsWith(lot)));
const what = (o: MissingOverview, n: number) => line(o, n)?.items.map((i) => i.what.fr) ?? [];

describe("Gaetan's three examples, on the demo contracts", () => {
  const o = look(demo());

  it('contract A: the supplier has not sent the B/L', () => {
    const i = line(o, 43)!.items[0];
    expect(i.what).toEqual({ fr: 'BL pas envoyé', en: 'B/L not sent' });
    expect(i.detail!.fr).toBe('manquent aussi : origine, phyto, qualité');
    expect([i.holder, i.who!.fr]).toEqual(['supplier', 'Lagune, Mariam']);
    // counted from the day the vessel left, not from the reminder date
    expect(waitText(i, TODAY, 'fr')).toBe('5 jours');
    expect(i.sinceNote!.fr).toBe('navire parti le 27 nov.');
    expect(i.late).toBe(true);
  });

  it('contract B: waiting for the booking', () => {
    const store = demo();
    for (const r of store.getDb().extractionReviews.filter((x) => x.review_status === 'pending')) store.update('extractionReviews', r.extraction_id, { review_status: 'unrelated' }, { actor: 'user', source: 'test' });
    const i = line(look(store), 34)!.items[0];
    expect(i.what.fr).toBe('On attend le booking');
    expect([i.holder, i.who!.fr, waitText(i, TODAY, 'fr')]).toEqual(['forwarder', 'Ebrié, Jean-Marc', '5 jours']);
  });

  it('contract C: the customer has not approved the shipping documents', () => {
    const i = line(o, 36)!.items[0];
    expect(i.what.fr).toBe("Client n'a pas approuvé les documents");
    expect([i.holder, i.who!.fr, waitText(i, TODAY, 'fr'), i.sinceNote!.fr]).toEqual(['customer', 'Hanse, Anna', '4 jours', 'envoyés le 28 nov.']);
  });

  it('lists one line per contract, most pressing first, and says which contracts wait for nothing', () => {
    expect(o.deals).toHaveLength(13);
    expect(o.lines.map((l) => l.deal.deal_reference.slice(-2))).toEqual(['34', '37', '35', '39', '43', '44', '36', '42', '38', '31', '40']);
    expect(o.dealsWithLines).toBe(11);
    expect(o.quiet.map((d) => d.deal_reference.slice(-2)).sort()).toEqual(['30', '41']);
    expect(o.unfiled).toHaveLength(2);
  });

  it('never shows an empty or over-long answer', () => {
    for (const i of all(demo())) {
      for (const lg of ['fr', 'en'] as const) {
        expect(i.what[lg].length).toBeGreaterThan(5);
        expect(i.what[lg].length).toBeLessThanOrEqual(48);
        expect((i.detail?.[lg] ?? '').length).toBeLessThanOrEqual(75);
        expect(`${i.what[lg]} ${i.detail?.[lg] ?? ''} ${i.who?.[lg] ?? ''}`).not.toMatch(/undefined|null|NaN/);
      }
      expect(i.since || i.deadline).toBeTruthy();
    }
  });

  it('shows one line per lot when a contract has several', () => {
    const l = line(o, 37)!;
    expect(l.lot!.fr).toBe('lot B');
    expect(l.items.map((i) => i.what.fr)[0]).toBe('Chargement pas confirmé');
    expect(l.items[0].detail!.fr).toBe('clôture cargo vendredi 4 déc.');
  });

  it('"Moi" puts what he must do in front, even when the line starts with somebody else', () => {
    const mine = linesFor(o.lines, 'me');
    const l = mine.find((x) => x.deal.deal_reference.endsWith('37'))!;
    expect(l.items[0].what.fr).toMatch(/à payer$/);
    expect(mine.every((x) => x.items[0].holder === 'me')).toBe(true);
    expect(linesFor(o.lines, 'bank').map((x) => x.deal.deal_reference.slice(-2))).toEqual(['31']);
  });
});

describe('a chase never hides what is missing (fault 1)', () => {
  it('the B/L line survives "Fait" on the reminder, and the reminder comes back', () => {
    const store = demo();
    reconcileTasks(store, TODAY, settingsOf(store.getDb(), TODAY));
    const task = store.getDb().tasks.find((x) => x.rule_id === 'drafts_missing' && isOpen(x))!;
    expect(isOverdue(task, TODAY)).toBe(true);
    completeTask(store, task, TODAY);
    reconcileTasks(store, TODAY, settingsOf(store.getDb(), TODAY));
    const open = () => store.getDb().tasks.filter((x) => x.rule_id === 'drafts_missing' && x.shipment_id === task.shipment_id && isOpen(x));
    expect(open()).toHaveLength(1);
    expect(open()[0].due_date).toBe('2026-12-04'); // two working days after the chase
    const i = line(look(store), 43)!.items[0];
    expect(i.what.fr).toBe('BL pas envoyé');
    expect(chasedText(i, TODAY, 'fr')).toBe("relancé aujourd'hui");
    for (const d of [1, 5, 10, 29]) {
      const day = addDays(TODAY, d);
      reconcileTasks(store, day, settingsOf(store.getDb(), day));
      expect(what(look(store, day), 43), `day ${d}`).toContain('BL pas envoyé');
      expect(open(), `day ${d}`).toHaveLength(1);
    }
    expect(isOverdue(open()[0], addDays(TODAY, 29))).toBe(true);
  });

  it.each([['customer_approval', 36], ['corrections', 38], ['finals_missing', 44], ['internal_signature', 35], ['payment_due', 39]] as const)('the same for %s', (rule, n) => {
    const store = demo();
    reconcileTasks(store, TODAY, settingsOf(store.getDb(), TODAY));
    const deal = store.getDb().deals.find((d) => d.deal_reference.endsWith(String(n)))!;
    const open = () => store.getDb().tasks.filter((x) => x.rule_id === rule && x.deal_id === deal.deal_id && isOpen(x));
    const task = open().find((x) => isOverdue(x, TODAY))!;
    const before = what(look(store), n)[0];
    completeTask(store, task, TODAY);
    const later = addDays(TODAY, 20);
    reconcileTasks(store, TODAY, settingsOf(store.getDb(), TODAY));
    expect(open().filter((x) => isOverdue(x, TODAY))).toHaveLength(0);
    reconcileTasks(store, later, settingsOf(store.getDb(), later));
    expect(open().some((x) => isOverdue(x, later))).toBe(true);
    expect(what(look(store, later), n)).toContain(before);
  });

  it('a chased line goes down the list until it is time to chase again', () => {
    const store = demo();
    const i = line(look(store), 39)!.items[0];
    noteChased(store, i, TODAY);
    const o = look(store);
    expect(o.lines).toHaveLength(11);
    expect(o.lines[o.lines.length - 1].deal.deal_reference.slice(-2)).toBe('39');
    expect(o.lines[o.lines.length - 1].items[0].chaseFresh).toBe(true);
    const later = look(store, '2026-12-09');
    expect(line(later, 39)!.items[0].chaseFresh).toBe(false);
    expect(chasedText(line(later, 39)!.items[0], '2026-12-09', 'fr')).toBe('relancé le 2 déc.');
  });

  it('a new wait starts clean: corrected drafts sent again are not "already chased"', () => {
    const store = demo();
    const i = line(look(store), 36)!.items[0];
    noteChased(store, i, TODAY);
    const later = '2026-12-10';
    recordDocumentEvents(store, i.docIds.map((id) => store.get('documents', id)!), 'sent_to_customer', later, null, t);
    const next = line(look(store, later), 36)!.items[0];
    expect([next.since, next.chasedOn, next.late]).toEqual([later, null, false]);
  });
});

describe('what has arrived is not chased (fault 2)', () => {
  it('a received booking confirmation replaces "on attend le booking"', () => {
    const store = demo();
    const o = look(store);
    const i = line(o, 34)!.items[0];
    expect(i.what.fr).toBe('Booking reçu, à vérifier');
    expect(i.action.href).toMatch(/^\/review\/\?id=/);
    expect(waitText(i, TODAY, 'fr')).toBe("reçu aujourd'hui");
    expect(what(o, 34)).not.toContain('On attend le booking');
    expect(o.lines[0].deal.deal_reference).toMatch(/34$/);
  });

  it('a B/L waiting for his check leaves the other missing documents on the line', () => {
    const store = demo();
    const deal = store.getDb().deals.find((d) => d.deal_reference.endsWith('43'))!;
    const seeded = store.getDb().extractionReviews.find((r) => r.review_status === 'pending')!;
    store.insert('extractionReviews', { ...seeded, extraction_id: 'EX-BL', document_id: null, proposed_deal_id: deal.deal_id, document_type: 'bill_of_lading', commercial_event: 'draft_documents_received', proposed_fields: [] } as never, { actor: 'system', source: 'test' });
    expect(what(look(store), 43)).toEqual(['BL reçu, à vérifier', "Certificat d'origine pas envoyé"]);
  });
});

describe('a new contract is never silent (fault 3)', () => {
  it('without any date: the contracts and the shipping date, then the booking', () => {
    const { store, supplier, customer, forwarder } = own();
    const deal = createDeal(store, { deal_type: 'back_to_back', commodity_id: 'CY-RCN', supplier_id: supplier, customer_id: customer, contracted_purchase_quantity: 100, contracted_sales_quantity: 100, booking_required: true, payment_method: 'cad' }, { today: TODAY, prefix: 'TD' });
    let o = look(store);
    expect(o.lines).toHaveLength(1);
    expect(o.lines[0].items.map((i) => i.what.fr)).toEqual(['Contrats à préparer', "Date d'expédition à fixer"]);

    const [contracts, date] = o.lines[0].items;
    resolveLine(store, contracts, 'contracts_signed', V('2026-12-01'), TODAY);
    expect(store.getDb().contracts.map((c) => [c.contract_direction, c.contract_status, c.signed_date])).toEqual([['purchase', 'signed', '2026-12-01'], ['sale', 'signed', '2026-12-01']]);
    resolveLine(store, date, 'shipping_date', V('2026-12-18'), TODAY);
    o = look(store);
    expect(o.lines[0].items.map((i) => i.what.fr)).toEqual(['Booking à demander']);

    // The message prepared, the line moves to the forwarder.
    messagePrepared(store, o.lines[0].items[0], forwarder, true, TODAY);
    const i = look(store).lines[0].items[0];
    expect([i.what.fr, i.holder, i.companyId]).toEqual(['On attend le booking', 'forwarder', forwarder]);
    expect(store.getDb().bookings).toHaveLength(1);
    expect(store.getDb().shipments[0].booking_id).toBe(store.getDb().bookings[0].booking_id);
    resolveLine(store, i, 'booking_received', V(TODAY, { reference: 'BK-1' }), TODAY);
    expect(look(store).lines).toHaveLength(0);
    expect(deal.deal_reference).toBe('TD-2026-0001');
  });

  it('a contract with no lot recorded still asks for its booking in time', () => {
    const { store, supplier, customer } = own();
    const deal = createDeal(store, { deal_type: 'back_to_back', supplier_id: supplier, customer_id: customer, booking_required: true, expected_shipment_date: '2026-12-20' }, { today: TODAY, prefix: 'TD', createFirstShipment: false });
    expect(store.getDb().shipments).toHaveLength(0);
    expect(look(store).lines[0].items.map((i) => i.what.fr)).toEqual(['Contrats à préparer', 'Booking à demander']);
    store.update('deals', deal.deal_id, { expected_shipment_date: '2027-03-20' }, { actor: 'user', source: 'test' });
    expect(look(store).lines[0].items.map((i) => i.what.fr)).toEqual(['Contrats à préparer']);
  });

  it('asks nothing for a deal still being negotiated, a cancelled one or an archived one', () => {
    const { store, supplier, customer } = own();
    const deal = createDeal(store, { deal_type: 'back_to_back', supplier_id: supplier, customer_id: customer, booking_required: true, commercial_status: 'negotiation' }, { today: TODAY, prefix: 'TD' });
    expect(look(store).lines).toHaveLength(0);
    expect(look(store).quiet).toHaveLength(1);
    store.update('deals', deal.deal_id, { commercial_status: 'cancelled' }, { actor: 'user', source: 'test' });
    expect(look(store).deals).toHaveLength(0);
  });
});

/** A contract at sea with its checklist, contracts signed and booking confirmed. */
function atSea(opts: { etd?: string; departed?: string | null; method?: 'cad' | 'bank_transfer' } = {}) {
  const w = own();
  const { store, supplier, customer, forwarder } = w;
  const deal = createDeal(store, { deal_type: 'back_to_back', commodity_id: 'CY-KERNEL', supplier_id: supplier, customer_id: customer, contracted_sales_quantity: 16, booking_required: true, payment_method: opts.method ?? 'cad', currency: 'USD' }, { today: TODAY, prefix: 'TD' });
  for (const dir of ['purchase', 'sale'] as const) saveContract(store, { deal_id: deal.deal_id, contract_direction: dir, contract_status: 'signed', internal_signature_status: 'signed', counterparty_signature_status: 'signed' }, null, t);
  const lot = store.getDb().shipments[0];
  const etd = opts.etd ?? '2026-11-20';
  saveBooking(store, { deal_id: deal.deal_id, shipment_id: lot.shipment_id, freight_forwarder_id: forwarder, booking_status: 'confirmed', confirmation_date: '2026-11-10', estimated_departure: etd }, null, t);
  saveShipment(store, { actual_loading_date: addDays(etd, -2), shipment_status: 'container_loaded', ...(opts.departed === null ? {} : { actual_departure: opts.departed ?? etd, shipment_status: 'departed' }) }, store.get('shipments', lot.shipment_id)!, t);
  return { ...w, deal, lotId: lot.shipment_id };
}
const first = (store: TradeStore, today = TODAY) => look(store, today).lines[0]?.items[0];

describe('the steps nobody followed (faults 4, 5 and 6)', () => {
  it('a departure date that has passed: is the vessel gone? and the B/L is already awaited', () => {
    const { store } = atSea({ departed: null });
    const items = look(store).lines[0].items;
    expect(items.map((i) => i.what.fr)).toEqual(['Navire parti ? À confirmer', 'BL pas envoyé']);
    expect(waitText(items[0], TODAY, 'fr')).toBe('12 jours');
    const opt = resolveOptions(items[0], buildIndex(store.getDb()))[0];
    expect(opt.dateDefault).toBe('2026-11-20');
    resolveLine(store, items[0], opt.id, V('2026-11-21'), TODAY);
    expect(store.getDb().shipments[0]).toMatchObject({ actual_departure: '2026-11-21', shipment_status: 'departed' });
    expect(store.getDb().trackingEvents).toHaveLength(1);
    expect(first(store).sinceNote!.fr).toBe('navire parti le 21 nov.');
  });

  it('follows the documents from the supplier to the bank, then the payment, without a gap', () => {
    const { store, deal, customer } = atSea();
    store.insert('payments', blankRow('payments', { deal_id: deal.deal_id, payment_direction: 'incoming', payment_type: 'full', counterparty_id: customer, amount_due: 100000, currency: 'USD', due_date: null, payment_status: 'expected' }) as never, { actor: 'user', source: 'test' });
    const step = (expected: string, holder: string, option: string, v: Partial<ResolveValues> = {}) => {
      const i = first(store);
      expect([i.what.fr.replace(/\s/g, ' '), i.holder]).toEqual([expected, holder]);
      expect(resolveOptions(i, buildIndex(store.getDb())).map((x) => x.id)).toContain(option);
      resolveLine(store, i, option, V(TODAY, { types: i.docTypes, ...v }), TODAY);
    };
    // Only the B/L came: the others are still missing.
    resolveLine(store, first(store), 'drafts_received', V(TODAY, { types: ['bill_of_lading'] }), TODAY);
    expect(first(store).what.fr).toBe('Facture pas envoyée');
    step('Facture pas envoyée', 'supplier', 'drafts_received');
    step('Documents reçus, à envoyer au client', 'me', 'sent_to_customer');
    step("Client n'a pas approuvé les documents", 'customer', 'corrections', { types: ['bill_of_lading'], details: 'Poids net à corriger' });
    // The B/L goes back to the supplier; the five others still wait for the customer.
    expect(look(store).lines[0].items.map((i) => i.kind)).toEqual(['corrections', 'approval']);
    step('BL corrigé pas renvoyé', 'supplier', 'corrected_received');
    step('BL reçu, à envoyer au client', 'me', 'sent_to_customer');
    step("Client n'a pas approuvé les documents", 'customer', 'approved');
    step('Originaux pas envoyés (6)', 'supplier', 'finals_received');
    step('Originaux à envoyer à la banque', 'me', 'finals_sent');
    step("Banque n'a pas confirmé les originaux", 'bank', 'bank_received');
    step('Paiement de 100 000 USD pas reçu', 'customer', 'paid', { amount: 100000 });
    expect(look(store).lines).toHaveLength(0);
    expect(store.getDb().payments[0].payment_status).toBe('paid');
    // Three versions of the B/L are kept: the first draft, the corrected one, the original.
    expect(store.getDb().documents.filter((d) => d.document_type === 'bill_of_lading').map((d) => [d.document_version, d.document_stage])).toEqual([[1, 'draft'], [2, 'draft'], [3, 'final']]);
  });

  it('sends the originals to the customer when no bank is involved, and does not wait for a bank', () => {
    const { store } = atSea({ method: 'bank_transfer' });
    for (const opt of ['drafts_received', 'sent_to_customer', 'approved', 'finals_received']) resolveLine(store, first(store), opt, V(TODAY, { types: first(store).docTypes }), TODAY);
    expect(first(store).what.fr).toBe('Originaux à envoyer au client');
    resolveLine(store, first(store), 'finals_sent', V(TODAY), TODAY);
    expect(look(store).lines).toHaveLength(0);
  });

  it('does not ask for the payment of a lot whose documents have not reached the bank', () => {
    // Lot A of 0037 is at the bank and paid; the undated payment is for lot B.
    expect(all(demo()).some((i) => i.kind === 'payment_in' && i.dealId === demo().getDb().deals.find((d) => d.deal_reference.endsWith('37'))!.deal_id)).toBe(false);
  });
});

describe('what he can say on a line', () => {
  it('every first answer closes its line, on every demo line', () => {
    const items = all(demo()).filter((i) => i.kind !== 'received' && i.kind !== 'reminder');
    expect(items.length).toBeGreaterThan(10);
    for (const it0 of items) {
      const store = demo();
      const i = all(store).find((x) => x.key === it0.key)!;
      const opt = resolveOptions(i, buildIndex(store.getDb()))[0];
      if (!opt) {
        expect(i.action.type).toBe('done');
        continue;
      }
      resolveLine(store, i, opt.id, V(TODAY, { types: opt.types ?? [], amount: opt.amount ?? null }), TODAY);
      expect(all(store).some((x) => x.key === i.key), i.key).toBe(false);
    }
  });

  it('an approval cannot be saved without ticking that the customer said so', () => {
    const store = demo();
    const i = line(look(store), 36)!.items[0];
    expect(resolveOptions(i, buildIndex(store.getDb()))[0].check!.fr).toMatch(/explicitement/);
  });

  it('puts a line aside until a day, then shows it again', () => {
    const store = demo();
    const i = line(look(store), 31)!.items[0];
    snoozeLine(store, i, '2026-12-07', TODAY);
    const o = look(store);
    expect(line(o, 31)).toBeUndefined();
    expect(o.snoozed.map((x) => x.key)).toEqual([i.key]);
    expect(line(look(store, '2026-12-07'), 31)).toBeDefined();
  });

  it('"plus nécessaire" takes documents off the checklist with the reason', () => {
    const store = demo();
    const i = line(look(store), 43)!.items[0];
    dismissLine(store, i, 'Pas demandé par le client', ['phytosanitary_certificate'], TODAY);
    expect(line(look(store), 43)!.items[0].detail!.fr).toBe('manquent aussi : origine, qualité');
    const waived = store.getDb().requiredDocuments.filter((r) => r.requirement_status === 'waived');
    expect(waived.map((r) => [r.document_type, r.waived_reason])).toEqual([['phytosanitary_certificate', 'Pas demandé par le client']]);
  });

  it('"plus nécessaire" on anything else needs a reason and lasts for that wait only', () => {
    const store = demo();
    const i = line(look(store), 31)!.items[0];
    expect(() => dismissLine(store, i, '  ', [], TODAY)).toThrow();
    dismissLine(store, i, 'La banque a répondu par téléphone', [], TODAY);
    expect(line(look(store), 31)).toBeUndefined();
    expect(line(look(store, addDays(TODAY, 20)), 31)?.items.some((x) => x.key === i.key)).toBeFalsy();
  });

  it('keeps the notes out of the way: a short history line, and no more than 200 of them', () => {
    const store = demo();
    const i = line(look(store), 43)!.items[0];
    noteChased(store, i, TODAY);
    const log = store.getDb().activityLog.filter((l) => l.entity_id === 'line_notes');
    expect(log[log.length - 1].new_value!.length).toBeLessThan(120);
    expect(log[log.length - 1].previous_value).toBeNull();
    for (let n = 0; n < 260; n++) noteChased(store, { ...i, kind: 'approval', key: `approval:${n}` }, TODAY);
    expect(Object.keys(settingsOf(store.getDb(), TODAY).line_notes)).toHaveLength(200);
  });
});

describe('phone and laptop', () => {
  it('chases noted on both before they synchronise are all kept, without a question', async () => {
    const transport = new InMemoryTransport();
    const now = `${TODAY}T10:00:00.000Z`;
    const laptop = demo();
    const phone = new TradeStore(laptop.getDb(), { now: () => new Date(now) });
    const sync = (store: TradeStore, base: Db | null) => runSync({ transport, sink: storeSink(store), base, now, retry: { sleep: async () => {}, random: () => 0.5 } });
    let onLaptop = (await sync(laptop, null)).base;
    let onPhone = (await sync(phone, laptop.getDb())).base;
    noteChased(laptop, line(look(laptop), 43)!.items[0], TODAY);
    noteChased(phone, line(look(phone), 36)!.items[0], TODAY);
    snoozeLine(phone, line(look(phone), 31)!.items[0], '2026-12-09', TODAY);
    onLaptop = (await sync(laptop, onLaptop)).base;
    const second = await sync(phone, onPhone);
    expect(second.conflicts).toEqual([]);
    onPhone = second.base;
    await sync(laptop, onLaptop);
    for (const s of [laptop, phone]) {
      expect(line(look(s), 43)!.items[0].chasedOn).toBe(TODAY);
      expect(line(look(s), 36)!.items[0].chasedOn).toBe(TODAY);
      expect(line(look(s), 31)).toBeUndefined();
    }
    expect(settingsOf(laptop.getDb(), TODAY).line_notes).toEqual(settingsOf(phone.getDb(), TODAY).line_notes);
    // Same text on both sides: the next round writes nothing.
    const row = (s: TradeStore) => s.getDb().settings.find((x) => x.key === 'line_notes')!.value;
    expect(row(laptop)).toBe(row(phone));
  });
});

describe('who is written to', () => {
  it("a signature reminder goes to his manager, never to the supplier", () => {
    const store = demo();
    const index = buildIndex(store.getDb());
    const settings = settingsOf(store.getDb(), TODAY);
    const i = line(look(store), 35)!.items[0];
    const d = buildDraft({ kind: 'internal_signature', index, deal: index.deals.get(i.dealId)!, companyId: i.companyId, focus: { shipmentId: null, entityType: 'contracts', entityId: i.entityId }, settings, today: TODAY });
    expect(d.to).toBe('manager@example.com');
    expect(d.body).toContain('SC-DEMO-0035');
    expect(d.body).not.toMatch(/Mariam|Pieter/);
  });

  it('the message about a lot speaks of that lot and of what is still missing on it', () => {
    const { store, supplier, deal, lotId } = atSea();
    resolveLine(store, first(store), 'drafts_received', V(TODAY, { types: ['bill_of_lading', 'commercial_invoice'] }), TODAY);
    const index = buildIndex(store.getDb());
    const d = buildDraft({ kind: 'request_draft_documents', index, deal: index.deals.get(deal.deal_id)!, companyId: supplier, focus: { shipmentId: lotId, entityType: 'shipments', entityId: lotId }, settings: settingsOf(store.getDb(), TODAY), today: TODAY });
    expect(d.body).toContain("Certificat d'origine");
    expect(d.body).not.toContain('Connaissement');
  });

  it('the drafts to approve are listed in the message to the customer', () => {
    const { store, customer, deal, lotId } = atSea();
    resolveLine(store, first(store), 'drafts_received', V(TODAY, { types: first(store).docTypes }), TODAY);
    const index = buildIndex(store.getDb());
    const i = first(store);
    expect(i.action.message).toBe('send_drafts_to_customer');
    const d = buildDraft({ kind: 'send_drafts_to_customer', index, deal: index.deals.get(deal.deal_id)!, companyId: customer, focus: { shipmentId: lotId, entityType: 'shipments', entityId: lotId }, settings: settingsOf(store.getDb(), TODAY), today: TODAY });
    expect(d.body).toMatch(/Connaissement[\s\S]*Certificat de qualité/);
  });
});

describe('short names', () => {
  it('uses the first telling words of the real name, unique in the address book', () => {
    const store = demo();
    const index = buildIndex(store.getDb());
    const id = (n: string) => store.getDb().companies.find((c) => c.company_name.startsWith(n))!.company_id;
    expect(['Savane', 'Bandama', 'Port Bouët', 'Ebrié', 'Hanse'].map((n) => shortCompany(index, id(n)))).toEqual(['Savane', 'Bandama', 'Port Bouët', 'Ebrié', 'Hanse']);
    store.insert('companies', blankRow('companies', { company_name: 'Société Ivoirienne de Trading SARL', roles: ['supplier'] }) as never, { actor: 'user', source: 'test' });
    store.insert('companies', blankRow('companies', { company_name: 'Savane Export', roles: ['supplier'] }) as never, { actor: 'user', source: 'test' });
    const next = buildIndex(store.getDb());
    expect(shortCompany(next, id('Savane Agro'))).toBe('Savane Agro');
    expect(shortCompany(next, id('Société'))).toBe('Ivoirienne de Trading');
    const purchase = next.db.deals.find((d) => d.deal_type === 'purchase')!;
    expect(dealSides(next, purchase, 'fr')).toBe('Savane Agro (achat)');
  });
});
