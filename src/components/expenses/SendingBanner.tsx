'use client';
/**
 * Where the automatic sending of reimbursement requests stands, on both Frais screens:
 *  - what will leave, to whom and when, with "Envoyer maintenant";
 *  - what stops it (no address, Google not connected, permission missing…) and the one button that
 *    fixes it, with what will leave as soon as it is fixed;
 *  - requests whose sending failed, and expenses held back (no exchange rate, no amount, a receipt
 *    that is still on another device: he may send it without);
 *  - receipts of this device that are not in his Drive yet, when another device sends.
 * One quiet line when nothing is waiting. Nothing at all when he sends the requests himself.
 */
import { CircleAlert, RefreshCw, Send } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useGoogle } from '@/components/google/GoogleProvider';
import { Button, ButtonLink, Notice } from '@/components/ui/ui';
import { claimTotals } from '@/lib/engine/expenses';
import { nextSendText, type SendBlocker } from '@/lib/engine/expenseSending';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { routes } from '@/lib/routes';
import type { ExpenseSettings } from '@/lib/settings';
import { useWorkspace } from '@/lib/store/WorkspaceProvider';
import { useExpenseSender, useSendToast } from './ExpenseSender';

const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayName = (d: number, lang: 'fr' | 'en') => (lang === 'fr' ? DAYS_FR : DAYS_EN)[((d % 7) + 7) % 7];

