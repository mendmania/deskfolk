import { expect, test } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { finishOnboarding, freshDataDir, launch, nextOpenDialog, nextSaveDialog } from './app';

test('encrypted backup, verified restore on restart, rollback copy kept', async () => {
  const dataDir = freshDataDir();
  const backupFile = join(freshDataDir(), 'office.deskfolk-backup');

  // A workspace with one client-specific memory.
  let { app, page, errors } = await launch(dataDir);
  await finishOnboarding(page, 'office');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Memory/ }).click();
  await page.getByRole('button', { name: 'Add a memory' }).first().click();
  await page.getByLabel('What should be remembered?').fill('Prefers invoices in PDF');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Prefers invoices in PDF')).toBeVisible();

  // Back it up through the native save dialog.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  await page.getByLabel('Passphrase (12 characters or more)').fill('correct horse battery staple');
  await nextSaveDialog(app, backupFile);
  await page.getByRole('button', { name: 'Save backup' }).click();
  await expect(page.getByText('Backup saved')).toBeVisible();
  expect(existsSync(backupFile)).toBe(true);

  // Change something after the backup, so the restore is observable.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Memory/ }).click();
  await page.getByRole('button', { name: 'Forget' }).click();
  await page.getByRole('dialog', { name: 'Forget this?' }).getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(page.getByText('Nothing remembered yet')).toBeVisible();

  // A wrong passphrase changes nothing.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  await page.getByLabel('Passphrase of the backup').fill('wrong passphrase entirely');
  await nextOpenDialog(app, [backupFile]);
  await page.getByRole('button', { name: 'Choose backup file' }).click();
  await expect(page.getByText(/could not be opened/)).toBeVisible();

  // The right one stages a verified restore.
  await page.getByLabel('Passphrase of the backup').fill('correct horse battery staple');
  await nextOpenDialog(app, [backupFile]);
  await page.getByRole('button', { name: 'Choose backup file' }).click();
  await expect(page.getByText('Backup verified')).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();

  // On the next start the restored workspace is in use and the previous one is kept as a rollback copy.
  ({ app, page, errors } = await launch(dataDir));
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Memory/ }).click();
  await expect(page.getByText('Prefers invoices in PDF')).toBeVisible();
  const workspace = join(dataDir, 'demo-workspace');
  expect(readdirSync(workspace).some((name) => name.startsWith('rollback-'))).toBe(true);
  expect(existsSync(join(workspace, 'restore-pending.json'))).toBe(false);
  expect(errors).toEqual([]);
  await app.close();
});
