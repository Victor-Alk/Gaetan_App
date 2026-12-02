/**
 * Automatic sending of expense requests in a real browser against the static build, with a fake
 * Google sign-in and a simulated Gmail (no Google account is involved). The clock is moved by the
 * test. Fictional data only.
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import PostalMime from 'postal-mime';
import { addExpense, BOSS, CORS, fakeSignIn, managerSettings, saveClientId } from './google';
import { open, trackErrors } from './helpers';

type Gmail = { sent: string[]; fail: boolean };

/** His own (empty) workspace, a Google sign-in that always says yes, and a simulated Gmail. */
async function googleWorld(context: BrowserContext): Promise<Gmail> {
  const gmail: Gmail = { sent: [], fail: false };
  await fakeSignIn(context);
  // Drive and Sheets refuse: sending must not depend on them.
  await context.route(/googleapis\.com/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.hostname === 'openidconnect.googleapis.com') return json(200, { email: 'gaetan.fictif@example.com' });
    if (url.hostname !== 'gmail.googleapis.com') return json(403, { error: { code: 403, message: 'not in this test', errors: [{ reason: 'forbidden' }] } });
    if (url.pathname.endsWith('/messages/send')) {
      if (gmail.fail) return json(503, { error: { code: 503, message: 'down' } });
      gmail.sent.push(req.postData() ?? '');
      return json(200, { id: `m${gmail.sent.length}`, threadId: `t${gmail.sent.length}`, labelIds: ['SENT'] });
    }
    return json(200, { messages: [] });
  });
  return gmail;
}

