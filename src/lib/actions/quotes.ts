/**
 * Writing quotes, and turning an accepted quote into a deal. A quote is kept as written; when it
 * becomes a deal, the price is carried in the deal's unit (a price per kg or lb becomes a price per
 * tonne for a deal counted in tonnes: unit arithmetic only, the currency is never changed).
 */
import { blankRow } from '../domain/fields';
import type { Db, Quote } from '../domain/schemas';
import { createDeal, draftContractsForDeal, type DealInput } from './deals';
import { pricePerTonne, priceUnitOf } from '../engine/quotes';
import type { NewRow, TradeStore, WriteContext } from '../store/store';

const USER: WriteContext = { actor: 'user', source: 'quotes' };

export type QuoteValues = Partial<Omit<Quote, 'quote_id' | 'created_at' | 'updated_at' | 'record_version' | 'archived'>> & Pick<Quote, 'side'>;

export function saveQuote(store: TradeStore, values: QuoteValues, existing: Quote | null, ctx: WriteContext = USER): Quote {
  if (existing) {
    store.update('quotes', existing.quote_id, values, { ...ctx, expectedVersion: existing.record_version });
    return store.getDb().quotes.find((q) => q.quote_id === existing.quote_id)!;
  }
  return store.insert('quotes', blankRow('quotes', { direction: 'received', status: 'open', ...values }) as unknown as NewRow<'quotes'>, ctx);
}

export function setQuoteStatus(store: TradeStore, quote: Quote, status: Quote['status'], ctx: WriteContext = USER): void {
  store.update('quotes', quote.quote_id, { status }, { ...ctx, expectedVersion: quote.record_version });
}

/**
 * The deal a quote describes: a purchase from the supplier (buy) or a sale to the customer (sell).
 * Returns the reasons a value could not be carried over, so the screen can say so.
 */
export function quoteToDealInput(q: Quote): { input: DealInput; notes: string[] } {
  if (q.side === 'freight') throw new Error('A freight rate does not make a deal: use it as a cost on a deal.');
  const notes: string[] = [];
  const buy = q.side === 'buy';
  const qtyUnit = priceUnitOf(q.quantity_unit) ?? (q.quantity_unit || null);
  const priceUnit = priceUnitOf(q.price_unit);
  let price: number | null = q.price;
  if (price !== null && qtyUnit === 'MT' && priceUnit && priceUnit !== 'MT') {
    price = pricePerTonne(q);
    notes.push(`Price converted from per ${priceUnit} to per tonne (${q.price} → ${price}).`);
  } else if (price !== null && qtyUnit && priceUnit && qtyUnit !== priceUnit) {
    notes.push(`The price is per ${priceUnit} and the quantity in ${qtyUnit}: check the deal's price.`);
  }
  const input: DealInput = {
    deal_type: buy ? 'purchase' : 'sale',
    commodity_id: q.commodity_id,
    product_description: [q.product_description, q.quality].filter(Boolean).join(', ') || null,
    currency: q.currency,
    quantity_unit: qtyUnit ?? (priceUnit === 'MT' ? 'MT' : null),
    country_of_origin: q.origin,
    commercial_status: 'agreement_reached',
    payment_terms: q.payment_terms,
    ...(buy
      ? { supplier_id: q.company_id, contracted_purchase_quantity: q.quantity, purchase_price_per_unit: price, purchase_incoterm: q.incoterm, purchase_named_place: q.place }
      : { customer_id: q.company_id, contracted_sales_quantity: q.quantity, selling_price_per_unit: price, sales_incoterm: q.incoterm, sales_named_place: q.place ?? q.destination }),
  };
  if (q.quantity === null) notes.push('No quantity on the quote: add it on the deal.');
  return { input, notes };
}

/** Accepts the quote and creates its deal in one transaction; the quote keeps the deal's id. */
export function acceptQuoteAsDeal(store: TradeStore, quote: Quote, opts: { today: string; prefix: string }) {
  const { input, notes } = quoteToDealInput(quote);
  return store.transaction((s) => {
    const deal = createDeal(s, input, { today: opts.today, prefix: opts.prefix, source: 'quote' });
    draftContractsForDeal(s, deal, { source: 'quote', today: opts.today, origin: `the quote of ${quote.quote_date ?? opts.today}` });
    s.update('quotes', quote.quote_id, { status: 'accepted', deal_id: deal.deal_id }, { ...USER, expectedVersion: quote.record_version });
    return { deal, notes };
  });
}

/** Freight rate → an estimated freight cost on a deal (rate × number of containers). */
export function freightCostFromRate(store: TradeStore, rate: Quote, dealId: string, containers: number, ctx: WriteContext = USER) {
  if (rate.side !== 'freight' || rate.price === null) throw new Error('Choose a freight rate with a price.');
  return store.insert(
    'costs',
    blankRow('costs', {
      deal_id: dealId,
      category: 'freight',
      description: `Ocean freight ${rate.place ?? ''} → ${rate.destination ?? ''}: ${containers} × ${rate.price} ${rate.currency ?? ''}/${rate.price_unit ?? 'container'}`.replace(/\s+/g, ' ').trim(),
      amount: Math.round(rate.price * containers * 100) / 100,
      currency: rate.currency,
      figure_status: 'estimated',
      counterparty_id: rate.company_id,
      notes: `From the freight rate of ${rate.quote_date ?? 'unknown date'}`,
    }) as unknown as NewRow<'costs'>,
    ctx,
  );
}

/** Quotes linked to a deal or a company (for their pages). */
export function quotesOf(db: Db, f: { dealId?: string; companyId?: string }): Quote[] {
  return db.quotes.filter((q) => !q.archived && (!f.dealId || q.deal_id === f.dealId) && (!f.companyId || q.company_id === f.companyId)).sort((a, b) => (b.quote_date ?? '').localeCompare(a.quote_date ?? ''));
}
