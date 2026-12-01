/**
 * Document inbox scenarios from the specification, run in a real browser against the static build
 * with the fictional sample files in public/demo-docs/samples/.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { dealId, open, trackErrors } from './helpers';

const SAMPLES = fileURLToPath(new URL('../../public/demo-docs/samples/', import.meta.url));
const sample = (name: string) => `${SAMPLES}${name}`;

async function upload(page: Page, files: string[]) {
  await page.locator('input[type="file"]').setInputFiles(files);
}

/** Waits for the job of a file to finish and opens its review. */
async function openReviewFor(page: Page, filename: string) {
  const row = page.locator('li', { hasText: filename }).filter({ has: page.getByRole('link', { name: /Vérifier/ }) }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByRole('link', { name: /Vérifier/ }).click();
  await expect(page).toHaveURL(/\/review\/\?id=/);
}

test('scenario D (seeded): approving a booking confirmation confirms the booking and closes the follow-up', async ({ page }) => {
  const errors = trackErrors(page);
  await open(page, '/inbox/');
  await page.getByRole('link', { name: /booking-confirmation-DMB-260034/ }).first().click();
  await expect(page).toHaveURL(/\/review\/\?id=/);
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 }); // pdf.js rendered the original
  await page.getByRole('button', { name: 'Approuver la sélection' }).click();
  await expect(page).toHaveURL(/\/deal\/\?id=/, { timeout: 15_000 });
  await expect(page.getByText('DEMO-2026-0034').first()).toBeVisible();
  await expect(page.getByText('Confirmée').first()).toBeVisible();
  // The overdue "follow up with the forwarder" task closed itself: no longer overdue, listed as closed automatically.
  await open(page, '/tasks/?filter=overdue');
  await expect(page.getByText(/Relancer Ebrié Logistics \(Demo\) pour la confirmation/)).toHaveCount(0);
  await open(page, '/tasks/?filter=done');
  await expect(page.getByText(/automatiquement/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('scenarios A and J: a new purchase contract proposes a new deal; the same file twice creates nothing', async ({ page }) => {
  await open(page, '/inbox/');
  await upload(page, [sample('A-purchase-contract-PC-DEMO-0045.pdf')]);
  await openReviewFor(page, 'A-purchase-contract-PC-DEMO-0045.pdf');
  await page.getByRole('button', { name: /Créer la nouvelle affaire DEMO-2026-0045/ }).click();
  await page.getByRole('button', { name: /Créer l.affaire et appliquer les lignes cochées/ }).click();
  await expect(page).toHaveURL(/\/deal\/\?id=/, { timeout: 15_000 });
  await expect(page.getByText('DEMO-2026-0045').first()).toBeVisible();

  await open(page, '/inbox/');
  await upload(page, [sample('A-purchase-contract-PC-DEMO-0045.pdf')]);
  await expect(page.getByText('Déjà dans TradeDesk').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Rien n.a été créé/).first()).toBeVisible();
});

test('scenario K: an unreferenced packing list asks which deal it belongs to', async ({ page }) => {
  await open(page, '/inbox/');
  await upload(page, [sample('K-packing-list-unreferenced.pdf')]);
  await openReviewFor(page, 'K-packing-list-unreferenced.pdf');
  await expect(page.getByText(/Choisissez l.affaire/).first()).toBeVisible();
  await expect(page.getByText('DEMO-2026-0034').first()).toBeVisible();
  await expect(page.getByText('DEMO-2026-0040').first()).toBeVisible();
});

test('scenario O: instructions hidden in a document are flagged and never applied', async ({ page }) => {
  await open(page, '/inbox/');
  await upload(page, [sample('O-malicious-invoice-DEMO-2026-0039.pdf')]);
  await openReviewFor(page, 'O-malicious-invoice-DEMO-2026-0039.pdf');
  await expect(page.getByText('Instructions suspectes trouvées dans ce document')).toBeVisible();
  await page.getByRole('button', { name: 'Approuver la sélection' }).click();
  const id = await dealId(page, 'DEMO-2026-0039');
  await open(page, `/deal/?id=${id}&tab=payments`);
  await expect(page.getByText(/En retard/).first()).toBeVisible(); // the balance is still overdue
});

test('scenarios G then H: a corrected B/L is not approved until the customer approves it', async ({ page }) => {
  await open(page, '/inbox/');
  await upload(page, [sample('G-corrected-bill-of-lading-DEMOBL260038-v2.pdf')]);
  await openReviewFor(page, 'G-corrected-bill-of-lading-DEMOBL260038-v2.pdf');
  await page.getByRole('button', { name: 'Approuver la sélection' }).click();
  await expect(page).toHaveURL(/\/deal\/\?id=/, { timeout: 15_000 });

  await open(page, '/inbox/');
  await upload(page, [sample('H-email-approval-DEMO-2026-0038.eml')]);
  await openReviewFor(page, 'H-email-approval-DEMO-2026-0038.eml');
  await page.getByRole('button', { name: 'Approuver la sélection' }).click();
  await expect(page).toHaveURL(/\/deal\/\?id=/, { timeout: 15_000 });
  const id = new URL(page.url()).searchParams.get('id')!;
  await open(page, `/deal/?id=${id}`);
  // The approval track is resolved by the customer's explicit approval of version 2.
  const approval = page.getByRole('button', { name: /^Approbation/ });
  await expect(approval).toContainText('Approuvés');
  await expect(approval).not.toContainText('Corrections demandées');
  await open(page, `/deal/?id=${id}&tab=documents`);
  await expect(page.getByText(/v2 · DEMOBL260038/).first()).toBeVisible();
});
