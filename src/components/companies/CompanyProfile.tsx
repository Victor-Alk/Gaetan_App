'use client';
/**
 * One company: who they are, the people we deal with, the business done together, what is
 * outstanding and how they perform.
 */
import { ArrowLeft, FolderOpen, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { TextArea } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, ButtonLink, Card, DetailList, EmptyState, KpiTile, Notice, PageHeader, Tabs, cx, type Tone } from '@/components/ui/ui';
import {
  CommunicationChannel,
  CompanyRole,
  ContractDirection,
  ContractStatus,
  DocumentType,
  ExecutionStage,
  PaymentDirection,
  PaymentStatus,
  PaymentType,
  label,
} from '@/lib/domain/enums';
import type { Company, Contact } from '@/lib/domain/schemas';
import {
  CHECKLIST_STATUS_LABELS,
  DEAL_ROLE_LABELS,
  companyContracts,
  companyDeadlines,
  companyDeals,
  companyOutstandingDocuments,
  companyPayments,
  outstandingByCurrency,
  type CompanyDeal,
} from '@/lib/engine/analytics';
import { customerExposure } from '@/lib/engine/finance';
import { describeTask } from '@/lib/engine/developments';
import { isOverdue, outstanding } from '@/lib/engine/reminders';
import { fmtCurrencyMap, fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtQty, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CompanyForm } from './CompanyForm';
import { CompanyPerformance } from './CompanyPerformance';
import { ContactForm } from './ContactForm';

type TabKey = 'overview' | 'deals' | 'outstanding' | 'communications' | 'performance';
const TAB_KEYS: TabKey[] = ['overview', 'deals', 'outstanding', 'communications', 'performance'];

const stageTone = (s: string): Tone => (s === 'completed' ? 'ok' : s === 'cancelled' ? 'na' : s === 'disputed' ? 'alert' : s === 'negotiation' ? 'neutral' : 'info');

// ---------------------------------------------------------------------------- overview pieces

