/**
 * The Frais screens in every sending state, rendered to HTML in French and English without a real
 * Google account: what stops the automatic sending and how to fix it, what will leave and when,
 * a failed request, and the panel of one request with and without Gmail. Fictional data only.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExpenseSenderValue } from '@/components/expenses/ExpenseSender';
import { createClaim, markClaimSent } from '@/lib/actions/expenses';
import { blankRow } from '@/lib/domain/fields';
import { emptyDb, type Expense, type ExpenseClaim } from '@/lib/domain/schemas';
import { autoSendPlan, type SendBlocker } from '@/lib/engine/expenseSending';
import { DEFAULT_EXPENSE_SETTINGS, defaultSettings, type ExpenseSettings } from '@/lib/settings';
import { TradeStore, type NewRow } from '@/lib/store/store';

const TODAY = '2026-12-02';
const NOW = `${TODAY}T09:03:00.000Z`;
const ctx = { actor: 'user' as const, source: 'test' };
const state: { value: unknown } = { value: null };

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => '/expenses/' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement('a', { href, ...rest }, children) }));
vi.mock('@/lib/store/WorkspaceProvider', () => ({ useWorkspace: () => state.value }));

let ui: typeof import('@/components/expenses/ExpenseSender') & typeof import('@/components/expenses/SendingBanner') & typeof import('@/components/expenses/ClaimPanel') & typeof import('@/components/expenses/ExpenseSettingsPanel');
beforeAll(async () => {
  ui = {
    ...(await import('@/components/expenses/ExpenseSender')),
    ...(await import('@/components/expenses/SendingBanner')),
    ...(await import('@/components/expenses/ClaimPanel')),
    ...(await import('@/components/expenses/ExpenseSettingsPanel')),
  };
});

describe.each(['fr', 'en'] as const)('sending states (%s)', (lang) => {
  const tx = (en: string, fr: string) => (lang === 'fr' ? fr : en);

  function world(patch: Partial<ExpenseSettings> = {}, workspace: 'local' | 'demo' = 'local') {
    const store = new TradeStore(emptyDb(), { now: () => new Date(`${TODAY}T09:00:00.000Z`) });
    const settings = { ...defaultSettings(TODAY), language: lang, manager_name: 'Marc', expenses: { ...DEFAULT_EXPENSE_SETTINGS, manager_email: 'marc@example.com', sender_device: 'me', ...patch } };
    const add = (x: Partial<Expense> = {}) => store.insert('expenses', blankRow('expenses', { expense_date: TODAY, vendor: 'Hôtel Démo', amount: 100, currency: 'EUR', status: 'to_claim', ...x }) as unknown as NewRow<'expenses'>, ctx);
    const render = (el: ReactNode, sender: Partial<ExpenseSenderValue> = {}) => {
      const db = store.getDb();
      state.value = { workspace, db, store, settings, today: TODAY, updateSettings: () => {}, ops: {} };
      const blockers = sender.blockers ?? [];
      const value: ExpenseSenderValue = {
        available: workspace === 'local',
        deviceId: 'me',
        isSenderDevice: true,
        blockers,
        active: !blockers.length,
        canSendNow: !blockers.length,
        plan: autoSendPlan(db, settings.expenses, NOW, TODAY, sender.receiptHolds),
        nowIso: NOW,
        busy: false,
        sendClaim: async () => ({ status: 'already_sent', reference: '', to: '' }),
        sendExpenses: async () => ({ status: 'already_sent', reference: '', to: '' }),
        sendReminder: async () => ({ status: 'sent', nextCheck: TODAY }),
        allowSendingHere: async () => true,
        pause: () => () => {},
        receiptHolds: new Map(),
        receiptsToCopy: 0,
        receiptCopyError: null,
        ...sender,
      };
      return renderToString(createElement(ui.ExpenseSenderStateProvider, { value, children: el })).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'");
    };
    return { store, settings, add, render };
  }
  const banner = () => createElement(ui.SendingBanner);

  it('says what will leave, to whom and when', () => {
    const w = world();
    expect(w.render(banner())).toContain(tx('Automatic sending is on: your requests leave to Marc 10 min after the last expense saved.', 'Envoi automatique activé : vos demandes partent à Marc 10 min après la dernière dépense enregistrée.'));
    w.add();
    w.add({ vendor: 'Taxi', amount: 20 });
    const html = w.render(banner());
    expect(html).toContain(tx('Automatic sending in 7 min, to Marc', 'Envoi automatique dans 7 min, à Marc'));
    expect(html).toContain(tx('2 expenses, EUR 120', '2 dépenses, EUR 120'));
    expect(html).toContain(tx('Send now', 'Envoyer maintenant'));
  });

  it('explains each obstacle with the button that removes it, and what is waiting', () => {
    const w = world();
    w.add();
    const cases: [SendBlocker, string, string][] = [
      ['no_manager_email', tx('Who should receive your requests?', 'À qui envoyer vos demandes ?'), tx('in the settings on this page', 'dans les réglages de cette page')],
      ['google_not_configured', tx('Connect your Gmail', 'Connectez votre Gmail'), '/settings/?tab=connections'],
      ['no_sender_device', tx('only to marc@example.com', 'uniquement à marc@example.com'), tx('Send from this device', 'Envoyer depuis cet appareil')],
      ['other_device', tx('Your other device sends', 'Votre autre appareil envoie'), tx('Send from this one instead', 'Envoyer plutôt depuis celui-ci')],
      ['google_disconnected', tx('Reconnect Google to send', 'Reconnectez Google pour envoyer'), tx('Reconnect Google', 'Reconnecter Google')],
      ['send_not_allowed', tx('Gmail may not send yet', 'Gmail n’a pas encore l’autorisation d’envoyer'), tx('Allow sending', 'Autoriser l’envoi')],
    ];
    for (const [b, title, action] of cases) {
      const html = w.render(banner(), { blockers: [b] });
      expect(html, b).toContain(title);
      expect(html, b).toContain(action);
      expect(html, b).toContain(tx('Waiting to leave: 1 expense, EUR 100.', 'En attente de départ : 1 dépense, EUR 100.'));
    }
    // Nothing waiting: an hour-old Google connection is not a problem to show.
    expect(world().render(banner(), { blockers: ['google_disconnected'] })).not.toContain(tx('Reconnect Google', 'Reconnecter Google'));
  });

  it('shows failed requests, requests left to him and expenses held back', () => {
    const w = world();
    const auto = createClaim(w.store, [w.add().expense_id], w.settings, TODAY, [], ctx, { sendMethod: 'auto' });
    const his = createClaim(w.store, [w.add().expense_id], w.settings, TODAY, []);
    w.store.update('expenseClaims', auto.claim_id, { send_error: 'Gmail est indisponible.', send_attempted_at: NOW }, ctx);
    w.store.update('expenseClaims', his.claim_id, { send_error: 'Déjà dans vos messages envoyés.' }, ctx);
    w.add({ currency: 'USD' });
    const html = w.render(banner());
    expect(html).toContain(tx('NF-2026-001 has not left yet', 'NF-2026-001 n’est pas encore partie'));
    expect(html).toContain('Gmail est indisponible.');
    expect(html).toContain(tx('Try now', 'Réessayer maintenant'));
    expect(html).toContain(tx('NF-2026-002 needs you', 'NF-2026-002 vous attend'));
    expect(html).toContain('/expenses/?tab=claims');
    expect(html).toContain('USD → EUR');
    expect(html).toContain('/settings/?tab=fx');
  });

  it('says which receipts are missing here, and what to do on the device that has them', () => {
    const w = world();
    const photo = w.add({ receipt_id: 'h1', receipt_filename: 'IMG_1.jpg' });
    const lost = w.add({ receipt_id: 'h2', receipt_drive_id: 'd2' });
    w.add({ vendor: 'Taxi' });
    const receiptHolds = new Map([[photo.expense_id, 'receipt_elsewhere' as const], [lost.expense_id, 'receipt_unavailable' as const]]);
    const laptop = w.render(banner(), { receiptHolds });
    expect(laptop).toContain(tx('1 expense, EUR 100', '1 dépense, EUR 100'));
    expect(laptop).toContain(tx('1 expense waits for a receipt still on another device.', '1 dépense attend un justificatif resté sur un autre appareil.'));
    expect(laptop).toContain(tx('1 expense waits for a receipt that could not be read from your Drive.', '1 dépense attend un justificatif illisible dans votre Drive.'));

    expect(laptop.split(tx('Send without the receipt', 'Envoyer sans justificatif')).length - 1).toBe(2);
    expect(w.render(banner(), { receiptHolds, blockers: ['google_disconnected'] })).not.toContain(tx('Send without the receipt', 'Envoyer sans justificatif'));

    // The phone, which does not send: its photos help only once they are in Drive.
    const phone = w.render(banner(), { blockers: ['other_device', 'google_disconnected'], receiptsToCopy: 2 });
    expect(phone).toContain(tx('2 receipts are only on this device', '2 justificatifs ne sont que sur cet appareil'));
    expect(phone).toContain(tx('Reconnect Google', 'Reconnecter Google'));
    // The sending device needs no copy to attach its own receipts.
    expect(w.render(banner(), { receiptsToCopy: 2 })).not.toContain(tx('only on this device', 'que sur cet appareil'));
    const full = { fr: 'Votre espace Google Drive est plein.', en: 'Your Google Drive storage is full.' };
    expect(w.render(banner(), { receiptsToCopy: 2, receiptCopyError: full })).toContain(full[lang]);

    // A request made by hand says it too, and the e-mail marks the line.
    const claim = createClaim(w.store, [photo.expense_id], w.settings, TODAY, []);
    const html = w.render(createElement(ui.ClaimPanel, { claim }), { receiptHolds });
    expect(html).toContain(tx('1 receipt(s) still on another device', 'Un justificatif est resté sur un autre appareil'));
    expect(html).toContain('(justificatif non joint)');
    expect(html).toContain(tx('The Excel summary is attached, without a receipt.', 'Le tableau Excel est joint, sans justificatif.'));
  });

  it('sends nothing from the demo, and stays silent when he sends the requests himself', () => {
    expect(world({}, 'demo').render(banner(), { blockers: ['google_not_configured'] })).toContain(tx('This is the demo: nothing is sent.', 'Ceci est la démonstration : rien n’est envoyé.'));
    const manual = world({ sending: 'manual' });
    expect(manual.render(banner(), { blockers: ['manual'] })).toBe('');
    expect(manual.render(createElement(ui.ExpenseSettingsPanel))).toContain(tx('by yourself', 'par vous-même'));
    expect(world({ auto_schedule: 'weekly', auto_weekday: 5 }).render(createElement(ui.ExpenseSettingsPanel))).toContain(tx('automatic, every Friday', 'automatique, chaque vendredi'));
  });

  it('a request: Gmail button when it may send, his mail program otherwise, and the trace once sent', () => {
    const w = world();
    const draft = createClaim(w.store, [w.add({ receipt_id: 'h1' }).expense_id, w.add({ vendor: 'Taxi' }).expense_id], w.settings, TODAY, []);
    const panel = (c: ExpenseClaim) => createElement(ui.ClaimPanel, { claim: w.store.getDb().expenseClaims.find((x) => x.claim_id === c.claim_id)! });
    const withGmail = w.render(panel(draft));
    expect(withGmail).toContain(tx('Send with Gmail', 'Envoyer avec Gmail'));
    expect(withGmail).toContain(tx('Or send it yourself', 'Ou envoyez-la vous-même'));
    expect(withGmail).toContain('(justificatif non joint)'); // the taxi, in the preview of the French e-mail
    const without = w.render(panel(draft), { blockers: ['google_not_configured'], canSendNow: false, active: false });
    expect(without).not.toContain(tx('Send with Gmail', 'Envoyer avec Gmail'));
    expect(without).toContain(tx('Open in my mail program', 'Ouvrir dans ma messagerie'));
    expect(without).toContain(tx('I have sent the request', 'J’ai envoyé la demande'));

    markClaimSent(w.store, draft.claim_id, TODAY, ctx, { method: 'auto', gmailMessageId: 'm1', gmailThreadId: 't1' });
    const sent = w.render(panel(draft));
    expect(sent).toContain(tx('Sent automatically', 'Envoyée automatiquement'));
    expect(sent).toContain('https://mail.google.com/mail/u/0/#all/t1');
    expect(sent).toContain(tx('Remind my manager', 'Relancer mon responsable'));
  });
});
