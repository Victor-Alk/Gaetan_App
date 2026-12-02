import { expect, test } from '@playwright/test';
import { open, trackErrors } from './helpers';

test('today shows partners to contact and the market from his quotes', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/');
  await expect(page.getByText("À contacter aujourd'hui")).toBeVisible();
  await expect(page.getByText(/Meilleure offre Noix de cajou brutes/)).toBeVisible();
  await expect(page.getByText(/Meilleur prix de vente Noix de cajou brutes/)).toBeVisible();
  await expect(page.getByText(/Banque Atlantique Démo/)).toBeVisible();
  expect(errors, errors.join('\n')).toEqual([]);
});

test('a quote is read from a pasted WhatsApp message and saved', async ({ page }) => {
  await open(page, '/quotes/');
  const before = await page.locator('main ul li[id^="quote-"]').count();
  await page.getByRole('button', { name: 'Depuis un message' }).click();
  await page.getByLabel('Message').fill('Bonjour, on peut faire 200 MT RCN KOR 47 à 1 255 USD/MT FOB Abidjan, valable 3 jours.');
  await page.getByLabel(/De la part de/).selectOption({ label: 'Savane Agro Collect (Demo)' });
  await page.getByRole('button', { name: 'Lire le message' }).click();
  await expect(page.getByText('Lu dans le message')).toBeVisible();
  await expect(page.getByLabel('Prix')).toHaveValue(/1\s?255/);
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Cotation enregistrée')).toBeVisible();
  await expect(page.locator('main ul li[id^="quote-"]')).toHaveCount(before + 1);
  await expect(page.getByText('1 255 USD/MT FOB Abidjan').first()).toBeVisible();
});

test('freight rates are compared by lane', async ({ page }) => {
  await open(page, '/quotes/?side=freight');
  await expect(page.getByRole('heading', { name: 'Taux de fret' })).toBeVisible();
  await expect(page.getByText(/Abidjan → Ho Chi Minh City/).first()).toBeVisible();
});

test('a phone number opens WhatsApp, not the dialler', async ({ page }) => {
  await open(page, '/companies/?role=supplier');
  await page.getByText('Savane Agro Collect (Demo)').first().click();
  const wa = page.locator('a[href^="https://wa.me/"]').first();
  await expect(wa).toBeVisible();
  await expect(wa).toHaveAttribute('href', 'https://wa.me/22507000001');
  await expect(page.locator('a[href^="tel:"]').first()).toBeVisible();
});

test('the app opens light; the theme switch turns it dark and back', async ({ page }) => {
  await open(page, '/');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Passer au thème sombre' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Passer au thème clair' }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
});

test('reference prices show the exchange rates and the official CCA suggestion', async ({ page }) => {
  await open(page, '/market/');
  await expect(page.getByRole('heading', { name: 'Prix de référence' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Taux de change' })).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter ces prix' }).click();
  await expect(page.getByText('Prix planchers officiels 2026 ajoutés')).toBeVisible();
  await expect(page.getByText('Magasin portuaire (prix plancher officiel)').first()).toBeVisible();
});
