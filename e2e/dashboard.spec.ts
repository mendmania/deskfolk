import { expect, test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FakeDashboard } from '../packages/core/test/fake-dashboard.ts';
import { finishOnboarding, freshDataDir, launch, shot } from './app';

/** A company system from connecting it to a quote on live prices. The system is a local fake, which only ever sees GET requests. */
test('connect a dashboard with a read-only key, quote from it, and follow a changed price', async () => {
  const dashboard = await new FakeDashboard().start();
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir);
  const log: string[] = [];
  app.process().stderr?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
  await finishOnboarding(page, 'office');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Library/ }).click();

  await page.getByRole('button', { name: 'Connect a system' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect a company system' });
  await dialog.getByLabel('Name', { exact: true }).fill('Dashboard products');
  await dialog.getByLabel('Address of the list').fill(dashboard.url);
  await dialog.getByLabel('Key', { exact: true }).fill('wrong-key');
  await dialog.getByRole('button', { name: 'Try it' }).click();
  await expect(dialog.getByRole('alert')).toContainText('did not accept the key');
  await expect(dialog.getByRole('button', { name: 'Connect', exact: true })).toBeDisabled();

  await dialog.getByLabel('Key', { exact: true }).fill(dashboard.key);
  await dialog.getByRole('button', { name: 'Try it' }).click();
  await expect(dialog.getByText('It works: 2 records')).toBeVisible();
  await expect(dialog.getByRole('alert')).toBeHidden();
  await expect(dialog.getByRole('row', { name: /price\.amount 18\.4, 31/ })).toBeVisible();
  await dialog.getByText('It works: 2 records').scrollIntoViewIfNeeded();
  await shot(page, 'dashboard-connect');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Read-only from 127\.0\.0\.1:\d+\. Current as of .* Every 15 minutes\./)).toBeVisible();
  await expect(page.getByText(/With live data from 127\.0\.0\.1:\d+\./)).toBeVisible();
  await shot(page, 'dashboard-library');

  // The stored key stays with its server: another address needs a key of its own.
  await page.getByRole('button', { name: 'Change the connection' }).click();
  const change = page.getByRole('dialog', { name: 'Connection to Dashboard products' });
  await expect(change.getByText('Stored securely. Enter a new one to replace it.')).toBeVisible();
  await change.getByLabel('Address of the list').fill('https://elsewhere.example/api');
  await expect(change.getByRole('button', { name: 'Try it' })).toBeDisabled();
  await change.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await expect(workspace.getByText('Dashboard products, row 1').first()).toBeVisible();
  await workspace.getByRole('button', { name: 'Close', exact: true }).click();

  (dashboard.products[0] as { price: { amount: number } }).price.amount = 19.5;
  await page.getByRole('button', { name: 'Update now' }).click();
  await expect(page.getByText('Dashboard products is up to date')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Cases/ }).click();
  await page.getByRole('button', { name: /Quote: 50 ST-14/ }).first().click();
  await expect(page.getByRole('main').getByLabel('Message')).toHaveValue(/EUR 975\.00/);
  expect(new Set(dashboard.requests.map((request) => request.method))).toEqual(new Set(['GET']));
  await app.close();

  const files = readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !/Cache|SingletonLock/.test(entry.parentPath));
  for (const file of files) expect(readFileSync(join(file.parentPath, file.name)).includes(dashboard.key), file.name).toBe(false);
  expect(errors).toEqual([]);
  expect(log.join('')).not.toContain('host command failed');
  await dashboard.stop();
});
