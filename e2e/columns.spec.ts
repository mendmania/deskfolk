import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

test('an Albanian price list with two prices: choose once, quote with the right price and VAT wording', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'office');
  const nav = page.getByRole('navigation', { name: 'Main' });

  await nav.getByRole('button', { name: /^Library/ }).click();
  await nextOpenDialog(app, [join(FIXTURES, 'sales/cmimorja.csv'), join(FIXTURES, 'sales/stoku.csv')]);
  await page.getByRole('button', { name: 'Add files' }).click();
  await expect(page.getByText('Deskfolk is not sure what some columns mean, so it does not use this file yet.')).toHaveCount(1);
  await shot(page, 'columns-library');

  await page.getByRole('button', { name: 'Check columns' }).click();
  const dialog = page.getByRole('dialog', { name: 'Columns of cmimorja.csv' });
  await expect(dialog.getByLabel('Product code')).toHaveValue('Kodi');
  // The uncertain price is suggested, never filled in.
  await expect(dialog.getByLabel('Price you quote to clients')).toHaveValue('');
  await expect(dialog.getByText('Perhaps “Çmimi pa TVSH (€)”?')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Confirm columns' })).toBeDisabled();
  await dialog.getByLabel('Price you quote to clients').selectOption('Çmimi pa TVSH (€)');
  await expect(dialog.getByText('18,40, 31,00, 1.250,00')).toBeVisible();
  await expect(dialog.getByText('EUR, as the file says')).toBeAttached();
  await expect(dialog.getByText('Without VAT, as the column says')).toBeAttached();
  await shot(page, 'columns-dialog');
  await dialog.getByRole('button', { name: 'Confirm columns' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Deskfolk is not sure what some columns mean', { exact: false })).toHaveCount(0);

  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByLabel('Message')).toHaveValue(/EUR 18\.40 per unit, 50 ST-14 laptop stands would cost EUR 920\.00 excluding VAT/);
  await expect(workspace.getByText('Every amount, date and promise in this draft is supported by the evidence.')).toBeVisible();
  await shot(page, 'columns-case');
  expect(errors).toEqual([]);
  await app.close();
});
