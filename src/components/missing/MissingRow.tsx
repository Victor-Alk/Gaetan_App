'use client';
/**
 * One line of "Ce qui manque": the contract, what is missing (in bold, never cut), with whom, since
 * when, and one button. The "…" menu says it arrived another way, puts the line aside or takes it
 * off. The whole line opens the contract at the right place. Used on the opening screen (`board`)
 * and on a contract's own page (`deal`, without the contract column).
 */
import { BellOff, Check, MessageSquare, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { isFirstStep, messagePrepared, noteLine, resolveOptions, snoozeLine, type ResolveOption } from '@/lib/actions/missing';
import { cancelTask, completeTask, snoozeOptions, snoozeTask } from '@/lib/actions/tasks';
import { chasedText, goodsLine, HOLDER_LABELS, tabFor, waitText, type MissingItem, type MissingLine } from '@/lib/engine/missing';
import { dealSides } from '@/lib/engine/shortNames';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { ActionMenu, ReasonDialog, type MenuItem } from '../deals/common';
import { FollowUpComposer } from '../shared/FollowUpComposer';
import { useToast } from '../ui/overlay';
import { cx } from '../ui/ui';
import { DismissDialog, ResolveDialog } from './ResolveDialog';

const BTN = 'relative z-10 inline-flex h-11 min-w-[102px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 text-[15px] font-semibold transition-colors sm:h-9 sm:text-[14.5px]';
const FILLED = 'bg-accent text-on-solid hover:brightness-110';
const OUTLINE = 'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-raised hover:ring-accent/50';

/** The columns of the opening screen on a laptop (the header of the list uses them too). */
export const BOARD_GRID = 'lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)_minmax(0,0.78fr)_minmax(0,0.76fr)_142px] lg:gap-x-5';

const lowerFirst = (s: string) => (/^[A-ZÀ-Þ][a-zà-ÿ]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

export function MissingRow({ line, variant = 'board' }: { line: MissingLine; variant?: 'board' | 'deal' }) {
  const { store, index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const toast = useToast();
  const item = line.items[0];
  const [composing, setComposing] = useState<'main' | 'supplier' | null>(null);
  const [resolving, setResolving] = useState<ResolveOption | null>(null);
  const [dismissing, setDismissing] = useState(false);

  const deal = line.deal;
  const sides = `${dealSides(index, deal, lang)}${line.lot ? `, ${l(line.lot)}` : ''}`;
  const goods = goodsLine(index, deal, line.shipment, lang);
  const what = l(item.what);
  const holder = l(HOLDER_LABELS[item.holder]);
  const wait = waitText(item, today, lang);
  const chased = chasedText(item, today, lang);
  const red = item.late && !item.chaseFresh;
  const options = resolveOptions(item, index);
  const task = item.kind === 'reminder' && item.entityId ? index.db.tasks.find((x) => x.task_id === item.entityId) : undefined;
  const title = `${sides} : ${what}`;
  const done = (m: string) => toast(m);

  const act = () => {
    switch (item.action.type) {
      case 'message':
        return setComposing('main');
      case 'record':
        return setResolving(options[0] ?? null);
      case 'done':
        if (task) completeTask(store, task, today);
        else noteLine(store, item.key, { off: today, why: 'done' }, today);
        return toast(t('Done', 'Fait'));
    }
  };

  const day = (iso: string) => fmtDate(iso, lang, { withYear: false });
  const menu: (MenuItem | false)[] =
    item.kind === 'received'
      ? []
      : [
          ...options.filter((o) => item.action.type !== 'record' || o !== options[0]).map((o) => ({ label: l(o.menu), icon: <Check size={14} />, onClick: () => setResolving(o) })),
          item.kind === 'finals_to_bank' && !!item.companyId && { label: t('Ask the supplier', 'Demander au fournisseur'), icon: <MessageSquare size={14} />, onClick: () => setComposing('supplier') },
          ...snoozeOptions(today, settings).map((o) => ({
            label: t(`Remind me on ${day(o.date)}`, `Me le rappeler le ${day(o.date)}`),
            icon: <BellOff size={14} />,
            onClick: () => {
              if (task) snoozeTask(store, task, o.date);
              else snoozeLine(store, item, o.date, today);
              toast(t(`Put aside until ${day(o.date)}`, `Mis de côté jusqu’au ${day(o.date)}`));
            },
          })),
          { label: t('No longer needed…', 'Plus nécessaire…'), icon: <XCircle size={14} />, tone: 'danger', onClick: () => setDismissing(true) },
        ];

  const filled = item.holder === 'me' && item.action.type !== 'done' && item.kind !== 'internal_signature';
  const button =
    item.action.href ? (
      <Link href={item.action.href} className={cx(BTN, filled ? FILLED : OUTLINE)}>
        {l(item.action.label)}
        <span className="sr-only"> : {title}</span>
      </Link>
    ) : (
      <button type="button" onClick={act} className={cx(BTN, filled ? FILLED : OUTLINE)}>
        {l(item.action.label)}
        <span className="sr-only"> : {title}</span>
      </button>
    );

  const others = line.items.slice(1);
  const board = variant === 'board';
  const href = routes.deal(deal.deal_id, tabFor(item.kind));

  const body = (
    <div className="min-w-0">
      <p className="text-[16.5px] font-semibold leading-snug text-ink sm:text-[16px]">
        {board ? what : (
          <Link href={href} className="after:absolute after:inset-0 after:content-[''] hover:text-accent">
            {what}
            {line.lot ? <span className="font-normal text-muted">, {l(line.lot)}</span> : null}
          </Link>
        )}
      </p>
      {item.detail ? <p className="mt-0.5 text-[14px] leading-snug text-muted">{l(item.detail)}</p> : null}
      {board && others.length ? (
        <ul className="mt-0.5 text-[14px] leading-snug text-muted">
          {others.slice(0, 2).map((o) => (
            <li key={o.key}>
              {t('also: ', 'aussi : ')}
              {lowerFirst(l(o.what))}
              {o.late && !o.chaseFresh ? <span className="font-medium text-alert">, {waitText(o, today, lang)}</span> : o.deadline === today ? `, ${waitText(o, today, lang)}` : null}
            </li>
          ))}
          {others.length > 2 ? <li>{t(`and ${others.length - 2} more`, `et ${others.length - 2} autre${others.length > 3 ? 's' : ''}`)}</li> : null}
        </ul>
      ) : null}
    </div>
  );

  const whoLine = <span className={item.holder === 'me' ? 'font-semibold text-accent' : 'text-ink'}>{holder}</span>;

  return (
    <li
      data-missing={item.kind}
      data-deal={deal.deal_reference}
      className={cx(
        'group relative border-b border-line px-4 py-3.5 transition-colors last:border-0 sm:px-5 sm:hover:bg-raised/60',
        board
          ? cx('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 lg:py-3', BOARD_GRID)
          : 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.62fr)_142px] sm:gap-x-5',
      )}
    >
      {board ? (
        <div className="min-w-0 max-lg:col-start-1">
          <Link href={href} className="text-[14.5px] text-muted after:absolute after:inset-0 after:content-[''] group-hover:text-accent lg:text-[15.5px] lg:font-semibold lg:text-ink">
            {sides}
          </Link>
          <p className="mt-0.5 hidden text-[14px] text-muted lg:block">
            {goods}
            {goods ? ', ' : ''}
            <span className="whitespace-nowrap">{deal.deal_reference}</span>
          </p>
        </div>
      ) : null}
      <div className="min-w-0 max-lg:col-start-1">{body}</div>

      {/* Wide screens: who and since when in their own columns. */}
      {board ? (
        <div className="hidden min-w-0 text-[15px] lg:block">
          {whoLine}
          {item.who ? <p className="mt-0.5 text-[14px] leading-snug text-muted">{l(item.who)}</p> : null}
        </div>
      ) : null}
      <div className={cx('min-w-0 text-[15px]', board ? 'hidden lg:block' : 'hidden sm:block')}>
        {board ? null : (
          <p>
            {whoLine}
            {item.who ? <span className="text-muted">, {l(item.who)}</span> : null}
          </p>
        )}
        <p className={cx(red ? 'font-semibold text-alert' : item.soon ? 'font-semibold text-wait' : 'text-ink')}>{wait}</p>
        {chased || item.sinceNote ? <p className="mt-0.5 text-[14px] leading-snug text-muted">{chased ?? l(item.sinceNote)}</p> : null}
      </div>

      {/* Phones and narrow windows: one short sentence under what is missing. */}
      <p className={cx('mt-1 text-[14.5px] text-ink-2 max-lg:col-start-1', board ? 'lg:hidden' : 'sm:hidden')}>
        {whoLine}
        {wait ? <span className={cx(red ? 'font-semibold text-alert' : item.soon ? 'font-semibold text-wait' : undefined)}>, {wait}</span> : null}
        {chased ? <span className="text-muted">, {chased}</span> : null}
      </p>

      <div className={cx('z-10 flex items-center justify-end gap-1 has-[[aria-expanded=true]]:z-40', board ? 'max-lg:col-start-2 max-lg:row-start-1 max-lg:row-end-5 max-lg:flex-col max-lg:gap-1.5' : 'max-sm:col-start-2 max-sm:row-start-1 max-sm:row-end-3 max-sm:flex-col')}>
        {button}
        {menu.length ? <ActionMenu variant="ghost" items={menu} /> : <span className={cx('hidden w-8', board ? 'lg:block' : 'sm:block')} />}
      </div>

      {composing ? (
        <FollowUpComposer
          open
          onClose={() => setComposing(null)}
          deal={deal}
          kind={composing === 'supplier' ? 'send_documents_to_bank' : (item.action.message ?? null)}
          companyId={item.kind === 'internal_signature' ? null : item.companyId}
          line={{
            focus: { shipmentId: item.shipmentId, entityType: ENTITY[item.kind] ?? null, entityId: item.kind === 'corrections' ? (item.docIds[0] ?? null) : item.entityId },
            choose: composing === 'main' ? item.action.choose : undefined,
            recordLabel: composing === 'main' && isFirstStep(item) ? (item.kind === 'drafts_to_send' ? t('Note the documents as sent to the customer today', 'Noter les documents comme envoyés au client aujourd’hui') : t('Note the booking as requested today', 'Noter le booking comme demandé aujourd’hui')) : undefined,
            onPrepared: (companyId, record) => {
              if (composing === 'supplier') return;
              messagePrepared(store, item, companyId, record, today);
              toast(isFirstStep(item) ? (record ? t('Noted. The answer is now awaited.', 'C’est noté. On attend maintenant la réponse.') : t('Message prepared', 'Message préparé')) : t('Chase noted. The line stays until it arrives.', 'Relance notée. La ligne reste jusqu’à ce que ça arrive.'));
            },
          }}
        />
      ) : null}
      {resolving ? <ResolveDialog item={item} option={resolving} title={title} onClose={() => setResolving(null)} onDone={done} /> : null}
      {dismissing && task ? <ReasonDialog title={t('No longer needed', 'Plus nécessaire')} description={title} confirmLabel={t('Take it off the list', 'Retirer de la liste')} danger onConfirm={(r) => cancelTask(store, task, r)} onClose={() => setDismissing(false)} /> : null}
      {dismissing && !task ? <DismissDialog item={item} title={title} onClose={() => setDismissing(false)} onDone={done} /> : null}
    </li>
  );
}

/** The record the message speaks about (engine/correspondence.ts). */
const ENTITY: Partial<Record<MissingItem['kind'], string>> = {
  internal_signature: 'contracts',
  counterparty_signature: 'contracts',
  booking_awaited: 'bookings',
  booking_request_to_send: 'bookings',
  corrections: 'documents',
  payment_in: 'payments',
};
