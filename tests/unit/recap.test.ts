import { describe, expect, it } from 'vitest';
import { buildDemoDb } from '@/lib/demo/seed';
import type { Db } from '@/lib/domain/schemas';
import { parseRecap } from '@/lib/engine/recap';

const TODAY = '2026-12-01';
const db: Db = buildDemoDb(TODAY);
const id = (name: string) => db.companies.find((c) => c.company_name === name)!.company_id;
const parse = (text: string) => parseRecap(text, db, { today: TODAY });

describe('parseRecap — French WhatsApp recap', () => {
  const r = parse("Confirmé : 300 MT RCN Côte d'Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, vendeur Bandama Noix, embarquement décembre, paiement 30% avance solde CAD");

  it('reads quantity, commodity, origin and quality with their evidence', () => {
    expect(r.quantity).toMatchObject({ value: { amount: 300, unit: 'MT' }, certainty: 'explicit' });
    expect(r.quantity!.evidence).toContain('300 MT');
    expect(r.commodity).toMatchObject({ value: { commodityId: 'CY-RCN', description: 'RCN' }, certainty: 'explicit' });
    expect(r.origin).toMatchObject({ value: "Côte d'Ivoire", certainty: 'inferred', note: 'country written right after the commodity' });
    expect(r.quality.kor).toMatchObject({ value: 'KOR 47', certainty: 'explicit' });
    expect(r.quality.text).toBe('KOR 47');
  });

  it('links the seller to the known company and deduces that we buy', () => {
    expect(r.supplier).toMatchObject({ role: 'supplier', name: 'Bandama Noix', company: { company_id: id('Bandama Noix SARL (Demo)') }, certainty: 'explicit', isUs: false });
    expect(r.side).toMatchObject({ value: 'purchase', certainty: 'inferred', note: 'the seller is another company, so we buy' });
    expect(r.dealType).toBeNull(); // purchase only, or the purchase leg of a purchase-and-sale deal: not stated
    expect(r.status).toMatchObject({ value: 'agreement_reached', certainty: 'explicit' });
  });

  it('reads the price, Incoterm, port and payment terms', () => {
    expect(r.prices).toHaveLength(1);
    expect(r.purchasePrice).toMatchObject({ value: { amount: 1190, currency: 'USD', perUnit: 'MT', side: 'purchase' }, certainty: 'inferred' });
    expect(r.purchaseIncoterm).toMatchObject({ value: { incoterm: 'FOB', place: 'Abidjan', port: { code: 'CIABJ' } } });
    expect(r.portOfLoading).toMatchObject({ value: { code: 'CIABJ' }, certainty: 'inferred', note: 'the place named after FOB is where the goods are loaded' });
    expect(r.paymentTerms).toMatchObject({ value: '30% avance solde CAD', certainty: 'explicit' });
    expect(r.paymentMethod?.value).toBe('cad');
    expect(r.advancePct?.value).toBe(30);
  });

  it('keeps a month without a year as a description, with no date', () => {
    expect(r.shipmentPeriod).toMatchObject({ value: { description: 'décembre', start: null, end: null }, note: 'no year written: no dates set' });
    expect(r.expectedShipmentDate).toBeNull();
  });

  it('proposes deal values and review fields, nothing it could not read', () => {
    expect(r.deal).toMatchObject({
      commodity_id: 'CY-RCN',
      supplier_id: id('Bandama Noix SARL (Demo)'),
      contracted_purchase_quantity: 300,
      quantity_unit: 'MT',
      purchase_price_per_unit: 1190,
      currency: 'USD',
      purchase_incoterm: 'FOB',
      purchase_named_place: 'Abidjan',
      country_of_origin: "Côte d'Ivoire",
      port_of_loading: 'CIABJ',
      payment_terms: '30% avance solde CAD',
      payment_method: 'cad',
      commercial_status: 'agreement_reached',
    });
    expect(r.deal).not.toHaveProperty('contracted_sales_quantity');
    expect(r.deal).not.toHaveProperty('expected_shipment_date');
    expect(r.deal.notes).toContain('Shipment period: décembre');
    expect(r.deal.notes).toContain('Advance: 30%');
    for (const f of r.fields) {
      expect(f.target).toBe('deal');
      expect(f.evidence).toBeTruthy();
      expect((r.deal as Record<string, unknown>)[f.field]).toEqual(f.value);
    }
    expect(r.ambiguities).toEqual([]);
  });
});

