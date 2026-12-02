/**
 * A receipt photographed on the phone, attached to the request the laptop sends: two separate
 * browsers against the static build, sharing one simulated Drive, workbook and Gmail. Each browser
 * has its own clock, moved by the test. Fictional data only.
 */
import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import PostalMime from 'postal-mime';
import { FakeGoogle } from '../unit/fakeGoogle';
import { addExpense, BOSS, CLIENT_ID, CORS, fakeSignIn, managerSettings, PNG, saveClientId } from './google';
import { open, trackErrors } from './helpers';

type World = { google: FakeGoogle; sent: string[] };

/** A new browser of his, signed in to the same Google account. */
async function newDevice(browser: Browser, world: World, options: BrowserContextOptions) {
  const context = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Abidjan', baseURL: 'http://127.0.0.1:4173', ...options });
  await fakeSignIn(context);
  await context.route(/googleapis\.com/, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.hostname === 'openidconnect.googleapis.com') return json(200, { email: 'gaetan.fictif@example.com' });
    if (url.hostname === 'gmail.googleapis.com') {
      if (!url.pathname.endsWith('/messages/send')) return json(200, { messages: [] });
      world.sent.push(req.postData() ?? '');
      return json(200, { id: `m${world.sent.length}`, threadId: `t${world.sent.length}`, labelIds: ['SENT'] });
    }
    const upload = url.pathname.startsWith('/upload/');
    const res = await world.google.fetch(url, {
      method: req.method(),
      headers: { 'Content-Type': req.headers()['content-type'] ?? '' },
      body: upload ? (req.postDataBuffer() as unknown as BodyInit) : (req.postData() ?? undefined),
    });
    return route.fulfill({ status: res.status, headers: { ...CORS, 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' }, body: Buffer.from(await res.arrayBuffer()) });
  });
  const page = await context.newPage();
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  return { context, page, errors: trackErrors(page) };
}

const receiptsInDrive = (g: FakeGoogle) => [...g.files.values()].filter((f) => f.parents.some((p) => g.files.get(p)?.name === '07 - Expense Receipts'));
const expenseRows = (g: FakeGoogle) => [...g.sheets.values()].flatMap((s) => s.rows?.Expenses ?? []);
/** Both the timers of the page and the (real) simulated network have time to act. */
async function pass(page: Page, minutes: number) {
  for (let i = 0; i < minutes * 2; i++) {
    await page.clock.runFor(30_000);
    await page.waitForTimeout(60);
  }
}

test('a photo taken on the phone goes into the request the laptop sends', async ({ browser }) => {
  test.setTimeout(120_000);
  const world: World = { google: new FakeGoogle(), sent: [] };
  const laptop = await newDevice(browser, world, { viewport: { width: 1280, height: 860 } });
  await open(laptop.page, '/expenses/');
  await managerSettings(laptop.page);
  await laptop.page.clock.runFor(1_000);
  await saveClientId(laptop.page);
  await laptop.page.getByRole('button', { name: 'Envoyer depuis cet appareil' }).click();
  await expect(laptop.page.getByText(/Envoi automatique activé/)).toBeVisible();
  await pass(laptop.page, 1);

  // The phone joins with the same Google account: it receives the settings and does not send.
  const phone = await newDevice(browser, world, { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await open(phone.page, '/settings/?tab=connections');
  await phone.page.getByLabel(/Identifiant client/).first().fill(CLIENT_ID);
  await phone.page.getByRole('button', { name: 'Enregistrer' }).first().click();
  await phone.page.getByRole('button', { name: 'Connecter Google' }).first().click();
  await expect(phone.page.getByText('gaetan.fictif@example.com').first()).toBeVisible();
  await pass(phone.page, 1);
  await phone.page.evaluate(() => document.querySelector<HTMLAnchorElement>('a[href$="/expenses/"], a[href$="/expenses"]')!.click());
  await expect(phone.page.getByRole('region', { name: 'Réglages' }).getByText(BOSS)).toBeVisible();

  // Drive refuses the photo at first: the expense reaches the laptop without it, and waits there.
  world.google.uploadError = { status: 403, reason: 'storageQuotaExceeded' };
  await addExpense(phone.page, 'Taxi Fictif', '15');
  await expect(phone.page.getByText('Votre autre appareil envoie les demandes')).toBeVisible();
  await pass(phone.page, 0.5);
  await expect(phone.page.getByText('Justificatifs pas encore copiés dans votre Drive', { exact: true })).toBeVisible();
  await expect.poll(() => expenseRows(world.google).length).toBe(1);
  expect(receiptsInDrive(world.google)).toEqual([]);

  await pass(laptop.page, 4);
  await expect(laptop.page.getByText('Taxi Fictif').first()).toBeVisible();
  await expect(laptop.page.getByText(/1 dépense attend un justificatif resté sur un autre appareil/)).toBeVisible();
  await pass(laptop.page, 12);
  expect(world.sent).toHaveLength(0);

  // A few minutes later the phone tries again by itself, and the laptop sends with the photo.
  world.google.uploadError = null;
  await pass(phone.page, 6);
  await expect.poll(() => receiptsInDrive(world.google).map((f) => f.name)).toEqual(['2026-12-02 Taxi Fictif.png']);
  await expect(phone.page.getByText('Justificatifs pas encore copiés dans votre Drive', { exact: true })).toHaveCount(0);
  await pass(laptop.page, 4);
  await expect(laptop.page.getByText(/attend un justificatif/)).toHaveCount(0);

  // He can look at it on the laptop before it leaves.
  await laptop.page.getByRole('button', { name: 'Modifier Taxi Fictif' }).click();
  await expect(laptop.page.getByRole('dialog').getByText('recu.png')).toBeVisible();
  await expect(laptop.page.getByRole('dialog').locator('img').first()).toBeVisible();
  await laptop.page.keyboard.press('Escape');
  await expect(laptop.page.getByRole('dialog')).toHaveCount(0);

  await pass(laptop.page, 14);
  await expect.poll(() => world.sent.length).toBe(1);
  const m = await PostalMime.parse(world.sent[0]);
  expect(m.to).toEqual([{ address: BOSS, name: 'Marc Béché' }]);
  expect(m.attachments.map((a) => a.filename)).toEqual(['NF-2026-001.xlsx', '2026-12-02 Taxi Fictif.png']);
  expect(Buffer.from(m.attachments[1].content as ArrayBuffer)).toEqual(PNG);
  expect(m.text).not.toContain('justificatif non joint');

  // The phone learns that it left.
  await pass(laptop.page, 1);
  await pass(phone.page, 4);
  await expect(phone.page.getByText('1 demande envoyée')).toBeVisible();
  expect(expenseRows(world.google)).toHaveLength(1);
  expect(world.google.calls.some((c) => c.url.pathname.includes('permission'))).toBe(false);
  expect([...laptop.errors, ...phone.errors]).toEqual([]);
  await laptop.context.close();
  await phone.context.close();
});