function Contacts({ company }: { company: Company }) {
  const { t } = useT();
  const { index } = useWorkspace();
  const [editing, setEditing] = useState<Contact | null>(null);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const all = index.contactsByCompany.get(company.company_id) ?? [];
  const list = all.filter((c) => showArchived || !c.archived);
  const archivedCount = all.filter((c) => c.archived).length;
  return (
    <Card
      title={t('Contacts', 'Contacts')}
      padded={false}
      action={
        <Button size="sm" variant="subtle" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t('Add', 'Ajouter')}
        </Button>
      }
    >
      {list.length ? (
        <ul className="divide-y divide-line">
          {list.map((c) => (
            <li key={c.contact_id} className={cx('flex items-start justify-between gap-3 px-4 py-2.5', c.archived && 'opacity-60')}>
              <div className="min-w-0 text-[13px]">
                <div className="font-medium text-ink">
                  {c.full_name} {c.archived ? <Badge tone="na">{t('Archived', 'Archivé')}</Badge> : null}
                </div>
                <div className="text-muted">{[c.position, c.role].filter(Boolean).join(' · ')}</div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  {c.email ? (
                    <a href={`mailto:${c.email}`} className="text-accent hover:underline">
                      {c.email}
                    </a>
                  ) : null}
                  {c.phone ? <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a> : null}
                  {c.whatsapp ? (
                    <a href={`https://wa.me/${c.whatsapp.replace(/[^\d]/g, '')}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                      WhatsApp
                    </a>
                  ) : null}
                  {c.preferred_language ? <span className="uppercase text-muted">{c.preferred_language}</span> : null}
                </div>
              </div>
              <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEditing(c)} aria-label={t(`Edit ${c.full_name}`, `Modifier ${c.full_name}`)} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="px-4 py-5 text-[13px] text-muted">{t('No contact yet.', 'Aucun contact pour l’instant.')}</div>
      )}
      {archivedCount ? (
        <label className="flex items-center gap-1.5 border-t border-line px-4 py-2 text-[12px] text-muted">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[var(--color-accent)]" />
          {t(`Show ${archivedCount} archived contact(s)`, `Afficher ${archivedCount} contact(s) archivé(s)`)}
        </label>
      ) : null}
      <ContactForm open={adding} onClose={() => setAdding(false)} companyId={company.company_id} />
      <ContactForm open={!!editing} onClose={() => setEditing(null)} companyId={company.company_id} contact={editing} />
    </Card>
  );
}

function InternalNotes({ company }: { company: Company }) {
  const { t } = useT();
  const { store } = useWorkspace();
  const toast = useToast();
  const [text, setText] = useState(company.notes);
  /** The notes as they were when this editor last loaded them. */
  const [loaded, setLoaded] = useState(company.notes);
  const [baseVersion, setBaseVersion] = useState(company.record_version);
  const [error, setError] = useState<string | null>(null);
  const dirty = (text ?? '') !== (loaded ?? '');
  useEffect(() => {
    if ((company.notes ?? '') === (loaded ?? '')) {
      // Another field of the company changed: the notes are untouched, so follow the new version.
      setBaseVersion(company.record_version);
    } else if (!dirty) {
      // The notes changed elsewhere and nothing is being typed here: show the new text.
      setText(company.notes);
      setLoaded(company.notes);
      setBaseVersion(company.record_version);
    }
    // Otherwise keep the old version: saving will report the conflict instead of overwriting.
  }, [company.notes, company.record_version]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    try {
      const next = store.update('companies', company.company_id, { notes: text?.trim() || null }, { actor: 'user', source: 'ui:company-notes', expectedVersion: baseVersion });
      setLoaded(next.notes);
      setText(next.notes);
      setBaseVersion(next.record_version);
      setError(null);
      toast(t('Notes saved.', 'Notes enregistrées.'));
    } catch (e) {
      setError(e instanceof ConflictError ? t('These notes were changed elsewhere. Copy your text, reload the page and add it again.', 'Ces notes ont été modifiées ailleurs. Copiez votre texte, rechargez la page et ajoutez-le à nouveau.') : e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Card title={t('Internal notes', 'Notes internes')}>
      {error ? (
        <div className="mb-2">
          <Notice tone="alert">{error}</Notice>
        </div>
      ) : null}
      <TextArea label={<span className="sr-only">{t('Internal notes', 'Notes internes')}</span>} rows={4} value={text} onChange={setText} placeholder={t('Only visible to you. Negotiation habits, quality remarks, who decides…', 'Visible par vous seul. Habitudes de négociation, remarques qualité, qui décide…')} />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="primary" disabled={!dirty} onClick={save}>
          {t('Save notes', 'Enregistrer les notes')}
        </Button>
      </div>
    </Card>
  );
}

function CreditCard({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const rows = useMemo(() => customerExposure(index).filter((e) => e.company_id === company.company_id), [index, company.company_id]);
  if (!company.roles.includes('customer') && company.credit_limit === null && !rows.length) return null;
  return (
    <Card title={t('Credit limit and exposure', 'Limite de crédit et exposition')}>
      <div className="text-[13px]">
        {t('Credit limit', 'Limite de crédit')} : <span className="font-semibold font-tabular">{company.credit_limit !== null ? fmtMoney(company.credit_limit, company.credit_limit_currency, lang) : t('none recorded', 'aucune enregistrée')}</span>
      </div>
      {rows.length ? (
        <ul className="mt-3 space-y-3">
          {rows.map((e) => {
            const pct = e.usedPct;
            const tone = pct === null ? 'bg-info' : pct > 100 ? 'bg-alert' : pct >= 80 ? 'bg-wait' : 'bg-ok';
            return (
              <li key={e.currency} className="text-[12.5px]">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{e.currency}</span>
                  <span className="font-tabular font-semibold">{fmtMoney(e.total, e.currency, lang)}</span>
                </div>
                <div className="text-muted">
                  {t('Receivable', 'Créances')} {fmtMoney(e.receivable, e.currency, lang)} · {t('contracted, not yet invoiced', 'contracté, non facturé')} {fmtMoney(e.unshippedSales, e.currency, lang)}
                </div>
                {pct !== null ? (
                  <>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                      <div className={cx('h-full rounded-full', tone)} style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                    <div className={cx('mt-0.5', pct > 100 ? 'font-semibold text-alert' : 'text-muted')}>{t(`${fmtNumber(pct, lang, 0)}% of the limit used`, `${fmtNumber(pct, lang, 0)} % de la limite utilisée`)}</div>
                  </>
                ) : e.limit !== null ? (
                  <div className="mt-0.5 text-muted">{t(`Not compared with the limit: the limit is in ${e.limitCurrency ?? '?'} and no conversion is made.`, `Non comparé à la limite : la limite est en ${e.limitCurrency ?? '?'} et aucune conversion n’est faite.`)}</div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-[12.5px] text-muted">{t('No open exposure.', 'Aucune exposition en cours.')}</p>
      )}
      <p className="mt-3 text-[11.5px] text-muted">{t('Exposure = unpaid customer invoices + contracted sales not yet invoiced, per currency.', 'Exposition = factures client impayées + ventes contractées non encore facturées, par devise.')}</p>
    </Card>
  );
}

function Deadlines({ company }: { company: Company }) {
  const { t, l, lang } = useT();
  const { index, today, settings } = useWorkspace();
  const items = useMemo(() => companyDeadlines(index, company.company_id, today, settings), [index, company.company_id, today, settings]);
  return (
    <Card title={t('Upcoming deadlines', 'Prochaines échéances')} padded={false}>
      {items.length ? (
        <ul className="divide-y divide-line">
          {items.slice(0, 12).map((d, i) => (
            <li key={i} className="flex items-start gap-3 px-4 py-2 text-[13px]">
              <span className={cx('w-20 shrink-0 font-tabular text-[12px]', d.overdue ? 'font-semibold text-alert' : 'text-muted')}>
                {fmtDate(d.date, lang, { withYear: false })}
                <span className="block text-[11px] font-normal">{fmtRelative(d.date, today, lang)}</span>
              </span>
              <span className="min-w-0 flex-1">
                {d.dealId ? (
                  <Link href={routes.deal(d.dealId)} className="hover:text-accent hover:underline">
                    {l(d.label)}
                  </Link>
                ) : (
                  l(d.label)
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="px-4 py-5 text-[13px] text-muted">{t('Nothing due in the next 45 days.', 'Rien d’ici 45 jours.')}</div>
      )}
    </Card>
  );
}

function DriveCard({ company }: { company: Company }) {
  const { t } = useT();
  const { workspace } = useWorkspace();
  return (
    <Card title={t('Drive folder', 'Dossier Drive')}>
      <Button size="sm" icon={<FolderOpen size={14} />} disabled title={t('Needs the server-hosted version', 'Nécessite la version hébergée sur serveur')}>
        {t('Open in Google Drive', 'Ouvrir dans Google Drive')}
      </Button>
      <p className="mt-2 text-[12px] text-muted">
        {workspace === 'demo'
          ? t('Demo: no real Drive folder exists for this fictional company.', 'Démo : aucun dossier Drive réel pour cette société fictive.')
          : t('Google Drive is not connected in this browser-only version (see docs/SETUP.md). Documents are kept in this browser.', 'Google Drive n’est pas connecté dans cette version navigateur (voir docs/SETUP.md). Les documents restent dans ce navigateur.')}
      </p>
      {company.drive_folder_id ? <p className="mt-1 font-mono text-[11.5px] text-faint">{company.drive_folder_id}</p> : null}
    </Card>
  );
}

function Overview({ company }: { company: Company }) {
  const { t, lang } = useT();
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card title={t('Company information', 'Informations sur la société')}>
          <DetailList
            items={[
              { label: t('Other names used', 'Autres noms utilisés'), value: company.alternative_names.join(' · '), wide: true },
              { label: t('Country', 'Pays'), value: company.country },
              { label: t('City', 'Ville'), value: company.city },
              { label: t('Address', 'Adresse'), value: company.address, wide: true },
              {
                label: t('Website', 'Site web'),
                value: company.website ? (
                  <a href={/^https?:\/\//.test(company.website) ? company.website : `https://${company.website}`} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                    {company.website}
                  </a>
                ) : null,
              },
              { label: t('Registration', 'Immatriculation'), value: company.registration_details },
              { label: t('Products', 'Produits'), value: company.products },
              { label: t('Currencies', 'Devises'), value: company.currencies.join(', ') },
              { label: t('Usual payment terms', 'Conditions de paiement'), value: company.payment_terms },
              { label: t('Preferred language', 'Langue préférée'), value: company.preferred_language === 'fr' ? 'Français' : company.preferred_language === 'en' ? 'English' : null },
              { label: t('E-mail domains', 'Domaines e-mail'), value: company.email_domains.length ? <span className="font-mono text-[12.5px]">{company.email_domains.join(', ')}</span> : null },
              { label: t('Credit limit', 'Limite de crédit'), value: company.credit_limit !== null ? fmtMoney(company.credit_limit, company.credit_limit_currency, lang) : null },
            ]}
          />
        </Card>
        <Contacts company={company} />
        <InternalNotes company={company} />
      </div>
      <div className="flex flex-col gap-4">
        <Deadlines company={company} />
        <CreditCard company={company} />
        <DriveCard company={company} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------- deals and contracts

function DealsTable({ rows, empty }: { rows: CompanyDeal[]; empty: string }) {
  const { t, l, lang } = useT();
  const { index, settings } = useWorkspace();
  if (!rows.length) return <div className="px-4 py-5 text-[13px] text-muted">{empty}</div>;
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
            <th className="px-3 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
            <th className="px-3 py-1.5 font-medium">{t('Their role', 'Leur rôle')}</th>
            <th className="px-3 py-1.5 font-medium">{t('Commodity', 'Marchandise')}</th>
            <th className="px-3 py-1.5 text-right font-medium">{t('Quantity', 'Quantité')}</th>
            <th className="px-3 py-1.5 text-right font-medium">{t('Price per unit', 'Prix unitaire')}</th>
            <th className="px-3 py-1.5 font-medium">{t('Stage', 'Étape')}</th>
            <th className="px-3 py-1.5 font-medium">{t('Next action', 'Prochaine action')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ deal, view, roles }) => {
            const buyer = roles.includes('customer');
            const qty = buyer ? deal.contracted_sales_quantity : (deal.contracted_purchase_quantity ?? deal.contracted_sales_quantity);
            const price = buyer ? deal.selling_price_per_unit : roles.includes('supplier') ? deal.purchase_price_per_unit : null;
            const commodity = deal.commodity_id ? index.commodities.get(deal.commodity_id) : undefined;
            const next = view?.nextTask ? describeTask(view.nextTask, index, settings, lang) : null;
            return (
              <tr key={deal.deal_id} className="border-b border-line last:border-0">
                <td className="px-3 py-1.5">
                  <Link href={routes.deal(deal.deal_id)} className="font-medium hover:text-accent hover:underline">
                    {deal.deal_reference}
                  </Link>
                  <div className="text-[11.5px] text-muted">{deal.agreement_date ? fmtDate(deal.agreement_date, lang) : fmtDate(deal.creation_date, lang)}</div>
                </td>
                <td className="px-3 py-1.5">{roles.map((r) => l(DEAL_ROLE_LABELS[r])).join(', ')}</td>
                <td className="px-3 py-1.5">{commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : (deal.product_description ?? '—')}</td>
                <td className="px-3 py-1.5 text-right font-tabular">{fmtQty(qty, deal.quantity_unit, lang)}</td>
                <td className="px-3 py-1.5 text-right font-tabular">{price !== null ? fmtMoney(price, deal.currency, lang) : '—'}</td>
                <td className="px-3 py-1.5">{view ? <Badge tone={stageTone(view.stage)}>{label(ExecutionStage, view.stage, lang)}</Badge> : null}</td>
                <td className="max-w-[18rem] truncate px-3 py-1.5 text-muted" title={next ?? undefined}>
                  {next ?? '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DealsTab({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index, allViews } = useWorkspace();
  const deals = useMemo(() => companyDeals(index, allViews, company.company_id), [index, allViews, company.company_id]);
  const contracts = useMemo(() => companyContracts(index, company.company_id), [index, company.company_id]);
  const commodities = [...new Set(deals.map((d) => d.deal.commodity_id).filter((x): x is string => !!x))].map((id) => index.commodities.get(id)).filter(Boolean);
  return (
    <div className="flex flex-col gap-4">
      <Card title={t('Active transactions', 'Transactions en cours')} padded={false}>
        <DealsTable rows={deals.filter((d) => d.active)} empty={t('No open deal with this company.', 'Aucune affaire en cours avec cette société.')} />
      </Card>
      <Card title={t('Historical transactions', 'Historique des transactions')} padded={false}>
        <DealsTable rows={deals.filter((d) => !d.active)} empty={t('No completed, cancelled or archived deal yet.', 'Aucune affaire terminée, annulée ou archivée.')} />
      </Card>
      <Card title={t('Contracts', 'Contrats')} padded={false}>
        {contracts.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Contract', 'Contrat')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Direction', 'Sens')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Status', 'Statut')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Quantity', 'Quantité')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Unit price', 'Prix unitaire')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Value', 'Valeur')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Signed', 'Signé le')}</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => (
                  <tr key={c.contract_id} className="border-b border-line last:border-0">
                    <td className="px-3 py-1.5 font-medium">
                      {c.contract_reference ?? '—'} {c.version_number > 1 ? <span className="text-[11.5px] text-muted">v{c.version_number}</span> : null}
                    </td>
                    <td className="px-3 py-1.5">
                      {c.deal_id ? (
                        <Link href={routes.deal(c.deal_id, 'contracts')} className="hover:text-accent hover:underline">
                          {index.deals.get(c.deal_id)?.deal_reference ?? c.deal_id}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-1.5">{label(ContractDirection, c.contract_direction, lang)}</td>
                    <td className="px-3 py-1.5">
                      <Badge tone={c.contract_status === 'signed' ? 'ok' : c.contract_status === 'superseded' || c.contract_status === 'cancelled' ? 'na' : 'wait'}>{label(ContractStatus, c.contract_status, lang)}</Badge>
                    </td>
                    <td className="px-3 py-1.5 text-right font-tabular">{fmtQty(c.quantity, c.quantity_unit, lang)}</td>
                    <td className="px-3 py-1.5 text-right font-tabular">{c.unit_price !== null ? fmtMoney(c.unit_price, c.currency, lang) : '—'}</td>
                    <td className="px-3 py-1.5 text-right font-tabular">{c.total_value !== null ? fmtMoney(c.total_value, c.currency, lang) : '—'}</td>
                    <td className="px-3 py-1.5 text-muted">{c.signed_date ? fmtDate(c.signed_date, lang) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-5 text-[13px] text-muted">{t('No contract recorded.', 'Aucun contrat enregistré.')}</div>
        )}
      </Card>
      <Card title={t('Products', 'Produits')}>
        <p className="text-[13px]">{company.products ?? <span className="text-faint">{t('Not stated', 'Non précisé')}</span>}</p>
        {commodities.length ? (
          <p className="mt-1 text-[12.5px] text-muted">
            {t('Traded with us:', 'Négocié avec nous :')} {commodities.map((c) => (lang === 'fr' ? c!.name_fr : c!.name_en)).join(', ')}
          </p>
        ) : null}
        <p className="mt-2 text-[12px] text-muted">{t('Volumes and prices by commodity are in the Performance tab.', 'Les volumes et prix par marchandise sont dans l’onglet Performance.')}</p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------- outstanding payments and documents

function OutstandingTab({ company }: { company: Company }) {
  const { t, l, lang } = useT();
  const { index, allViews, today } = useWorkspace();
  const payments = useMemo(() => companyPayments(index, company.company_id).filter((p) => p.payment_status !== 'paid' && (p.amount_due === null || outstanding(p) > 0)), [index, company.company_id]);
  const docs = useMemo(() => companyOutstandingDocuments(index, allViews, company.company_id), [index, allViews, company.company_id]);
  const owed = outstandingByCurrency(index, payments, 'incoming');
  const owing = outstandingByCurrency(index, payments, 'outgoing');
  const waiting: Record<string, string> = { supplier: t('Supplier', 'Fournisseur'), customer: t('Customer', 'Client'), us: t('Us', 'Nous'), bank: t('Bank', 'Banque') };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <KpiTile label={t('They owe us', 'Ils nous doivent')} value={<span className="text-[17px]">{fmtCurrencyMap(owed, lang)}</span>} />
        <KpiTile label={t('We owe them', 'Nous leur devons')} value={<span className="text-[17px]">{fmtCurrencyMap(owing, lang)}</span>} />
      </div>
      <Card title={t('Outstanding payments', 'Paiements en attente')} padded={false}>
        {payments.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Direction', 'Sens')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Type', 'Type')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Due', 'Échéance')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Amount due', 'Montant dû')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Paid', 'Payé')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('Outstanding', 'Reste dû')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Status', 'Statut')}</th>
                </tr>
              </thead>
              <tbody>
                {payments
                  .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
                  .map((p) => {
                    const cur = p.currency ?? (p.deal_id ? index.deals.get(p.deal_id)?.currency : null) ?? null;
                    const late = !!p.due_date && p.due_date < today;
                    return (
                      <tr key={p.payment_id} className="border-b border-line last:border-0">
                        <td className="px-3 py-1.5">
                          {p.deal_id ? (
                            <Link href={routes.deal(p.deal_id, 'payments')} className="font-medium hover:text-accent hover:underline">
                              {index.deals.get(p.deal_id)?.deal_reference ?? p.deal_id}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-1.5">{p.payment_direction === 'incoming' ? t('From them', 'De leur part') : t('To them', 'À leur verser')}</td>
                        <td className="px-3 py-1.5">{p.payment_type ? label(PaymentType, p.payment_type, lang) : '—'}</td>
                        <td className={cx('px-3 py-1.5', late && 'font-semibold text-alert')}>{p.due_date ? `${fmtDate(p.due_date, lang)} · ${fmtRelative(p.due_date, today, lang)}` : t('Not set', 'Non fixée')}</td>
                        <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(p.amount_due, cur, lang)}</td>
                        <td className="px-3 py-1.5 text-right font-tabular">{fmtMoney(p.amount_paid, cur, lang)}</td>
                        <td className="px-3 py-1.5 text-right font-tabular font-semibold">{p.amount_due !== null ? fmtMoney(outstanding(p), cur, lang) : '—'}</td>
                        <td className="px-3 py-1.5">
                          <Badge tone={late ? 'alert' : 'wait'}>{label(PaymentStatus, p.payment_status, lang)}</Badge>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-5 text-[13px] text-muted">{t('Nothing outstanding.', 'Rien en attente.')}</div>
        )}
      </Card>
      <Card title={t('Outstanding documents', 'Documents en attente')} padded={false}>
        {docs.length ? (
          <div className="scroll-thin overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-canvas/70 text-left text-[12px] text-muted">
                  <th className="px-3 py-1.5 font-medium">{t('Deal', 'Affaire')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Shipment', 'Expédition')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Document', 'Document')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Where it stands', 'Où il en est')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('Waiting on', 'En attente de')}</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="px-3 py-1.5">
                      <Link href={routes.deal(d.dealId, 'documents')} className="font-medium hover:text-accent hover:underline">
                        {d.dealRef}
                      </Link>
                    </td>
                    <td className="px-3 py-1.5 text-muted">{d.shipmentRef ?? '—'}</td>
                    <td className="px-3 py-1.5">{label(DocumentType, d.type, lang)}</td>
                    <td className="px-3 py-1.5">
                      <Badge tone={d.status === 'corrections_requested' || d.status === 'missing' ? 'alert' : 'wait'}>{l(CHECKLIST_STATUS_LABELS[d.status])}</Badge>
                    </td>
                    <td className="px-3 py-1.5">{waiting[d.waitingOn]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-4 py-5 text-[13px] text-muted">{t('No document outstanding on open deals.', 'Aucun document en attente sur les affaires en cours.')}</div>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------- communications

function CommunicationsTab({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index, today } = useWorkspace();
  const comms = useMemo(() => [...(index.commsByCompany.get(company.company_id) ?? [])].filter((c) => !c.archived).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [index, company.company_id]);
  if (!comms.length) return <EmptyState title={t('No communication recorded', 'Aucune communication enregistrée')}>{t('E-mails, calls, WhatsApp messages and meetings linked to this company will appear here.', 'Les e-mails, appels, messages WhatsApp et réunions liés à cette société apparaîtront ici.')}</EmptyState>;
  const dir: Record<string, string> = { incoming: t('Received', 'Reçu'), outgoing: t('Sent', 'Envoyé'), internal: t('Note', 'Note') };
  return (
    <Card padded={false}>
      <ul className="divide-y divide-line">
        {comms.map((c) => (
          <li key={c.communication_id} className="flex flex-col gap-0.5 px-4 py-3 text-[13px] sm:flex-row sm:gap-4">
            <div className="w-40 shrink-0 text-[12px] text-muted">
              <div className="font-tabular">{fmtDateTime(c.timestamp, lang)}</div>
              <div>
                {label(CommunicationChannel, c.channel, lang)} · {dir[c.communication_direction]}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              {c.subject ? <div className="font-medium text-ink">{c.subject}</div> : null}
              {c.short_summary ? <div className="text-ink-2">{c.short_summary}</div> : null}
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-muted">
                {c.contact_id && index.contacts.get(c.contact_id) ? <span>{index.contacts.get(c.contact_id)!.full_name}</span> : c.sender ? <span>{c.sender}</span> : null}
                {c.deal_id ? (
                  <Link href={routes.deal(c.deal_id)} className="hover:text-accent hover:underline">
                    {index.deals.get(c.deal_id)?.deal_reference ?? c.deal_id}
                  </Link>
                ) : null}
                {c.identified_action ? <span className="text-wait">→ {c.identified_action}</span> : null}
                {c.follow_up_date ? <span className={c.follow_up_date < today ? 'text-alert' : ''}>{t('Follow up', 'Relancer')} {fmtDate(c.follow_up_date, lang)}</span> : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------- page

export function CompanyProfile() {
  const { t, lang } = useT();
  const { index, allViews, today } = useWorkspace();
  const params = useSearchParams();
  const router = useRouter();
  const id = params?.get('id') ?? '';
  const rawTab = params?.get('tab') as TabKey | null;
  const tab: TabKey = rawTab && TAB_KEYS.includes(rawTab) ? rawTab : 'overview';
  const [editing, setEditing] = useState(false);
  const company = index.companies.get(id);

  const deals = useMemo(() => (company ? companyDeals(index, allViews, company.company_id) : []), [index, allViews, company]);
  const pays = useMemo(() => (company ? companyPayments(index, company.company_id) : []), [index, company]);
  const tasks = useMemo(() => (company ? index.db.tasks.filter((x) => x.related_company_id === company.company_id && !x.archived && (x.status === 'open' || x.status === 'snoozed')) : []), [index, company]);

  if (!company)
    return (
      <EmptyState
        title={t('Company not found', 'Société introuvable')}
        action={
          <ButtonLink href={routes.companies()} icon={<ArrowLeft size={14} />}>
            {t('Back to companies', 'Retour aux sociétés')}
          </ButtonLink>
        }
      >
        {t('It may belong to the other workspace (demo or your own).', 'Elle appartient peut-être à l’autre espace (démo ou le vôtre).')}
      </EmptyState>
    );

  const mainRole = company.roles.find((r) => r === 'customer' || r === 'supplier' || r === 'freight_forwarder');
  const overdue = tasks.filter((x) => isOverdue(x, today)).length;
  const comms = (index.commsByCompany.get(company.company_id) ?? []).filter((c) => !c.archived).length;
  const setTab = (k: TabKey) => router.replace(`${routes.company(company.company_id)}${k === 'overview' ? '' : `&tab=${k}`}`, { scroll: false });

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={routes.companies(mainRole)} className="inline-flex items-center gap-1 hover:text-ink">
            <ArrowLeft size={12} /> {company.roles.map((r) => label(CompanyRole, r, lang)).join(' · ')}
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <span className="truncate">{company.company_name}</span>
            {company.archived ? <Badge tone="na">{t('Archived', 'Archivée')}</Badge> : null}
          </span>
        }
        subtitle={[company.city, company.country].filter(Boolean).join(', ') || undefined}
        actions={
          <Button icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
            {t('Edit', 'Modifier')}
          </Button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label={t('Active deals', 'Affaires en cours')} value={deals.filter((d) => d.active).length} hint={t(`of ${deals.length}`, `sur ${deals.length}`)} />
        <KpiTile label={t('Open tasks', 'Tâches ouvertes')} value={tasks.length} tone={overdue ? 'alert' : 'neutral'} hint={overdue ? t(`${overdue} overdue`, `${overdue} en retard`) : undefined} href={routes.tasks()} />
        <KpiTile label={t('They owe us', 'Ils nous doivent')} value={<span className="text-[17px]">{fmtCurrencyMap(outstandingByCurrency(index, pays, 'incoming'), lang, true)}</span>} />
        <KpiTile label={t('We owe them', 'Nous leur devons')} value={<span className="text-[17px]">{fmtCurrencyMap(outstandingByCurrency(index, pays, 'outgoing'), lang, true)}</span>} />
      </div>
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'overview', label: t('Overview', 'Aperçu') },
          { key: 'deals', label: t('Deals & contracts', 'Affaires et contrats'), count: deals.length },
          { key: 'outstanding', label: t('Payments & documents due', 'Paiements et documents dus') },
          { key: 'communications', label: t('Communications', 'Communications'), count: comms },
          { key: 'performance', label: t('Performance', 'Performance') },
        ]}
      />
      {tab === 'overview' ? <Overview company={company} /> : null}
      {tab === 'deals' ? <DealsTab company={company} /> : null}
      {tab === 'outstanding' ? <OutstandingTab company={company} /> : null}
      {tab === 'communications' ? <CommunicationsTab company={company} /> : null}
      {tab === 'performance' ? <CompanyPerformance company={company} /> : null}
      <CompanyForm open={editing} onClose={() => setEditing(false)} company={company} />
    </>
  );
}
