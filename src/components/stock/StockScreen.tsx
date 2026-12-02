'use client';
/**
 * Stock: the lots in each warehouse, the keeper's weights and the quality tests.
 * ?filter=stock|free|allocated|gaps|untested|left|all and ?commodity=<id> (all by default).
 */
import { ClipboardList, Plus, Warehouse } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Lot } from '@/lib/domain/schemas';
import { hasQualityTest, isInStock, lotNetKg, stockSummary, warehouseKey, weightGap } from '@/lib/engine/stock';
import { fmtNumber } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { FilterChips, useQueryParam } from '../lists/ListBits';
import { Button, EmptyState, Figure, PageHeader } from '../ui/ui';
import { TOLERANCE_PCT, commodityName, fmtMt } from './bits';
import { KeeperReportDialog } from './KeeperReport';
import { AllocateDialog, MergeDialog, SplitDialog } from './LotActions';
import { LotDrawer, type LotAction } from './LotDrawer';
import { LotForm } from './LotForm';
import { WarehousePanel } from './WarehousePanel';

const FILTERS = ['stock', 'free', 'allocated', 'gaps', 'untested', 'left', 'all'] as const;
type Filter = (typeof FILTERS)[number];

type Dialog = { kind: 'add' } | { kind: 'edit'; lot: Lot } | { kind: 'split'; lot: Lot } | { kind: 'merge'; lots: Lot[] } | { kind: 'allocate'; lots: Lot[] } | { kind: 'keeper' } | null;

function matches(lot: Lot, f: Filter): boolean {
  if (lot.archived) return false;
  const stock = isInStock(lot);
  switch (f) {
    case 'stock':
      return stock;
    case 'free':
      return stock && lot.status === 'in_warehouse' && !lot.shipment_id;
    case 'allocated':
      return stock && lot.status === 'allocated';
    case 'gaps':
      return stock && !!weightGap(lot, TOLERANCE_PCT)?.flagged;
    case 'untested':
      return stock && !hasQualityTest(lot);
    case 'left':
      return !stock;
    case 'all':
      return true;
  }
}

