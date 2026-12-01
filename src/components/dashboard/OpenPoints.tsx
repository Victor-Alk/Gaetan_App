'use client';
/**
 * "Open points": for each step of the trade, which records are waiting (unsigned contracts,
 * unconfirmed bookings, delayed shipments, missing documents, pending customer approvals,
 * overdue payments). Each block links to the matching filtered list.
 */
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ContractStatus, label } from '@/lib/domain/enums';
import type { Briefing } from '@/lib/engine/briefing';
import { companyName } from '@/lib/engine/dbIndex';
import { outstanding } from '@/lib/engine/reminders';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { bookingMatches, contractMatches, currentContractIds, delayReason, paymentMatches, shipmentMatches, shipmentsWithoutBooking } from '../lists/data';
import { Dot, type Tone } from '../ui/ui';

type Item = { key: string; text: ReactNode; href: string | null; tone: Tone };

function Block({ title, href, items, emptyText, max = 4 }: { title: string; href: string; items: Item[]; emptyText: string; max?: number }) {
  const { t } = useT();
  return (
    <div className="py-2.5 first:pt-0 last:pb-0">
      <Link href={href} className="group flex items-center justify-between gap-2 text-[12.5px] font-semibold text-ink-2 hover:text-accent">
        <span>
          {title} <span className="font-tabular font-normal text-muted">{items.length}</span>
        </span>
        <ArrowRight size={13} className="text-faint group-hover:text-accent" />
      </Link>
      {items.length ? (
        <ul className="mt-1 flex flex-col gap-0.5">
          {items.slice(0, max).map((i) => (
            <li key={i.key} className="flex items-start gap-2 text-[12.5px]">
              <Dot tone={i.tone} className="mt-[6px]" />
              {i.href ? (
                <Link href={i.href} className="min-w-0 flex-1 truncate text-ink-2 hover:text-accent hover:underline">
                  {i.text}
                </Link>
              ) : (
                <span className="min-w-0 flex-1 truncate text-ink-2">{i.text}</span>
              )}
            </li>
          ))}
          {items.length > max ? (
            <li className="pl-4 text-[12px]">
              <Link href={href} className="text-muted hover:text-accent">
                {t(`+ ${items.length - max} more`, `+ ${items.length - max} autre(s)`)}
              </Link>
            </li>
          ) : null}
        </ul>
      ) : (
        <div className="mt-0.5 pl-4 text-[12px] text-faint">{emptyText}</div>
      )}
    </div>
  );
}

export function OpenPoints({ briefing }: { briefing: Briefing }) {
  const { db, index, today, settings } = useWorkspace();
  const { t, l, lang } = useT();
  const ref = (id: string | null) => (id ? (index.deals.get(id)?.deal_reference ?? '') : '');

  const current = currentContractIds(index);
  const contracts: Item[] = db.contracts
    .filter((c) => !c.archived && contractMatches(c, 'unsigned', current, index))
    .map((c) => ({ key: c.contract_id, href: c.deal_id ? routes.deal(c.deal_id, 'contracts') : null, tone: 'wait' as Tone, text: `${c.contract_reference ?? ref(c.deal_id)} — ${label(ContractStatus, c.contract_status, lang)}` }));

  const bookings: Item[] = [
    ...db.bookings
      .filter((b) => !b.archived && bookingMatches(b, 'pending', index, today))
      .map((b) => ({ key: b.booking_id, href: b.deal_id ? routes.deal(b.deal_id, 'booking') : null, tone: 'wait' as Tone, text: `${ref(b.deal_id)} — ${companyName(index, b.freight_forwarder_id) || t('forwarder', 'transitaire')}${b.request_date ? `, ${t('requested', 'demandée le')} ${fmtDate(b.request_date, lang, { withYear: false })}` : ''}` })),
    ...shipmentsWithoutBooking(index).map((s) => ({ key: `nb-${s.shipment_id}`, href: s.deal_id ? routes.deal(s.deal_id, 'booking') : null, tone: 'na' as Tone, text: `${s.shipment_reference ?? ref(s.deal_id)} — ${t('no booking requested yet', 'aucune réservation demandée')}` })),
  ];

  const delayed: Item[] = db.shipments
    .filter((s) => !s.archived && shipmentMatches(s, 'delayed', index, today, settings))
    .map((s) => ({ key: s.shipment_id, href: routes.tracking(s.shipment_id), tone: 'alert' as Tone, text: `${s.shipment_reference ?? ref(s.deal_id)} — ${l(delayReason(s, today, settings))}` }));

  const section = (key: string) => briefing.sections.find((s) => s.key === key)?.lines ?? [];
  const missing: Item[] = section('missing_documents').map((x, i) => ({ key: `m${i}`, href: x.href, tone: x.tone === 'alert' ? 'alert' : 'wait', text: l(x.text) }));
  const approvals: Item[] = section('awaiting_approval').map((x, i) => ({ key: `a${i}`, href: x.href, tone: 'wait', text: l(x.text) }));

  const overduePay: Item[] = db.payments
    .filter((p) => paymentMatches(p, 'overdue', index, today))
    .map((p) => ({ key: p.payment_id, href: p.deal_id ? routes.deal(p.deal_id, 'payments') : routes.payments('overdue'), tone: 'alert' as Tone, text: `${ref(p.deal_id)} — ${fmtMoney(outstanding(p), p.currency, lang)} ${p.payment_direction === 'incoming' ? t('from', 'de') : t('to', 'à')} ${companyName(index, p.counterparty_id)}` }));

  return (
    <div className="divide-y divide-line">
      <Block title={t('Contracts not signed', 'Contrats non signés')} href={routes.contracts('unsigned')} items={contracts} emptyText={t('All current contracts are signed.', 'Tous les contrats en cours sont signés.')} />
      <Block title={t('Bookings not confirmed', 'Réservations non confirmées')} href={routes.bookings('pending')} items={bookings} emptyText={t('No booking waiting.', 'Aucune réservation en attente.')} />
      <Block title={t('Delayed shipments', 'Expéditions en retard')} href={routes.shipments('delayed')} items={delayed} emptyText={t('No delay recorded.', 'Aucun retard enregistré.')} />
      <Block title={t('Missing shipping documents', "Documents d'expédition manquants")} href={routes.documents('missing')} items={missing} emptyText={t('Nothing missing on loaded shipments.', 'Rien ne manque sur les expéditions chargées.')} />
      <Block title={t('Customer approval pending', 'Approbation client en attente')} href={routes.documents('awaiting_approval')} items={approvals} emptyText={t('No draft waiting for a customer.', 'Aucun document en attente du client.')} />
      <Block title={t('Overdue payments', 'Paiements en retard')} href={routes.payments('overdue')} items={overduePay} emptyText={t('No payment overdue.', 'Aucun paiement en retard.')} />
    </div>
  );
}
