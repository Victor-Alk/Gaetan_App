'use client';
/**
 * Partners by role (the role comes from the section tabs of the shell, ?role=…).
 * One calm row per company: who and where, open business, and what is still to be paid,
 * each amount in its own currency.
 */
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { SearchInput } from '@/components/ui/fields';
import { Badge, Button, Card, Dot, EmptyState, PageHeader, Segmented, cx } from '@/components/ui/ui';
import { CompanyRole, label, type CompanyRole as Role } from '@/lib/domain/enums';
import { companySummaries, type CompanySummary } from '@/lib/engine/analytics';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Avatar } from '../ui/Avatar';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CompanyForm } from './CompanyForm';
import { normaliseName } from './duplicates';

type RoleTab = 'all' | 'customer' | 'supplier' | 'freight_forwarder' | 'other';
const ROLE_TABS: RoleTab[] = ['all', 'customer', 'supplier', 'freight_forwarder', 'other'];
const MAIN: Role[] = ['customer', 'supplier', 'freight_forwarder'];
const PAGE = 60;

function inTab(roles: Role[], tab: RoleTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'other') return !roles.some((r) => MAIN.includes(r));
  return roles.includes(tab);
}

/** Amounts per currency, one per line (never added across currencies). */
export function MoneyLines({ m, tone }: { m: Map<string, number>; tone?: 'alert' | 'wait' }) {
  const { lang } = useT();
  if (!m.size) return <span className="text-faint">—</span>;
  return (
    <span className={cx('flex flex-col items-end font-tabular', tone === 'alert' && 'text-alert')}>
      {[...m.entries()].map(([c, v]) => (
        <span key={c} className="whitespace-nowrap">
          {fmtMoney(v, c, lang)}
        </span>
      ))}
    </span>
  );
}