export function StockScreen() {
  const { db, index, today } = useWorkspace();
  const { t, lang } = useT();
  const commodityIds = useMemo(() => db.commodities.filter((c) => !c.archived).map((c) => c.commodity_id), [db.commodities]);
  const [filter, setFilter] = useQueryParam<Filter>('filter', FILTERS, 'stock');
  const [commodity, setCommodity] = useQueryParam<string>('commodity', ['all', ...commodityIds], 'all');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const lots = useMemo(() => db.lots.filter((l) => !l.archived && (commodity === 'all' || l.commodity_id === commodity)), [db.lots, commodity]);
  const inStock = lots.filter(isInStock);
  const counts = Object.fromEntries(FILTERS.map((f) => [f, lots.filter((l) => matches(l, f)).length])) as Record<Filter, number>;
  const summaries = useMemo(() => stockSummary(db, { today, commodity_id: commodity === 'all' ? undefined : commodity, tolerancePct: TOLERANCE_PCT }), [db, today, commodity]);

  const totals = useMemo(() => {
    const known = inStock.map(lotNetKg).filter((v): v is number => v !== null);
    return {
      netKg: known.length ? known.reduce((s, v) => s + v, 0) : null,
      noWeight: inStock.length - known.length,
      warehouses: new Set(inStock.map((l) => warehouseKey(l.warehouse))).size,
    };
  }, [inStock]);

  // Panels: one per warehouse holding a lot shown by the filter.
  const shown = lots.filter((l) => matches(l, filter)).sort((a, b) => (a.received_date ?? '9999').localeCompare(b.received_date ?? '9999') || a.lot_reference.localeCompare(b.lot_reference));
  const groups = useMemo(() => {
    const m = new Map<string, { name: string | null; place: string | null; lots: Lot[] }>();
    for (const l of shown) {
      const k = warehouseKey(l.warehouse) ?? '';
      const g = m.get(k);
      if (g) g.lots.push(l);
      else m.set(k, { name: l.warehouse?.trim() || null, place: l.place, lots: [l] });
    }
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : 0) - (b === '' ? 1 : 0) || a.localeCompare(b));
  }, [shown]);

  const selectedLots = db.lots.filter((l) => selected.has(l.lot_id) && !l.archived && isInStock(l));
  const selectedKg = selectedLots.map(lotNetKg);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const clear = () => setSelected(new Set());
  const openLot = open ? db.lots.find((l) => l.lot_id === open) : undefined;

  const onAction = (lot: Lot, a: LotAction) => {
    setOpen(null);
    if (a === 'edit') setDialog({ kind: 'edit', lot });
    else if (a === 'split') setDialog({ kind: 'split', lot });
    else setDialog({ kind: 'allocate', lots: [lot] });
  };

  const chipLabel: Record<Filter, string> = {
    stock: t('In stock', 'En stock'),
    free: t('Free to sell', 'Libres'),
    allocated: t('Allocated', 'Affectés'),
    gaps: t('Weight gaps', 'Écarts de poids'),
    untested: t('Not tested', 'Sans test qualité'),
    left: t('Left the stock', 'Sortis du stock'),
    all: t('All', 'Tous'),
  };

  return (
    <div>
      <PageHeader
        title={t('Stock', 'Stock')}
        subtitle={t('Lots in your warehouses, checked against the keeper’s weights and the quality tests.', 'Les lots dans vos entrepôts, rapprochés des poids du magasinier et des tests qualité.')}
        actions={
          <>
            <Button icon={<ClipboardList size={16} />} onClick={() => setDialog({ kind: 'keeper' })}>
              {t("Keeper's report", 'Rapport du magasinier')}
            </Button>
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'add' })}>
              {t('Add a lot', 'Ajouter un lot')}
            </Button>
          </>
        }
      />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Figure
          highlight
          label={t('Net weight in stock', 'Poids net en stock')}
          value={
            totals.netKg === null ? (
              <span className="text-faint">—</span>
            ) : (
              <span className="whitespace-nowrap">
                {fmtMt(totals.netKg, lang, false)}
                <span className="ml-1.5 text-[20px] tracking-normal">{t('MT', 't')}</span>
              </span>
            )
          }
          hint={
            totals.noWeight
              ? t(`${totals.noWeight} lot${totals.noWeight > 1 ? 's' : ''} without a net weight not counted`, `${totals.noWeight} lot${totals.noWeight > 1 ? 's' : ''} sans poids net non compté${totals.noWeight > 1 ? 's' : ''}`)
              : t(`in ${totals.warehouses} warehouse${totals.warehouses > 1 ? 's' : ''}`, `dans ${totals.warehouses} entrepôt${totals.warehouses > 1 ? 's' : ''}`)
          }
        />
        <Figure label={t('Lots in stock', 'Lots en stock')} value={inStock.length} hint={counts.allocated ? t(`${counts.allocated} allocated to a shipment`, `dont ${counts.allocated} affecté${counts.allocated > 1 ? 's' : ''} à une expédition`) : t('none allocated yet', 'aucun affecté')} />
        <Figure
          label={t('Keeper weight gaps', 'Écarts de poids magasinier')}
          value={counts.gaps}
          tone={counts.gaps ? 'alert' : 'neutral'}
          hint={t(`beyond ${fmtNumber(TOLERANCE_PCT, 'en')}% of our weight`, `au-delà de ${fmtNumber(TOLERANCE_PCT, 'fr')} % de notre poids`)}
          href="/stock/?filter=gaps"
        />
        <Figure label={t('Lots without a quality test', 'Lots sans test qualité')} value={counts.untested} tone={counts.untested ? 'wait' : 'neutral'} hint={counts.untested ? t('samples to take', 'échantillons à prélever') : t('every lot tested', 'tous testés')} href="/stock/?filter=untested" />
      </div>

      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <FilterChips<Filter> label={t('Lot status', 'Statut des lots')} value={filter} onChange={(f) => setFilter(f)} options={FILTERS.map((f) => ({ key: f, label: chipLabel[f], count: counts[f], tone: f === 'gaps' ? 'alert' : f === 'untested' ? 'wait' : undefined }))} />
        <label className="flex shrink-0 items-center gap-2 text-[13px] text-muted">
          {t('Commodity', 'Produit')}
          <select
            value={commodity}
            onChange={(e) => setCommodity(e.target.value)}
            className="h-9 rounded-full border border-line-strong bg-surface px-3 pr-8 text-[13.5px] text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
          >
            <option value="all">{t('All commodities', 'Tous les produits')}</option>
            {commodityIds.map((id) => (
              <option key={id} value={id}>
                {commodityName(index, id, lang)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {groups.length === 0 ? (
        <div className="panel rounded-[var(--radius-card)]">
          <EmptyState
            icon={<Warehouse size={28} />}
            title={lots.length ? t('No lot matches this filter', 'Aucun lot ne correspond à ce filtre') : t('No lot recorded yet', 'Aucun lot enregistré')}
            action={
              lots.length ? (
                <Button size="sm" onClick={() => setFilter('stock')}>
                  {t('Show the lots in stock', 'Voir les lots en stock')}
                </Button>
              ) : (
                <Button size="sm" icon={<Plus size={14} />} onClick={() => setDialog({ kind: 'add' })}>
                  {t('Add a lot', 'Ajouter un lot')}
                </Button>
              )
            }
          >
            {lots.length ? null : t('Add the lots received in your warehouses to follow their weights and quality.', 'Ajoutez les lots reçus dans vos entrepôts pour suivre leurs poids et leur qualité.')}
          </EmptyState>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map(([key, g]) => (
            <WarehousePanel
              key={key || 'none'}
              name={g.name}
              place={g.place}
              lots={g.lots}
              summaries={summaries.filter((s) => (warehouseKey(s.warehouse) ?? '') === key)}
              selected={selected}
              onToggle={toggle}
              onOpen={(l) => setOpen(l.lot_id)}
            />
          ))}
          <p className="text-[12.5px] text-muted">
            {t(
              'Quality averages are weighted by net weight and count only lots in stock that have both the figure and a net weight. "In store" counts days since the lot was received.',
              'Les moyennes de qualité sont pondérées par le poids net et ne comptent que les lots en stock qui ont à la fois le chiffre et un poids net. « En magasin » compte les jours depuis la réception du lot.',
            )}
          </p>
        </div>
      )}

      {selectedLots.length ? (
        <div className="sticky bottom-24 z-20 mt-6 lg:bottom-6">
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] bg-raised px-4 py-3 shadow-2xl ring-1 ring-inset ring-accent/30">
            <span className="mr-auto text-[13.5px] text-ink">
              {t(`${selectedLots.length} lot${selectedLots.length > 1 ? 's' : ''} selected`, `${selectedLots.length} lot${selectedLots.length > 1 ? 's' : ''} sélectionné${selectedLots.length > 1 ? 's' : ''}`)}
              <span className="text-muted">{selectedKg.every((v) => v !== null) ? `, ${fmtMt(selectedKg.reduce<number>((s, v) => s + v!, 0), lang)}` : t(', a weight is unknown', ', un poids est inconnu')}</span>
            </span>
            {selectedLots.length === 1 ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'split', lot: selectedLots[0] })}>
                {t('Split', 'Diviser')}
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'merge', lots: selectedLots })} disabled={selectedLots.length < 2} title={selectedLots.length < 2 ? t('Select at least two lots', 'Sélectionnez au moins deux lots') : undefined}>
              {t('Merge', 'Fusionner')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'allocate', lots: selectedLots })}>
              {t('Allocate to a shipment', 'Affecter à une expédition')}
            </Button>
            <Button size="sm" variant="ghost" onClick={clear}>
              {t('Clear', 'Désélectionner')}
            </Button>
          </div>
        </div>
      ) : null}

      {openLot ? <LotDrawer lot={openLot} onClose={() => setOpen(null)} onAction={(a) => onAction(openLot, a)} /> : null}
      {dialog?.kind === 'add' ? <LotForm lot={null} onClose={() => setDialog(null)} defaults={commodity !== 'all' ? { commodity_id: commodity } : undefined} /> : null}
      {dialog?.kind === 'edit' ? <LotForm lot={dialog.lot} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'split' ? <SplitDialog lot={dialog.lot} onClose={() => setDialog(null)} onDone={clear} /> : null}
      {dialog?.kind === 'merge' ? <MergeDialog lots={dialog.lots} onClose={() => setDialog(null)} onDone={clear} /> : null}
      {dialog?.kind === 'allocate' ? <AllocateDialog lots={dialog.lots} onClose={() => setDialog(null)} onDone={clear} /> : null}
      {dialog?.kind === 'keeper' ? <KeeperReportDialog onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
