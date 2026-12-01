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

test('overview answers what needs attention today', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByText('Mode démonstration')).toBeVisible();
  await expect(page.getByRole('heading', { name: "Vue d'ensemble" })).toBeVisible();
  await expect(page.getByText('Priorités du jour')).toBeVisible();
  await expect(page.getByText(/Qui contacter aujourd/).filter({ visible: true }).first()).toBeVisible();
  // The overdue customer payment of the CNSL deal is among today's priorities.
  await expect(page.getByText(/30\s?283,20/).first()).toBeVisible();
});

test('language switch to English', async ({ page }) => {
  await open(page, '/');
  await page.getByRole('button', { name: 'en', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText("Today's priorities")).toBeVisible();
});

test('deals overview lists the 13 open demo deals with their tracks', async ({ page }) => {
  await open(page, '/deals/');
  await expect(page.getByText('13 affaire(s)').first()).toBeVisible();
  await expect(page.locator('a', { hasText: 'DEMO-2026-0039' }).first()).toBeVisible();
  await expect(page.locator('a', { hasText: 'DEMO-2026-0028' })).toHaveCount(0); // archived
});

test('deal workspace shows the cross-document weight mismatch', async ({ page }) => {
  const id = await dealId(page, 'DEMO-2026-0043');
  await open(page, `/deal/?id=${id}&tab=documents`);
  await expect(page.getByText('Cohérence entre documents')).toBeVisible();
  await expect(page.getByText(/15\s?867 kg/).first()).toBeVisible();
  await expect(page.getByText(/15\s?876 kg/).first()).toBeVisible();
});

test('vessel tracking draws the voyages on the map', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/tracking/');
  await expect(page.locator('svg path').first()).toBeVisible();
  await expect(page.getByText('DEMO HARMATTAN').first()).toBeVisible();
  await expect(page.getByText(/pas une position AIS en direct/).first()).toBeVisible();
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
  await page.getByPlaceholder(/Affaire, contrat/).fill('DEMOBL260031');
  await expect(page.getByText('DEMOBL260031').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/deal\/\?id=/);
});

test('own workspace starts empty and the demo stays separate', async ({ page }) => {
  await open(page, '/settings/?tab=workspace');
  await page.getByRole('button', { name: 'Démarrer mon propre espace' }).click();
  await open(page, '/deals/');
  await expect(page.getByText('Mode démonstration')).toHaveCount(0);
  await expect(page.locator('a', { hasText: 'DEMO-2026-0039' })).toHaveCount(0);
});
