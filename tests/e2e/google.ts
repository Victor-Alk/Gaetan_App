/**
 * A fake Google sign-in and the few steps on the Frais screen shared by the browser tests that need
 * them. No Google account is involved. Fictional data only.
 */
import { expect, type BrowserContext, type Page } from '@playwright/test';

export const CLIENT_ID = '123456789012-fictif.apps.googleusercontent.com';
export const BOSS = 'marc.responsable@example.com';
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };

/** His own (empty) workspace, and a Google sign-in that always says yes. */
export async function fakeSignIn(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem('tradedesk.v1.active', 'local');
      localStorage.setItem('tradedesk.v1.local.onboarding.dismissed', '1');
    } catch {
      /* ignore */
    }
    (window as unknown as { google: unknown }).google = {
      accounts: {
        oauth2: {
          initTokenClient: (cfg: { callback: (r: unknown) => void }) => ({
            requestAccessToken: (o: { scope: string }) => setTimeout(() => cfg.callback({ access_token: 'ya29.fake', expires_in: 3599, scope: o.scope, token_type: 'Bearer' }), 10),
          }),
          hasGrantedAllScopes: (r: { scope: string }, ...s: string[]) => s.every((x) => r.scope.split(' ').includes(x)),
          revoke: (_t: string, done?: (r: unknown) => void) => done?.({ successful: true }),
        },
      },
    };
  });
}

/** Saves the public client ID (as Paramètres → Connexions does) and reloads. */
export async function saveClientId(page: Page) {
  await page.evaluate((id) => {
    const key = 'tradedesk.v1.local.db';
    const db = JSON.parse(localStorage.getItem(key)!);
    const row = db.settings.find((r: { key: string }) => r.key === 'google');
    const value = JSON.stringify({ ...(row ? JSON.parse(row.value) : {}), client_id: id });
    if (row) row.value = value;
    else db.settings.push({ key: 'google', value, notes: null });
    localStorage.setItem(key, JSON.stringify(db));
  }, CLIENT_ID);
  await page.reload();
}

export async function managerSettings(page: Page) {
  const panel = page.getByRole('region', { name: 'Réglages' });
  await panel.getByRole('button', { name: 'Modifier' }).click();
  await panel.getByLabel('Nom du responsable').fill('Marc Béché');
  await panel.getByLabel('E-mail du responsable').fill(BOSS);
  await panel.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(panel.getByText(BOSS)).toBeVisible();
}

export async function addExpense(page: Page, vendor: string, amount: string, receipt = true) {
  if (receipt) await page.setInputFiles('input[aria-label="Choisir un justificatif"]', { name: 'recu.png', mimeType: 'image/png', buffer: PNG });
  else await page.getByRole('button', { name: 'Sans justificatif' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Payé à').fill(vendor);
  await dialog.getByLabel('Date', { exact: true }).fill('2026-12-02');
  await dialog.getByLabel('Montant payé TTC').fill(amount);
  await dialog.getByLabel('Devise').selectOption('EUR');
  await dialog.getByRole('button', { name: 'Enregistrer la dépense' }).click();
  await expect(dialog).toHaveCount(0);
}
