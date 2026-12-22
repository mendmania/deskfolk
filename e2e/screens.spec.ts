import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

/**
 * Visits every screen in both views at common laptop sizes, checks for
 * console errors, and saves screenshots for review.
 */
for (const [width, height] of [[1366, 768], [1440, 900]] as const) {
  test(`every screen renders without errors at ${width}×${height}`, async () => {
    const { app, page, errors } = await launch(freshDataDir(), { width, height });
    await finishOnboarding(page, 'sample');
    await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Case' });
    await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
    await drawer.getByRole('button', { name: 'Add files' }).click();
    await expect(drawer.getByLabel('Subject')).toHaveValue(/Quotation/);
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();

    await expect(page.getByRole('group', { name: 'Office' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Your office/ })).toBeVisible();
    await page.waitForTimeout(600);
    await shot(page, `office-${width}`);

    for (const name of ['Cases', 'Approvals', 'Clients', 'Calendar', 'Library', 'Memory', 'Assistants', 'Automations', 'Activity', 'Settings']) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForTimeout(250);
      await shot(page, `${name.toLowerCase()}-${width}`);
    }

    await page.getByRole('radio', { name: 'Queue' }).click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Good morning, Arta.');
    await shot(page, `today-${width}`);

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    await page.keyboard.type('lisi');
    await expect(page.getByRole('option').filter({ hasText: 'Lisi Studio' }).first()).toBeVisible();
    await shot(page, `palette-${width}`);
    await page.keyboard.press('Escape');

    expect(errors).toEqual([]);
    await app.close();
  });
}

test('the office room buttons open their room at once, and arrow keys move between rooms', async () => {
  const { page, app, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'office');
  const review = page.getByRole('button', { name: /^Your office/ });
  await review.click();
  // The room panel opens immediately, without waiting for the walk.
  await expect(page.getByRole('heading', { name: 'Your office', level: 2 })).toBeVisible({ timeout: 500 });
  await review.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /^Reception/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Reception', level: 2 })).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});
