/**
 * Report tables for CSV / Excel downloads. Each report is a header row plus value rows; labels
 * follow the interface language, dates are ISO (YYYY-MM-DD), amounts stay in their own currency
 * column and are never added across currencies.
 */
import { diffDays } from '../dates';
import {
  CommercialStatus,
  DealType,
  DocumentType,
  ExecutionStage,
  PaymentDirection,
  PaymentMethod,
  PaymentType,
  Priority,
  ShipmentStatus,
  TaskSource,
  TaskType,
  label,
  type Label,
} from '../domain/enums';
import type { Db, Deal } from '../domain/schemas';
import {
  CHECKLIST_STATUS_LABELS,
  companyOutstandingDocuments,
  forwarderAnalytics,
  isActiveDeal,
  supplierAnalytics,
  type Metric,
} from '../engine/analytics';
import { companyName, type DbIndex } from '../engine/dbIndex';
import { describeTask } from '../engine/developments';
import { dealFinance } from '../engine/finance';
import { isOverdue, outstanding } from '../engine/reminders';
import type { DealView } from '../engine/workflow';
import type { AppSettings } from '../settings';
import type { CellValue } from '../sheets/codec';
import type { XlsxSheet } from './xlsx';

export type Lang = 'en' | 'fr';

export type ReportContext = {
  db: Db;
  index: DbIndex;
  /** Every deal including archived ones. */
  allViews: DealView[];
  today: string;
  settings: AppSettings;
  lang: Lang;
};

export type ReportTable = { id: string; title: Label; headers: string[]; rows: CellValue[][] };

const L = (en: string, fr: string): Label => ({ en, fr });
const r2 = (n: number | null | undefined): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);

export function toSheet(report: ReportTable, lang: Lang): XlsxSheet {
  return { name: report.title[lang], headers: report.headers, rows: report.rows };
}

export function reportFilename(report: ReportTable, lang: Lang, today: string): string {
  return `TradeDesk - ${report.title[lang]} - ${today}`;
}

function h(ctx: ReportContext, ...pairs: [string, string][]): string[] {
  return pairs.map(([en, fr]) => (ctx.lang === 'fr' ? fr : en));
}

function commodityName(ctx: ReportContext, id: string | null): string | null {
  if (!id) return null;
  const c = ctx.index.commodities.get(id);
  return c ? (ctx.lang === 'fr' ? c.name_fr : c.name_en) : id;
}

// ---------------------------------------------------------------------------- deals

const DEAL_HEADERS: [string, string][] = [
  ['Reference', 'Référence'],
  ['Deal name', "Nom de l'affaire"],
  ['Type', 'Type'],
  ['Commodity', 'Marchandise'],
  ['Supplier', 'Fournisseur'],
  ['Customer', 'Client'],
  ['Purchase quantity', "Quantité à l'achat"],
  ['Sales quantity', 'Quantité à la vente'],
  ['Unit', 'Unité'],
  ['Currency', 'Devise'],
  ['Purchase price per unit', "Prix d'achat unitaire"],
  ['Selling price per unit', 'Prix de vente unitaire'],
  ['Purchase Incoterm', 'Incoterm achat'],
  ['Sales Incoterm', 'Incoterm vente'],
  ['Port of loading', 'Port de chargement'],
  ['Port of discharge', 'Port de déchargement'],
  ['Created', 'Créée le'],
  ['Agreement date', "Date d'accord"],
  ['Expected shipment', 'Expédition prévue'],
  ['Commercial status', 'Statut commercial'],
  ['Stage', 'Étape'],
  ['Next action', 'Prochaine action'],
  ['Next deadline', 'Prochaine échéance'],
  ['Overdue tasks', 'Tâches en retard'],
  ['Latest ETA', 'Dernière ETA'],
  ['Priority', 'Priorité'],
  ['Responsible', 'Responsable'],
  ['Archived', 'Archivée'],
];

