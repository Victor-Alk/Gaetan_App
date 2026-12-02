'use client';
/**
 * Column definitions of the Deals overview table.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { commodityShortName } from '@/lib/domain/catalog';
import { ExecutionStage, Priority, label, type Label } from '@/lib/domain/enums';
import type { DbIndex } from '@/lib/engine/dbIndex';
import { cachedOverview } from '@/lib/engine/missing';
import { TRACK_LABELS, TRACK_ORDER, latestEtaOf, type DealView, type TrackState } from '@/lib/engine/workflow';
import { fmtDate, fmtMoney, fmtQty, fmtRelative } from '@/lib/format';
import { routes } from '@/lib/routes';
import type { AppSettings } from '@/lib/settings';
import { portLabel } from '@/lib/tracking/ports';
import { Badge, Dot, TrackPill } from '../../ui/ui';
import { CompanyLink, StageBadge, priorityTone } from '../common';
import { NowCell, readableDates, whatMattersNow } from '../status';

export type CellCtx = {
  index: DbIndex;
  settings: AppSettings;
  today: string;
  lang: 'en' | 'fr';
  t: (en: string, fr: string) => string;
  l: (x: Label | null | undefined) => string;
  detailed: boolean;
};

export type DealColumn = {
  key: string;
  label: Label;
  width: number;
  defaultVisible: boolean;
  fixed?: boolean;
  align?: 'left' | 'right';
  sort?: (v: DealView, ctx: CellCtx) => string | number | null;
  cell: (v: DealView, ctx: CellCtx) => ReactNode;
};

const STATE_RANK: Record<TrackState, number> = { attention: 0, waiting: 1, progress: 2, not_started: 3, done: 4, na: 5 };
const STAGE_ORDER = Object.keys(ExecutionStage.labels);
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 } as const;

export function productOf(v: DealView, index: DbIndex, lang: 'en' | 'fr'): string | null {
  const c = index.commodities.get(v.deal.commodity_id ?? '');
  return commodityShortName(v.deal.commodity_id) ?? (c ? (lang === 'fr' ? c.name_fr : c.name_en) : null) ?? v.deal.product_description;
}

export function quantityOf(v: DealView): number | null {
  return v.deal.contracted_sales_quantity ?? v.deal.contracted_purchase_quantity;
}

export function etaOf(v: DealView): string | null {
  if (v.latestEta) return v.latestEta;
  return v.shipments.map((s) => latestEtaOf(s)).filter(Boolean).sort()[0] ?? null;
}

function Dashed() {
  return <span className="text-faint">—</span>;
}

/** The deal's own name, when it says more than its reference (demo names repeat it). */
export function dealNameOf(v: DealView): string | null {
  const n = v.deal.deal_name?.trim();
  if (!n || n.startsWith(v.deal.deal_reference)) return null;
  return n;
}

/** Sort key: the order of the opening screen, then the contracts that wait for nothing. */
export function urgencyKey(v: DealView, ctx: Pick<CellCtx, 'index' | 'today' | 'settings'>): number {
  const at = cachedOverview(ctx.index, ctx.today, ctx.settings).lines.findIndex((l) => l.deal.deal_id === v.deal.deal_id);
  return at < 0 ? 9999 : at;
}

/** Something is missing on this contract today (it has a line on the opening screen). */
export function hasMissing(v: DealView, ctx: Pick<CellCtx, 'index' | 'today' | 'settings'>): boolean {
  return cachedOverview(ctx.index, ctx.today, ctx.settings).lines.some((l) => l.deal.deal_id === v.deal.deal_id);
}

function worstTrackOf(v: DealView): TrackState {
  return TRACK_ORDER.map((k) => v.tracks[k].state).sort((a, b) => STATE_RANK[a] - STATE_RANK[b])[0];
}

/** Sort key for the rail: least advanced first (most stations still open, worst state). */
export function progressKey(v: DealView): number {
  const open = TRACK_ORDER.filter((k) => v.tracks[k].state !== 'done' && v.tracks[k].state !== 'na').length;
  return STATE_RANK[worstTrackOf(v)] * 10 + (7 - open);
}

