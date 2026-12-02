'use client';
/**
 * One company on one calm page: who they are and how to reach them, the deals under way (each
 * with its voyage rail), what is still to be done, how they perform, the history and notes.
 * ?tab=deals|outstanding|communications|performance scrolls to the matching section.
 */
import { ArrowLeft, Check, FolderOpen, Mail, MessageCircle, Pencil, Phone, Plus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { TextArea } from '@/components/ui/fields';
import { useToast } from '@/components/ui/overlay';
import { Badge, Button, ButtonLink, Card, DetailList, Dot, EmptyState, Figure, JourneyRail, Notice, Section, cx, trackTone, worstTrack, type Tone } from '@/components/ui/ui';
import { completeTask } from '@/lib/actions/tasks';
import { diffDays } from '@/lib/dates';
import { CommunicationChannel, CompanyRole, ContractDirection, ContractStatus, DocumentType, ExecutionStage, PaymentType, label } from '@/lib/domain/enums';
import type { Company, Contact, Payment, Task } from '@/lib/domain/schemas';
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
  type OutstandingDocument,
} from '@/lib/engine/analytics';
import { describeTask } from '@/lib/engine/developments';
import { customerExposure } from '@/lib/engine/finance';
import { effectiveDue, isOverdue, outstanding } from '@/lib/engine/reminders';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtQty, fmtRelative } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { ConflictError } from '@/lib/store/store';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { PhotoPicker } from '../shared/PhotoPicker';
import { useReach, WHATSAPP_GREEN } from '../shared/ContactActions';
import { CompanyForm } from './CompanyForm';
import { CompanyPerformance, hasPerformance } from './CompanyPerformance';
import { ContactForm } from './ContactForm';

/** Old tab keys still arrive in links (?tab=…); each now points at a section of the page. */
const TAB_SECTION: Record<string, string> = { deals: 'contrats', outstanding: 'a-faire', communications: 'historique', performance: 'performance', contacts: 'contacts' };

function useDateText() {
  const { lang } = useT();
  const { today } = useWorkspace();
  return (iso: string | null | undefined) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
}

/** "en retard de 4 j" in red, "aujourd'hui", or "pour le 3 déc.". */
function DueText({ date, className }: { date: string | null | undefined; className?: string }) {
  const { t } = useT();
  const { today } = useWorkspace();
  const d = useDateText();
  if (!date) return null;
  if (date < today) {
    const n = diffDays(date, today);
    return (
      <span className={cx('inline-flex items-center gap-1.5 font-medium text-alert', className)} title={d(date)}>
        <Dot tone="alert" />
        {t(`${n} day${n > 1 ? 's' : ''} overdue`, `en retard de ${n} j`)}
      </span>
    );
  }
  if (date === today) return <span className={cx('font-medium text-wait', className)}>{t('today', 'aujourd’hui')}</span>;
  return <span className={className}>{t(`by ${d(date)}`, `pour le ${d(date)}`)}</span>;
}

function ChannelLink({ href, icon, children, external, title }: { href: string; icon: ReactNode; children: ReactNode; external?: boolean; title?: string }) {
  return (
    <a
      href={href}
      title={title}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-sunken px-3 text-[14px] text-ink-2 ring-1 ring-inset ring-line transition-colors hover:text-ink hover:ring-line-strong"
    >
      <span className="shrink-0 text-muted">{icon}</span>
      <span className="truncate">{children}</span>
    </a>
  );
}

/** Tapping the number opens WhatsApp (lib/phone.ts completes it from the company's country); calling stays as a small icon. */
function Channels({ c, company }: { c: Contact; company: Company }) {
  const { t } = useT();
  const r = useReach(c, company);
  const wa = r.wa();
  return (
    <>
      {wa ? (
        <ChannelLink href={wa} external icon={<MessageCircle size={14} style={{ color: WHATSAPP_GREEN }} />} title={t('Open a WhatsApp chat', 'Ouvrir une discussion WhatsApp')}>
          {r.number}
        </ChannelLink>
      ) : r.number ? (
        <span className="inline-flex h-8 items-center px-1 text-[14px] text-muted" title={t('Add the country code (+225…) to open WhatsApp', "Ajoutez l'indicatif (+225…) pour ouvrir WhatsApp")}>
          {r.number}
        </span>
      ) : null}
      {r.tel ? (
        <ChannelLink href={r.tel} icon={<Phone size={14} />} title={t(`Call ${c.phone}`, `Appeler le ${c.phone}`)}>
          {t('Call', 'Appeler')}
        </ChannelLink>
      ) : null}
      {c.email ? (
        <ChannelLink href={`mailto:${c.email}`} icon={<Mail size={14} />}>
          {c.email}
        </ChannelLink>
      ) : null}
    </>
  );
}

function speaks(lang: string | null | undefined, t: (en: string, fr: string) => string): string | null {
  if (lang === 'fr') return t('Speaks French', 'Parle français');
  if (lang === 'en') return t('Speaks English', 'Parle anglais');
  return null;
}

// ---------------------------------------------------------------------------- deals

