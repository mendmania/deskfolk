import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

test('a quote for two products: table, total, corrected quantities, and a price on the wrong product', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'office');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Library/ }).click();
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await page.getByRole('button', { name: 'Add files' }).click();
  await expect(page.getByText('stock.csv').first()).toBeVisible();

  await page.getByRole('button', { name: /Paste a message/ }).click();
  const capture = page.getByRole('dialog', { name: 'New work' });
  await capture.getByLabel('What do you need?').fill('From: Mira Demo <mira@lisi.example>\nCompany: Lisi Studio\nSubject: Stands for our office\n\nHi Arta,\n\nWhat would 50 ST-14 laptop stands and 10 ST-140 desk stands cost?\n\nThanks,\nMira');
  await capture.getByRole('button', { name: 'Continue' }).click();
  await capture.getByRole('button', { name: 'Start', exact: true }).click();

  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByRole('row', { name: /ST-140/ })).toContainText('EUR 310.00');
  await expect(workspace.getByRole('row', { name: /Total \(excluding VAT\)/ })).toContainText('EUR 1230.00');
  await expect(workspace.getByLabel('Message')).toHaveValue(/Total: EUR 1230\.00 excluding VAT/);
  await workspace.getByRole('row', { name: /Total \(excluding VAT\)/ }).scrollIntoViewIfNeeded();
  await shot(page, 'quote-table');

  await workspace.getByRole('button', { name: 'Change products' }).click();
  const dialog = page.getByRole('dialog', { name: 'Products in this quote' });
  await dialog.getByLabel('Quantity of product 1').fill('30');
  await dialog.getByLabel('Quantity of product 2').fill('2.5');
  await expect(dialog.getByRole('button', { name: 'Use these products' })).toBeDisabled();
  await dialog.getByLabel('Quantity of product 2').fill('5');
  await shot(page, 'quote-products');
  await dialog.getByRole('button', { name: 'Use these products' }).click();
  await expect(dialog).toBeHidden();
  await expect(workspace.getByRole('row', { name: /Total \(excluding VAT\)/ })).toContainText('EUR 707.00');
  await expect(workspace.getByLabel('Message')).toHaveValue(/30 × ST-14: EUR 18\.40 each, EUR 552\.00/);
  // Nothing is short any more, so there is nothing left to suggest.
  await expect(workspace.getByRole('button', { name: 'Add to my tasks' })).toHaveCount(0);

  // A right price beside the wrong product is stopped.
  const message = workspace.getByLabel('Message');
  await message.fill((await message.inputValue()).replace('EUR 18.40 each', 'EUR 31.00 each'));
  await workspace.getByRole('button', { name: 'Save changes' }).click();
  await expect(workspace.getByText('"EUR 31.00" belongs to ST-140, not to ST-14.')).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Approve this version' })).toBeDisabled();
  await shot(page, 'quote-wrong-product');
  expect(errors).toEqual([]);
  await app.close();
});
