'use client';
/**
 * All deals: spreadsheet-style overview with filters, saved views and five ways to look at
 * the same deals (compact table, detailed table, kanban by stage, calendar, archived deals).
 */
import { Archive, Bookmark, CalendarDays, Columns3, KanbanSquare, Plus, RotateCcw, Rows3, Table2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { restoreDeal } from '@/lib/actions/deals';
import { ExecutionStage, Priority, label, type ExecutionStage as Stage } from '@/lib/domain/enums';
import { fmtDate, fmtQty } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { SearchInput, TextField } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Badge, Button, PageHeader, Segmented, cx } from '../../ui/ui';
import { CompanyLink, StageBadge, useQuickAction } from '../common';
import { DealForm } from '../DealForm';
import { DEAL_COLUMNS, DEFAULT_VISIBLE, productOf, quantityOf, type CellCtx } from './columns';
import { DealCards } from './DealCards';
import { DealsCalendar } from './DealsCalendar';
import { DealsKanban } from './DealsKanban';
import { DealsTable, type SortState } from './DealsTable';
import {
  BUILT_IN_VIEWS,
  EMPTY_FILTERS,
  activeFilterCount,
  filtersFromParams,
  loadPrefs,
  loadSavedViews,
  matchesFilters,
  needsAttention,
  sameFilters,
  storePrefs,
  storeSavedViews,
  type DealFilters,
  type SavedView,
  type TablePrefs,
  type ViewMode,
  type WidthPreset,
} from './views';

const PRESET_FACTOR: Record<WidthPreset, number> = { narrow: 0.82, normal: 1, wide: 1.3 };