function DealRow({ d, showRole }: { d: CompanyDeal; showRole: boolean }) {
  const { t, l, lang } = useT();
  const { index, settings } = useWorkspace();
  const { deal, view, roles } = d;
  const buyer = roles.includes('customer');
  const qty = buyer ? deal.contracted_sales_quantity : (deal.contracted_purchase_quantity ?? deal.contracted_sales_quantity);
  const price = buyer ? deal.selling_price_per_unit : roles.includes('supplier') ? deal.purchase_price_per_unit : null;
  const commodity = deal.commodity_id ? index.commodities.get(deal.commodity_id) : undefined;
  const what = [showRole ? roles.map((r) => l(DEAL_ROLE_LABELS[r])).join(', ') : null, commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : deal.product_description, qty !== null && qty !== undefined ? `${fmtQty(qty, deal.quantity_unit, lang)}${price !== null ? ` ${t('at', 'à')} ${fmtMoney(price, deal.currency, lang)}/${deal.quantity_unit ?? ''}` : ''}` : null].filter(Boolean).join(', ');
  const next = view?.nextTask ?? null;
  const worst = view ? worstTrack(view.tracks) : null;
  return (
    <li className="grid grid-cols-1 gap-x-6 gap-y-2 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.1fr)] md:items-center">
      <div className="min-w-0">
        <Link href={routes.deal(deal.deal_id)} className="font-medium text-ink hover:text-accent hover:underline">
          {deal.deal_reference}
        </Link>
        <div className="text-[14px] text-muted">{what}</div>
      </div>
      {view ? <JourneyRail tracks={view.tracks} size="sm" animate /> : <span />}
      <div className="min-w-0 text-[14px]">
        {next ? (
          <>
            <div className="line-clamp-2 text-ink-2" title={describeTask(next, index, settings, lang)}>
              {describeTask(next, index, settings, lang)}
            </div>
            <DueText date={effectiveDue(next)} className="text-[13.5px] text-muted" />
          </>
        ) : worst && worst.state !== 'done' && worst.state !== 'na' ? (
          <div className="flex items-center gap-1.5 text-ink-2">
            <Dot tone={trackTone(worst.state)} />
            <span className="truncate">
              {l(worst.label)}
              {worst.detail ? <span className="text-muted"> ({l(worst.detail)})</span> : null}
            </span>
          </div>
        ) : (
          <span className="text-muted">{t('Nothing to do right now', 'Rien à faire pour l’instant')}</span>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------- what is still to be done

function FollowUps({ tasks }: { tasks: Task[] }) {
  const { t, lang } = useT();
  const { index, settings, store, today } = useWorkspace();
  const toast = useToast();
  const [leaving, setLeaving] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const d = useDateText();
  const shown = all ? tasks : tasks.slice(0, 5);
  const done = (task: Task) => {
    setLeaving((x) => [...x, task.task_id]);
    window.setTimeout(() => {
      try {
        completeTask(store, task, today);
        toast(t('Follow-up marked as done.', 'Relance marquée comme faite.'));
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'alert');
      }
      setLeaving((x) => x.filter((id) => id !== task.task_id));
    }, 420);
  };
  return (
    <Card
      title={t('Follow-ups', 'Relances')}
      padded={false}
      action={
        <Link href={routes.tasks()} className="text-[14px] text-accent hover:underline">
          {t('All follow-ups', 'Toutes les relances')}
        </Link>
      }
    >
      <ul className="divide-y divide-line">
        {shown.map((task) => {
          const deal = task.deal_id ? index.deals.get(task.deal_id) : undefined;
          return (
            <li key={task.task_id} className={cx('flex items-start justify-between gap-3 px-4 py-3', leaving.includes(task.task_id) && 'animate-done')}>
              <div className="min-w-0 text-[14.5px]">
                <div className="text-ink">{describeTask(task, index, settings, lang)}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13.5px] text-muted">
                  {deal ? (
                    <Link href={routes.deal(deal.deal_id)} className="hover:text-accent hover:underline">
                      {deal.deal_reference}
                    </Link>
                  ) : null}
                  {task.status === 'snoozed' ? <span>{t(`snoozed until ${d(task.next_reminder_date)}`, `reportée au ${d(task.next_reminder_date)}`)}</span> : <DueText date={effectiveDue(task)} />}
                </div>
              </div>
              <Button size="sm" variant="ghost" icon={<Check size={14} />} onClick={() => done(task)} disabled={leaving.includes(task.task_id)}>
                {t('Done', 'Fait')}
              </Button>
            </li>
          );
        })}
      </ul>
      {tasks.length > 5 ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t border-line px-4 py-2.5 text-left text-[14px] font-medium text-accent hover:bg-canvas/60">
          {all ? t('Show fewer', 'Afficher moins') : t(`Show the ${tasks.length - 5} later ones`, `Afficher les ${tasks.length - 5} suivantes`)}
        </button>
      ) : null}
    </Card>
  );
}

function PaymentRows({ title, rows, total }: { title: string; rows: Payment[]; total: Map<string, number> }) {
  const { t, lang } = useT();
  const { index, today } = useWorkspace();
  const d = useDateText();
  if (!rows.length) return null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 px-4 pb-1 pt-3 text-[14px]">
        <span className="font-medium text-ink-2">{title}</span>
        <span className="text-right font-tabular font-semibold text-ink">
          {[...total.entries()].map(([c, v]) => (
            <span key={c} className="block whitespace-nowrap">
              {fmtMoney(v, c, lang)}
            </span>
          ))}
        </span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((p) => {
          const cur = p.currency ?? (p.deal_id ? index.deals.get(p.deal_id)?.currency : null) ?? null;
          const partly = !!p.amount_paid && p.amount_due !== null;
          return (
            <li key={p.payment_id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-[14.5px]">
              <div className="min-w-0">
                <div className="text-ink">{p.payment_type ? label(PaymentType, p.payment_type, lang) : t('Payment', 'Paiement')}</div>
                <div className="flex flex-wrap items-center gap-x-2 text-[13.5px] text-muted">
                  {p.deal_id ? (
                    <Link href={routes.deal(p.deal_id, 'payments')} className="hover:text-accent hover:underline">
                      {index.deals.get(p.deal_id)?.deal_reference ?? p.deal_id}
                    </Link>
                  ) : null}
                  {p.due_date ? p.due_date < today ? <DueText date={p.due_date} /> : <span>{t(`due ${d(p.due_date)}`, `échéance le ${d(p.due_date)}`)}</span> : <span>{t('no due date', 'échéance non fixée')}</span>}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="whitespace-nowrap font-tabular font-medium text-ink">{p.amount_due !== null ? fmtMoney(outstanding(p), cur, lang) : '—'}</div>
                {partly ? <div className="whitespace-nowrap text-[13px] text-muted">{t(`of ${fmtMoney(p.amount_due, cur, lang)}`, `sur ${fmtMoney(p.amount_due, cur, lang)}`)}</div> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Payments({ payments }: { payments: Payment[] }) {
  const { t } = useT();
  const { index } = useWorkspace();
  const sorted = [...payments].sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const incoming = sorted.filter((p) => p.payment_direction === 'incoming');
  const outgoing = sorted.filter((p) => p.payment_direction === 'outgoing');
  return (
    <Card title={t('Payments', 'Paiements')} padded={false}>
      <div className="divide-y divide-line">
        <PaymentRows title={t('They owe us', 'Ils nous doivent')} rows={incoming} total={outstandingByCurrency(index, incoming, 'incoming')} />
        <PaymentRows title={t('We owe them', 'Nous leur devons')} rows={outgoing} total={outstandingByCurrency(index, outgoing, 'outgoing')} />
      </div>
    </Card>
  );
}

function Documents({ docs }: { docs: OutstandingDocument[] }) {
  const { t, l, lang } = useT();
  const waiting: Record<OutstandingDocument['waitingOn'], { text: string; tone: Tone }> = {
    supplier: { text: t('Waiting on the supplier', 'Attendu du fournisseur'), tone: 'wait' },
    customer: { text: t('Waiting on the customer', 'Attendu du client'), tone: 'wait' },
    bank: { text: t('At the bank', 'À la banque'), tone: 'wait' },
    us: { text: t('Our move', 'À nous de jouer'), tone: 'info' },
  };
  // One line per shipment and status: eight documents sent to the bank together are one fact.
  const groups = useMemo(() => {
    const m = new Map<string, OutstandingDocument[]>();
    for (const d of docs) {
      const k = `${d.dealId}|${d.shipmentRef ?? ''}|${d.status}`;
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return [...m.values()];
  }, [docs]);
  return (
    <Card title={t('Shipping documents', 'Documents d’expédition')} padded={false}>
      <ul className="divide-y divide-line">
        {groups.map((g) => {
          const d = g[0];
          const names = g.map((x) => label(DocumentType, x.type, lang)).map((n) => (g.length > 1 && !/^[A-Z0-9/]{2,}/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n));
          const shown = names.length > 3 ? `${names.slice(0, 3).join(', ')} ${t(`and ${names.length - 3} more`, `et ${names.length - 3} autres`)}` : names.join(', ');
          return (
            <li key={`${d.dealId}|${d.shipmentRef}|${d.status}`} className="flex flex-col gap-1 px-4 py-2.5 text-[14.5px] sm:flex-row sm:items-start sm:justify-between sm:gap-3">
              <div className="min-w-0">
                <div className="text-ink" title={names.join(', ')}>
                  {g.length > 1 ? <span className="font-medium">{t(`${g.length} documents: `, `${g.length} documents : `)}</span> : null}
                  {shown}
                </div>
                <div className="flex flex-wrap gap-x-2 text-[13.5px] text-muted">
                  <Link href={routes.deal(d.dealId, 'documents')} className="hover:text-accent hover:underline">
                    {d.shipmentRef ?? d.dealRef}
                  </Link>
                  <span>{l(CHECKLIST_STATUS_LABELS[d.status]).toLowerCase()}</span>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13.5px] text-ink-2">
                <Dot tone={waiting[d.waitingOn].tone} />
                {waiting[d.waitingOn].text}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------- history

function Communications({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index, today } = useWorkspace();
  const [all, setAll] = useState(false);
  const comms = useMemo(() => [...(index.commsByCompany.get(company.company_id) ?? [])].filter((c) => !c.archived).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), [index, company.company_id]);
  const dir: Record<string, string> = { incoming: t('received', 'reçu'), outgoing: t('sent', 'envoyé'), internal: t('note', 'note') };
  if (!comms.length) return <p className="text-[14.5px] text-muted">{t('No e-mail, call or message recorded with this company yet. They appear here once linked.', 'Aucun e-mail, appel ou message enregistré avec cette société. Ils apparaîtront ici une fois rattachés.')}</p>;
  const shown = all ? comms : comms.slice(0, 6);
  return (
    <Card padded={false}>
      <ol className="divide-y divide-line">
        {shown.map((c) => (
          <li key={c.communication_id} className="flex flex-col gap-1 px-4 py-3 text-[14.5px] sm:flex-row sm:gap-5">
            <div className="shrink-0 text-[13.5px] text-muted sm:w-32">
              <div className="font-tabular">{fmtDateTime(c.timestamp, lang)}</div>
              <div>
                {label(CommunicationChannel, c.channel, lang)}, {dir[c.communication_direction]}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              {c.subject ? <div className="font-medium text-ink">{c.subject}</div> : null}
              {c.short_summary ? <div className="text-ink-2">{c.short_summary}</div> : null}
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13.5px] text-muted">
                {c.contact_id && index.contacts.get(c.contact_id) ? <span>{index.contacts.get(c.contact_id)!.full_name}</span> : c.sender ? <span>{c.sender}</span> : null}
                {c.deal_id ? (
                  <Link href={routes.deal(c.deal_id)} className="hover:text-accent hover:underline">
                    {index.deals.get(c.deal_id)?.deal_reference ?? c.deal_id}
                  </Link>
                ) : null}
                {c.identified_action ? <span className="text-ink-2">{t(`To do: ${c.identified_action}`, `À faire : ${c.identified_action}`)}</span> : null}
                {c.follow_up_date ? <span className={c.follow_up_date < today ? 'text-alert' : ''}>{t(`Follow up on ${fmtDate(c.follow_up_date, lang)}`, `Relancer le ${fmtDate(c.follow_up_date, lang)}`)}</span> : null}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {comms.length > 6 ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t border-line px-4 py-2.5 text-left text-[14px] font-medium text-accent hover:bg-canvas/60">
          {all ? t('Show fewer', 'Afficher moins') : t(`Show the ${comms.length - 6} older ones`, `Afficher les ${comms.length - 6} plus anciens`)}
        </button>
      ) : null}
    </Card>
  );
}

function PastDeals({ rows }: { rows: CompanyDeal[] }) {
  const { t, l, lang } = useT();
  const { index } = useWorkspace();
  const d = useDateText();
  return (
    <Card padded={false}>
      <ul className="divide-y divide-line">
        {rows.map(({ deal, view, roles }) => {
          const commodity = deal.commodity_id ? index.commodities.get(deal.commodity_id) : undefined;
          const stage = view?.stage;
          return (
            <li key={deal.deal_id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-[14.5px]">
              <div className="min-w-0">
                <Link href={routes.deal(deal.deal_id)} className="font-medium text-ink hover:text-accent hover:underline">
                  {deal.deal_reference}
                </Link>
                <div className="truncate text-[13.5px] text-muted">{[roles.map((r) => l(DEAL_ROLE_LABELS[r])).join(', '), commodity ? (lang === 'fr' ? commodity.name_fr : commodity.name_en) : deal.product_description, d(deal.agreement_date ?? deal.creation_date)].filter(Boolean).join(', ')}</div>
              </div>
              {deal.archived ? <Badge tone="na">{t('Archived', 'Archivée')}</Badge> : stage ? <Badge tone={stage === 'completed' ? 'ok' : stage === 'cancelled' ? 'na' : 'neutral'}>{label(ExecutionStage, stage, lang)}</Badge> : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Contracts({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const d = useDateText();
  const contracts = useMemo(() => companyContracts(index, company.company_id), [index, company.company_id]);
  if (!contracts.length) return <p className="text-[14.5px] text-muted">{t('No contract recorded.', 'Aucun contrat enregistré.')}</p>;
  return (
    <Card padded={false}>
      <div className="scroll-thin overflow-x-auto">
        <table className="w-full text-[14.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[13.5px] text-muted">
              <th className="px-4 py-2.5 font-medium">{t('Contract', 'Contrat')}</th>
              <th className="px-4 py-2.5 font-medium">{t('Status', 'Statut')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t('Quantity and price', 'Quantité et prix')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t('Value', 'Valeur')}</th>
            </tr>
          </thead>
          <tbody>
            {contracts.map((c) => {
              const tone: Tone = c.contract_status === 'signed' ? 'ok' : c.contract_status === 'superseded' || c.contract_status === 'cancelled' ? 'na' : 'wait';
              return (
                <tr key={c.contract_id} className="border-b border-line align-top last:border-0">
                  <td className="px-4 py-2.5">
                    <div className="whitespace-nowrap font-medium text-ink">
                      {c.contract_reference ?? '—'} {c.version_number > 1 ? <span className="text-[13px] font-normal text-muted">{t(`version ${c.version_number}`, `version ${c.version_number}`)}</span> : null}
                    </div>
                    <div className="whitespace-nowrap text-[13.5px] text-muted">
                      {label(ContractDirection, c.contract_direction, lang)}
                      {c.deal_id ? (
                        <>
                          {', '}
                          <Link href={routes.deal(c.deal_id, 'contracts')} className="hover:text-accent hover:underline">
                            {index.deals.get(c.deal_id)?.deal_reference ?? c.deal_id}
                          </Link>
                        </>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
                      <Dot tone={tone} />
                      {label(ContractStatus, c.contract_status, lang)}
                    </span>
                    {c.signed_date ? <span className="block text-[13.5px] text-muted">{t(`signed ${d(c.signed_date)}`, `signé le ${d(c.signed_date)}`)}</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-tabular">
                    {fmtQty(c.quantity, c.quantity_unit, lang)}
                    {c.unit_price !== null ? <span className="block text-[13.5px] text-muted">{fmtMoney(c.unit_price, c.currency, lang)}/{c.quantity_unit ?? ''}</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-tabular">{c.total_value !== null ? fmtMoney(c.total_value, c.currency, lang) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------- side column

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
    <Section
      id="contacts"
      className="scroll-mt-24"
      title={t('Contacts', 'Contacts')}
      action={
        <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
          {t('Add', 'Ajouter')}
        </Button>
      }
    >
      {list.length ? (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {list.map((c) => (
              <li key={c.contact_id} className={cx('px-4 py-3', c.archived && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <PhotoPicker target={{ kind: 'contact', row: c }} size={40} className="mr-1 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span className="truncate">{c.full_name}</span>
                      {c.archived ? <Badge tone="na">{t('Archived', 'Archivé')}</Badge> : null}
                    </div>
                    {c.position || c.role ? <div className="text-[14px] text-muted">{[c.position, c.role].filter(Boolean).join(', ')}</div> : null}
                    {speaks(c.preferred_language, t) ? <div className="text-[13.5px] text-muted">{speaks(c.preferred_language, t)}</div> : null}
                  </div>
                  <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEditing(c)} aria-label={t(`Edit ${c.full_name}`, `Modifier ${c.full_name}`)} title={t('Edit', 'Modifier')} />
                </div>
                {c.phone || c.whatsapp || c.email ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Channels c={c} company={company} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {archivedCount ? (
            <button type="button" onClick={() => setShowArchived((v) => !v)} className="w-full border-t border-line px-4 py-2 text-left text-[13.5px] text-muted hover:text-ink">
              {showArchived ? t('Hide archived contacts', 'Masquer les contacts archivés') : t(`Show ${archivedCount} archived contact(s)`, `Afficher ${archivedCount} contact(s) archivé(s)`)}
            </button>
          ) : null}
        </Card>
      ) : (
        <p className="text-[14.5px] text-muted">
          {t('No contact yet. Add the person you deal with to reach them in one tap.', 'Aucun contact pour l’instant. Ajoutez la personne avec qui vous traitez pour la joindre en un geste.')}
        </p>
      )}
      <ContactForm open={adding} onClose={() => setAdding(false)} companyId={company.company_id} />
      <ContactForm open={!!editing} onClose={() => setEditing(null)} companyId={company.company_id} contact={editing} />
    </Section>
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
    <Section title={t('Notes', 'Notes')} description={t('Only visible to you.', 'Visibles par vous seul.')}>
      <Card>
        {error ? (
          <div className="mb-3">
            <Notice tone="alert">{error}</Notice>
          </div>
        ) : null}
        <TextArea label={<span className="sr-only">{t('Internal notes', 'Notes internes')}</span>} rows={4} value={text} onChange={setText} placeholder={t('Negotiation habits, quality remarks, who decides…', 'Habitudes de négociation, remarques qualité, qui décide…')} />
        <div className="mt-2.5 flex items-center justify-end gap-3">
          {dirty ? <span className="text-[13.5px] text-wait">{t('Not saved yet', 'Pas encore enregistré')}</span> : null}
          <Button size="sm" variant={dirty ? 'primary' : 'secondary'} disabled={!dirty} onClick={save}>
            {t('Save notes', 'Enregistrer les notes')}
          </Button>
        </div>
      </Card>
    </Section>
  );
}

function Credit({ company }: { company: Company }) {
  const { t, lang } = useT();
  const { index } = useWorkspace();
  const rows = useMemo(() => customerExposure(index).filter((e) => e.company_id === company.company_id), [index, company.company_id]);
  if (!company.roles.includes('customer') && company.credit_limit === null && !rows.length) return null;
  return (
    <Section title={t('Credit', 'Crédit')} description={t('Unpaid invoices plus contracted sales not yet invoiced, per currency.', 'Factures impayées plus ventes contractées non encore facturées, par devise.')}>
      <Card>
        <div className="flex items-baseline justify-between gap-3 text-[14.5px]">
          <span className="text-muted">{t('Credit limit', 'Limite de crédit')}</span>
          <span className="font-tabular font-medium text-ink">{company.credit_limit !== null ? fmtMoney(company.credit_limit, company.credit_limit_currency, lang) : t('None recorded', 'Aucune enregistrée')}</span>
        </div>
        {rows.length ? (
          <ul className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
            {rows.map((e) => {
              const pct = e.usedPct;
              const bar = pct === null ? 'bg-info' : pct > 100 ? 'bg-alert' : pct >= 80 ? 'bg-wait' : 'bg-ok';
              return (
                <li key={e.currency} className="text-[14px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-muted">{t(`Exposure in ${e.currency}`, `Exposition en ${e.currency}`)}</span>
                    <span className="font-tabular font-semibold text-ink">{fmtMoney(e.total, e.currency, lang)}</span>
                  </div>
                  <div className="mt-0.5 text-[13.5px] text-muted">
                    <div>{t(`Unpaid invoices: ${fmtMoney(e.receivable, e.currency, lang)}`, `Factures impayées : ${fmtMoney(e.receivable, e.currency, lang)}`)}</div>
                    <div>{t(`Contracted, not yet invoiced: ${fmtMoney(e.unshippedSales, e.currency, lang)}`, `Contracté, pas encore facturé : ${fmtMoney(e.unshippedSales, e.currency, lang)}`)}</div>
                  </div>
                  {pct !== null ? (
                    <>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                        <div className={cx('h-full rounded-full', bar)} style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                      <div className={cx('mt-1 text-[13.5px]', pct > 100 ? 'font-semibold text-alert' : 'text-muted')}>{t(`${fmtNumber(pct, lang, 0)}% of the limit used`, `${fmtNumber(pct, lang, 0)} % de la limite utilisée`)}</div>
                    </>
                  ) : e.limit !== null ? (
                    <div className="mt-1 text-[13.5px] text-muted">{t(`Not compared with the limit: the limit is in ${e.limitCurrency ?? '?'} and no conversion is made.`, `Non comparé à la limite : elle est en ${e.limitCurrency ?? '?'} et aucune conversion n’est faite.`)}</div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-[13.5px] text-muted">{t('No open exposure.', 'Aucune exposition en cours.')}</p>
        )}
      </Card>
    </Section>
  );
}

function Deadlines({ company }: { company: Company }) {
  const { t, l, lang } = useT();
  const { index, today, settings } = useWorkspace();
  // Follow-ups and payments are listed under "Still to be done"; here only the voyage dates.
  const items = useMemo(() => companyDeadlines(index, company.company_id, today, settings).filter((d) => d.kind !== 'task' && d.kind !== 'payment'), [index, company.company_id, today, settings]);
  return (
    <Section title={t('Dates coming up', 'Dates à venir')} description={t('Loadings, cut-offs and arrivals in the next 45 days.', 'Chargements, clôtures et arrivées des 45 prochains jours.')}>
      {items.length ? (
        <ul className="flex flex-col gap-2.5">
          {items.slice(0, 8).map((d, i) => (
            <li key={i} className="flex items-start gap-3 text-[14px]">
              <span className={cx('w-16 shrink-0 font-tabular', d.overdue ? 'font-semibold text-alert' : 'text-ink-2')}>
                {fmtDate(d.date, lang, { withYear: false })}
                <span className={cx('block text-[12.5px] font-normal', d.overdue ? 'text-alert' : 'text-muted')}>{fmtRelative(d.date, today, lang)}</span>
              </span>
              <span className="min-w-0 flex-1 text-ink-2">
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
        <p className="text-[14px] text-muted">{t('No loading, cut-off or arrival in the next 45 days.', 'Aucun chargement, clôture ni arrivée d’ici 45 jours.')}</p>
      )}
    </Section>
  );
}

function Information({ company, onEdit }: { company: Company; onEdit: () => void }) {
  const { t, lang } = useT();
  const { workspace } = useWorkspace();
  const missing = [company.address, company.website, company.registration_details, company.products, company.payment_terms, company.currencies.length ? 'x' : null, company.email_domains.length ? 'x' : null].filter((v) => !v).length;
  return (
    <Section title={t('About the company', 'Fiche de la société')}>
      <DetailList
        columns={1}
        items={([
          { label: t('Other names used', 'Autres noms utilisés'), value: company.alternative_names.join(', ') },
          { label: t('Address', 'Adresse'), value: company.address },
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
          { label: t('E-mail domains', 'Domaines e-mail'), value: company.email_domains.join(', ') },
          { label: t('Credit limit', 'Limite de crédit'), value: company.credit_limit !== null ? fmtMoney(company.credit_limit, company.credit_limit_currency, lang) : null },
          {
            label: t('Drive folder', 'Dossier Drive'),
            value: (
              <span className="flex flex-col items-start gap-1.5">
                <Button size="sm" icon={<FolderOpen size={14} />} disabled title={t('Needs the server-hosted version', 'Nécessite la version hébergée sur serveur')}>
                  {t('Open in Google Drive', 'Ouvrir dans Google Drive')}
                </Button>
                <span className="text-[13.5px] text-muted">
                  {workspace === 'demo'
                    ? t('Demo: no real Drive folder exists for this fictional company.', 'Démo : aucun dossier Drive réel pour cette société fictive.')
                    : t('Google Drive is not connected in this browser-only version (see docs/SETUP.md). Documents are kept in this browser.', 'Google Drive n’est pas connecté dans cette version navigateur (voir docs/SETUP.md). Les documents restent dans ce navigateur.')}
                </span>
                {company.drive_folder_id ? <span className="font-mono text-[12.5px] text-faint">{company.drive_folder_id}</span> : null}
              </span>
            ),
          },
        ] as { label: string; value: ReactNode }[]).filter((it) => it.value !== null && it.value !== undefined && it.value !== '')}
      />
      {missing ? (
        <button type="button" onClick={onEdit} className="mt-3 text-[14px] text-accent hover:underline">
          {t(`Complete the record (${missing} detail${missing > 1 ? 's' : ''} missing)`, `Compléter la fiche (${missing} information${missing > 1 ? 's' : ''} manquante${missing > 1 ? 's' : ''})`)}
        </button>
      ) : null}
    </Section>
  );
}

// ---------------------------------------------------------------------------- page

function MoneyFigure({ m, label: text, hint }: { m: Map<string, number>; label: string; hint?: ReactNode }) {
  const { lang } = useT();
  const full = [...m.entries()].map(([c, v]) => fmtMoney(v, c, lang)).join(', ');
  return (
    <div title={full || undefined} className="min-w-0">
      <Figure
        value={
          m.size ? (
            [...m.entries()].map(([c, v]) => (
              <span key={c} className={cx('block whitespace-nowrap', m.size > 1 && 'text-[22px] leading-tight')}>
                {fmtMoney(v, c, lang, { compact: true })}
              </span>
            ))
          ) : (
            <span className="text-faint">—</span>
          )
        }
        label={text}
        hint={hint}
      />
    </div>
  );
}

export function CompanyProfile() {
  const { t, lang } = useT();
  const { index, allViews, today } = useWorkspace();
  const params = useSearchParams();
  const id = params?.get('id') ?? '';
  const rawTab = params?.get('tab') ?? null;
  const [editing, setEditing] = useState(false);
  const company = index.companies.get(id);

  const deals = useMemo(() => (company ? companyDeals(index, allViews, company.company_id) : []), [index, allViews, company]);
  const pays = useMemo(() => (company ? companyPayments(index, company.company_id) : []), [index, company]);
  const duePays = useMemo(() => pays.filter((p) => p.payment_status !== 'paid' && (p.amount_due === null || outstanding(p) > 0)), [pays]);
  const docs = useMemo(() => (company ? companyOutstandingDocuments(index, allViews, company.company_id) : []), [index, allViews, company]);
  const tasks = useMemo(
    () =>
      company
        ? index.db.tasks
            .filter((x) => x.related_company_id === company.company_id && !x.archived && (x.status === 'open' || x.status === 'snoozed'))
            .sort((a, b) => (isOverdue(b, today) ? 1 : 0) - (isOverdue(a, today) ? 1 : 0) || (effectiveDue(a) ?? '9999').localeCompare(effectiveDue(b) ?? '9999'))
        : [],
    [index, company, today],
  );

  // ?tab=… from older links: bring the matching section into view.
  useEffect(() => {
    const target = rawTab ? TAB_SECTION[rawTab] : undefined;
    if (!target || !company) return;
    const h = window.setTimeout(() => document.getElementById(target)?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(h);
  }, [rawTab, company]);

  if (!company)
    return (
      <EmptyState
        title={t('Company not found', 'Société introuvable')}
        action={
          <ButtonLink href={routes.companies()} icon={<ArrowLeft size={14} />}>
            {t('Back to partners', 'Retour aux partenaires')}
          </ButtonLink>
        }
      >
        {t('It may belong to the other workspace (demo or your own).', 'Elle appartient peut-être à l’autre espace (démo ou le vôtre).')}
      </EmptyState>
    );

  const mainRole = company.roles.find((r) => r === 'customer' || r === 'supplier' || r === 'freight_forwarder');
  const back = mainRole === 'customer' ? t('Customers', 'Clients') : mainRole === 'supplier' ? t('Suppliers', 'Fournisseurs') : mainRole === 'freight_forwarder' ? t('Freight forwarders', 'Transitaires') : t('All partners', 'Tous les partenaires');
  const overdue = tasks.filter((x) => isOverdue(x, today)).length;
  const active = deals.filter((d) => d.active);
  const past = deals.filter((d) => !d.active);
  const contacts = (index.contactsByCompany.get(company.company_id) ?? []).filter((c) => !c.archived);
  const lead = contacts.find((c) => c.phone || c.whatsapp || c.email) ?? null;
  const place = [company.city, company.country].filter(Boolean).join(', ');
  const owed = outstandingByCurrency(index, duePays, 'incoming');
  const owing = outstandingByCurrency(index, duePays, 'outgoing');
  const lateIn = duePays.filter((p) => p.payment_direction === 'incoming' && p.due_date && p.due_date < today).length;
  const nothingDue = !tasks.length && !duePays.length && !docs.length;

  return (
    <>
      <header className="mb-8">
        <Link href={routes.companies(mainRole)} className="mb-3 inline-flex items-center gap-1.5 text-[14px] text-muted hover:text-ink">
          <ArrowLeft size={14} /> {back}
        </Link>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <PhotoPicker target={{ kind: 'company', row: company }} size={64} />
            <div className="min-w-0">
              <h1 className="text-title font-medium tracking-[-0.025em] text-ink">
                {company.company_name}
                {company.archived ? (
                  <Badge tone="na" className="ml-2 align-middle">
                    {t('Archived', 'Archivée')}
                  </Badge>
                ) : null}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[14.5px] text-muted">
                {company.roles.length ? (
                  <span className="flex flex-wrap gap-1">
                    {company.roles.map((r) => (
                      <Badge key={r} tone="neutral">
                        {label(CompanyRole, r, lang)}
                      </Badge>
                    ))}
                  </span>
                ) : null}
                {place ? <span>{place}</span> : null}
                {speaks(company.preferred_language, t) ? <span>{speaks(company.preferred_language, t)}</span> : null}
              </div>
            </div>
          </div>
          <Button icon={<Pencil size={14} />} onClick={() => setEditing(true)} className="self-start">
            {t('Edit', 'Modifier')}
          </Button>
        </div>
        {lead ? (
          <div className="mt-5 flex flex-wrap items-center gap-2 sm:pl-16">
            <span className="mr-1 text-[14.5px] text-ink-2">
              <span className="font-medium text-ink">{lead.full_name}</span>
              {lead.position ? <span className="text-muted">, {lead.position}</span> : null}
            </span>
            <Channels c={lead} company={company} />
            {contacts.length > 1 ? (
              <a href="#contacts" className="text-[14px] text-muted hover:text-accent">
                {t(`and ${contacts.length - 1} other contact${contacts.length > 2 ? 's' : ''}`, `et ${contacts.length - 1} autre${contacts.length > 2 ? 's' : ''} contact${contacts.length > 2 ? 's' : ''}`)}
              </a>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="mb-12 grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <Figure value={active.length} label={t('Deals under way', 'Contrats en cours')} hint={deals.length > active.length ? t(`of ${deals.length} in all`, `sur ${deals.length} au total`) : undefined} />
        <Figure value={tasks.length} tone={overdue ? 'alert' : 'neutral'} label={t('Open follow-ups', 'Relances ouvertes')} hint={overdue ? t(`${overdue} overdue`, `dont ${overdue} en retard`) : tasks.length ? t('none overdue', 'aucune en retard') : undefined} />
        <MoneyFigure m={owed} label={t('They owe us', 'Ils nous doivent')} hint={lateIn ? <span className="text-alert">{t(`${lateIn} payment${lateIn > 1 ? 's' : ''} late`, `${lateIn} paiement${lateIn > 1 ? 's' : ''} en retard`)}</span> : undefined} />
        <MoneyFigure m={owing} label={t('We owe them', 'Nous leur devons')} />
      </div>

      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-12">
          <Section id="contrats" className="scroll-mt-24" title={t('Deals under way', 'Contrats en cours')} description={active.length ? t('Each line follows the deal from contract to payment.', 'Chaque ligne suit le contrat, de la signature au paiement.') : undefined}>
            {active.length ? (
              <Card padded={false}>
                <ul className="divide-y divide-line">
                  {active.map((d) => (
                    <DealRow key={d.deal.deal_id} d={d} showRole={new Set(deals.flatMap((x) => x.roles)).size > 1} />
                  ))}
                </ul>
              </Card>
            ) : (
              <p className="text-[14.5px] text-muted">{t('No open deal with this company.', 'Aucun contrat en cours avec cette société.')}</p>
            )}
          </Section>

          <Section id="a-faire" className="scroll-mt-24" title={t('Still to be done', 'Ce qui reste à faire')}>
            {nothingDue ? (
              <p className="text-[14.5px] text-muted">{t('Nothing outstanding: no follow-up, payment or document waiting.', 'Rien en attente : aucune relance, aucun paiement ni document.')}</p>
            ) : (
              <div className="flex flex-col gap-4">
                {tasks.length ? <FollowUps tasks={tasks} /> : null}
                {duePays.length ? <Payments payments={duePays} /> : null}
                {docs.length ? <Documents docs={docs} /> : null}
              </div>
            )}
          </Section>

          <Section id="performance" className="scroll-mt-24" title={t('Performance', 'Performance')} description={hasPerformance(company) ? t('From recorded dates only. Tap “?” to see how a figure is calculated and each case behind it.', 'Uniquement à partir des dates enregistrées. Touchez « ? » pour voir le calcul et chaque cas.') : undefined}>
            <CompanyPerformance company={company} />
          </Section>

          <Section id="historique" className="scroll-mt-24" title={t('History', 'Historique')}>
            <div className="flex flex-col gap-8">
              <div>
                <h3 className="mb-2 text-[14.5px] font-medium text-ink-2">{t('Messages and calls', 'Messages et appels')}</h3>
                <Communications company={company} />
              </div>
              {past.length ? (
                <div>
                  <h3 className="mb-2 text-[14.5px] font-medium text-ink-2">{t('Past deals', 'Contrats passés')}</h3>
                  <PastDeals rows={past} />
                </div>
              ) : null}
              <div>
                <h3 className="mb-2 text-[14.5px] font-medium text-ink-2">{t('Contracts', 'Contrats')}</h3>
                <Contracts company={company} />
              </div>
            </div>
          </Section>
        </div>

        <aside className="flex min-w-0 flex-col gap-10">
          <Contacts company={company} />
          <Deadlines company={company} />
          <Credit company={company} />
          <InternalNotes company={company} />
          <Information company={company} onEdit={() => setEditing(true)} />
        </aside>
      </div>

      <CompanyForm open={editing} onClose={() => setEditing(false)} company={company} />
    </>
  );
}
