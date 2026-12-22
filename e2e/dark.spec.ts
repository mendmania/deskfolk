import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

test('dark theme renders the case workspace and office without errors', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'sample');
  await page.evaluate(() => window.deskfolk.invoke('settings.update', { patch: { theme: 'dark' } }));
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Case' });
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await drawer.getByRole('button', { name: 'Add files' }).click();
  await expect(drawer.getByLabel('Subject')).toHaveValue(/Quotation/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.waitForTimeout(800);
  await shot(page, 'dark-case');

  await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('radio', { name: 'Queue' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
  await shot(page, 'dark-today');
  expect(errors).toEqual([]);
  await app.close();
});
