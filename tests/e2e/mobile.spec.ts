import { expect, test } from '@playwright/test';
import { open, ROUTES, trackErrors } from './helpers';

test.use({ viewport: { width: 375, height: 812 } });

test.describe('phone width (375 px): no horizontal page scroll', () => {
  for (const path of ROUTES) {
    test(`fits ${path}`, async ({ page }) => {
      const errors = trackErrors(page);
      await open(page, path);
      await page.waitForTimeout(400);
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(scroll, `page is ${scroll}px wide in a ${client}px viewport`).toBeLessThanOrEqual(client + 1);
      expect(errors).toEqual([]);
    });
  }
});

test('mobile bar gives quick access to what is missing, contracts, upload, vessels and the menu', async ({ page }) => {
  await open(page, '/');
  const bar = page.getByRole('navigation', { name: 'Navigation' });
  for (const label of ['Ce qui manque', 'Contrats', 'Ajouter', 'Navires', 'Plus']) {
    await expect(bar.getByText(label)).toBeVisible();
  }
});

test('on a phone, the three answers are within two screens and the buttons are large enough', async ({ page }) => {
  await open(page, '/');
  for (const ref of ['0034', '0043', '0036']) {
    const row = page.locator(`li[data-deal$="-${ref}"]`);
    const box = (await row.boundingBox())!;
    expect(box.y + box.height, ref).toBeLessThanOrEqual(812 * 2);
    const button = (await row.getByRole(ref === '0034' ? 'link' : 'button', { name: /^(Vérifier|Relancer)/ }).boundingBox())!;
    expect(button.height).toBeGreaterThanOrEqual(44);
  }
});