function trackColumn(key: (typeof TRACK_ORDER)[number]): DealColumn {
  return {
    key,
    label: TRACK_LABELS[key],
    width: 138,
    defaultVisible: true,
    sort: (v) => STATE_RANK[v.tracks[key].state],
    cell: (v, ctx) => {
      const cell = v.tracks[key];
      const pretty = { ...cell, label: { en: readableDates(cell.label.en, 'en', ctx.today), fr: readableDates(cell.label.fr, 'fr', ctx.today) } };
      if (!ctx.detailed) return <TrackPill cell={pretty} compact />;
      const detail = cell.detail ? readableDates(ctx.l(cell.detail), ctx.lang, ctx.today) : null;
      return (
        <div className="flex min-w-0 flex-col gap-0.5">
          <TrackPill cell={pretty} compact />
          {detail ? (
            <span className="truncate pl-3.5 text-[13px] text-muted" title={detail}>
              {detail}
            </span>
          ) : null}
        </div>
      );
    },
  };
}

export const DEAL_COLUMNS: DealColumn[] = [
  {
    key: 'deal',
    label: { en: 'Deal', fr: 'Contrat' },
    width: 200,
    defaultVisible: true,
    fixed: true,
    sort: (v) => v.deal.deal_reference,
    cell: (v, ctx) => (
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Link href={routes.deal(v.deal.deal_id)} className="truncate text-[14.5px] font-semibold text-ink hover:text-accent hover:underline">
            {v.deal.deal_reference}
          </Link>
          {hasMissing(v, ctx) ? <Dot tone="wait" className="shrink-0" /> : null}
          {hasMissing(v, ctx) ? <span className="sr-only">{ctx.t('Something is missing', 'Il manque quelque chose')}</span> : null}
        </div>
        {dealNameOf(v) ? (
          <div className="truncate text-[13.5px] text-muted" title={dealNameOf(v) ?? undefined}>
            {dealNameOf(v)}
          </div>
        ) : null}
      </div>
    ),
  },
  {
    key: 'supplier',
    label: { en: 'Supplier', fr: 'Fournisseur' },
    width: 170,
    defaultVisible: true,
    sort: (v, ctx) => ctx.index.companies.get(v.deal.supplier_id ?? '')?.company_name ?? null,
    cell: (v) => (
      <div className="truncate text-[13.5px]">
        <CompanyLink id={v.deal.supplier_id} />
      </div>
    ),
  },
  {
    key: 'customer',
    label: { en: 'Customer', fr: 'Client' },
    width: 170,
    defaultVisible: true,
    sort: (v, ctx) => ctx.index.companies.get(v.deal.customer_id ?? '')?.company_name ?? null,
    cell: (v) => (
      <div className="truncate text-[13.5px]">
        <CompanyLink id={v.deal.customer_id} />
      </div>
    ),
  },
  {
    key: 'product',
    label: { en: 'Product', fr: 'Produit' },
    width: 96,
    defaultVisible: true,
    sort: (v, ctx) => productOf(v, ctx.index, ctx.lang),
    cell: (v, ctx) => <span className="truncate text-[13.5px]">{productOf(v, ctx.index, ctx.lang) ?? <Dashed />}</span>,
  },
  {
    key: 'quantity',
    label: { en: 'Quantity', fr: 'Quantité' },
    width: 104,
    defaultVisible: true,
    align: 'right',
    sort: (v) => quantityOf(v),
    cell: (v, ctx) => <span className="font-tabular text-[13.5px]">{fmtQty(quantityOf(v), v.deal.quantity_unit, ctx.lang)}</span>,
  },
  ...TRACK_ORDER.map(trackColumn),
  {
    key: 'next',
    label: { en: "What's missing", fr: 'Ce qui manque' },
    width: 300,
    defaultVisible: true,
    sort: (v, ctx) => urgencyKey(v, ctx),
    cell: (v, ctx) => <NowCell info={whatMattersNow(v, ctx.index, ctx.settings, ctx.today, ctx.lang)} />,
  },
  {
    key: 'stage',
    label: { en: 'Stage', fr: 'Étape' },
    width: 170,
    defaultVisible: false,
    sort: (v) => STAGE_ORDER.indexOf(v.stage),
    cell: (v) => <StageBadge stage={v.stage} override={v.stageIsOverride} reason={v.deal.stage_override_reason} />,
  },
  {
    key: 'priority',
    label: { en: 'Priority', fr: 'Priorité' },
    width: 96,
    defaultVisible: false,
    sort: (v) => PRIORITY_RANK[v.deal.priority],
    cell: (v, ctx) => <Badge tone={priorityTone(v.deal.priority)}>{label(Priority, v.deal.priority, ctx.lang)}</Badge>,
  },
  {
    key: 'incoterms',
    label: { en: 'Incoterms', fr: 'Incoterms' },
    width: 200,
    defaultVisible: false,
    sort: (v) => v.deal.sales_incoterm ?? v.deal.purchase_incoterm,
    cell: (v, ctx) => {
      const d = v.deal;
      const buy = d.purchase_incoterm ? `${d.purchase_incoterm} ${d.purchase_named_place ?? ''}`.trim() : null;
      const sell = d.sales_incoterm ? `${d.sales_incoterm} ${d.sales_named_place ?? ''}`.trim() : null;
      if (!buy && !sell) return <Dashed />;
      return (
        <div className="truncate text-[13.5px]" title={[buy && `${ctx.t('Buy', 'Achat')} ${buy}`, sell && `${ctx.t('Sell', 'Vente')} ${sell}`].filter(Boolean).join(', ')}>
          {buy ? <span>{buy}</span> : null}
          {buy && sell ? <span className="text-faint"> → </span> : null}
          {sell ? <span>{sell}</span> : null}
        </div>
      );
    },
  },
  {
    key: 'ports',
    label: { en: 'Route (loading → discharge)', fr: 'Trajet (chargement → déchargement)' },
    width: 190,
    defaultVisible: false,
    sort: (v) => v.deal.port_of_loading,
    cell: (v) => {
      const d = v.deal;
      if (!d.port_of_loading && !d.port_of_discharge) return <Dashed />;
      return (
        <span className="truncate text-[13px]" title={`${d.port_of_loading ?? '?'} → ${d.port_of_discharge ?? '?'}`}>
          {portLabel(d.port_of_loading) || '?'} → {portLabel(d.port_of_discharge) || '?'}
        </span>
      );
    },
  },
  {
    key: 'eta',
    label: { en: 'ETA', fr: 'ETA' },
    width: 104,
    defaultVisible: false,
    sort: (v) => etaOf(v),
    cell: (v, ctx) => {
      const eta = etaOf(v);
      return eta ? <span className="font-tabular text-[13.5px]">{fmtDate(eta, ctx.lang, { withYear: false })}</span> : <Dashed />;
    },
  },
  {
    key: 'expected_shipment',
    label: { en: 'Expected shipment', fr: 'Expédition prévue' },
    width: 130,
    defaultVisible: false,
    sort: (v) => v.deal.expected_shipment_date,
    cell: (v, ctx) => (v.deal.expected_shipment_date ? <span className="font-tabular text-[13.5px]">{fmtDate(v.deal.expected_shipment_date, ctx.lang)}</span> : <Dashed />),
  },
  {
    key: 'values',
    label: { en: 'Contract values', fr: 'Valeurs des contrats' },
    width: 220,
    defaultVisible: false,
    sort: (v) => v.deal.sales_contract_value ?? v.deal.purchase_contract_value,
    cell: (v, ctx) => {
      // Each value keeps its own currency; nothing is added across currencies.
      const sale = v.contracts.find((c) => c.contract_direction === 'sale' && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled');
      const buy = v.contracts.find((c) => c.contract_direction === 'purchase' && c.contract_status !== 'superseded' && c.contract_status !== 'cancelled');
      const sv = sale?.total_value ?? v.deal.sales_contract_value;
      const pv = buy?.total_value ?? v.deal.purchase_contract_value;
      if (sv === null && pv === null) return <Dashed />;
      return (
        <div className="flex flex-col text-[13px] font-tabular leading-tight">
          {sv !== null ? (
            <span className="truncate">
              <span className="text-muted">{ctx.t('Sale', 'Vente')} </span>
              {fmtMoney(sv, sale?.currency ?? v.deal.currency, ctx.lang)}
            </span>
          ) : null}
          {pv !== null ? (
            <span className="truncate">
              <span className="text-muted">{ctx.t('Purchase', 'Achat')} </span>
              {fmtMoney(pv, buy?.currency ?? v.deal.currency, ctx.lang)}
            </span>
          ) : null}
        </div>
      );
    },
  },
  {
    key: 'last_activity',
    label: { en: 'Last activity', fr: 'Dernière activité' },
    width: 120,
    defaultVisible: false,
    sort: (v) => v.lastActivity,
    cell: (v, ctx) => (v.lastActivity ? <span className="text-[13.5px] text-muted">{fmtRelative(v.lastActivity, ctx.today, ctx.lang)}</span> : <Dashed />),
  },
];

export const DEFAULT_VISIBLE = DEAL_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.key);

/** "RCN, 300 MT": product and quantity in one quiet phrase. */
export function productLine(v: DealView, ctx: Pick<CellCtx, 'index' | 'lang'>): string {
  const q = quantityOf(v);
  return [productOf(v, ctx.index, ctx.lang), q !== null ? fmtQty(q, v.deal.quantity_unit, ctx.lang) : null].filter(Boolean).join(', ');
}

