/**
 * Universal search over TradeDesk records only (never the mailbox or Drive as a whole).
 * Every hit names the deal it belongs to and links to it.
 */
import { DocumentType, label } from '../domain/enums';
import { routes } from '../routes';
import type { DbIndex } from './dbIndex';

export type SearchHit = {
  kind: 'deal' | 'contract' | 'booking' | 'bill_of_lading' | 'container' | 'invoice' | 'document' | 'company' | 'contact' | 'commodity' | 'extracted_text';
  title: string;
  subtitle: string;
  href: string;
  dealReference: string | null;
  score: number;
};

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function scoreOf(hay: string | null | undefined, q: string): number {
  if (!hay) return 0;
  const h = norm(hay);
  const compactH = h.replace(/[\s\-/]/g, '');
  const compactQ = q.replace(/[\s\-/]/g, '');
  if (h === q || compactH === compactQ) return 100;
  if (h.startsWith(q) || compactH.startsWith(compactQ)) return 70;
  if (h.includes(q) || (compactQ.length >= 4 && compactH.includes(compactQ))) return 40;
  return 0;
}

export function search(index: DbIndex, query: string, lang: 'en' | 'fr', limit = 30): SearchHit[] {
  const q = norm(query.trim());
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  const dealRef = (id: string | null | undefined) => (id ? (index.deals.get(id)?.deal_reference ?? null) : null);
  const push = (h: Omit<SearchHit, 'score'>, score: number) => {
    if (score > 0) hits.push({ ...h, score });
  };
  const db = index.db;

  for (const d of db.deals) {
    const s = Math.max(scoreOf(d.deal_reference, q) + 10, scoreOf(d.deal_name, q), scoreOf(d.product_description, q) * 0.6, scoreOf(d.notes, q) * 0.4);
    push({ kind: 'deal', title: d.deal_reference, subtitle: [d.deal_name, d.archived ? (lang === 'fr' ? 'archivée' : 'archived') : null].filter(Boolean).join(' · '), href: routes.deal(d.deal_id), dealReference: d.deal_reference }, s);
  }
  for (const c of db.contracts) {
    const s = scoreOf(c.contract_reference, q);
    push({ kind: 'contract', title: c.contract_reference ?? '', subtitle: `${lang === 'fr' ? 'Contrat' : 'Contract'} · ${dealRef(c.deal_id) ?? ''}`, href: routes.deal(c.deal_id ?? '', 'contracts'), dealReference: dealRef(c.deal_id) }, c.deal_id ? s : 0);
  }
  for (const b of db.bookings) {
    push({ kind: 'booking', title: b.booking_reference ?? '', subtitle: `${lang === 'fr' ? 'Réservation' : 'Booking'} · ${b.vessel_name ?? ''} · ${dealRef(b.deal_id) ?? ''}`, href: routes.deal(b.deal_id ?? '', 'booking'), dealReference: dealRef(b.deal_id) }, b.deal_id ? scoreOf(b.booking_reference, q) : 0);
  }
  for (const s of db.shipments) {
    push({ kind: 'bill_of_lading', title: s.bill_of_lading_reference ?? '', subtitle: `B/L · ${s.vessel_name ?? ''} · ${dealRef(s.deal_id) ?? ''}`, href: routes.deal(s.deal_id ?? '', 'shipments'), dealReference: dealRef(s.deal_id) }, s.deal_id ? scoreOf(s.bill_of_lading_reference, q) : 0);
    const vs = scoreOf(s.vessel_name, q);
    if (vs) push({ kind: 'bill_of_lading', title: s.vessel_name ?? '', subtitle: `${lang === 'fr' ? 'Navire' : 'Vessel'} · ${s.shipment_reference ?? ''}`, href: routes.tracking(s.shipment_id), dealReference: dealRef(s.deal_id) }, vs * 0.9);
  }
  for (const c of db.containers) {
    push({ kind: 'container', title: c.container_number, subtitle: `${lang === 'fr' ? 'Conteneur' : 'Container'} · ${dealRef(c.deal_id) ?? ''}`, href: routes.deal(c.deal_id ?? '', 'shipments'), dealReference: dealRef(c.deal_id) }, c.deal_id ? scoreOf(c.container_number, q) : 0);
  }
  for (const d of db.documents) {
    const typeLabel = label(DocumentType, d.document_type, lang);
    const s = Math.max(scoreOf(d.document_reference, q), scoreOf(d.original_filename, q) * 0.8, scoreOf(d.stored_filename, q) * 0.8);
    push({ kind: d.document_type === 'commercial_invoice' ? 'invoice' : 'document', title: d.document_reference ?? d.original_filename ?? d.stored_filename ?? typeLabel, subtitle: `${typeLabel} · ${dealRef(d.deal_id) ?? (lang === 'fr' ? 'non classé' : 'unclassified')}`, href: d.deal_id ? routes.deal(d.deal_id, 'documents') : routes.inbox(), dealReference: dealRef(d.deal_id) }, s);
  }
  for (const p of db.payments) {
    push({ kind: 'invoice', title: p.payment_reference ?? p.bank_reference ?? '', subtitle: `${lang === 'fr' ? 'Paiement' : 'Payment'} · ${dealRef(p.deal_id) ?? ''}`, href: routes.deal(p.deal_id ?? '', 'payments'), dealReference: dealRef(p.deal_id) }, Math.max(scoreOf(p.payment_reference, q), scoreOf(p.bank_reference, q)));
  }
  for (const c of db.companies) {
    const s = Math.max(scoreOf(c.company_name, q), ...c.alternative_names.map((a) => scoreOf(a, q) * 0.9));
    push({ kind: 'company', title: c.company_name, subtitle: [c.city, c.country].filter(Boolean).join(', '), href: routes.company(c.company_id), dealReference: null }, s);
  }
  for (const c of db.contacts) {
    const company = c.company_id ? index.companies.get(c.company_id)?.company_name : '';
    push({ kind: 'contact', title: c.full_name, subtitle: [c.position, company, c.email].filter(Boolean).join(' · '), href: c.company_id ? routes.company(c.company_id) : routes.companies(), dealReference: null }, Math.max(scoreOf(c.full_name, q), scoreOf(c.email, q)));
  }
  for (const c of db.commodities) {
    push({ kind: 'commodity', title: lang === 'fr' ? c.name_fr : c.name_en, subtitle: lang === 'fr' ? 'Marchandise' : 'Commodity', href: routes.deals({ commodity: c.commodity_id }), dealReference: null }, Math.max(scoreOf(c.name_en, q), scoreOf(c.name_fr, q)) * 0.8);
  }
  // Text extracted from documents and approved into review records.
  for (const r of db.extractionReviews) {
    for (const f of r.proposed_fields) {
      const s = scoreOf(typeof f.value === 'string' ? f.value : null, q) * 0.6 || scoreOf(f.evidence, q) * 0.5;
      if (s) {
        push({ kind: 'extracted_text', title: String(f.value ?? f.evidence), subtitle: `${lang === 'fr' ? 'Texte extrait' : 'Extracted text'} · ${label(DocumentType, r.document_type, lang)} · ${dealRef(r.proposed_deal_id) ?? ''}`, href: routes.review(r.extraction_id), dealReference: dealRef(r.proposed_deal_id) }, s);
        break;
      }
    }
  }

  const seen = new Set<string>();
  return hits
    .filter((h) => h.title)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .filter((h) => {
      const k = `${h.kind}|${h.title}|${h.href}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, limit);
}