function FilterSelect({ label: lab, value, onChange, options, allLabel }: { label: string; value: string | null; onChange: (v: string | null) => void; options: { value: string; label: string }[]; allLabel: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] font-medium text-muted">{lab}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={cx('h-8 w-full min-w-0 rounded-lg border bg-surface px-2 text-[12.5px] text-ink sm:w-auto sm:max-w-[200px]', value ? 'border-accent/60 ring-1 ring-accent/20' : 'border-line-strong')}>
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Chip({ active, onClick, children, onRemove }: { active?: boolean; onClick?: () => void; children: ReactNode; onRemove?: () => void }) {
  return (
    <span className={cx('inline-flex shrink-0 items-center rounded-full text-[12.5px] ring-1 ring-inset', active ? 'bg-accent text-white ring-accent' : 'bg-surface text-ink-2 ring-line-strong hover:bg-sunken')}>
      <button type="button" onClick={onClick} className="px-3 py-1">
        {children}
      </button>
      {onRemove ? (
        <button type="button" aria-label="Remove" onClick={onRemove} className={cx('-ml-1.5 mr-1 rounded-full p-0.5', active ? 'hover:bg-white/20' : 'hover:bg-line')}>
          <X size={12} />
        </button>
      ) : null}
    </span>
  );
}

export function DealsOverview() {
  const { views, allViews, index, today, store, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const params = useSearchParams();
  const router = useRouter();
  const quick = useQuickAction();

  const [prefs, setPrefs] = useState<TablePrefs>(() => loadPrefs());
  const [filters, setFilters] = useState<DealFilters>(() => filtersFromParams(params));
  const [mode, setMode] = useState<ViewMode>(() => (params?.get('view') as ViewMode) || loadPrefs().mode);
  const [sort, setSort] = useState<SortState>(null);
  const [page, setPage] = useState(0);
  const [saved, setSaved] = useState<SavedView[]>([]);
  const [activeView, setActiveView] = useState<string | null>(null);
  const [newDeal, setNewDeal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewName, setViewName] = useState<string | null>(null);
  const [colMenu, setColMenu] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setSaved(loadSavedViews()), []);
  useEffect(() => {
    setFilters(filtersFromParams(params));
    setPage(0);
    if (params?.get('new') === '1') setNewDeal(true);
  }, [params]);
  useEffect(() => {
    if (!colMenu) return;
    const h = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setColMenu(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [colMenu]);

  const updatePrefs = (patch: Partial<TablePrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      storePrefs(next);
      return next;
    });

  const changeMode = (m: ViewMode) => {
    setMode(m);
    setPage(0);
    if (m !== 'archived') updatePrefs({ mode: m });
  };

  const visibleKeys = prefs.columns ?? DEFAULT_VISIBLE;
  const columns = DEAL_COLUMNS.filter((c) => c.fixed || visibleKeys.includes(c.key));
  const widths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of DEAL_COLUMNS) out[c.key] = prefs.widths[c.key] ?? Math.round(c.width * PRESET_FACTOR[prefs.preset]);
    return out;
  }, [prefs.widths, prefs.preset]);
  const [liveWidths, setLiveWidths] = useState<Record<string, number> | null>(null);
  const liveRef = useRef<Record<string, number> | null>(null);
  liveRef.current = liveWidths;

  const ctx: CellCtx = { index, settings, today, lang, t, l, detailed: mode === 'detailed' };

  const base = mode === 'archived' ? allViews.filter((v) => v.deal.archived) : views;
  const filtered = useMemo(() => base.filter((v) => matchesFilters(v, filters, index)), [base, filters, index]);
  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const col = DEAL_COLUMNS.find((c) => c.key === sort.key);
    if (!col?.sort) return filtered;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = col.sort!(a, ctx);
      const vb = col.sort!(b, ctx);
      if (va === vb) return 0;
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      return (va < vb ? -1 : 1) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, lang]);
  const pages = Math.max(1, Math.ceil(sorted.length / prefs.pageSize));
  const current = Math.min(page, pages - 1);
  const pageRows = sorted.slice(current * prefs.pageSize, (current + 1) * prefs.pageSize);

  const attentionCount = views.filter(needsAttention).length;
  const set = (patch: Partial<DealFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setActiveView(null);
    setPage(0);
  };

  const applyView = (v: SavedView) => {
    setFilters({ ...EMPTY_FILTERS, ...v.filters });
    if (v.columns) updatePrefs({ columns: v.columns });
    changeMode(v.mode);
    setActiveView(v.id);
    setPage(0);
  };

  const saveView = () => {
    const name = viewName?.trim();
    if (!name) return;
    const v: SavedView = { id: `user:${Date.now().toString(36)}`, name, filters, columns: prefs.columns, mode };
    const next = [...saved, v];
    setSaved(next);
    storeSavedViews(next);
    setActiveView(v.id);
    setSaving(false);
    setViewName(null);
  };
  const deleteView = (id: string) => {
    const next = saved.filter((v) => v.id !== id);
    setSaved(next);
    storeSavedViews(next);
    if (activeView === id) setActiveView(null);
  };

  const companiesWith = (key: 'supplier_id' | 'customer_id') => {
    const ids = [...new Set(allViews.map((v) => v.deal[key]).filter(Boolean) as string[])];
    return ids.map((id) => ({ value: id, label: index.companies.get(id)?.company_name ?? id })).sort((a, b) => a.label.localeCompare(b.label));
  };
  const filterCount = activeFilterCount(filters);
  const tableModes = mode === 'compact' || mode === 'detailed';

  const modeOptions: { key: ViewMode; label: ReactNode; icon: ReactNode }[] = [
    { key: 'compact', label: <span className="hidden sm:inline">{t('Compact', 'Compact')}</span>, icon: <Table2 size={14} /> },
    { key: 'detailed', label: <span className="hidden sm:inline">{t('Detailed', 'Détaillé')}</span>, icon: <Rows3 size={14} /> },
    { key: 'kanban', label: <span className="hidden sm:inline">Kanban</span>, icon: <KanbanSquare size={14} /> },
    { key: 'calendar', label: <span className="hidden sm:inline">{t('Calendar', 'Calendrier')}</span>, icon: <CalendarDays size={14} /> },
    { key: 'archived', label: <span className="hidden sm:inline">{t('Archived', 'Archivées')}</span>, icon: <Archive size={14} /> },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeader
        title={t('All deals', 'Toutes les affaires')}
        subtitle={
          <>
            {t(`${views.length} open deals`, `${views.length} affaires ouvertes`)}
            {attentionCount ? (
              <>
                {' · '}
                <button type="button" className="font-medium text-alert hover:underline" onClick={() => applyView(BUILT_IN_VIEWS[1])}>
                  {t(`${attentionCount} need attention`, `${attentionCount} à traiter`)}
                </button>
              </>
            ) : null}
          </>
        }
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewDeal(true)}>
            {t('New deal', 'Nouvelle affaire')}
          </Button>
        }
      />

      {/* Views */}
      <div className="scroll-thin -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1">
        {BUILT_IN_VIEWS.map((v) => (
          <Chip key={v.id} active={activeView === v.id || (!activeView && v.id === 'builtin:all' && filterCount === 0 && mode !== 'archived')} onClick={() => applyView(v)}>
            {l(v.label)}
            {v.id === 'builtin:attention' && attentionCount ? <span className="ml-1 rounded-full bg-alert px-1.5 text-[10.5px] font-semibold text-white">{attentionCount}</span> : null}
          </Chip>
        ))}
        {saved.map((v) => (
          <Chip key={v.id} active={activeView === v.id} onClick={() => applyView(v)} onRemove={() => deleteView(v.id)}>
            <Bookmark size={11} className="mr-1 inline" />
            {v.name}
          </Chip>
        ))}
        <button type="button" onClick={() => setSaving(true)} className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[12.5px] font-medium text-accent hover:bg-accent-soft">
          <Plus size={13} /> {t('Save this view', 'Enregistrer cette vue')}
        </button>
      </div>

      {/* Mode and filters */}
      <div className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="scroll-thin max-w-full overflow-x-auto">
            <Segmented options={modeOptions} value={mode} onChange={changeMode} size="sm" />
          </div>
          <SearchInput value={filters.q} onChange={(q) => set({ q })} placeholder={t('Reference, company, vessel, B/L, container…', 'Référence, société, navire, B/L, conteneur…')} className="min-w-0 flex-1 sm:max-w-xs" />
          <button type="button" onClick={() => setShowFilters((s) => !s)} className={cx('inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12.5px] ring-1 ring-inset sm:hidden', filterCount ? 'bg-accent-soft text-accent ring-accent/30' : 'text-muted ring-line')}>
            {t('Filters', 'Filtres')}
            {filterCount ? ` (${filterCount})` : ''}
          </button>
          <label className="hidden items-center gap-1.5 text-[12.5px] text-ink-2 sm:inline-flex">
            <input type="checkbox" checked={filters.attention} onChange={(e) => set({ attention: e.target.checked })} className="size-4 accent-[var(--color-alert)]" />
            {t('Needs attention', 'À traiter')}
          </label>
        </div>
        <div className={cx('grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end', !showFilters && 'hidden sm:flex')}>
          <FilterSelect label={t('Commodity', 'Marchandise')} allLabel={t('All', 'Toutes')} value={filters.commodity} onChange={(v) => set({ commodity: v })} options={index.db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }))} />
          <FilterSelect label={t('Stage', 'Étape')} allLabel={t('All', 'Toutes')} value={filters.stage} onChange={(v) => set({ stage: v as Stage | null })} options={(Object.keys(ExecutionStage.labels) as Stage[]).map((s) => ({ value: s, label: label(ExecutionStage, s, lang) }))} />
          <FilterSelect label={t('Supplier', 'Fournisseur')} allLabel={t('All', 'Tous')} value={filters.supplier} onChange={(v) => set({ supplier: v })} options={companiesWith('supplier_id')} />
          <FilterSelect label={t('Customer', 'Client')} allLabel={t('All', 'Tous')} value={filters.customer} onChange={(v) => set({ customer: v })} options={companiesWith('customer_id')} />
          <FilterSelect label={t('Priority', 'Priorité')} allLabel={t('All', 'Toutes')} value={filters.priority} onChange={(v) => set({ priority: v as never })} options={(Object.keys(Priority.labels) as (keyof typeof Priority.labels)[]).map((p) => ({ value: p, label: label(Priority, p, lang) }))} />
          <label className="col-span-2 inline-flex items-center gap-1.5 text-[12.5px] text-ink-2 sm:hidden">
            <input type="checkbox" checked={filters.attention} onChange={(e) => set({ attention: e.target.checked })} className="size-4 accent-[var(--color-alert)]" />
            {t('Needs attention only', 'Seulement à traiter')}
          </label>
          {filters.preset ? (
            <Badge tone="accent" className="self-end">
              {filters.preset === 'transit' ? t('In transit', 'En mer') : t('Awaiting signatures', 'Signatures en attente')}
              <button type="button" aria-label={t('Remove', 'Retirer')} onClick={() => set({ preset: null })}>
                <X size={11} />
              </button>
            </Badge>
          ) : null}
          {filterCount ? (
            <Button size="sm" variant="ghost" className="self-end" icon={<RotateCcw size={13} />} onClick={() => set({ ...EMPTY_FILTERS })}>
              {t('Clear filters', 'Effacer les filtres')}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Table options */}
      {tableModes ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted">
          <span>{t(`${sorted.length} deal(s)`, `${sorted.length} affaire(s)`)}</span>
          <div className="flex items-center gap-2">
            <label className="hidden items-center gap-1 sm:inline-flex">
              {t('Rows', 'Lignes')}
              <select value={prefs.pageSize} onChange={(e) => updatePrefs({ pageSize: Number(e.target.value) })} className="h-7 rounded border border-line bg-surface px-1 text-[12.5px] text-ink">
                {[10, 25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div ref={menuRef} className="relative hidden md:block">
              <button type="button" onClick={() => setColMenu((m) => !m)} aria-expanded={colMenu} className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted ring-1 ring-inset ring-line hover:bg-sunken hover:text-ink">
                <Columns3 size={14} /> {t('Columns', 'Colonnes')}
              </button>
              {colMenu ? (
                <div className="absolute right-0 z-40 mt-1 w-64 rounded-lg border border-line bg-surface p-2 shadow-lg">
                  <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('Show columns', 'Colonnes affichées')}</div>
                  <div className="max-h-72 overflow-y-auto">
                    {DEAL_COLUMNS.filter((c) => !c.fixed).map((c) => (
                      <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[12.5px] text-ink hover:bg-sunken">
                        <input
                          type="checkbox"
                          checked={visibleKeys.includes(c.key)}
                          onChange={() => updatePrefs({ columns: visibleKeys.includes(c.key) ? visibleKeys.filter((k) => k !== c.key) : DEAL_COLUMNS.filter((x) => x.key === c.key || visibleKeys.includes(x.key)).map((x) => x.key) })}
                          className="accent-[var(--color-accent)]"
                        />
                        {l(c.label)}
                        {!c.defaultVisible ? <span className="ml-auto text-[10.5px] text-faint">{t('extra', 'option')}</span> : null}
                      </label>
                    ))}
                  </div>
                  <div className="mt-2 border-t border-line px-1 pt-2">
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('Column width', 'Largeur des colonnes')}</div>
                    <Segmented
                      size="sm"
                      value={prefs.preset}
                      onChange={(p) => updatePrefs({ preset: p, widths: {} })}
                      options={[
                        { key: 'narrow', label: t('Narrow', 'Étroite') },
                        { key: 'normal', label: t('Normal', 'Normale') },
                        { key: 'wide', label: t('Wide', 'Large') },
                      ]}
                    />
                    <p className="mt-1 text-[11.5px] text-faint">{t('Or drag the right edge of a column header.', "Ou faites glisser le bord droit d'un en-tête.")}</p>
                    <div className="mt-1.5 flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => updatePrefs({ widths: {} })}>
                        {t('Reset widths', 'Largeurs par défaut')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => updatePrefs({ columns: null })}>
                        {t('Default columns', 'Colonnes par défaut')}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Content */}
      {tableModes ? (
        <>
          <div className="hidden md:block">
            <DealsTable
              rows={pageRows}
              columns={columns}
              widths={liveWidths ?? widths}
              onWidth={(k, w) => setLiveWidths((prev) => ({ ...(prev ?? widths), [k]: w }))}
              onResizeEnd={() => {
                const live = liveRef.current;
                if (live) updatePrefs({ widths: Object.fromEntries(Object.entries(live).filter(([k, w]) => w !== Math.round((DEAL_COLUMNS.find((c) => c.key === k)?.width ?? 0) * PRESET_FACTOR[prefs.preset]))) });
                setLiveWidths(null);
              }}
              sort={sort}
              onSort={(key) => setSort((s) => (s?.key === key ? (s.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }))}
              ctx={ctx}
            />
          </div>
          <div className="md:hidden">
            <DealCards rows={pageRows} ctx={ctx} />
          </div>
          {pages > 1 ? (
            <div className="flex items-center justify-between text-[12.5px] text-muted">
              <span>
                {current * prefs.pageSize + 1}–{Math.min(sorted.length, (current + 1) * prefs.pageSize)} / {sorted.length}
              </span>
              <div className="flex gap-1">
                <Button size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  {t('Previous', 'Précédent')}
                </Button>
                <Button size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                  {t('Next', 'Suivant')}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {mode === 'kanban' ? <DealsKanban rows={sorted} ctx={ctx} /> : null}
      {mode === 'calendar' ? <DealsCalendar rows={sorted} ctx={ctx} /> : null}
      {mode === 'archived' ? (
        <div className="scroll-thin overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line bg-[#f8f9f7] text-left text-[12px] text-muted">
                <th className="px-2.5 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('Counterparties', 'Contreparties')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('Product', 'Produit')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('Final stage', 'Étape finale')}</th>
                <th className="px-2.5 py-1.5 font-medium">{t('Archived on', 'Archivée le')}</th>
                <th className="px-2.5 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted">
                    {t('No archived deal.', 'Aucune affaire archivée.')}
                  </td>
                </tr>
              ) : (
                sorted.map((v) => (
                  <tr key={v.deal.deal_id} className="border-b border-line last:border-0">
                    <td className="px-2.5 py-1.5">
                      <Link href={routes.deal(v.deal.deal_id)} className="font-mono text-[12.5px] font-semibold hover:text-accent hover:underline">
                        {v.deal.deal_reference}
                      </Link>
                      <div className="max-w-[240px] truncate text-[12px] text-muted">{v.deal.deal_name}</div>
                    </td>
                    <td className="px-2.5 py-1.5 text-[12.5px]">
                      <CompanyLink id={v.deal.supplier_id} /> <span className="text-faint">→</span> <CompanyLink id={v.deal.customer_id} />
                    </td>
                    <td className="px-2.5 py-1.5 text-[12.5px]">{[productOf(v, index, lang), quantityOf(v) !== null ? fmtQty(quantityOf(v), v.deal.quantity_unit, lang) : null].filter(Boolean).join(' · ')}</td>
                    <td className="px-2.5 py-1.5">
                      <StageBadge stage={v.stage} override={v.stageIsOverride} reason={v.deal.stage_override_reason} />
                    </td>
                    <td className="px-2.5 py-1.5 text-[12.5px] text-muted">{fmtDate(v.deal.updated_at, lang)}</td>
                    <td className="px-2.5 py-1.5 text-right">
                      <Button size="sm" icon={<RotateCcw size={13} />} onClick={() => quick(() => restoreDeal(store, v.deal, { source: 'deals-overview' }), t(`${v.deal.deal_reference} restored`, `${v.deal.deal_reference} restaurée`))}>
                        {t('Restore', 'Restaurer')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {newDeal ? <DealForm deal={null} onClose={() => setNewDeal(false)} onCreated={(d) => router.push(routes.deal(d.deal_id))} /> : null}
      {saving ? (
        <Modal
          open
          onClose={() => setSaving(false)}
          width="sm"
          title={t('Save this view', 'Enregistrer cette vue')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSaving(false)}>
                {t('Cancel', 'Annuler')}
              </Button>
              <Button variant="primary" disabled={!viewName?.trim()} onClick={saveView}>
                {t('Save', 'Enregistrer')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-2">
            <TextField label={t('Name of the view', 'Nom de la vue')} value={viewName} onChange={setViewName} placeholder={t('e.g. RCN for Vietnam', 'ex. RCN pour le Vietnam')} />
            <p className="text-[12.5px] text-muted">
              {t('Keeps the current filters, columns and display. Saved in this browser only.', "Conserve les filtres, colonnes et l'affichage actuels. Enregistrée dans ce navigateur uniquement.")}
              {sameFilters(filters, EMPTY_FILTERS) ? ` ${t('(No filter is set.)', '(Aucun filtre défini.)')}` : ''}
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
