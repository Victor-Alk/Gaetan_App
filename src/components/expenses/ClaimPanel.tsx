'use client';
/**
 * One reimbursement request as a panel.
 *  - Being prepared: the e-mail to the manager (TradeDesk never sends it), the Excel summary and
 *    the receipts to attach, then "J'ai envoyé la demande" or cancel.
 *  - Sent: "Avez-vous été remboursé ?" with Reimbursed (amount and date), Not yet (asks again a
 *    few working days later), Refused, and a reminder e-mail to the manager.
 *  - Settled: what was received and when.
 */
import { Ban, Check, ChevronDown, Clock3, Copy, FileSpreadsheet, FolderArchive, HandCoins, Mail, Send, Undo2, X } from 'lucide-react';
import Link from 'next/link';
import { zipSync } from 'fflate';
import { useMemo, useState, type ReactNode } from 'react';
import { DateField, NumberField, TextArea } from '@/components/ui/fields';
import { Modal, useToast } from '@/components/ui/overlay';
import { Button, Notice, cx } from '@/components/ui/ui';
import { cancelClaim, markClaimRejected, markClaimSent, notYetReimbursed, recordReimbursement, refreshClaimTotal } from '@/lib/actions/expenses';
import { addBusinessDays } from '@/lib/dates';
import type { ExpenseClaim } from '@/lib/domain/schemas';
import { claimEmail, claimReminderEmail, claimTotals, expensesOfClaim, expensesSheet, mailtoFor } from '@/lib/engine/expenses';
import { downloadBlob, downloadXlsx, safeFilename } from '@/lib/export/download';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import { workCalendar } from '@/lib/settings';
import { getFile } from '@/lib/store/persistence';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { CategoryIcon, ClaimStatusBadge, claimTone, ReceiptLink } from './common';

/** Mail links styled as the small buttons (a mailto: is a link, not a button). */
const LINK_QUIET = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[14px] font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink';
const LINK_PRIMARY = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-lagoon px-4 text-[14.5px] font-semibold text-on-solid shadow-[0_10px_28px_-14px_var(--color-accent)] transition-[filter] hover:brightness-110';