function dealRow(ctx: ReportContext, v: DealView): CellValue[] {
  const d = v.deal;
  const lang = ctx.lang;
  return [
    d.deal_reference,
    d.deal_name,
    label(DealType, d.deal_type, lang),
    commodityName(ctx, d.commodity_id) ?? d.product_description,
    companyName(ctx.index, d.supplier_id) || null,
    companyName(ctx.index, d.customer_id) || null,
    d.contracted_purchase_quantity,
    d.contracted_sales_quantity,
    d.quantity_unit,
    d.currency,
    d.purchase_price_per_unit,
    d.selling_price_per_unit,
    d.purchase_incoterm ? `${d.purchase_incoterm} ${d.purchase_named_place ?? ''}`.trim() : null,
    d.sales_incoterm ? `${d.sales_incoterm} ${d.sales_named_place ?? ''}`.trim() : null,
    d.port_of_loading,
    d.port_of_discharge,
    d.creation_date,
    d.agreement_date,
    d.expected_shipment_date,
    label(CommercialStatus, d.commercial_status, lang),
    label(ExecutionStage, v.stage, lang),
    v.nextTask ? describeTask(v.nextTask, ctx.index, ctx.settings, lang) : null,
    v.nextTask?.due_date ?? null,
    v.overdueTasks,
    v.latestEta,
    label(Priority, d.priority, lang),
    d.responsible_person,
    d.archived,
  ];
}

export function dealsReport(ctx: ReportContext, id: string, title: Label, filter: (v: DealView) => boolean): ReportTable {
  return { id, title, headers: h(ctx, ...DEAL_HEADERS), rows: ctx.allViews.filter(filter).map((v) => dealRow(ctx, v)) };
}

export function activeDealsReport(ctx: ReportContext): ReportTable {
  return dealsReport(ctx, 'active_deals', L('Active deals', 'Affaires en cours'), (v) => isActiveDeal(v.deal, v));
}

/** Deals whose agreement date (or creation date when there is no agreement yet) falls in [from, to]. */
export function dealsByPeriodReport(ctx: ReportContext, from: string | null, to: string | null): ReportTable {
  const date = (d: Deal) => d.agreement_date ?? d.creation_date;
  return dealsReport(ctx, 'deals_by_period', L(`Deals ${from ?? '…'} to ${to ?? '…'}`, `Affaires du ${from ?? '…'} au ${to ?? '…'}`), (v) => {
    const d = date(v.deal);
    if (!d) return false;
    return (!from || d >= from) && (!to || d <= to);
  });
}

export function dealsByCommodityReport(ctx: ReportContext, commodityId: string): ReportTable {
  const name = commodityName(ctx, commodityId) ?? commodityId;
  return dealsReport(ctx, 'deals_by_commodity', L(`Deals - ${name}`, `Affaires - ${name}`), (v) => v.deal.commodity_id === commodityId);
}

export function dealsByCompanyReport(ctx: ReportContext, companyId: string, role: 'supplier' | 'customer'): ReportTable {
  const name = companyName(ctx.index, companyId) || companyId;
  return dealsReport(ctx, `deals_by_${role}`, L(`Deals - ${name}`, `Affaires - ${name}`), (v) => (role === 'supplier' ? v.deal.supplier_id : v.deal.customer_id) === companyId);
}

// ---------------------------------------------------------------------------- documents, tasks, payments, shipments

const WAITING_LABEL: Record<string, Label> = {
  supplier: L('Supplier', 'Fournisseur'),
  customer: L('Customer', 'Client'),
  us: L('Us', 'Nous'),
  bank: L('Bank', 'Banque'),
};

