'use client';
import { RecapDealDialog } from '@/components/onboarding/RecapDealDialog';
/**
 * All deals. Calm rows by default (reference and counterparties, product, the voyage rail and the
 * one thing that matters now); a detailed table with one column per track and a column picker;
 * deals by stage; a calendar of key dates; archived deals. One search field, a "Filtrer" popover
 * and the saved views keep the toolbar quiet.
 */
import { Archive, Bookmark, CalendarDays, Columns3, FileSpreadsheet, KanbanSquare, ListFilter, MessageSquareText, Plus, RotateCcw, Rows3, Search, Table2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { restoreDeal } from '@/lib/actions/deals';
import { ExecutionStage, Priority, label, type ExecutionStage as Stage } from '@/lib/domain/enums';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TextField } from '../../ui/fields';
import { Modal } from '../../ui/overlay';
import { Button, ButtonLink, EmptyState, PageHeader, Segmented, cx } from '../../ui/ui';
import { DealParties, StageBadge, useQuickAction } from '../common';
import { DealForm } from '../DealForm';
import { DEAL_COLUMNS, DEFAULT_VISIBLE, productLine, type CellCtx } from './columns';
import { DealCards } from './DealCards';
import { DealList, LIST_SORTS } from './DealList';
import { DealsCalendar } from './DealsCalendar';
import { DealsKanban } from './DealsKanban';
import { DealsTable, type SortState } from './DealsTable';
import {
  BUILT_IN_VIEWS,
  EMPTY_FILTERS,
  activeFilterCount,
  awaitingSignatures,
  filtersFromParams,
  inTransit,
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
const SURFACE = 'rounded-[var(--radius-card)] bg-surface shadow-[0_1px_2px_rgba(19,38,42,0.05),0_0_0_1px_rgba(19,38,42,0.06)]';

/** A saved-view chip: quiet text, soft accent when chosen. */
function ViewChip({ active, onClick, children, count, countTone, onRemove, removeLabel }: { active?: boolean; onClick: () => void; children: ReactNode; count?: number; countTone?: 'alert'; onRemove?: () => void; removeLabel?: string }) {
  return (
    <span className={cx('inline-flex h-8 shrink-0 items-center rounded-full text-[13px] transition-colors', active ? 'bg-accent-soft font-medium text-accent' : 'text-ink-2 hover:bg-sunken')}>
      <button type="button" aria-pressed={!!active} onClick={onClick} className="inline-flex h-full items-center gap-1.5 px-3">
        {children}
        {count !== undefined ? <span className={cx('font-tabular text-[12px]', active ? 'text-accent/80' : count && countTone === 'alert' ? 'font-medium text-alert' : 'text-muted')}>{count}</span> : null}
      </button>
      {onRemove ? (
        <button type="button" aria-label={removeLabel} onClick={onRemove} className="-ml-1.5 mr-1 rounded-full p-1 text-muted hover:bg-line hover:text-ink">
          <X size={12} />
        </button>
      ) : null}
    </span>
  );
}

function FilterSelect({ label: lab, value, onChange, options, allLabel }: { label: string; value: string | null; onChange: (v: string | null) => void; options: { value: string; label: string }[]; allLabel: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[12.5px] text-muted">{lab}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className={cx('h-10 w-full min-w-0 rounded-[var(--radius-control)] border bg-surface px-2.5 text-[14px] text-ink sm:h-9 sm:text-[13.5px]', value ? 'border-accent/60 ring-2 ring-accent/15' : 'border-line-strong')}>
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

/** Closes a popover on outside click and Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      document.removeEventListener('keydown', k);
    };
  }, [open, close]);
  return ref;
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
  const [recap, setRecap] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewName, setViewName] = useState<string | null>(null);
  const [colMenu, setColMenu] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  // The rails fill once, when the list first appears.
  const [animate, setAnimate] = useState(true);
  const colRef = useDismiss(colMenu, () => setColMenu(false));
  const filterRef = useDismiss(filterOpen, () => setFilterOpen(false));

  useEffect(() => setSaved(loadSavedViews()), []);
  useEffect(() => {
    const id = window.setTimeout(() => setAnimate(false), 1200);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    setFilters(filtersFromParams(params));
    setPage(0);
    if (params?.get('new') === '1') setNewDeal(true);
  }, [params]);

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
    const fn = (mode === 'detailed' ? null : LIST_SORTS[sort.key]) ?? DEAL_COLUMNS.find((c) => c.key === sort.key)?.sort ?? LIST_SORTS[sort.key];
    if (!fn) return filtered;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = fn(a, ctx);
      const vb = fn(b, ctx);
      if (va === vb) return 0;
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      return (va < vb ? -1 : 1) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, lang, mode]);
  const pages = Math.max(1, Math.ceil(sorted.length / prefs.pageSize));
  const current = Math.min(page, pages - 1);
  const pageRows = sorted.slice(current * prefs.pageSize, (current + 1) * prefs.pageSize);
  const onSort = (key: string) => setSort((s) => (s?.key === key ? (s.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }));

  const attentionCount = views.filter(needsAttention).length;
  const set = (patch: Partial<DealFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setActiveView(null);
    setPage(0);
  };

  const applyView = (v: SavedView, builtIn = false) => {
    setFilters({ ...EMPTY_FILTERS, ...v.filters });
    if (!builtIn) {
      if (v.columns) updatePrefs({ columns: v.columns });
      changeMode(v.mode);
    } else if (mode === 'archived') changeMode('compact');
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
  const commodityOptions = index.db.commodities.filter((c) => !c.archived).map((c) => ({ value: c.commodity_id, label: lang === 'fr' ? c.name_fr : c.name_en }));
  const stageOptions = (Object.keys(ExecutionStage.labels) as Stage[]).map((s) => ({ value: s, label: label(ExecutionStage, s, lang) }));
  const priorityOptions = (Object.keys(Priority.labels) as (keyof typeof Priority.labels)[]).map((p) => ({ value: p, label: label(Priority, p, lang) }));
  const supplierOptions = companiesWith('supplier_id');
  const customerOptions = companiesWith('customer_id');

  // Filters set in the popover (the saved views and the search box show the others).
  const popoverCount = [filters.commodity, filters.stage, filters.supplier, filters.customer, filters.priority].filter(Boolean).length;
  const filterCount = activeFilterCount(filters);
  type Token = { key: keyof DealFilters; text: string };
  const tokens: Token[] = ([
    filters.commodity ? { key: 'commodity' as const, text: commodityOptions.find((o) => o.value === filters.commodity)?.label ?? filters.commodity } : null,
    filters.stage ? { key: 'stage' as const, text: label(ExecutionStage, filters.stage, lang) } : null,
    filters.supplier ? { key: 'supplier' as const, text: supplierOptions.find((o) => o.value === filters.supplier)?.label ?? filters.supplier } : null,
    filters.customer ? { key: 'customer' as const, text: customerOptions.find((o) => o.value === filters.customer)?.label ?? filters.customer } : null,
    filters.priority ? { key: 'priority' as const, text: t(`${label(Priority, filters.priority, 'en')} priority`, `Priorité ${label(Priority, filters.priority, 'fr').toLowerCase()}`) } : null,
  ] as (Token | null)[]).filter((x): x is Token => !!x);

  const builtInActive = activeView ?? (mode === 'archived' ? null : (BUILT_IN_VIEWS.find((v) => sameFilters(v.filters, filters))?.id ?? null));
  const viewCount: Record<string, number> = {
    'builtin:all': views.length,
    'builtin:attention': attentionCount,
    'builtin:transit': views.filter(inTransit).length,
    'builtin:signatures': views.filter(awaitingSignatures).length,
  };
  const tableModes = mode === 'compact' || mode === 'detailed';

  const modeOptions: { key: ViewMode; label: ReactNode; icon: ReactNode }[] = [
    { key: 'compact', label: <span className="hidden xl:inline">{t('List', 'Liste')}</span>, icon: <Table2 size={14} aria-label={t('List', 'Liste')} /> },
    { key: 'detailed', label: <span className="hidden xl:inline">{t('Detailed', 'Détaillé')}</span>, icon: <Rows3 size={14} aria-label={t('Detailed', 'Détaillé')} /> },
    { key: 'kanban', label: <span className="hidden xl:inline">{t('By stage', 'Par étape')}</span>, icon: <KanbanSquare size={14} aria-label={t('By stage', 'Par étape')} /> },
    { key: 'calendar', label: <span className="hidden xl:inline">{t('Calendar', 'Calendrier')}</span>, icon: <CalendarDays size={14} aria-label={t('Calendar', 'Calendrier')} /> },
    { key: 'archived', label: <span className="hidden xl:inline">{t('Archived', 'Archivées')}</span>, icon: <Archive size={14} aria-label={t('Archived', 'Archivées')} /> },
  ];

  const clearAll = () => {
    set({ ...EMPTY_FILTERS });
    setActiveView(null);
  };
  const emptyState = (
    <EmptyState
      title={views.length || mode === 'archived' ? (mode === 'archived' && !filterCount ? t('No archived deal', 'Aucune affaire archivée') : t('No deal matches', 'Aucune affaire ne correspond')) : t('No deal yet', 'Aucune affaire pour le moment')}
      action={
        filterCount ? (
          <Button size="sm" icon={<RotateCcw size={13} />} onClick={clearAll}>
            {t('Clear the filters', 'Effacer les filtres')}
          </Button>
        ) : !views.length && mode !== 'archived' ? (
          <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setNewDeal(true)}>
            {t('Create a deal', 'Créer une affaire')}
          </Button>
        ) : undefined
      }
    >
      {filterCount ? t('Try a wider search or clear the filters.', 'Élargissez la recherche ou effacez les filtres.') : null}
    </EmptyState>
  );

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title={t('Deals', 'Affaires')}
        subtitle={
          attentionCount ? (
            <button type="button" className="text-left hover:text-ink" onClick={() => applyView(BUILT_IN_VIEWS[1], true)}>
              <span className="font-medium text-alert">{t(`${attentionCount} of ${views.length}`, `${attentionCount} sur ${views.length}`)}</span> {t('need your attention.', 'demandent votre attention.')}
            </button>
          ) : views.length ? (
            t('Nothing needs your attention right now.', "Rien ne demande votre attention pour l'instant.")
          ) : null
        }
        actions={
          <>
            <Button icon={<MessageSquareText size={15} />} onClick={() => setRecap(true)}>
              {t('From a message', 'Depuis un message')}
            </Button>
            <ButtonLink href={routes.importSheet()} icon={<FileSpreadsheet size={15} />}>
              {t('Import a spreadsheet', 'Importer un tableur')}
            </ButtonLink>
            <Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewDeal(true)}>
              {t('New deal', 'Nouvelle affaire')}
            </Button>
          </>
        }
      />

      <RecapDealDialog open={recap} onClose={() => setRecap(false)} />

      <div className="-mt-2 flex flex-col gap-3">
        {/* Saved views and display */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="scroll-thin -mx-1 flex min-w-0 flex-1 basis-full items-center gap-0.5 overflow-x-auto px-1 md:basis-0">
            {BUILT_IN_VIEWS.map((v) => (
              <ViewChip key={v.id} active={builtInActive === v.id} onClick={() => applyView(v, true)} count={viewCount[v.id]} countTone={v.id === 'builtin:attention' ? 'alert' : undefined}>
                {l(v.label)}
              </ViewChip>
            ))}
            {saved.map((v) => (
              <ViewChip key={v.id} active={activeView === v.id} onClick={() => applyView(v)} onRemove={() => deleteView(v.id)} removeLabel={t(`Delete the view ${v.name}`, `Supprimer la vue ${v.name}`)}>
                <Bookmark size={12} className="opacity-70" />
                {v.name}
              </ViewChip>
            ))}
            <button type="button" onClick={() => setSaving(true)} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] text-muted hover:bg-sunken hover:text-ink">
              <Plus size={13} /> {t('Save this view', 'Enregistrer la vue')}
            </button>
          </div>
          <Segmented options={modeOptions} value={mode} onChange={changeMode} size="sm" />
        </div>

        {/* Search and filters */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-full sm:max-w-sm sm:flex-none sm:basis-80">
            <span className="sr-only">{t('Search', 'Rechercher')}</span>
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={filters.q}
              onChange={(e) => set({ q: e.target.value })}
              placeholder={t('Reference, company, vessel, B/L…', 'Référence, société, navire, B/L…')}
              className="h-10 w-full rounded-full border border-line-strong bg-surface pl-10 pr-4 text-[14px] text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 sm:h-9 sm:text-[13.5px]"
            />
          </label>
          <div ref={filterRef} className="relative">
            <button
              type="button"
              onClick={() => setFilterOpen((o) => !o)}
              aria-expanded={filterOpen}
              aria-haspopup="dialog"
              className={cx('inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] ring-1 ring-inset transition-colors sm:h-9', popoverCount || filters.attention ? 'bg-accent-soft font-medium text-accent ring-accent/25' : 'bg-surface text-ink-2 ring-line-strong hover:bg-canvas')}
            >
              <ListFilter size={15} />
              {t('Filter', 'Filtrer')}
              {popoverCount ? <span className="font-tabular">{popoverCount}</span> : null}
            </button>
            {filterOpen ? (
              <div role="dialog" aria-label={t('Filter the deals', 'Filtrer les affaires')} className="absolute right-0 z-40 mt-2 w-[min(21rem,calc(100vw-2rem))] rounded-[var(--radius-card)] bg-surface p-4 shadow-[0_12px_32px_rgba(19,38,42,0.14),0_0_0_1px_rgba(19,38,42,0.08)] sm:left-0 sm:right-auto">
                <div className="flex flex-col gap-3">
                  <FilterSelect label={t('Commodity', 'Marchandise')} allLabel={t('All', 'Toutes')} value={filters.commodity} onChange={(v) => set({ commodity: v })} options={commodityOptions} />
                  <FilterSelect label={t('Stage', 'Étape')} allLabel={t('All', 'Toutes')} value={filters.stage} onChange={(v) => set({ stage: v as Stage | null })} options={stageOptions} />
                  <FilterSelect label={t('Supplier', 'Fournisseur')} allLabel={t('All', 'Tous')} value={filters.supplier} onChange={(v) => set({ supplier: v })} options={supplierOptions} />
                  <FilterSelect label={t('Customer', 'Client')} allLabel={t('All', 'Tous')} value={filters.customer} onChange={(v) => set({ customer: v })} options={customerOptions} />
                  <FilterSelect label={t('Priority', 'Priorité')} allLabel={t('All', 'Toutes')} value={filters.priority} onChange={(v) => set({ priority: v as never })} options={priorityOptions} />
                  <label className="flex items-center gap-2 pt-1 text-[13.5px] text-ink">
                    <input type="checkbox" checked={filters.attention} onChange={(e) => set({ attention: e.target.checked })} className="size-4 accent-[var(--color-accent)]" />
                    {t('Only deals that need attention', 'Seulement les affaires à traiter')}
                  </label>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                  <Button size="sm" variant="ghost" disabled={!filterCount} icon={<RotateCcw size={13} />} onClick={clearAll}>
                    {t('Clear all', 'Tout effacer')}
                  </Button>
                  <Button size="sm" onClick={() => setFilterOpen(false)}>
                    {t('Done', 'Terminé')}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
          {tokens.map((tk) => (
            <span key={tk.key} className="inline-flex h-8 max-w-[220px] items-center gap-1 rounded-full bg-sunken pl-3 pr-1 text-[13px] text-ink-2">
              <span className="truncate">{tk.text}</span>
              <button type="button" aria-label={t(`Remove the filter ${tk.text}`, `Retirer le filtre ${tk.text}`)} onClick={() => set({ [tk.key]: null } as Partial<DealFilters>)} className="rounded-full p-1 text-muted hover:bg-line hover:text-ink">
                <X size={12} />
              </button>
            </span>
          ))}
          <div className="ml-auto flex items-center gap-3">
            {tableModes || mode === 'archived' ? <span className="text-[13px] text-muted">{t(`${sorted.length} deal(s)`, `${sorted.length} affaire(s)`)}</span> : null}
            {mode === 'detailed' ? (
              <div ref={colRef} className="relative hidden md:block">
                <button type="button" onClick={() => setColMenu((m) => !m)} aria-expanded={colMenu} className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] text-ink-2 hover:bg-sunken">
                  <Columns3 size={14} /> {t('Columns', 'Colonnes')}
                </button>
                {colMenu ? (
                  <div className="absolute right-0 z-40 mt-2 w-72 rounded-[var(--radius-card)] bg-surface p-3 shadow-[0_12px_32px_rgba(19,38,42,0.14),0_0_0_1px_rgba(19,38,42,0.08)]">
                    <div className="mb-1.5 px-1 text-[12.5px] font-medium text-muted">{t('Columns shown', 'Colonnes affichées')}</div>
                    <div className="scroll-thin max-h-72 overflow-y-auto">
                      {DEAL_COLUMNS.filter((c) => !c.fixed).map((c) => (
                        <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-[13px] text-ink hover:bg-sunken">
                          <input
                            type="checkbox"
                            checked={visibleKeys.includes(c.key)}
                            onChange={() => updatePrefs({ columns: visibleKeys.includes(c.key) ? visibleKeys.filter((k) => k !== c.key) : DEAL_COLUMNS.filter((x) => x.key === c.key || visibleKeys.includes(x.key)).map((x) => x.key) })}
                            className="accent-[var(--color-accent)]"
                          />
                          {l(c.label)}
                          {!c.defaultVisible ? <span className="ml-auto text-[11.5px] text-faint">{t('extra', 'en option')}</span> : null}
                        </label>
                      ))}
                    </div>
                    <div className="mt-3 border-t border-line px-1 pt-3">
                      <div className="mb-1.5 text-[12.5px] font-medium text-muted">{t('Column width', 'Largeur des colonnes')}</div>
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
                      <p className="mt-1.5 text-[12px] text-muted">{t('Or drag the right edge of a column header.', "Ou faites glisser le bord droit d'un en-tête.")}</p>
                      <div className="mt-2 flex flex-wrap gap-1">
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
            ) : null}
          </div>
        </div>
      </div>

      {/* Content */}
      {tableModes ? (
        <div className="flex flex-col gap-3">
          {mode === 'compact' ? (
            <div className="hidden md:block">
              <DealList rows={pageRows} ctx={ctx} sort={sort} onSort={onSort} animate={animate} empty={emptyState} />
            </div>
          ) : (
            <div className="hidden md:block">
              {pageRows.length ? (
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
                  onSort={onSort}
                  ctx={ctx}
                />
              ) : (
                <div className={SURFACE}>{emptyState}</div>
              )}
            </div>
          )}
          <div className="md:hidden">
            <DealCards rows={pageRows} ctx={ctx} animate={animate} empty={emptyState} />
          </div>
          {sorted.length > 10 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted">
              <label className="inline-flex items-center gap-2">
                {t('Rows per page', 'Lignes par page')}
                <select value={prefs.pageSize} onChange={(e) => updatePrefs({ pageSize: Number(e.target.value) })} className="h-8 rounded-[var(--radius-control)] border border-line-strong bg-surface px-1.5 text-[13px] text-ink">
                  {[10, 25, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              {pages > 1 ? (
                <div className="flex items-center gap-2">
                  <span className="font-tabular">{t(`${current * prefs.pageSize + 1}–${Math.min(sorted.length, (current + 1) * prefs.pageSize)} of ${sorted.length}`, `${current * prefs.pageSize + 1}–${Math.min(sorted.length, (current + 1) * prefs.pageSize)} sur ${sorted.length}`)}</span>
                  <Button size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
                    {t('Previous', 'Précédent')}
                  </Button>
                  <Button size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                    {t('Next', 'Suivant')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {mode === 'kanban' ? <DealsKanban rows={sorted} ctx={ctx} animate={animate} /> : null}
      {mode === 'calendar' ? <DealsCalendar rows={sorted} ctx={ctx} /> : null}
      {mode === 'archived' ? (
        <div className={cx(SURFACE, 'overflow-hidden')}>
          {sorted.length === 0 ? (
            emptyState
          ) : (
            <ul>
              {sorted.map((v) => (
                <li key={v.deal.deal_id} className="flex flex-col gap-3 border-b border-line px-5 py-3.5 last:border-0 sm:flex-row sm:items-center sm:gap-8">
                  <div className="min-w-0 flex-1">
                    <Link href={routes.deal(v.deal.deal_id)} className="text-[14px] font-semibold text-ink hover:text-accent hover:underline">
                      {v.deal.deal_reference}
                    </Link>
                    <div className="mt-0.5 truncate text-[13px]">
                      <DealParties supplierId={v.deal.supplier_id} customerId={v.deal.customer_id} />
                    </div>
                  </div>
                  <div className="text-[13px] text-muted sm:w-40">{productLine(v, ctx)}</div>
                  <div className="flex flex-col items-start gap-0.5 sm:w-52">
                    <StageBadge stage={v.stage} override={v.stageIsOverride} reason={v.deal.stage_override_reason} />
                    <span className="text-[12.5px] text-muted">{t(`archived on ${fmtDate(v.deal.updated_at, 'en')}`, `archivée le ${fmtDate(v.deal.updated_at, 'fr')}`)}</span>
                  </div>
                  <Button size="sm" icon={<RotateCcw size={13} />} onClick={() => quick(() => restoreDeal(store, v.deal, { source: 'deals-overview' }), t(`${v.deal.deal_reference} restored`, `${v.deal.deal_reference} restaurée`))}>
                    {t('Restore', 'Restaurer')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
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
            <p className="text-[13px] text-muted">
              {t('Keeps the current filters, columns and display. Saved in this browser only.', "Conserve les filtres, colonnes et l'affichage actuels. Enregistrée dans ce navigateur uniquement.")}
              {sameFilters(filters, EMPTY_FILTERS) ? ` ${t('(No filter is set.)', '(Aucun filtre défini.)')}` : ''}
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