describe('parseRecap — two prices', () => {
  it('assigns labelled purchase and selling prices and their Incoterms', () => {
    const r = parse('Achat 500 MT RCN Ghana à 1,150 USD/MT FOB Tema auprès de Savane Agro Collect, revente à Coromandel Kernels à 1,320 USD/MT CFR Tuticorin. Embarquement novembre 2026.');
    expect(r.side).toMatchObject({ value: 'both', certainty: 'explicit' });
    expect(r.dealType).toMatchObject({ value: 'back_to_back', certainty: 'inferred' });
    expect(r.commodity?.value.commodityId).toBe('CY-RCN'); // "Kernels" in the buyer's name is not the commodity
    expect(r.purchasePrice?.value).toEqual({ amount: 1150, currency: 'USD', perUnit: 'MT', side: 'purchase' });
    expect(r.sellingPrice?.value).toEqual({ amount: 1320, currency: 'USD', perUnit: 'MT', side: 'sale' });
    expect(r.purchaseIncoterm?.value).toMatchObject({ incoterm: 'FOB', place: 'Tema' });
    expect(r.salesIncoterm?.value).toMatchObject({ incoterm: 'CFR', place: 'Tuticorin' });
    expect(r.supplier?.company?.company_id).toBe(id('Savane Agro Collect (Demo)'));
    expect(r.customer?.company?.company_id).toBe(id('Coromandel Kernels Pvt Ltd (Demo)'));
    expect(r.portOfLoading?.value.code).toBe('GHTEM');
    expect(r.portOfDischarge?.value.code).toBe('INTUT');
    expect(r.destination).toMatchObject({ value: 'India', certainty: 'inferred' });
    expect(r.origin?.value).toBe('Ghana');
    expect(r.shipmentPeriod?.value).toEqual({ description: 'novembre 2026', start: '2026-11-01', end: '2026-11-30' });
    expect(r.deal).toMatchObject({ deal_type: 'back_to_back', contracted_purchase_quantity: 500, contracted_sales_quantity: 500, purchase_price_per_unit: 1150, selling_price_per_unit: 1320 });
    expect(r.ambiguities).toEqual([]);
  });

  it('leaves the price empty when two prices are written without a side', () => {
    const r = parse('Offre RCN 500 MT : 1,180 USD/MT ou 1,200 USD/MT selon KOR, FOB San Pedro');
    expect(r.prices.map((p) => p.value.amount)).toEqual([1180, 1200]);
    expect(r.purchasePrice).toBeNull();
    expect(r.sellingPrice).toBeNull();
    expect(r.deal).not.toHaveProperty('purchase_price_per_unit');
    expect(r.deal).not.toHaveProperty('selling_price_per_unit');
    expect(r.ambiguities.join(' ')).toMatch(/Several prices are written \(1180 USD\/MT, 1200 USD\/MT\)/);
    expect(r.ambiguities.join(' ')).toMatch(/does not say whether we buy or sell/);
  });
});

describe('parseRecap — missing or unclear values', () => {
  it('lists a missing quantity as an ambiguity and leaves it empty', () => {
    const r = parse('Bandama Noix propose 1 180 USD/MT FOB Abidjan pour la noix brute, KOR 48, à confirmer');
    expect(r.quantity).toBeNull();
    expect(r.ambiguities).toContain('No quantity is stated.');
    expect(r.deal).not.toHaveProperty('contracted_purchase_quantity');
    expect(r.status).toMatchObject({ value: 'negotiation', certainty: 'inferred' });
    // The only company named is a known supplier: read as a purchase, with low confidence.
    expect(r.side).toMatchObject({ value: 'purchase', certainty: 'inferred', confidence: 'low' });
    expect(r.supplier).toMatchObject({ company: { company_id: id('Bandama Noix SARL (Demo)') }, certainty: 'inferred' });
    expect(r.purchasePrice?.value.amount).toBe(1180); // "1 180" with a space
    expect(r.commodity?.value.commodityId).toBe('CY-RCN');
  });

  it('returns an unknown company as text and never invents one', () => {
    const before = db.companies.length;
    const r = parse('Vendeur : Société Inconnue du Zanzan, 100 MT RCN, livraison 04/03/2027');
    expect(r.supplier).toMatchObject({ name: 'Société Inconnue du Zanzan', company: null, note: 'not found in TradeDesk: nothing is created automatically' });
    expect(r.deal).not.toHaveProperty('supplier_id');
    expect(r.deal.notes).toContain('Seller named in the recap, not in TradeDesk: Société Inconnue du Zanzan');
    expect(db.companies.length).toBe(before);
    // 04/03/2027 could be 4 March or 3 April.
    expect(r.expectedShipmentDate).toBeNull();
    expect(r.ambiguities.join(' ')).toMatch(/04\/03\/2027.*cannot be determined/);
  });

  it('suggests, but does not link, a company whose name is only similar', () => {
    const r = parse('Vendeur: Savanne Agro Collect, 200 MT RCN à 1 175 USD/MT');
    expect(r.supplier?.company).toBeNull();
    expect(r.supplier?.possibleMatches.map((p) => p.company_name)).toEqual(['Savane Agro Collect (Demo)']);
    expect(r.ambiguities.join(' ')).toMatch(/resembles “Savane Agro Collect \(Demo\)”/);
  });

  it('does not read a month as the shipment period when the recap does not say so', () => {
    const r = parse('RCN 300 MT, prix 1 200 USD/MT, réunion en janvier');
    expect(r.shipmentPeriod).toBeNull();
    expect(r.ambiguities.join(' ')).toMatch(/month is written \(janvier\)/);
  });

  it('keeps an approximate period without dates', () => {
    const r = parse('Achat 100 MT RCN, embarquement fin décembre 2026');
    expect(r.shipmentPeriod).toMatchObject({ value: { description: 'fin décembre 2026', start: null, end: null }, note: 'approximate period: no dates set' });
  });
});

