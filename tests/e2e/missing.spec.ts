/**
 * "Ce qui manque", the opening screen, in a real browser: Gaetan's three answers without scrolling,
 * the one red number, and what the buttons of a line do. Fictional demo data.
 */
import { expect, test, type Page } from '@playwright/test';
import { open, trackErrors } from './helpers';

const line = (page: Page, ref: number) => page.locator(`li[data-deal$="-00${ref}"]`);

test('the three answers are on the first screen, in full, and the red number is the number of lines', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/');
  await expect(page.getByText('13 contrats en cours. Il manque quelque chose sur 11.')).toBeVisible();
  await expect(line(page, 43)).toContainText('BL pas envoyé');
  await expect(line(page, 43)).toContainText('Lagune, Mariam');
  await expect(line(page, 36)).toContainText("Client n'a pas approuvé les documents");
  await expect(line(page, 34)).toContainText('Booking reçu, à vérifier');
  for (const ref of [43, 36, 34]) {
    const box = (await line(page, ref).boundingBox())!;
    expect(box.y + box.height, `line ${ref} ends at ${box.y + box.height}`).toBeLessThanOrEqual(900);
  }
  const lines = page.locator('li[data-missing]');
  await expect(lines).toHaveCount(11);
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: /^Ce qui manque/ })).toHaveText(/11$/);
  // No text is cut: every block of a line is as wide and as high as what it contains.
  const cut = await lines.evaluateAll((rows) => rows.flatMap((r) => [...r.querySelectorAll('p, li, a')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible').map((e) => e.textContent)));
  expect(cut).toEqual([]);
  expect(errors).toEqual([]);
});

test('a chase keeps the line and says when', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/');
  await line(page, 43).getByRole('button', { name: /^Relancer/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('À', { exact: true })).toHaveValue('mariam@lagune-cnsl.example');
  await dialog.getByRole('button', { name: 'Copier' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(line(page, 43)).toContainText("relancé aujourd'hui");
  await expect(line(page, 43)).toContainText('BL pas envoyé');
  await expect(page.locator('li[data-missing]')).toHaveCount(11);
  await page.reload();
  await expect(line(page, 43)).toContainText("relancé aujourd'hui");
});

test('a document received another way changes the line', async ({ page }) => {
  await open(page, '/');
  await line(page, 43).getByRole('button', { name: "Plus d’actions" }).click();
  await page.getByRole('menuitem', { name: 'Reçu autrement…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await dialog.getByLabel('BL', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(line(page, 43)).toContainText("Certificat d'origine pas envoyé");
  await expect(line(page, 43)).not.toContainText('BL pas envoyé');
});

test('"Moi" shows what he must do, "Banque" the bank', async ({ page }) => {
  await open(page, '/');
  await page.getByRole('button', { name: /^Moi/ }).click();
  await expect(line(page, 37)).toContainText(/Paiement de 406\s000 USD à payer/);
  await expect(line(page, 43)).toHaveCount(0);
  await page.getByRole('button', { name: /^Banque/ }).click();
  await expect(page.locator('li[data-missing]')).toHaveCount(1);
  await expect(line(page, 31)).toContainText("Banque n'a pas confirmé les originaux");
});

test('a line opens the contract, which says the same thing', async ({ page }) => {
  await open(page, '/');
  await line(page, 36).getByRole('link', { name: /Lagune → Hanse/ }).click();
  await expect(page).toHaveURL(/\/deal\/\?id=.*tab=documents/);
  await expect(page.locator('li[data-missing="approval"]')).toContainText("Client n'a pas approuvé les documents");
});

test('the signature reminder is addressed to his manager', async ({ page }) => {
  await open(page, '/');
  await line(page, 35).getByRole('button', { name: /^Relancer/ }).click();
  await expect(page.getByRole('dialog').getByLabel('À', { exact: true })).toHaveValue('manager@example.com');
});
