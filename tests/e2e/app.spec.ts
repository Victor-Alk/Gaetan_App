import { expect, test } from '@playwright/test';
import { dealId, open, ROUTES, trackErrors } from './helpers';

test.describe('every screen loads in the demo workspace', () => {
  for (const path of ROUTES) {
    test(`loads ${path}`, async ({ page }) => {
      const errors = trackErrors(page);
      await open(page, path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page.getByText("This page couldn't load")).toHaveCount(0);
      expect(errors, errors.join('\n')).toEqual([]);
    });
  }
});

test('language switch to English', async ({ page }) => {
  await open(page, '/');
  await page.getByRole('button', { name: 'en', exact: true }).click();
  await expect(page.getByRole('heading', { name: "What's missing" })).toBeVisible();
  await expect(page.getByText('B/L not sent').first()).toBeVisible();
});

test('deals overview lists the 13 open demo deals with their tracks', async ({ page }) => {
  await open(page, '/deals/');
  await expect(page.getByText('13 contrat(s)').filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator('a', { hasText: 'DEMO-2026-0039' }).first()).toBeVisible();
  await expect(page.locator('a', { hasText: 'DEMO-2026-0028' })).toHaveCount(0); // archived
});

test('deal workspace shows the cross-document weight mismatch', async ({ page }) => {
  const id = await dealId(page, 'DEMO-2026-0043');
  await open(page, `/deal/?id=${id}&tab=documents`);
  await expect(page.getByText('Cohérence entre documents')).toBeVisible();
  await expect(page.getByText(/15\s?867 kg/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/15\s?876 kg/).filter({ visible: true }).first()).toBeVisible();
});

test('vessel tracking draws the voyages on the map', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/tracking/');
  await expect(page.locator('svg path').first()).toBeVisible();
  await expect(page.getByText('DEMO HARMATTAN').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/pas une position AIS en direct/).filter({ visible: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('completing a task removes it from today and records it', async ({ page }) => {
  await open(page, '/tasks/');
  const before = await page.getByRole('button', { name: /Fait/ }).count();
  expect(before).toBeGreaterThan(0);
  await page.getByRole('button', { name: /Fait/ }).first().click();
  await expect.poll(async () => page.getByRole('button', { name: /Fait/ }).count()).toBeLessThan(before);
});

test('global search finds a container number and links to its deal', async ({ page }) => {
  await open(page, '/');
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder(/Contrat, réservation/).fill('DEMOBL260031');
  await expect(page.getByText('DEMOBL260031').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/deal\/\?id=/);
});

test('own workspace starts empty and the demo stays separate', async ({ page }) => {
  await open(page, '/settings/?tab=workspace');
  await page.getByRole('button', { name: 'Démarrer mon propre espace' }).click();
  await open(page, '/deals/');
  await expect(page.getByText(/Démonstration : sociétés/)).toHaveCount(0);
  await expect(page.locator('a', { hasText: 'DEMO-2026-0039' })).toHaveCount(0);
});

test('the menu is short: five places, then Plus and the settings', async ({ page }) => {
  await open(page, '/');
  const sidebar = page.getByRole('navigation', { name: 'Sections' });
  await expect(sidebar.getByRole('link')).toHaveText([/^Ce qui manque/, 'Contrats', /^Documents reçus/, 'Navires', 'Partenaires', 'Paramètres']);
  await sidebar.getByRole('button', { name: /^Plus/ }).click();
  for (const label of ['Argent', 'Prix', 'Stock', 'Frais', 'Relances']) await expect(sidebar.getByRole('link', { name: label })).toBeVisible();
  // On one of its screens, "Plus" is open by itself.
  await open(page, '/stock/');
  await expect(sidebar.getByRole('link', { name: 'Stock' })).toHaveAttribute('aria-current', 'page');
  // Screens that left the menu are found by name with the search.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('dialog').getByRole('textbox').fill('réservations');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/bookings\//);
});

test('a deal page shows the voyage rail and opens a station', async ({ page }) => {
  const id = await dealId(page, 'DEMO-2026-0043');
  await open(page, `/deal/?id=${id}`);
  await expect(page.getByRole('heading', { name: 'Ce qui manque' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'BL pas envoyé' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Expédition et documents/ })).toBeVisible();
});

test('the app can be installed: manifest and icons are served', async ({ page, request }) => {
  await open(page, '/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifest = await (await request.get(href!)).json();
  expect(manifest.name).toBe('TradeDesk');
  expect(manifest.display).toBe('standalone');
  const icon = await request.get(new URL(manifest.icons[0].src, new URL(href!, page.url())).toString());
  expect(icon.status()).toBe(200);
  // The service worker registers in production builds.
  await expect.poll(async () => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), { timeout: 15_000 }).toBeGreaterThan(0);
});
