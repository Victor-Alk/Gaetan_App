'use client';
/**
 * "Ce qui manque": the opening screen. One line per contract (or per lot) with what is missing, with
 * whom, since when, and one button. Nothing else lives here: figures, prices, maps and expenses have
 * their own sections. The red number in the menu is the number of lines under "Tout".
 */
import { CircleCheck, FileSearch, FileText, Loader2, MessageSquareText, Plus } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { unsnoozeLine } from '@/lib/actions/missing';
import { actionableTasks } from '@/lib/engine/briefing';
import { cachedOverview, goodsLine, HOLDER_LABELS, HOLDERS, linesFor, type Holder } from '@/lib/engine/missing';
import { dealSides } from '@/lib/engine/shortNames';
import { fmtDate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { TaskRow } from '../dashboard/TaskRow';
import { useGoogle } from '../google/GoogleProvider';
import { relativeTime } from '../google/state';
import { useNow } from '../google/SyncPill';
import { RecapDealDialog } from '../onboarding/RecapDealDialog';
import { Button, ButtonLink, EmptyState, Section, cx } from '../ui/ui';
import { BOARD_GRID, MissingRow } from './MissingRow';

/** "Mails lus il y a 12 min", or how to have them read. Nothing in the demonstration. */
function MailLine() {
  const { t, lang } = useT();
  const g = useGoogle();
  const now = useNow();
  if (!g.available) return null;
  const last = g.emailImport.last;
  const link = 'font-medium text-accent hover:underline';
  if (!g.configured) {
    return (
      <p className="mt-2 text-[14.5px] text-muted">
        {t('Your e-mails are not read yet.', 'Vos mails ne sont pas encore lus.')}{' '}
        <Link href={routes.settings('connections')} className={link}>
          {t('Connect my mailbox', 'Connecter ma boîte mail')}
        </Link>
      </p>
    );
  }
  const running = g.emailImport.running || g.phase === 'connecting';
  const stale = !last || now - Date.parse(last.at) > 60 * 60_000;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14.5px] text-muted">
      {running ? <Loader2 size={13} className="animate-spin text-info" /> : <span aria-hidden className={cx('size-2 rounded-full', stale ? 'bg-wait' : 'bg-ok')} />}
      <span>{running ? t('Reading your e-mails…', 'Lecture de vos mails…') : last ? t(`E-mails read ${relativeTime(last.at, now, lang)}`, `Mails lus ${relativeTime(last.at, now, lang)}`) : t('E-mails never read', 'Mails jamais lus')}</span>
      {running ? null : (
        <button type="button" className={link} onClick={() => void (g.phase === 'connected' ? g.importEmails() : g.phase === 'expired' ? g.reconnect() : g.connect())}>
          {g.phase === 'connected' ? t('Read my e-mails', 'Lire mes mails') : t('Reconnect Google', 'Reconnecter Google')}
        </button>
      )}
    </p>
  );
}

