/**
 * Round 2 features in a real browser against the static build: first-use wizard, deal from a
 * message, spreadsheet import. Each test uses a fresh browser context.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { open, trackErrors } from './helpers';

const FIXTURE = fileURLToPath(new URL('../fixtures/spreadsheets/suivi-dossiers-fictif.xlsx', import.meta.url));

/** Starts in the trader's own (empty) workspace instead of the demo. */
async function ownWorkspace(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tradedesk.v1.active', 'local');
    } catch {
      /* ignore */
    }
  });
}

test('first use: the wizard guides an empty workspace to its first deal from a message', async ({ page }) => {
  const errors = trackErrors(page);
  await ownWorkspace(page);
  await open(page, '/');
  const wizard = page.getByRole('dialog').first();
  await expect(wizard).toBeVisible({ timeout: 20_000 });
  await expect(wizard.getByText('Bienvenue dans votre espace')).toBeVisible();
  await page.getByRole('button', { name: /^Continuer$/ }).click();
  await page.getByLabel(/Nom de la société/).fill('Société fictive de test');
  await page.getByRole('button', { name: /^Continuer$/ }).click();
  await page.getByRole('checkbox', { name: /Noix de cajou brutes/ }).click();
  await page.getByRole('button', { name: /^Continuer$/ }).click();
  await page.getByRole('button', { name: /depuis un message/ }).click();
  await page
    .getByLabel(/Le message/)
    .first()
    .fill("Confirmé : 300 MT RCN Côte d'Ivoire, KOR 47, à 1,190 USD/MT FOB Abidjan, embarquement décembre, paiement 30% avance solde CAD");
  await page.getByRole('button', { name: /Lire le message/ }).click();
  // What was understood is shown; what the message does not say (buy or sell?) must be chosen, never guessed.
  await expect(page.getByRole('combobox', { name: 'Marchandise' })).toHaveValue(/.+/);
  await page.getByRole('combobox', { name: 'Type de contrat' }).selectOption({ label: 'Achat seul' });
  await page.getByRole('button', { name: /Créer le contrat/ }).first().click();
  await expect(page).toHaveURL(/\/deal\/\?id=/, { timeout: 15_000 });
  await expect(page.getByText(/TD-\d{4}-0001/).filter({ visible: true }).first()).toBeVisible();
  // A new contract is never silent: the opening screen says at once what is missing on it.
  await open(page, '/');
  await expect(page.getByText('1 contrat en cours. Il manque quelque chose sur 1.')).toBeVisible();
  await expect(page.locator('li[data-missing]')).toContainText("Contrat d'achat à");
  expect(errors).toEqual([]);
});

test('spreadsheet import: a fictional tracking sheet becomes deals, the original untouched', async ({ page }) => {
  const errors = trackErrors(page);
  await ownWorkspace(page);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tradedesk.v1.local.onboarding.dismissed', '1');
    } catch {
      /* ignore */
    }
  });
  await open(page, '/import/');
  await page.setInputFiles('input[type=file]', FIXTURE);
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  const dmy = page.getByRole('radio', { name: /Jour\/mois\/année/ });
  if (await dmy.count()) await dmy.first().click();
  await page.getByRole('button', { name: 'Voir l’aperçu', exact: true }).click();
  await page.getByRole('button', { name: /^Importer \d+ affaire/ }).click();
  await expect(page.getByText('Import terminé')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('link', { name: 'Voir mes affaires' }).first().click();
  await expect(page.getByText(/\d+ contrat\(s\)/).filter({ visible: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('deals page offers a deal from a message and the spreadsheet import', async ({ page }) => {
  await open(page, '/deals/');
  await expect(page.getByRole('button', { name: 'Depuis un message' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Importer un tableur' })).toBeVisible();
  await page.getByRole('button', { name: 'Depuis un message' }).click();
  await expect(page.getByText('Créer un contrat depuis un message')).toBeVisible();
});

test('Google connection: the settings explain each state without a client ID', async ({ page }) => {
  await ownWorkspace(page);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tradedesk.v1.local.onboarding.dismissed', '1');
    } catch {
      /* ignore */
    }
  });
  await open(page, '/settings/?tab=connections');
  await expect(page.getByText(/Google \(Gmail et Drive\)/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /guide/i }).first()).toBeVisible();
});
