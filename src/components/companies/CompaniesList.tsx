'use client';
/**
 * Companies by role: customers, suppliers, freight forwarders, other partners.
 * Each line shows open business with the partner; amounts stay per currency.
 */
import { Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput } from '@/components/ui/fields';
import { Badge, Button, PageHeader, Tabs } from '@/components/ui/ui';
import { CompanyRole, label, type CompanyRole as Role } from '@/lib/domain/enums';
import { companySummaries, type CompanySummary } from '@/lib/engine/analytics';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CompanyForm } from './CompanyForm';
import { normaliseName } from './duplicates';

type RoleTab = 'all' | 'customer' | 'supplier' | 'freight_forwarder' | 'other';
const MAIN: Role[] = ['customer', 'supplier', 'freight_forwarder'];

function inTab(roles: Role[], tab: RoleTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'other') return !roles.some((r) => MAIN.includes(r));
  return roles.includes(tab);
}

export function MoneyLines({ m, tone }: { m: Map<string, number>; tone?: 'alert' | 'wait' }) {
  const { lang } = useT();
  if (!m.size) return <span className="text-faint">—</span>;
  return (
    <span className={`flex flex-col items-end font-tabular ${tone === 'alert' ? 'text-alert' : ''}`}>
      {[...m.entries()].map(([c, v]) => (
        <span key={c} className="whitespace-nowrap">
          {fmtMoney(v, c, lang)}
        </span>
      ))}
    </span>
  );
}