export function MissingBoard() {
  const { store, index, settings, today } = useWorkspace();
  const { t, l, lang } = useT();
  const [who, setWho] = useState<Holder | null>(null);
  const [showQuiet, setShowQuiet] = useState(false);
  const [recap, setRecap] = useState(false);
  const o = cachedOverview(index, today, settings);
  const lines = useMemo(() => linesFor(o.lines, who), [o, who]);
  const counts = useMemo(() => Object.fromEntries(HOLDERS.map((h) => [h, o.lines.filter((x) => x.items.some((i) => i.holder === h)).length])) as Record<Holder, number>, [o]);
  // His own reminders that belong to no contract (the others are lines above).
  const mine = useMemo(() => actionableTasks(index, today).filter((x) => !x.deal_id && x.rule_id !== 'expense_reimbursement' && x.rule_id !== 'expenses_to_claim'), [index, today]);

  const n = o.deals.length;
  const m = o.dealsWithLines;
  const sentence = !n
    ? t('No contract in progress.', 'Aucun contrat en cours.')
    : m
      ? t(`${n} contract${n > 1 ? 's' : ''} in progress. Something is missing on ${m}.`, `${n} contrat${n > 1 ? 's' : ''} en cours. Il manque quelque chose sur ${m}.`)
      : t(`${n} contract${n > 1 ? 's' : ''} in progress. Nothing is missing today.`, `${n} contrat${n > 1 ? 's' : ''} en cours. Il ne manque rien aujourd’hui.`);

  const chip = (active: boolean) => cx('inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-[15px] font-medium transition-colors sm:h-9 sm:px-3.5', active ? 'bg-accent-soft text-accent ring-1 ring-inset ring-accent/30' : 'bg-surface text-ink-2 ring-1 ring-inset ring-line hover:ring-line-strong');

  return (
    <div>
      <header className="mb-5">
        <h1 className="text-title font-semibold tracking-[-0.03em] text-ink">{t("What's missing", 'Ce qui manque')}</h1>
        <p className="mt-1 text-[16.5px] text-ink-2">{sentence}</p>
        <MailLine />
      </header>

      {!n ? (
        <div className="panel rounded-[var(--radius-card)]">
          <EmptyState
            icon={<FileText size={26} />}
            title={t('Start with your first contract', 'Commencez par votre premier contrat')}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="primary" icon={<MessageSquareText size={15} />} onClick={() => setRecap(true)}>
                  {t('From a message', 'Depuis un message')}
                </Button>
                <ButtonLink href={`${routes.deals()}?new=1`} icon={<Plus size={15} />}>
                  {t('New contract', 'Nouveau contrat')}
                </ButtonLink>
              </div>
            }
          >
            {t('Paste the WhatsApp message or e-mail that closes a deal. This screen will then tell you what is missing, and with whom.', 'Collez le message WhatsApp ou l’e-mail qui conclut une vente. Cet écran vous dira ensuite ce qui manque, et chez qui.')}
          </EmptyState>
        </div>
      ) : (
        <>
          {o.lines.length ? (
            <div role="group" aria-label={t('With whom', 'Chez qui')} className="scroll-thin -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              <button type="button" aria-pressed={who === null} onClick={() => setWho(null)} className={chip(who === null)}>
                {t('All', 'Tout')} <span className="font-tabular">{o.lines.length}</span>
              </button>
              {HOLDERS.map((h) => (
                <button key={h} type="button" aria-pressed={who === h} onClick={() => setWho(who === h ? null : h)} className={chip(who === h)}>
                  {l(HOLDER_LABELS[h])} <span className={cx('font-tabular', !counts[h] && 'text-muted')}>{counts[h]}</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="panel rounded-[var(--radius-card)]">
            {o.lines.length ? (
              <div aria-hidden className={cx('hidden border-b border-line px-5 py-2.5 text-[14px] text-muted lg:grid', BOARD_GRID)}>
                <span>{t('Contract', 'Contrat')}</span>
                <span>{t("What's missing", 'Ce qui manque')}</span>
                <span>{t('With whom', 'Chez qui')}</span>
                <span>{t('Since', 'Depuis')}</span>
              </div>
            ) : null}
            {lines.length ? (
              <ul aria-label={t("What's missing", 'Ce qui manque')}>
                {lines.map((line) => (
                  <MissingRow key={`${line.key}:${line.items[0].key}`} line={line} />
                ))}
              </ul>
            ) : (
              <EmptyState icon={<CircleCheck size={26} />} title={who ? t('Nothing is missing here.', 'Il ne manque rien de ce côté.') : t('Nothing is missing today.', 'Il ne manque rien aujourd’hui.')} />
            )}

            {o.unfiled.length ? (
              <Link href={routes.inbox()} className="flex items-center gap-3 border-t border-line px-4 py-3.5 text-[15px] text-ink-2 hover:bg-raised/60 sm:px-5">
                <FileSearch size={17} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1">{t(`${o.unfiled.length} received document${o.unfiled.length > 1 ? 's have' : ' has'} no contract yet`, `${o.unfiled.length} document${o.unfiled.length > 1 ? 's' : ''} reçu${o.unfiled.length > 1 ? 's' : ''} sans contrat pour l’instant`)}</span>
                <span className="shrink-0 font-medium text-accent">{t('File', 'Ranger')}</span>
              </Link>
            ) : null}

            {o.quiet.length || o.snoozed.length ? (
              <div className="border-t border-line px-4 py-3.5 text-[15px] text-muted sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <span>
                    {[
                      o.quiet.length ? t(`${o.quiet.length} contract${o.quiet.length > 1 ? 's wait' : ' waits'} for nothing today`, `${o.quiet.length} contrat${o.quiet.length > 1 ? 's n’attendent' : ' n’attend'} rien aujourd’hui`) : null,
                      o.snoozed.length ? t(`${o.snoozed.length} put aside`, `${o.snoozed.length} mis de côté`) : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                  <button type="button" aria-expanded={showQuiet} onClick={() => setShowQuiet((s) => !s)} className="shrink-0 font-medium text-accent hover:underline">
                    {showQuiet ? t('Hide', 'Masquer') : t('Show', 'Afficher')}
                  </button>
                </div>
                {showQuiet ? (
                  <ul className="mt-3 flex flex-col gap-2.5">
                    {o.snoozed.map((i) => {
                      const d = index.deals.get(i.dealId)!;
                      return (
                        <li key={i.key} className="flex flex-wrap items-baseline gap-x-2">
                          <Link href={routes.deal(d.deal_id)} className="font-medium text-ink-2 hover:text-accent hover:underline">
                            {dealSides(index, d, lang)}
                          </Link>
                          <span>{l(i.what)}</span>
                          <span>{t(`aside until ${fmtDate(i.hidden?.until, lang, { withYear: false })}`, `de côté jusqu’au ${fmtDate(i.hidden?.until, lang, { withYear: false })}`)}</span>
                          <button type="button" onClick={() => unsnoozeLine(store, i, today)} className="font-medium text-accent hover:underline">
                            {t('Bring back', 'Remettre')}
                          </button>
                        </li>
                      );
                    })}
                    {o.quiet.filter((d) => !o.snoozed.some((i) => i.dealId === d.deal_id)).map((d) => (
                      <li key={d.deal_id} className="flex flex-wrap items-baseline gap-x-2">
                        <Link href={routes.deal(d.deal_id)} className="font-medium text-ink-2 hover:text-accent hover:underline">
                          {dealSides(index, d, lang)}
                        </Link>
                        <span>
                          {goodsLine(index, d, null, lang)}, {d.deal_reference}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}

      {mine.length ? (
        <Section className="mt-8" title={t('My reminders', 'Mes rappels')}>
          <ul className="flex flex-col gap-2 sm:gap-0 sm:divide-y sm:divide-line sm:rounded-[var(--radius-card)] sm:panel">
            {mine.map((task) => (
              <TaskRow key={task.task_id} task={task} variant="full" />
            ))}
          </ul>
        </Section>
      ) : null}

      <RecapDealDialog open={recap} onClose={() => setRecap(false)} />
    </div>
  );
}