test('a saved expense leaves by itself to the manager, receipts attached, once', async ({ page, context }) => {
  const errors = trackErrors(page);
  const gmail = await googleWorld(context);
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await open(page, '/expenses/');
  await expect(page.getByText('À qui envoyer vos demandes ?')).toBeVisible();
  await managerSettings(page);
  await expect(page.getByRole('link', { name: 'Connecter Gmail' })).toBeVisible();

  await page.clock.runFor(1_000); // saved
  await saveClientId(page);
  await expect(page.getByText(`uniquement à ${BOSS}`)).toBeVisible();
  await page.getByRole('button', { name: 'Envoyer depuis cet appareil' }).click();
  await expect(page.getByText(/Envoi automatique activé/)).toBeVisible();

  await addExpense(page, 'Hôtel Fictif', '120');
  await expect(page.getByText('Dépense enregistrée. Envoi automatique dans 10 min, à Marc Béché.')).toBeVisible();
  await page.clock.fastForward('05:00');
  await addExpense(page, 'Taxi Fictif', '15', false);
  await page.clock.fastForward('06:00');
  expect(gmail.sent).toHaveLength(0); // the second expense pushed it back
  await expect(page.getByText(/Envoi automatique dans \d+ min, à Marc Béché/).first()).toBeVisible();

  await page.clock.fastForward('06:00');
  await expect.poll(() => gmail.sent.length).toBe(1);
  const m = await PostalMime.parse(gmail.sent[0]);
  expect(m.to).toEqual([{ address: BOSS, name: 'Marc Béché' }]);
  expect(m.from?.address).toBe('gaetan.fictif@example.com');
  expect(m.subject).toBe('Note de frais NF-2026-001 (EUR 135)');
  expect(m.text).toMatch(/Taxi Fictif.*justificatif non joint/);
  expect(m.attachments.map((a) => a.filename)).toEqual(['NF-2026-001.xlsx', '2026-12-02 Hôtel Fictif.png']);

  await page.clock.fastForward('30:00');
  expect(gmail.sent).toHaveLength(1);
  await page.goto('/expenses/?tab=claims');
  await expect(page.getByText(/Envoyée automatiquement le .* à Marc Béché/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voir dans Gmail' })).toHaveAttribute('href', 'https://mail.google.com/mail/u/0/#all/t1');
  expect(errors, errors.join('\n')).toEqual([]);
});

test('when Gmail is down the request waits, says why, and leaves later', async ({ page, context }) => {
  const gmail = await googleWorld(context);
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await open(page, '/expenses/');
  await managerSettings(page);
  await page.clock.runFor(1_000);
  await saveClientId(page);
  await page.getByRole('button', { name: 'Envoyer depuis cet appareil' }).click();
  await addExpense(page, 'Hôtel Fictif', '120', false);
  gmail.fail = true;
  await page.getByRole('button', { name: 'Envoyer maintenant' }).click();
  // His own click: the request stays in preparation with the reason, and he sends it again.
  await expect(page.getByText(/Rien n’a été envoyé\. Gmail est momentanément indisponible/)).toBeVisible();
  await expect(page.getByText('NF-2026-001 vous attend')).toBeVisible();
  await page.clock.runFor(1_000);
  gmail.fail = false;
  await page.getByRole('link', { name: 'Voir la demande' }).click();
  await expect(page.getByText('Gmail ne l’a pas envoyée')).toBeVisible();
  await page.getByRole('button', { name: 'Envoyer avec Gmail' }).click();
  await expect(page.getByText(`Demande NF-2026-001 envoyée à ${BOSS}.`)).toBeVisible();
  expect(gmail.sent).toHaveLength(1);

  // The follow-up is shown first and leaves only on his click.
  await page.clock.runFor(1_000);
  await page.getByRole('button', { name: 'Relancer mon responsable' }).click();
  await expect(page.getByRole('dialog').getByText(/Pourriez-vous me dire où en est le remboursement/)).toBeVisible();
  expect(gmail.sent).toHaveLength(1);
  await page.getByRole('dialog').getByRole('button', { name: 'Envoyer avec Gmail' }).click();
  await expect(page.getByText(/Relance envoyée/)).toBeVisible();
  expect(gmail.sent).toHaveLength(2);
});

test('two open tabs send one request, not two', async ({ context }) => {
  const gmail = await googleWorld(context);
  const a = await context.newPage();
  await a.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await open(a, '/expenses/');
  await managerSettings(a);
  await a.clock.runFor(1_000);
  await saveClientId(a);
  await a.getByRole('button', { name: 'Envoyer depuis cet appareil' }).click();
  await expect(a.getByText(/Envoi automatique activé/)).toBeVisible();
  await a.clock.runFor(1_000);

  const b = await context.newPage();
  await open(b, '/expenses/');
  await addExpense(a, 'Hôtel Fictif', '120', false);
  await a.clock.runFor(1_000);
  // The other tab shows it without a reload; connected too, it is ready to send the same expense.
  await expect(b.getByText('Hôtel Fictif').first()).toBeVisible();
  await b.getByRole('button', { name: 'Reconnecter Google' }).click();
  await expect(b.getByText(/Envoi automatique/).first()).toBeVisible();

  // One clock for both tabs (Playwright installs it on the whole context).
  await a.clock.fastForward('11:00');
  await expect.poll(() => gmail.sent.length).toBe(1);
  await a.clock.runFor(5_000);
  await a.clock.fastForward('02:00');
  await a.waitForTimeout(500);
  expect(gmail.sent).toHaveLength(1);
  for (const p of [a, b]) {
    await expect(p.getByText(/Envoi automatique activé/)).toBeVisible();
  }
});

test('the demo sends nothing, and he can choose to send the requests himself', async ({ page }) => {
  await open(page, '/expenses/');
  await expect(page.getByText(/Ceci est la démonstration : rien n’est envoyé/)).toBeVisible();
  const panel = page.getByRole('region', { name: 'Réglages' });
  await expect(panel.getByText(/automatique, 10 min après/)).toBeVisible();
  await panel.getByRole('button', { name: 'Modifier' }).click();
  await panel.getByLabel('Quand').selectOption('weekly');
  await panel.getByLabel('Jour', { exact: true }).selectOption({ label: 'vendredi' });
  await panel.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(panel.getByText('automatique, chaque vendredi')).toBeVisible();
  await panel.getByRole('button', { name: 'Modifier' }).click();
  await panel.getByRole('button', { name: 'Par moi-même' }).click();
  await panel.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(panel.getByText('par vous-même')).toBeVisible();
  await expect(page.getByText(/Ceci est la démonstration : rien n’est envoyé/)).toHaveCount(0);
});

test('phone width: the sending panel fits', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await googleWorld(context);
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await open(page, '/expenses/');
  await managerSettings(page);
  await page.clock.runFor(1_000);
  await saveClientId(page);
  await expect(page.getByRole('button', { name: 'Envoyer depuis cet appareil' })).toBeVisible();
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client + 1);
});