export function CompaniesList() {
  const { t, lang } = useT();
  const { index, allViews, today } = useWorkspace();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params?.get('role') ?? 'all';
  const tab: RoleTab = (['all', 'customer', 'supplier', 'freight_forwarder', 'other'] as const).includes(raw as RoleTab) ? (raw as RoleTab) : 'all';
  const [q, setQ] = useState('');
  const [country, setCountry] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const summaries = useMemo(() => companySummaries(index, allViews, today), [index, allViews, today]);
  const all = useMemo(() => [...summaries.values()], [summaries]);
  const countries = useMemo(() => [...new Set(all.map((s) => s.company.country).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b)), [all]);

  const rows = useMemo(() => {
    const needle = normaliseName(q);
    const raw = q.trim().toLowerCase();
    return all
      .filter((s) => (showArchived || !s.company.archived) && inTab(s.company.roles, tab))
      .filter((s) => !country || s.company.country === country)
      .filter((s) => {
        if (!raw) return true;
        const c = s.company;
        const hay = [c.company_name, ...c.alternative_names, c.city ?? '', c.country ?? '', c.products ?? ''];
        return hay.some((h) => normaliseName(h).includes(needle) || h.toLowerCase().includes(raw)) || c.email_domains.some((d) => d.includes(raw));
      })
      .sort((a, b) => b.activeDeals - a.activeDeals || a.company.company_name.localeCompare(b.company.company_name));
  }, [all, q, tab, country, showArchived]);

  const count = (k: RoleTab) => all.filter((s) => !s.company.archived && inTab(s.company.roles, k)).length;
  const titles: Record<RoleTab, string> = {
    all: t('All companies', 'Toutes les sociétés'),
    customer: t('Customers', 'Clients'),
    supplier: t('Suppliers', 'Fournisseurs'),
    freight_forwarder: t('Freight forwarders', 'Transitaires'),
    other: t('Other partners', 'Autres partenaires'),
  };

  const columns: Column<CompanySummary>[] = [
    {
      key: 'name',
      header: t('Company', 'Société'),
      fixed: true,
      sort: (s) => s.company.company_name.toLowerCase(),
      cell: (s) => (
        <span className="flex flex-col">
          <span>{s.company.company_name}</span>
          {s.company.archived ? <span className="text-[11.5px] text-muted">{t('Archived', 'Archivée')}</span> : null}
        </span>
      ),
      width: 220,
    },
    {
      key: 'roles',
      header: t('Roles', 'Rôles'),
      label: t('Roles', 'Rôles'),
      cell: (s) => (
        <span className="flex flex-wrap gap-1">
          {s.company.roles.map((r) => (
            <Badge key={r} tone={r === 'customer' ? 'info' : r === 'supplier' ? 'accent' : 'neutral'}>
              {label(CompanyRole, r, lang)}
            </Badge>
          ))}
        </span>
      ),
    },
    { key: 'country', header: t('Country', 'Pays'), sort: (s) => s.company.country, cell: (s) => [s.company.city, s.company.country].filter(Boolean).join(', ') || <span className="text-faint">—</span> },
    {
      key: 'deals',
      header: t('Active deals', 'Affaires en cours'),
      align: 'right',
      sort: (s) => s.activeDeals,
      cell: (s) => (
        <span title={t(`${s.totalDeals} deal(s) in total`, `${s.totalDeals} affaire(s) au total`)}>
          {s.activeDeals}
          <span className="text-faint"> / {s.totalDeals}</span>
        </span>
      ),
    },
    { key: 'tasks', header: t('Open tasks', 'Tâches ouvertes'), align: 'right', sort: (s) => s.openTasks, cell: (s) => (s.openTasks ? <span className={s.overdueTasks ? 'font-medium text-alert' : ''} title={s.overdueTasks ? t(`${s.overdueTasks} overdue`, `${s.overdueTasks} en retard`) : undefined}>{s.openTasks}</span> : <span className="text-faint">0</span>) },
    { key: 'receivable', header: t('They owe us', 'Ils nous doivent'), label: t('Outstanding receivable', 'Créances en cours'), align: 'right', cell: (s) => <MoneyLines m={s.receivable} /> },
    { key: 'payable', header: t('We owe them', 'Nous leur devons'), label: t('Outstanding payable', 'Dettes en cours'), align: 'right', cell: (s) => <MoneyLines m={s.payable} /> },
    { key: 'domains', header: t('E-mail domains', 'Domaines e-mail'), defaultHidden: true, cell: (s) => <span className="font-mono text-[12px]">{s.company.email_domains.join(', ')}</span> },
    { key: 'products', header: t('Products', 'Produits'), defaultHidden: true, cell: (s) => s.company.products ?? '' },
  ];

  const setTab = (k: RoleTab) => router.replace(`${pathname}${k === 'all' ? '' : `?role=${k}`}`, { scroll: false });

  return (
    <>
      <PageHeader
        title={titles[tab]}
        subtitle={t('Partners, open business and amounts still to be paid, per currency.', 'Partenaires, affaires en cours et montants restant à payer, par devise.')}
        actions={
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            {t('New company', 'Nouvelle société')}
          </Button>
        }
      />
      <Tabs
        className="mb-3"
        value={tab}
        onChange={setTab}
        tabs={(['all', 'customer', 'supplier', 'freight_forwarder', 'other'] as RoleTab[]).map((k) => ({ key: k, label: titles[k], count: count(k) }))}
      />
      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(s) => s.company.company_id}
        rowHref={(s) => routes.company(s.company.company_id)}
        storageKey="companies"
        empty={q || country ? t('No company matches your search.', 'Aucune société ne correspond à votre recherche.') : t('No company yet. Add your first one with “New company”.', 'Aucune société pour l’instant. Ajoutez-en une avec « Nouvelle société ».')}
        toolbar={
          <>
            <SearchInput value={q} onChange={setQ} placeholder={t('Name, other name, city, e-mail domain…', 'Nom, autre nom, ville, domaine e-mail…')} className="w-full sm:w-72" />
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="h-8 rounded-lg border border-line-strong bg-surface px-2 text-[13px]" aria-label={t('Country', 'Pays')}>
              <option value="">{t('All countries', 'Tous les pays')}</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-[12.5px] text-muted">
              <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[var(--color-accent)]" />
              {t('Show archived', 'Afficher les archivées')}
            </label>
          </>
        }
      />
      <CompanyForm open={creating} onClose={() => setCreating(false)} defaultRole={tab === 'all' || tab === 'other' ? null : tab} onSaved={(c) => router.push(routes.company(c.company_id))} />
    </>
  );
}