/** Two letters for a company, ignoring "(Demo)" and other bracketed notes. */
export function initials(name: string): string {
  const words = name
    .replace(/\(.*?\)/g, ' ')
    .split(/[\s\-&/]+/)
    .filter((w) => /^[\p{L}\d]/u.test(w));
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function Monogram({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  return (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-sunken font-semibold tracking-[0.02em] text-ink-2', size === 'lg' ? 'size-12 text-[16px]' : 'size-9 text-[12.5px]')}>
      {initials(name)}
    </span>
  );
}

function Row({ s, tab }: { s: CompanySummary; tab: RoleTab }) {
  const { t, lang } = useT();
  const c = s.company;
  const place = [c.city, c.country].filter(Boolean).join(', ');
  // On a role tab the role is already said by the tab; only the other roles are worth naming.
  const otherRoles = c.roles.filter((r) => tab === 'all' || r !== tab);
  const money = (m: Map<string, number>) => [...m.entries()].map(([cur, v]) => fmtMoney(v, cur, lang)).join(', ');
  return (
    <li>
      <Link href={routes.company(c.company_id)} className={cx('group grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 px-4 py-3.5 transition-colors hover:bg-raised/40 md:grid-cols-[auto_minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1.1fr)] md:items-center md:gap-x-6', c.archived && 'opacity-60')}>
        <Avatar name={c.company_name} id={c.company_id} photoId={c.photo_id} driveId={c.photo_drive_id} size={40} square />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium text-ink group-hover:text-accent">{c.company_name}</span>
            {c.archived ? <Badge tone="na">{t('Archived', 'Archivée')}</Badge> : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
            {place ? <span className="truncate">{place}</span> : <span className="text-faint">{t('Place not recorded', 'Lieu non renseigné')}</span>}
            {otherRoles.length ? (
              <span className="flex flex-wrap gap-1">
                {otherRoles.map((r) => (
                  <Badge key={r} tone="neutral" className="text-[11.5px]">
                    {label(CompanyRole, r, lang)}
                  </Badge>
                ))}
              </span>
            ) : null}
          </div>
        </div>
        <div className="col-start-2 text-[13px] md:col-start-auto">
          {s.activeDeals ? (
            <div className="text-ink-2">
              {t(`${s.activeDeals} open deal${s.activeDeals > 1 ? 's' : ''}`, `${s.activeDeals} affaire${s.activeDeals > 1 ? 's' : ''} en cours`)}
              {s.totalDeals > s.activeDeals ? <span className="text-faint"> {t(`of ${s.totalDeals}`, `sur ${s.totalDeals}`)}</span> : null}
            </div>
          ) : (
            <div className="text-faint">{s.totalDeals ? t(`No open deal, ${s.totalDeals} in the past`, `Aucune affaire en cours, ${s.totalDeals} passée${s.totalDeals > 1 ? 's' : ''}`) : t('No deal yet', 'Aucune affaire pour l’instant')}</div>
          )}
          {s.overdueTasks ? (
            <div className="flex items-center gap-1.5 font-medium text-alert">
              <Dot tone="alert" />
              {t(`${s.overdueTasks} follow-up${s.overdueTasks > 1 ? 's' : ''} overdue`, `${s.overdueTasks} relance${s.overdueTasks > 1 ? 's' : ''} en retard`)}
            </div>
          ) : s.openTasks ? (
            <div className="text-muted">{t(`${s.openTasks} follow-up${s.openTasks > 1 ? 's' : ''} planned`, `${s.openTasks} relance${s.openTasks > 1 ? 's' : ''} prévue${s.openTasks > 1 ? 's' : ''}`)}</div>
          ) : null}
        </div>
        <div className="col-start-2 text-[13px] md:col-start-auto md:text-right">
          {s.receivable.size ? (
            <div>
              <span className="text-muted">{t('They owe us', 'Ils nous doivent')} </span>
              <span className="font-tabular text-ink-2">{money(s.receivable)}</span>
            </div>
          ) : null}
          {s.payable.size ? (
            <div>
              <span className="text-muted">{t('We owe them', 'Nous leur devons')} </span>
              <span className="font-tabular text-ink-2">{money(s.payable)}</span>
            </div>
          ) : null}
        </div>
      </Link>
    </li>
  );
}

export function CompaniesList() {
  const { t } = useT();
  const { index, allViews, today } = useWorkspace();
  const params = useSearchParams();
  const router = useRouter();
  const raw = params?.get('role') ?? 'all';
  const tab: RoleTab = ROLE_TABS.includes(raw as RoleTab) ? (raw as RoleTab) : 'all';
  const [q, setQ] = useState('');
  const [country, setCountry] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [sort, setSort] = useState<'activity' | 'name'>('activity');
  const [limit, setLimit] = useState(PAGE);

  const summaries = useMemo(() => companySummaries(index, allViews, today), [index, allViews, today]);
  const all = useMemo(() => [...summaries.values()], [summaries]);
  const inRole = useMemo(() => all.filter((s) => inTab(s.company.roles, tab)), [all, tab]);
  const countries = useMemo(() => [...new Set(inRole.map((s) => s.company.country).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b)), [inRole]);
  const live = inRole.filter((s) => !s.company.archived);
  const archivedCount = inRole.length - live.length;

  const rows = useMemo(() => {
    const needle = normaliseName(q);
    const rawQ = q.trim().toLowerCase();
    return inRole
      .filter((s) => showArchived || !s.company.archived)
      .filter((s) => !country || s.company.country === country)
      .filter((s) => {
        if (!rawQ) return true;
        const c = s.company;
        const hay = [c.company_name, ...c.alternative_names, c.city ?? '', c.country ?? '', c.products ?? ''];
        return hay.some((h) => (needle && normaliseName(h).includes(needle)) || h.toLowerCase().includes(rawQ)) || c.email_domains.some((d) => d.includes(rawQ));
      })
      .sort((a, b) =>
        sort === 'name'
          ? a.company.company_name.localeCompare(b.company.company_name)
          : b.overdueTasks - a.overdueTasks || b.activeDeals - a.activeDeals || b.openTasks - a.openTasks || a.company.company_name.localeCompare(b.company.company_name),
      );
  }, [inRole, q, country, showArchived, sort]);

  const titles: Record<RoleTab, string> = {
    all: t('All partners', 'Tous les partenaires'),
    customer: t('Customers', 'Clients'),
    supplier: t('Suppliers', 'Fournisseurs'),
    freight_forwarder: t('Freight forwarders', 'Transitaires'),
    other: t('Other partners', 'Autres partenaires'),
  };
  const nouns: Record<RoleTab, [string, string, string, string]> = {
    all: ['company', 'companies', 'société', 'sociétés'],
    customer: ['customer', 'customers', 'client', 'clients'],
    supplier: ['supplier', 'suppliers', 'fournisseur', 'fournisseurs'],
    freight_forwarder: ['freight forwarder', 'freight forwarders', 'transitaire', 'transitaires'],
    other: ['partner', 'partners', 'partenaire', 'partenaires'],
  };
  const [en1, enN, fr1, frN] = nouns[tab];
  const n = live.length;
  const busy = live.filter((s) => s.activeDeals > 0).length;
  const late = live.filter((s) => s.overdueTasks > 0).length;
  const fem = tab === 'all';
  const busyFr = n === 1 ? (busy ? 'avec une affaire en cours' : 'sans affaire en cours') : `${busy === n ? (fem ? 'toutes' : 'tous') : busy === 0 ? (fem ? 'aucune' : 'aucun') : `dont ${busy}`} avec une affaire en cours`;
  const busyEn = n === 1 ? (busy ? 'with a deal in progress' : 'no deal in progress') : `${busy === n ? 'all' : busy === 0 ? 'none' : busy} with a deal in progress`;
  const lateFr = late ? (n === 1 ? '. Relances en retard.' : `. Relances en retard chez ${late} d’entre ${fem ? 'elles' : 'eux'}.`) : '.';
  const lateEn = late ? (n === 1 ? '. Follow-ups are overdue.' : `. Follow-ups are overdue with ${late} of them.`) : '.';
  const subtitle = n ? t(`${n} ${n > 1 ? enN : en1}, ${busyEn}${lateEn}`, `${n} ${n > 1 ? frN : fr1}, ${busyFr}${lateFr}`) : undefined;
  const searching = !!q.trim() || !!country;

  return (
    <>
      <PageHeader
        title={titles[tab]}
        subtitle={subtitle}
        actions={
          <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
            {t('New company', 'Nouvelle société')}
          </Button>
        }
      />

      {inRole.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder={t('Search a name, a city, an e-mail domain…', 'Chercher un nom, une ville, un domaine e-mail…')} className="w-full bg-surface sm:w-96" />
          {countries.length > 1 ? (
            <select value={country} onChange={(e) => setCountry(e.target.value)} className="h-9 rounded-full border border-line-strong bg-surface px-3 text-[13.5px] text-ink-2" aria-label={t('Country', 'Pays')}>
              <option value="">{t('All countries', 'Tous les pays')}</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          ) : null}
          <div className="ml-auto">
            <Segmented
              size="sm"
              value={sort}
              onChange={setSort}
              options={[
                { key: 'activity', label: t('Most active', 'Les plus actifs') },
                { key: 'name', label: t('A to Z', 'De A à Z') },
              ]}
            />
          </div>
        </div>
      ) : null}

      {rows.length ? (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {rows.slice(0, limit).map((s) => (
              <Row key={s.company.company_id} s={s} tab={tab} />
            ))}
          </ul>
        </Card>
      ) : inRole.length ? (
        <Card>
          <EmptyState
            title={searching ? t('No company matches your search', 'Aucune société ne correspond à votre recherche') : t('Nothing to show', 'Rien à afficher')}
            action={
              searching ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setQ('');
                    setCountry('');
                  }}
                >
                  {t('Clear the search', 'Effacer la recherche')}
                </Button>
              ) : null
            }
          >
            {searching ? t('Check the spelling, or search by another name the company uses.', 'Vérifiez l’orthographe, ou cherchez un autre nom utilisé par la société.') : null}
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <EmptyState
            title={tab === 'all' ? t('No company yet', 'Aucune société pour l’instant') : t(`No ${enN} yet`, `Aucun ${fr1} pour l’instant`)}
            action={
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => setCreating(true)}>
                {t('New company', 'Nouvelle société')}
              </Button>
            }
          >
            {t('Add the companies you buy from, sell to and ship with. TradeDesk then links their deals, documents and e-mails.', 'Ajoutez les sociétés auprès de qui vous achetez, à qui vous vendez et avec qui vous expédiez. TradeDesk relie ensuite leurs affaires, documents et e-mails.')}
          </EmptyState>
        </Card>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
        {rows.length > limit ? (
          <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="font-medium text-accent hover:underline">
            {t(`Show ${Math.min(PAGE, rows.length - limit)} more`, `Afficher ${Math.min(PAGE, rows.length - limit)} de plus`)}
          </button>
        ) : (
          <span />
        )}
        {archivedCount ? (
          <button type="button" onClick={() => setShowArchived((v) => !v)} className="text-muted hover:text-ink">
            {showArchived ? t('Hide archived companies', 'Masquer les sociétés archivées') : t(`Show ${archivedCount} archived compan${archivedCount > 1 ? 'ies' : 'y'}`, `Afficher ${archivedCount} société${archivedCount > 1 ? 's' : ''} archivée${archivedCount > 1 ? 's' : ''}`)}
          </button>
        ) : null}
      </div>

      <CompanyForm open={creating} onClose={() => setCreating(false)} defaultRole={tab === 'all' || tab === 'other' ? null : tab} onSaved={(c) => router.push(routes.company(c.company_id))} />
    </>
  );
}