export function ClaimPanel({ claim }: { claim: ExpenseClaim }) {
  const { t, lang } = useT();
  const { db, store, settings, today } = useWorkspace();
  const toast = useToast();
  const [dialog, setDialog] = useState<'reimbursed' | 'rejected' | 'cancel' | null>(null);

  const expenses = useMemo(() => expensesOfClaim(db, claim.claim_id), [db, claim.claim_id]);
  const currency = claim.currency ?? settings.expenses.claim_currency ?? 'EUR';
  const totals = useMemo(() => claimTotals(expenses, currency, db.fxRates), [expenses, currency, db.fxRates]);
  const draft = claim.status === 'draft';
  const total = draft ? totals.total : claim.total_amount;
  const nextCheck = claim.status === 'sent' && claim.sent_date ? (claim.next_check_date ?? addBusinessDays(claim.sent_date, settings.expenses.reimbursement_check_bd, workCalendar(settings))) : null;
  const tone = claimTone(claim);
  const mlang = settings.expenses.manager_language;
  const who = claim.recipient_name || settings.manager_name || t('your manager', 'votre responsable');
  const d = (iso: string | null) => fmtDate(iso, lang, { withYear: !!iso && iso.slice(0, 4) !== today.slice(0, 4) });
  const withReceipt = expenses.filter((x) => x.receipt_id).length;
  const noReceipt = expenses.filter((x) => !x.receipt_id && !x.receipt_drive_id).length;

  const downloadSheet = () => downloadXlsx([expensesSheet(totals.lines, currency, mlang, claim.claim_reference)], claim.claim_reference);
  const downloadReceipts = async () => {
    const files: Record<string, Uint8Array> = {};
    let missing = 0;
    for (const x of expenses) {
      const f = x.receipt_id ? await getFile(x.receipt_id) : null;
      if (!f) {
        if (x.receipt_id || x.receipt_filename) missing++;
        continue;
      }
      const base = safeFilename(`${x.expense_date ?? ''} ${x.vendor ?? x.description ?? 'justificatif'}`).slice(0, 70);
      const ext = f.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? '';
      let name = `${base}${ext}`;
      for (let i = 2; files[name]; i++) name = `${base} (${i})${ext}`;
      files[name] = new Uint8Array(await f.data.arrayBuffer());
    }
    if (!Object.keys(files).length) {
      toast(t('No receipt of this request is stored in this browser.', 'Aucun justificatif de cette demande n’est enregistré dans ce navigateur.'), 'wait');
      return;
    }
    // PDFs and photos are already compressed: store them as they are.
    downloadBlob(zipSync(files, { level: 0 }) as BlobPart, safeFilename(`${claim.claim_reference} ${mlang === 'fr' ? 'justificatifs' : 'receipts'}.zip`), 'application/zip');
    if (missing) toast(t(`${missing} receipt(s) are not in this browser: attach them yourself.`, `${missing} justificatif(s) ne sont pas dans ce navigateur : joignez-les vous-même.`), 'wait');
  };

  const datesLine = (() => {
    if (draft) return t(`Prepared ${d(claim.prepared_date)} for ${who}`, `Préparée le ${d(claim.prepared_date)} pour ${who}`);
    const sent = t(`Sent ${d(claim.sent_date)} to ${who}`, `Envoyée le ${d(claim.sent_date)} à ${who}`);
    if (claim.status === 'sent') return sent;
    if (claim.status === 'rejected') return t(`${sent}, refused ${d(claim.reimbursed_date)}`, `${sent}, refusée le ${d(claim.reimbursed_date)}`);
    return t(`${sent}, reimbursed ${d(claim.reimbursed_date)}`, `${sent}, remboursée le ${d(claim.reimbursed_date)}`);
  })();

  return (
    <article className={cx('panel min-w-0 rounded-[var(--radius-card)]', claim.status === 'sent' && !!nextCheck && nextCheck <= today && 'ring-1 ring-inset ring-wait/30')}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pb-3 pt-4 sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-[17px] font-medium tracking-[-0.01em] text-ink">{claim.claim_reference}</h3>
            <ClaimStatusBadge claim={claim} tone={tone} />
          </div>
          <p className="mt-0.5 text-[14px] text-muted">{datesLine}</p>
        </div>
        <div className="text-right">
          <div className="whitespace-nowrap font-tabular text-[24px] font-medium leading-tight tracking-[-0.02em] text-ink">{fmtMoney(total, currency, lang)}</div>
          {claim.status === 'partly_reimbursed' ? (
            <div className="text-[13.5px] text-wait">{t(`${fmtMoney(claim.reimbursed_amount, currency, lang)} received`, `${fmtMoney(claim.reimbursed_amount, currency, lang)} reçus`)}</div>
          ) : claim.status === 'reimbursed' && claim.reimbursed_amount !== null && claim.reimbursed_amount !== total ? (
            <div className="text-[13.5px] text-muted">{t(`${fmtMoney(claim.reimbursed_amount, currency, lang)} received`, `${fmtMoney(claim.reimbursed_amount, currency, lang)} reçus`)}</div>
          ) : (
            <div className="text-[13.5px] text-muted">{t(`${expenses.length} expense${expenses.length > 1 ? 's' : ''}`, `${expenses.length} dépense${expenses.length > 1 ? 's' : ''}`)}</div>
          )}
        </div>
      </header>

      {draft ? <DraftSteps claim={claim} totals={totals} withReceipt={withReceipt} noReceipt={noReceipt} onSheet={downloadSheet} onReceipts={() => void downloadReceipts()} onCancel={() => setDialog('cancel')} /> : null}

      {claim.status === 'sent' ? (
        <div className="mx-4 mb-4 rounded-[var(--radius-control)] bg-sunken/70 px-4 py-3.5 ring-1 ring-inset ring-line sm:mx-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-[16px] font-medium text-ink">{t('Have you been reimbursed?', 'Avez-vous été remboursé ?')}</p>
            {nextCheck ? (
              <span className={cx('inline-flex items-center gap-1 text-[13.5px]', nextCheck <= today ? 'font-medium text-wait' : 'text-muted')}>
                <Clock3 size={13} />
                {nextCheck <= today ? t(`Asked since ${d(nextCheck)}`, `Question posée depuis le ${d(nextCheck)}`) : t(`TradeDesk will ask on ${d(nextCheck)}`, `TradeDesk vous le demandera le ${d(nextCheck)}`)}
              </span>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="subtle" icon={<HandCoins size={14} />} onClick={() => setDialog('reimbursed')}>
              {t('Reimbursed', 'Remboursé')}
            </Button>
            <Button
              size="sm"
              icon={<Clock3 size={14} />}
              onClick={() => {
                const next = notYetReimbursed(store, claim.claim_id, today, settings);
                toast(t(`Noted. TradeDesk will ask again on ${fmtDate(next, 'en', { withYear: false })}.`, `Noté. TradeDesk vous redemandera le ${fmtDate(next, 'fr', { withYear: false })}.`), 'info');
              }}
            >
              {t('Not yet', 'Pas encore')}
            </Button>
            <Button size="sm" variant="ghost" icon={<Ban size={14} />} onClick={() => setDialog('rejected')}>
              {t('Refused', 'Refusée')}
            </Button>
            <a href={mailtoFor(claimReminderEmail(claim, settings))} className={LINK_QUIET}>
              <Mail size={14} />
              {t('Remind my manager', 'Relancer mon responsable')}
            </a>
          </div>
        </div>
      ) : null}

      {claim.status === 'partly_reimbursed' && claim.total_amount !== null && claim.reimbursed_amount !== null ? (
        <div className="mx-4 mb-4 flex flex-wrap items-center justify-between gap-2 sm:mx-5">
          <p className="text-[14px] text-ink-2">{t(`${fmtMoney(claim.total_amount - claim.reimbursed_amount, currency, lang)} still missing.`, `Il manque encore ${fmtMoney(claim.total_amount - claim.reimbursed_amount, currency, lang)}.`)}</p>
          <a href={mailtoFor(claimReminderEmail(claim, settings))} className={LINK_QUIET}>
            <Mail size={14} />
            {t('Remind my manager', 'Relancer mon responsable')}
          </a>
        </div>
      ) : null}
      {claim.status === 'rejected' && claim.notes ? <p className="mx-4 mb-3 text-[14px] text-ink-2 sm:mx-5">{claim.notes}</p> : null}

      <ExpenseLines claim={claim} lines={totals.lines} currency={currency} open={draft} onSheet={draft ? null : downloadSheet} onReceipts={draft || !withReceipt ? null : () => void downloadReceipts()} />

      {dialog === 'reimbursed' ? <ReimbursedDialog claim={claim} total={total} currency={currency} onClose={() => setDialog(null)} /> : null}
      {dialog === 'rejected' ? <RejectedDialog claim={claim} onClose={() => setDialog(null)} /> : null}
      {dialog === 'cancel' ? (
        <Modal
          open
          width="sm"
          onClose={() => setDialog(null)}
          title={t('Cancel this request?', 'Annuler cette demande ?')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialog(null)}>
                {t('Keep it', 'La garder')}
              </Button>
              <Button
                variant="danger"
                icon={<Undo2 size={14} />}
                onClick={() => {
                  cancelClaim(store, claim.claim_id);
                  setDialog(null);
                  toast(t('Request cancelled: its expenses are to claim again.', 'Demande annulée : ses dépenses sont de nouveau à réclamer.'));
                }}
              >
                {t('Cancel the request', 'Annuler la demande')}
              </Button>
            </>
          }
        >
          <p className="text-[15px] text-ink-2">{t('Its expenses go back to “to claim”. Nothing has been sent to your manager.', 'Ses dépenses redeviennent « à réclamer ». Rien n’a été envoyé à votre responsable.')}</p>
        </Modal>
      ) : null}
    </article>
  );
}

function Step({ n, title, children }: { n: number; title: ReactNode; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3">
      <span aria-hidden className="mt-[1px] inline-flex size-6 items-center justify-center rounded-full bg-sunken text-[13px] font-semibold text-ink-2 ring-1 ring-inset ring-line-strong font-tabular">
        {n}
      </span>
      <div className="min-w-0">
        <h4 className="text-[15px] font-medium text-ink">{title}</h4>
        <div className="mt-2">{children}</div>
      </div>
    </li>
  );
}

function DraftSteps({
  claim,
  totals,
  withReceipt,
  noReceipt,
  onSheet,
  onReceipts,
  onCancel,
}: {
  claim: ExpenseClaim;
  totals: ReturnType<typeof claimTotals>;
  withReceipt: number;
  noReceipt: number;
  onSheet: () => void;
  onReceipts: () => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const { store, settings, today, db } = useWorkspace();
  const toast = useToast();
  const email = claimEmail({ claim, totals, settings, receipts: withReceipt > 0 });
  const mlang = settings.expenses.manager_language;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${email.subject}\n\n${email.body}`);
      toast(t('Subject and text copied.', 'Objet et texte copiés.'));
    } catch {
      toast(t('Copying is not allowed here: select the text by hand.', 'La copie n’est pas permise ici : sélectionnez le texte à la main.'), 'wait');
    }
  };
  const sent = () => {
    refreshClaimTotal(store, claim.claim_id, db.fxRates);
    markClaimSent(store, claim.claim_id, today);
    const check = addBusinessDays(today, settings.expenses.reimbursement_check_bd, workCalendar(settings));
    toast(t(`Request marked as sent. TradeDesk will ask you on ${fmtDate(check, 'en', { withYear: false })} whether you have been reimbursed.`, `Demande marquée envoyée. TradeDesk vous demandera le ${fmtDate(check, 'fr', { withYear: false })} si vous avez été remboursé.`));
  };
  return (
    <div className="border-t border-line px-4 py-4 sm:px-5">
      <ol className="flex flex-col gap-5">
        <Step n={1} title={t(`Check the e-mail (in ${mlang === 'fr' ? 'French' : 'English'})`, `Vérifiez l’e-mail (en ${mlang === 'fr' ? 'français' : 'anglais'})`)}>
          <div className="flex flex-col gap-2">
            {!email.to ? (
              <Notice tone="wait">{t('Your manager’s e-mail address is missing: add it in the settings on this page.', 'L’adresse e-mail de votre responsable manque : ajoutez-la dans les réglages de cette page.')}</Notice>
            ) : null}
            {totals.unconverted.length ? (
              <Notice tone="wait" title={t(`${totals.unconverted.length} expense(s) not in the total`, `${totals.unconverted.length} dépense(s) hors du total`)}>
                {t(`No exchange rate to ${totals.currency} is recorded for ${[...new Set(totals.unconverted.map((x) => x.currency))].join(', ')}. `, `Aucun taux vers ${totals.currency} n’est enregistré pour ${[...new Set(totals.unconverted.map((x) => x.currency))].join(', ')}. `)}
                <Link href={routes.settings('fx')} className="font-medium text-accent hover:underline">
                  {t('Add a rate', 'Ajouter un taux')}
                </Link>
              </Notice>
            ) : null}
            <div className="overflow-hidden rounded-[var(--radius-control)] bg-sunken/60 ring-1 ring-inset ring-line">
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-line px-3.5 py-2.5 text-[14px]">
                <dt className="text-muted">{t('To', 'À')}</dt>
                <dd className="min-w-0 break-words text-ink">{email.to ?? <span className="text-faint">—</span>}</dd>
                <dt className="text-muted">{t('Subject', 'Objet')}</dt>
                <dd className="min-w-0 break-words text-ink">{email.subject}</dd>
              </dl>
              <pre className="scroll-thin max-h-[30rem] overflow-auto whitespace-pre-wrap break-words px-3.5 py-3 font-sans text-[14.5px] leading-relaxed text-ink-2">{email.body}</pre>
            </div>
          </div>
        </Step>
        <Step n={2} title={t('Download the attachments', 'Téléchargez les pièces jointes')}>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<FileSpreadsheet size={14} />} onClick={onSheet}>
              {t('Excel summary', 'Tableau Excel')}
            </Button>
            <Button size="sm" icon={<FolderArchive size={14} />} disabled={!withReceipt} onClick={onReceipts}>
              {t(`Receipts (${withReceipt})`, `Justificatifs (${withReceipt})`)}
            </Button>
          </div>
          {noReceipt ? <p className="mt-1.5 text-[13.5px] text-muted">{t(`${noReceipt} expense(s) have no receipt stored in this browser.`, `${noReceipt} dépense(s) n’ont pas de justificatif enregistré dans ce navigateur.`)}</p> : null}
        </Step>
        <Step n={3} title={t('Send it from your mail program', 'Envoyez-le depuis votre messagerie')}>
          <div className="flex flex-wrap gap-2">
            <a href={mailtoFor(email)} className={LINK_PRIMARY}>
              <Send size={14} />
              {t('Open in my mail program', 'Ouvrir dans ma messagerie')}
            </a>
            <Button size="sm" className="h-9" icon={<Copy size={14} />} onClick={() => void copy()}>
              {t('Copy', 'Copier')}
            </Button>
          </div>
          <p className="mt-1.5 text-[13.5px] text-muted">{t('Attach the two downloaded files before sending. TradeDesk never sends anything itself.', 'Joignez les deux fichiers téléchargés avant d’envoyer. TradeDesk n’envoie jamais rien lui-même.')}</p>
        </Step>
        <Step n={4} title={t('Once it is sent', 'Une fois envoyé')}>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="subtle" className="h-9" icon={<Check size={14} />} onClick={sent}>
              {t('I have sent the request', 'J’ai envoyé la demande')}
            </Button>
            <Button size="sm" variant="ghost" className="h-9" icon={<X size={14} />} onClick={onCancel}>
              {t('Cancel', 'Annuler')}
            </Button>
          </div>
          <p className="mt-1.5 text-[13.5px] text-muted">
            {t(`TradeDesk will then ask you after ${settings.expenses.reimbursement_check_bd} working days whether you have been reimbursed.`, `TradeDesk vous demandera ensuite, après ${settings.expenses.reimbursement_check_bd} jours ouvrés, si vous avez été remboursé.`)}
          </p>
        </Step>
      </ol>
    </div>
  );
}

function ExpenseLines({ claim, lines, currency, open, onSheet, onReceipts }: { claim: ExpenseClaim; lines: ReturnType<typeof claimTotals>['lines']; currency: string; open: boolean; onSheet: (() => void) | null; onReceipts: (() => void) | null }) {
  const { t, lang } = useT();
  const { store, db, today } = useWorkspace();
  const toast = useToast();
  const draft = claim.status === 'draft';
  const remove = (id: string) => {
    if (lines.length <= 1) {
      cancelClaim(store, claim.claim_id);
      toast(t('Last expense removed: the request is cancelled.', 'Dernière dépense retirée : la demande est annulée.'));
      return;
    }
    store.update('expenses', id, { claim_id: null }, { actor: 'user', source: 'expenses' });
    refreshClaimTotal(store, claim.claim_id, db.fxRates);
  };
  return (
    <details open={open} className="group border-t border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[14.5px] text-ink-2 hover:text-ink sm:px-5 [&::-webkit-details-marker]:hidden">
        <span>{t(`The ${lines.length} expense${lines.length > 1 ? 's' : ''}`, `Les ${lines.length} dépense${lines.length > 1 ? 's' : ''}`)}</span>
        <ChevronDown size={16} className="text-muted transition-transform group-open:rotate-180" />
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {lines.map(({ expense: x, converted }) => (
          <li key={x.expense_id} className="flex items-start gap-3 px-4 py-2.5 sm:px-5">
            <CategoryIcon category={x.category} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="break-words text-[14.5px] text-ink">{[x.vendor, x.description].filter(Boolean).join(', ') || t('Expense', 'Dépense')}</div>
              <div className="flex flex-wrap items-center gap-x-3 text-[13.5px] text-muted">
                <span className="font-tabular">{fmtDate(x.expense_date, lang, { withYear: !!x.expense_date && x.expense_date.slice(0, 4) !== today.slice(0, 4) })}</span>
                <ReceiptLink expense={x} />
                {draft ? (
                  <button type="button" onClick={() => remove(x.expense_id)} className="text-muted hover:text-alert hover:underline">
                    {t('Remove from the request', 'Retirer de la demande')}
                  </button>
                ) : null}
              </div>
            </div>
            <div className="shrink-0 text-right leading-tight">
              <div className="whitespace-nowrap font-tabular text-[14.5px] text-ink">{fmtMoney(x.amount, x.currency, lang)}</div>
              {x.currency && x.currency !== currency && x.amount !== null ? (
                converted !== null ? (
                  <div className="whitespace-nowrap font-tabular text-[13px] text-muted">{t(`i.e. ${fmtMoney(converted, currency, lang)}`, `soit ${fmtMoney(converted, currency, lang)}`)}</div>
                ) : (
                  <div className="whitespace-nowrap text-[13px] text-wait">{t('no rate', 'pas de taux')}</div>
                )
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {onSheet || onReceipts ? (
        <div className="flex flex-wrap gap-1 border-t border-line px-3 py-2 sm:px-4">
          {onSheet ? (
            <Button size="sm" variant="ghost" icon={<FileSpreadsheet size={14} />} onClick={onSheet}>
              {t('Excel summary', 'Tableau Excel')}
            </Button>
          ) : null}
          {onReceipts ? (
            <Button size="sm" variant="ghost" icon={<FolderArchive size={14} />} onClick={onReceipts}>
              {t('Receipts', 'Justificatifs')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

function ReimbursedDialog({ claim, total, currency, onClose }: { claim: ExpenseClaim; total: number | null; currency: string; onClose: () => void }) {
  const { t, lang } = useT();
  const { store, today } = useWorkspace();
  const toast = useToast();
  const [amount, setAmount] = useState<number | null>(total);
  const [date, setDate] = useState<string | null>(today);
  const [error, setError] = useState<string | null>(null);
  const partial = total !== null && amount !== null && amount < total - 0.005;
  const save = () => {
    if (amount === null || amount <= 0 || !date) {
      setError(t('Enter the amount received and its date.', 'Saisissez le montant reçu et sa date.'));
      return;
    }
    const status = recordReimbursement(store, claim.claim_id, { amount, date });
    toast(status === 'reimbursed' ? t(`${claim.claim_reference} reimbursed.`, `${claim.claim_reference} remboursée.`) : t(`Partial reimbursement recorded for ${claim.claim_reference}.`, `Remboursement partiel enregistré pour ${claim.claim_reference}.`));
    onClose();
  };
  return (
    <Modal
      open
      width="sm"
      onClose={onClose}
      title={t(`Reimbursement of ${claim.claim_reference}`, `Remboursement de ${claim.claim_reference}`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button variant="primary" onClick={save}>
            {t('Record', 'Enregistrer')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <NumberField label={t('Amount received', 'Montant reçu')} value={amount} onChange={setAmount} suffix={currency} hint={total !== null ? t(`Requested: ${fmtMoney(total, currency, lang)}`, `Demandé : ${fmtMoney(total, currency, lang)}`) : undefined} />
        <DateField label={t('Received on', 'Reçu le')} value={date} onChange={setDate} />
        {partial ? <Notice tone="wait">{t(`Partial reimbursement: ${fmtMoney(total! - amount!, currency, lang)} will still be missing.`, `Remboursement partiel : il manquera ${fmtMoney(total! - amount!, currency, lang)}.`)}</Notice> : null}
        {error ? <Notice tone="alert">{error}</Notice> : null}
      </div>
    </Modal>
  );
}

function RejectedDialog({ claim, onClose }: { claim: ExpenseClaim; onClose: () => void }) {
  const { t } = useT();
  const { store, today } = useWorkspace();
  const toast = useToast();
  const [date, setDate] = useState<string | null>(today);
  const [note, setNote] = useState<string | null>(null);
  return (
    <Modal
      open
      width="sm"
      onClose={onClose}
      title={t(`${claim.claim_reference} refused`, `${claim.claim_reference} refusée`)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel', 'Annuler')}
          </Button>
          <Button
            variant="danger"
            disabled={!date}
            onClick={() => {
              markClaimRejected(store, claim.claim_id, date ?? today, note);
              toast(t('Request marked as refused.', 'Demande marquée refusée.'), 'info');
              onClose();
            }}
          >
            {t('Mark as refused', 'Marquer refusée')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3.5">
        <DateField label={t('Refused on', 'Refusée le')} value={date} onChange={setDate} />
        <TextArea label={t('Reason (optional)', 'Motif (facultatif)')} value={note} onChange={setNote} rows={3} />
      </div>
    </Modal>
  );
}
