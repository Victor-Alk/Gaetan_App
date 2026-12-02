import { expect, type Page } from '@playwright/test';

export const ROUTES = [
  '/',
  '/briefing/',
  '/calendar/',
  '/deals/',
  '/contracts/',
  '/bookings/',
  '/shipments/',
  '/tracking/',
  '/documents/',
  '/payments/',
  '/tasks/',
  '/companies/?role=customer',
  '/companies/?role=supplier',
  '/companies/?role=freight_forwarder',
  '/inbox/',
  '/import/',
  '/settings/?tab=connections',
  '/reports/',
  '/reports/?tab=positions',
  '/reports/?tab=exports',
  '/reports/?tab=performance',
  '/settings/',
  '/settings/?tab=ai',
  '/settings/?tab=reminders',
  '/settings/?tab=fx',
  '/settings/?tab=workspace',
  '/quotes/',
  '/quotes/?side=freight',
  '/market/',
  '/positions/',
  '/stock/',
  '/finance/',
  '/finance/?tab=lines',
  '/expenses/',
  '/expenses/?tab=claims',
];

/** Opens a page and waits until the workspace has loaded (the shell replaces the loading text). */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText('Loading TradeDesk…')).toHaveCount(0, { timeout: 40_000 });
  await expect(page.locator('main')).toBeVisible();
}

/** Fails the test on uncaught page errors (React crashes, runtime exceptions). */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Id of a demo deal from its reference, read from the deals table links. */
export async function dealId(page: Page, reference: string): Promise<string> {
  await open(page, '/deals/');
  const href = await page.locator('a', { hasText: reference }).first().getAttribute('href');
  const id = new URL(href!, 'http://x').searchParams.get('id');
  if (!id) throw new Error(`No link for ${reference}`);
  return id;
}
