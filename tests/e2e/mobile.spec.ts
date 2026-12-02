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

test('mobile bar gives quick access to today, deals, upload, vessels and the menu', async ({ page }) => {
  await open(page, '/');
  const bar = page.getByRole('navigation', { name: 'Navigation' });
  for (const label of ["Aujourd'hui", 'Affaires', 'Ajouter', 'Navires', 'Plus']) {
    await expect(bar.getByText(label)).toBeVisible();
  }
});