export function outstandingDocumentsReport(ctx: ReportContext): ReportTable {
  const views = ctx.allViews;
  const seen = new Set<string>();
  const rows: CellValue[][] = [];
  for (const v of views) {
    if (!isActiveDeal(v.deal, v)) continue;
    // companyOutstandingDocuments works per company; here every party of the deal is covered once.
    for (const id of [v.deal.supplier_id, v.deal.customer_id]) {
      if (!id) continue;
      for (const o of companyOutstandingDocuments(ctx.index, [v], id)) {
        const key = `${o.dealId}|${o.shipmentRef}|${o.type}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push([o.dealRef, o.shipmentRef, label(DocumentType, o.type, ctx.lang), CHECKLIST_STATUS_LABELS[o.status][ctx.lang], WAITING_LABEL[o.waitingOn][ctx.lang], companyName(ctx.index, v.deal.supplier_id) || null, companyName(ctx.index, v.deal.customer_id) || null]);
      }
    }
  }
  return {
    id: 'outstanding_documents',
    title: L('Outstanding documents', 'Documents en attente'),
    headers: h(ctx, ['Deal', 'Affaire'], ['Shipment', 'Expédition'], ['Document', 'Document'], ['Status', 'Statut'], ['Waiting on', 'En attente de'], ['Supplier', 'Fournisseur'], ['Customer', 'Client']),
    rows,
  };
}

export function overdueTasksReport(ctx: ReportContext): ReportTable {
  const rows = ctx.db.tasks
    .filter((t) => isOverdue(t, ctx.today))
    .sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))
    .map((t): CellValue[] => [
      t.due_date,
      t.due_date ? diffDays(t.due_date, ctx.today) : null,
      describeTask(t, ctx.index, ctx.settings, ctx.lang),
      t.deal_id ? (ctx.index.deals.get(t.deal_id)?.deal_reference ?? null) : null,
      companyName(ctx.index, t.related_company_id) || null,
      label(Priority, t.priority, ctx.lang),
      label(TaskType, t.task_type, ctx.lang),
      label(TaskSource, t.source, ctx.lang),
      t.assigned_person,
    ]);
  return {
    id: 'overdue_tasks',
    title: L('Overdue tasks', 'Tâches en retard'),
    headers: h(ctx, ['Due date', 'Échéance'], ['Days overdue', 'Jours de retard'], ['Task', 'Tâche'], ['Deal', 'Affaire'], ['Company', 'Société'], ['Priority', 'Priorité'], ['Type', 'Type'], ['Source', 'Origine'], ['Assigned to', 'Attribuée à']),
    rows,
  };
}

export function outstandingPaymentsReport(ctx: ReportContext): ReportTable {
  const rows = ctx.db.payments
    .filter((p) => !p.archived && p.payment_status !== 'paid' && p.payment_status !== 'cancelled' && (p.amount_due === null || outstanding(p) > 0))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
    .map((p): CellValue[] => {
      const deal = p.deal_id ? ctx.index.deals.get(p.deal_id) : undefined;
      return [
        deal?.deal_reference ?? null,
        label(PaymentDirection, p.payment_direction, ctx.lang),
        companyName(ctx.index, p.counterparty_id) || null,
        p.payment_type ? label(PaymentType, p.payment_type, ctx.lang) : null,
        p.currency ?? deal?.currency ?? null,
        p.amount_due,
        p.amount_paid,
        p.amount_due === null ? null : r2(outstanding(p)),
        p.due_date,
        p.due_date && p.due_date < ctx.today ? diffDays(p.due_date, ctx.today) : null,
        p.payment_method ? label(PaymentMethod, p.payment_method, ctx.lang) : null,
        p.payment_reference,
        p.notes,
      ];
    });
  return {
    id: 'outstanding_payments',
    title: L('Outstanding payments', 'Paiements en attente'),
    headers: h(ctx, ['Deal', 'Affaire'], ['Direction', 'Sens'], ['Counterparty', 'Contrepartie'], ['Type', 'Type'], ['Currency', 'Devise'], ['Amount due', 'Montant dû'], ['Paid', 'Payé'], ['Outstanding', 'Reste dû'], ['Due date', 'Échéance'], ['Days overdue', 'Jours de retard'], ['Method', 'Moyen'], ['Reference', 'Référence'], ['Notes', 'Notes']),
    rows,
  };
}

export function shipmentScheduleReport(ctx: ReportContext): ReportTable {
  const rows = ctx.db.shipments
    .filter((s) => {
      const deal = s.deal_id ? ctx.index.deals.get(s.deal_id) : undefined;
      return !s.archived && deal?.commercial_status !== 'cancelled';
    })
    .sort((a, b) => (a.estimated_departure ?? a.expected_loading_date ?? '9999').localeCompare(b.estimated_departure ?? b.expected_loading_date ?? '9999'))
    .map((s): CellValue[] => {
      const deal = s.deal_id ? ctx.index.deals.get(s.deal_id) : undefined;
      return [
        s.shipment_reference,
        deal?.deal_reference ?? null,
        companyName(ctx.index, s.supplier_id ?? deal?.supplier_id) || null,
        companyName(ctx.index, s.customer_id ?? deal?.customer_id) || null,
        s.commodity,
        s.expected_quantity,
        s.shipped_quantity,
        s.quantity_unit,
        s.container_count,
        label(ShipmentStatus, s.shipment_status, ctx.lang),
        s.expected_loading_date,
        s.actual_loading_date,
        s.estimated_departure,
        s.actual_departure,
        s.estimated_arrival,
        s.original_eta,
        s.actual_arrival,
        s.vessel_name,
        s.voyage_number,
        s.bill_of_lading_reference,
        s.port_of_loading,
        s.port_of_discharge,
      ];
    });
  return {
    id: 'shipment_schedule',
    title: L('Shipment schedule', 'Planning des expéditions'),
    headers: h(
      ctx,
      ['Shipment', 'Expédition'],
      ['Deal', 'Affaire'],
      ['Supplier', 'Fournisseur'],
      ['Customer', 'Client'],
      ['Commodity', 'Marchandise'],
      ['Expected quantity', 'Quantité prévue'],
      ['Shipped quantity', 'Quantité expédiée'],
      ['Unit', 'Unité'],
      ['Containers', 'Conteneurs'],
      ['Status', 'Statut'],
      ['Expected loading', 'Chargement prévu'],
      ['Actual loading', 'Chargement réel'],
      ['ETD', 'ETD'],
      ['Actual departure', 'Départ réel'],
      ['ETA', 'ETA'],
      ['Original ETA', 'ETA initiale'],
      ['Actual arrival', 'Arrivée réelle'],
      ['Vessel', 'Navire'],
      ['Voyage', 'Voyage'],
      ['B/L', 'B/L'],
      ['Port of loading', 'Port de chargement'],
      ['Port of discharge', 'Port de déchargement'],
    ),
    rows,
  };
}

// ---------------------------------------------------------------------------- profitability

export function profitabilityReport(ctx: ReportContext, includeClosed: boolean): ReportTable {
  const rows = ctx.allViews
    .filter((v) => v.deal.commercial_status !== 'cancelled' && (includeClosed || isActiveDeal(v.deal, v)))
    .map((v): CellValue[] => {
      const f = dealFinance(ctx.index, v.deal);
      return [
        v.deal.deal_reference,
        commodityName(ctx, v.deal.commodity_id),
        label(DealType, v.deal.deal_type, ctx.lang),
        f.currency,
        f.quantity,
        f.unit,
        r2(f.revenueExpected),
        r2(f.purchaseExpected),
        r2(f.costsEstimated),
        r2(f.costsConfirmed),
        r2(f.expectedGrossProfit),
        r2(f.profitPerUnit),
        r2(f.marginPct),
        r2(f.actualGrossProfit),
        f.actualReason ? f.actualReason[ctx.lang] : null,
        f.complete,
        f.warnings.map((w) => w[ctx.lang]).join(' | ') || null,
        f.conversions.map((c) => `${c.from}→${c.to} ${c.rate} (${c.source}${c.date ? `, ${c.date}` : ''})`).join(' | ') || null,
      ];
    });
  return {
    id: 'profitability',
    title: L('Profitability', 'Rentabilité'),
    headers: h(
      ctx,
      ['Deal', 'Affaire'],
      ['Commodity', 'Marchandise'],
      ['Type', 'Type'],
      ['Currency', 'Devise'],
      ['Quantity', 'Quantité'],
      ['Unit', 'Unité'],
      ['Expected revenue', 'Chiffre d’affaires prévu'],
      ['Purchase', 'Achat'],
      ['Costs (estimated)', 'Coûts (estimés)'],
      ['Costs (confirmed)', 'Coûts (confirmés)'],
      ['Expected gross profit', 'Marge brute prévue'],
      ['Gross profit per unit', 'Marge par unité'],
      ['Margin %', 'Marge %'],
      ['Actual gross profit', 'Marge brute réelle'],
      ['Actual gross profit note', 'Note sur la marge réelle'],
      ['Complete', 'Complet'],
      ['Warnings', 'Avertissements'],
      ['Exchange rates used', 'Taux de change utilisés'],
    ),
    rows,
  };
}

// ---------------------------------------------------------------------------- performance

const avg = (m: Metric) => r2(m.value);

export function supplierPerformanceReport(ctx: ReportContext): ReportTable {
  const rows = ctx.db.companies
    .filter((c) => !c.archived && c.roles.includes('supplier'))
    .map((c): CellValue[] => {
      const a = supplierAnalytics(ctx.index, c.company_id, ctx.today, ctx.settings);
      return [c.company_name, a.shipments, avg(a.loadingDelay), a.loadingDelay.n, avg(a.onTime), a.onTime.n, avg(a.draftDocs), a.draftDocs.n, avg(a.corrections), a.corrections.n, a.issues.length];
    });
  return {
    id: 'supplier_performance',
    title: L('Supplier performance', 'Performance fournisseurs'),
    headers: h(
      ctx,
      ['Supplier', 'Fournisseur'],
      ['Shipments', 'Expéditions'],
      ['Average loading delay (days)', 'Retard moyen au chargement (jours)'],
      ['n (loading)', 'n (chargement)'],
      ['Loaded on time (%)', 'Chargées à temps (%)'],
      ['n (on time)', 'n (à temps)'],
      ['Average days to draft documents', 'Délai moyen documents provisoires (jours)'],
      ['n (drafts)', 'n (provisoires)'],
      ['Average days to correct documents', 'Délai moyen de correction (jours)'],
      ['n (corrections)', 'n (corrections)'],
      ['Open issues', 'Points ouverts'],
    ),
    rows,
  };
}

export function forwarderPerformanceReport(ctx: ReportContext): ReportTable {
  const rows = ctx.db.companies
    .filter((c) => !c.archived && c.roles.includes('freight_forwarder'))
    .map((c): CellValue[] => {
      const a = forwarderAnalytics(ctx.index, c.company_id, ctx.settings);
      const freight = a.freight.map((f) => `${f.currency} ${r2(f.avgPerContainer)} / ${f.containerType || '?'} (n=${f.n})`).join(' | ') || null;
      return [c.company_name, a.bookings, avg(a.confirmation), a.confirmation.n, a.amended, a.cancelled, a.replaced, freight, a.ongoing.length, a.delayed.length];
    });
  return {
    id: 'forwarder_performance',
    title: L('Forwarder performance', 'Performance transitaires'),
    headers: h(
      ctx,
      ['Freight forwarder', 'Transitaire'],
      ['Bookings', 'Réservations'],
      ['Average confirmation time (working days)', 'Délai moyen de confirmation (jours ouvrés)'],
      ['n (confirmations)', 'n (confirmations)'],
      ['Amended', 'Modifiées'],
      ['Cancelled', 'Annulées'],
      ['Replaced', 'Remplacées'],
      ['Average freight per container', 'Fret moyen par conteneur'],
      ['Ongoing shipments', 'Expéditions en cours'],
      ['Delayed shipments (cause not recorded)', 'Expéditions retardées (cause non enregistrée)'],
    ),
    rows,
  };
}