describe('parseRecap — English and structured recaps', () => {
  it('reads an English sale recap', () => {
    const r = parse('Deal done: we sell 200 MT cashew kernels W320 to Hanse Nut Import at USD 6,850 per MT CIF Hamburg, shipment Jan/Feb 2027, payment by LC at sight, moisture max 5%');
    expect(r.side).toMatchObject({ value: 'sale', certainty: 'explicit' });
    expect(r.status?.value).toBe('agreement_reached');
    expect(r.commodity?.value).toEqual({ commodityId: 'CY-KERNEL', description: 'cashew kernels' });
    expect(r.quality.grade?.value).toBe('W320');
    expect(r.quality.moisture?.value).toBe('moisture max 5%');
    expect(r.customer).toMatchObject({ company: { company_id: id('Hanse Nut Import GmbH (Demo)') }, certainty: 'inferred' });
    expect(r.sellingPrice?.value).toEqual({ amount: 6850, currency: 'USD', perUnit: 'MT', side: 'sale' });
    expect(r.salesIncoterm?.value).toMatchObject({ incoterm: 'CIF', place: 'Hamburg' });
    expect(r.portOfDischarge).toMatchObject({ value: { code: 'DEHAM' }, certainty: 'inferred' });
    expect(r.destination?.value).toBe('Germany');
    expect(r.shipmentPeriod?.value).toEqual({ description: 'Jan/Feb 2027', start: '2027-01-01', end: '2027-02-28' });
    expect(r.paymentMethod?.value).toBe('letter_of_credit');
    expect(r.deal).toMatchObject({ customer_id: id('Hanse Nut Import GmbH (Demo)'), contracted_sales_quantity: 200, selling_price_per_unit: 6850, sales_incoterm: 'CIF', product_description: 'cashew kernels, W320' });
  });

  it('reads a line-by-line recap with a full shipment date and a tolerance', () => {
    const r = parse('*RECAP*\nAcheteur : Mekong Cashew\nQté : 500 MT +/- 5%\nPrix : 1 365 USD/MT CFR HCMC\nShipment: 15/12/2026\nPayment: CAD');
    expect(r.customer).toMatchObject({ name: 'Mekong Cashew', company: { company_id: id('Mekong Cashew Processing Co. (Demo)') }, certainty: 'explicit' });
    expect(r.side).toMatchObject({ value: 'sale', note: 'the buyer is another company, so we sell' });
    expect(r.quantity?.value).toEqual({ amount: 500, unit: 'MT' });
    expect(r.tolerancePct?.value).toBe(5);
    expect(r.sellingPrice?.value.amount).toBe(1365);
    expect(r.portOfDischarge?.value.code).toBe('VNSGN');
    expect(r.expectedShipmentDate).toMatchObject({ value: '2026-12-15', certainty: 'explicit' });
    expect(r.commodity).toBeNull(); // "Cashew" here is part of the buyer's name
    expect(r.ambiguities).toContain('No commodity is named (RCN, kernels, CNSL…).');
    expect(r.deal).toMatchObject({ quantity_tolerance_pct: 5, expected_shipment_date: '2026-12-15', payment_method: 'cad' });
  });

  it('recognises our own company and reads the side from it', () => {
    const r = parse('Acheteur : Demo Trading Desk SARL, vendeur : Lagune CNSL, 50 MT CNSL à 900 USD/MT FOB Abidjan');
    const us = r.parties.find((p) => p.isUs)!;
    expect(us).toMatchObject({ role: 'customer', company: null });
    expect(r.customer).toBeNull();
    expect(r.supplier?.company?.company_id).toBe(id('Lagune CNSL Industries (Demo)'));
    expect(r.side?.value).toBe('purchase');
    expect(r.commodity?.value.commodityId).toBe('CY-CNSL');
    expect(r.purchasePrice?.value.amount).toBe(900);
  });

  it('lists several payment methods instead of choosing one', () => {
    const r = parse('Vente 100 MT RCN à Malabar Nut Exports, paiement 30% T/T, solde LC');
    expect(r.paymentMethod).toBeNull();
    expect(r.paymentMethods.sort()).toEqual(['bank_transfer', 'letter_of_credit']);
    expect(r.paymentTerms?.value).toBe('30% T/T, solde LC');
    expect(r.ambiguities.join(' ')).toMatch(/Several payment methods/);
  });
});