/** "10 min après la dernière dépense enregistrée", "chaque lundi", "le 1er de chaque mois". */
export function scheduleText(e: ExpenseSettings, lang: 'fr' | 'en'): string {
  const fr = lang === 'fr';
  if (e.auto_schedule === 'weekly') return fr ? `chaque ${dayName(e.auto_weekday, 'fr')}` : `every ${dayName(e.auto_weekday, 'en')}`;
  if (e.auto_schedule === 'monthly') return fr ? 'le 1er de chaque mois' : 'on the 1st of each month';
  if (e.auto_delay_minutes < 1) return fr ? 'dès qu’une dépense est enregistrée' : 'as soon as an expense is saved';
  return fr ? `${e.auto_delay_minutes} min après la dernière dépense enregistrée` : `${e.auto_delay_minutes} min after the last expense saved`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

export function SendingBanner() {
  const { t, lang } = useT();
  const { db, settings, workspace } = useWorkspace();
  const sender = useExpenseSender();
  const google = useGoogle();
  const report = useSendToast();
  const e = settings.expenses;
  if (e.sending !== 'auto') return null;

  const who = settings.manager_name.trim() || e.manager_email || t('your manager', 'votre responsable');
  if (workspace !== 'local') {
    return (
      <div className="mb-8">
        <QuietLine>
          {t(
            'This is the demo: nothing is sent. In your own workspace, requests leave from your Gmail by themselves.',
            'Ceci est la démonstration : rien n’est envoyé. Dans votre espace, les demandes partent toutes seules depuis votre Gmail.',
          )}
        </QuietLine>
      </div>
    );
  }

  const { plan, blockers, busy } = sender;
  const currency = e.claim_currency || 'EUR';
  const total = fmtMoney(claimTotals(plan.ready, currency, db.fxRates).total, currency, lang);
  const readyText = plan.ready.length ? t(`${plural(plan.ready.length, 'expense', 'expenses')}, ${total}`, `${plural(plan.ready.length, 'dépense', 'dépenses')}, ${total}`) : null;
  const unsent = [...plan.retry, ...plan.waitingRetry];
  const waiting = plan.ready.length + unsent.length > 0;

  // -- something stops it
  const blocker = blockers[0];
  const setup: SendBlocker[] = ['no_manager_email', 'google_not_configured', 'no_sender_device', 'send_not_allowed'];
  let main: ReactNode;
  if (blocker && (waiting || setup.includes(blocker))) {
    const pending = [readyText, unsent.length ? unsent.map((c) => c.claim_reference).join(', ') : null].filter(Boolean).join(t(', and ', ', et '));
    const then = waiting ? t(` Waiting to leave: ${pending}.`, ` En attente de départ : ${pending}.`) : '';
    const connecting = google.phase === 'connecting';
    const here = (label: string, variant: 'primary' | 'secondary' = 'primary') => (
      <Button size="sm" variant={variant} disabled={connecting} onClick={() => void sender.allowSendingHere()}>
        {connecting ? t('Connecting…', 'Connexion…') : label}
      </Button>
    );
    const views: Record<Exclude<SendBlocker, 'manual'>, { title: string; text: string; action: ReactNode }> = {
      no_manager_email: {
        title: t('Who should receive your requests?', 'À qui envoyer vos demandes ?'),
        text: t('Add your manager’s e-mail address in the settings on this page.', 'Ajoutez l’adresse e-mail de votre responsable dans les réglages de cette page.'),
        action: null,
      },
      google_not_configured: {
        title: t('Connect your Gmail to send the requests', 'Connectez votre Gmail pour envoyer les demandes'),
        text: t('Until then, you can still prepare them and send them yourself.', 'En attendant, vous pouvez toujours les préparer et les envoyer vous-même.'),
        action: (
          <ButtonLink size="sm" variant="primary" href={routes.settings('connections')}>
            {t('Connect Gmail', 'Connecter Gmail')}
          </ButtonLink>
        ),
      },
      no_sender_device: {
        title: t('Allow sending from this device?', 'Autoriser l’envoi depuis cet appareil ?'),
        text: t(
          `Requests will leave from your Gmail ${scheduleText(e, 'en')}, only to ${e.manager_email}. Choose the device where TradeDesk is open most often: receipts added on the others reach it through your Drive.`,
          `Les demandes partiront de votre Gmail ${scheduleText(e, 'fr')}, uniquement à ${e.manager_email}. Choisissez l’appareil où TradeDesk est le plus souvent ouvert : les justificatifs ajoutés sur les autres lui parviennent par votre Drive.`,
        ),
        action: here(t('Send from this device', 'Envoyer depuis cet appareil')),
      },
      other_device: {
        title: t('Your other device sends the requests', 'Votre autre appareil envoie les demandes'),
        text: t('They leave when TradeDesk is open there, with Google connected.', 'Elles partent quand TradeDesk y est ouvert, avec Google connecté.'),
        action: here(t('Send from this one instead', 'Envoyer plutôt depuis celui-ci'), 'secondary'),
      },
      google_disconnected: {
        title: t('Reconnect Google to send', 'Reconnectez Google pour envoyer'),
        text: t('For your safety, Google access lasts about an hour.', 'Pour votre sécurité, l’accès Google dure environ une heure.'),
        action: here(t('Reconnect Google', 'Reconnecter Google')),
      },
      send_not_allowed: {
        title: t('Gmail may not send yet', 'Gmail n’a pas encore l’autorisation d’envoyer'),
        text: t('In the Google window, tick “Send email on your behalf”. TradeDesk uses it only for your requests to your manager.', 'Dans la fenêtre Google, cochez l’envoi d’e-mails en votre nom. TradeDesk ne s’en sert que pour vos demandes à votre responsable.'),
        action: here(t('Allow sending', 'Autoriser l’envoi')),
      },
    };
    const v = views[blocker as Exclude<SendBlocker, 'manual'>];
    main = (
      <Notice tone="wait" title={v.title} action={v.action}>
        {v.text}
        {then}
      </Notice>
    );
  } else if (!blocker && readyText) {
    const when = nextSendText(plan, sender.nowIso, lang) ?? '';
    main = (
      <Notice
        tone="info"
        title={busy ? t(`Sending to ${who}…`, `Envoi à ${who} en cours…`) : t(`Automatic sending ${when}, to ${who}`, `Envoi automatique ${when}, à ${who}`)}
        action={
          <Button size="sm" variant="primary" icon={<Send size={14} />} disabled={busy} onClick={() => void sender.sendExpenses(plan.ready.map((x) => x.expense_id)).then(report)}>
            {t('Send now', 'Envoyer maintenant')}
          </Button>
        }
      >
        {readyText}.{plan.schedule === 'on_save' ? t(' Adding or correcting an expense delays it a little.', ' Ajouter ou corriger une dépense retarde un peu l’envoi.') : ''}
      </Notice>
    );
  } else {
    main = <QuietLine>{t(`Automatic sending is on: your requests leave to ${who} ${scheduleText(e, 'en')}.`, `Envoi automatique activé : vos demandes partent à ${who} ${scheduleText(e, 'fr')}.`)}</QuietLine>;
  }

  // Handed over to him (already in Sent mail), or a send he asked for that failed.
  const his = db.expenseClaims.filter((c) => !c.archived && c.status === 'draft' && c.send_method !== 'auto' && c.send_error);

  const noRate = plan.held.filter((h) => h.reason === 'no_rate');
  const noAmount = plan.held.filter((h) => h.reason === 'no_amount');
  const elsewhere = plan.held.filter((h) => h.reason === 'receipt_elsewhere');
  const unavailable = plan.held.filter((h) => h.reason === 'receipt_unavailable');
  // The receipts of this phone are useful to the sending device only once they are in his Drive.
  const stuckHere = blockers.includes('other_device') && sender.receiptsToCopy > 0 && google.phase !== 'connected';
  const without = (list: typeof plan.held) =>
    sender.canSendNow ? (
      <button type="button" disabled={busy} onClick={() => void sender.sendExpenses(list.map((h) => h.expense.expense_id)).then(report)} className="font-medium text-accent hover:underline disabled:opacity-45">
        {t('Send without the receipt', 'Envoyer sans justificatif')}
      </button>
    ) : null;
  const pairs = [...new Set(noRate.map((h) => h.expense.currency).filter(Boolean))].map((c) => `${c} → ${currency}`).join(', ');

  return (
    <div className="mb-8 flex flex-col gap-2.5" aria-live="polite">
      {main}
      {stuckHere ? (
        <Notice
          tone="wait"
          title={t(`${plural(sender.receiptsToCopy, 'receipt is', 'receipts are')} only on this device`, sender.receiptsToCopy > 1 ? `${sender.receiptsToCopy} justificatifs ne sont que sur cet appareil` : 'Un justificatif n’est que sur cet appareil')}
          action={
            <Button size="sm" variant="primary" disabled={google.phase === 'connecting'} onClick={() => void google.reconnect()}>
              {google.phase === 'connecting' ? t('Connecting…', 'Connexion…') : t('Reconnect Google', 'Reconnecter Google')}
            </Button>
          }
        >
          {t('Reconnect Google to copy them to your Drive: your other device can then attach them.', 'Reconnectez Google pour les copier dans votre Drive : votre autre appareil pourra alors les joindre.')}
        </Notice>
      ) : sender.receiptCopyError ? (
        <Notice tone="wait" title={t('Receipts not copied to your Drive yet', 'Justificatifs pas encore copiés dans votre Drive')}>
          {sender.receiptCopyError[lang]} {t('TradeDesk tries again every 5 minutes.', 'TradeDesk réessaie toutes les 5 minutes.')}
        </Notice>
      ) : null}
      {!blocker
        ? unsent
            .filter((c) => c.send_error)
            .map((c) => (
              <Notice
                key={c.claim_id}
                tone="wait"
                title={t(`${c.claim_reference} has not left yet`, `${c.claim_reference} n’est pas encore partie`)}
                action={
                  <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} disabled={busy} onClick={() => void sender.sendClaim(c.claim_id).then(report)}>
                    {t('Try now', 'Réessayer maintenant')}
                  </Button>
                }
              >
                {c.send_error} {t('TradeDesk tries again every 10 minutes.', 'TradeDesk réessaie toutes les 10 minutes.')}
              </Notice>
            ))
        : null}
      {his.map((c) => (
        <Notice
          key={c.claim_id}
          tone="wait"
          title={t(`${c.claim_reference} needs you`, `${c.claim_reference} vous attend`)}
          action={
            <ButtonLink size="sm" href={routes.expenses('claims')}>
              {t('See the request', 'Voir la demande')}
            </ButtonLink>
          }
        >
          {c.send_error}
        </Notice>
      ))}
      {noRate.length ? (
        <HeldLine>
          {t(`${plural(noRate.length, 'expense waits', 'expenses wait')} for an exchange rate (${pairs}). `, `${plural(noRate.length, 'dépense attend', 'dépenses attendent')} un taux de change (${pairs}). `)}
          <Link href={routes.settings('fx')} className="font-medium text-accent hover:underline">
            {t('Add the rate', 'Ajouter le taux')}
          </Link>
        </HeldLine>
      ) : null}
      {elsewhere.length ? (
        <HeldLine>
          {t(
            `${plural(elsewhere.length, 'expense waits', 'expenses wait')} for a receipt still on another device. Open TradeDesk there with Google connected, or attach it here.`,
            `${plural(elsewhere.length, 'dépense attend', 'dépenses attendent')} un justificatif resté sur un autre appareil. Ouvrez-y TradeDesk avec Google connecté, ou joignez-le ici.`,
          )}{' '}
          {without(elsewhere)}
        </HeldLine>
      ) : null}
      {unavailable.length ? (
        <HeldLine>
          {t(
            `${plural(unavailable.length, 'expense waits', 'expenses wait')} for a receipt that could not be read from your Drive. TradeDesk tries again every 10 minutes; if it was deleted there, attach it again.`,
            `${plural(unavailable.length, 'dépense attend', 'dépenses attendent')} un justificatif illisible dans votre Drive. TradeDesk réessaie toutes les 10 minutes ; s’il y a été supprimé, joignez-le de nouveau.`,
          )}{' '}
          {without(unavailable)}
        </HeldLine>
      ) : null}
      {noAmount.length ? <HeldLine>{t(`${plural(noAmount.length, 'expense has', 'expenses have')} no amount yet: complete it in the list.`, `${plural(noAmount.length, 'dépense n’a', 'dépenses n’ont')} pas encore de montant : complétez-la dans la liste.`)}</HeldLine> : null}
    </div>
  );
}

function QuietLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-[14.5px] text-ink-2">
      <Send size={14} className="mt-[3px] shrink-0 text-muted" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function HeldLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 px-1 text-[14.5px] text-ink-2">
      <CircleAlert size={14} className="mt-[3px] shrink-0 text-wait" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
