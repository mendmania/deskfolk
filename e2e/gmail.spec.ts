import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FakeGoogle } from '../packages/core/test/fake-google.ts';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

/**
 * Step 1 of e-mail: an approved reply becomes a draft in the employee's Gmail;
 * they send it there. Google is played by a local fake (development builds
 * only honour DESKFOLK_GOOGLE_ENDPOINTS; packaged builds ignore it).
 */
test('approved reply placed in Gmail as a draft, sent by the employee in Gmail, confirmed in Deskfolk', async () => {
  const google = await new FakeGoogle().start();
  const { app, page, errors } = await launch(freshDataDir(), { env: { DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) } });

  // The employee's browser: follow Google's sign-in redirect back to Deskfolk; record any other page opened.
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { openedUrls: string[] }).openedUrls = opened;
    shell.openExternal = async (url: string) => {
      if (url.includes('/o/oauth2/')) await fetch(url);
      else opened.push(url);
    };
  });

  await finishOnboarding(page, 'office');

  // IT setup and the employee's one-time sign-in.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  await page.getByRole('switch', { name: 'Place approved replies in Gmail as drafts' }).click();
  await page.getByText('Google app settings (set by IT)').click();
  await page.getByLabel('OAuth client ID').fill('test-client.apps.googleusercontent.com');
  await page.getByLabel('OAuth client ID').blur();
  await page.getByRole('button', { name: 'Connect Google account' }).click();
  await expect(page.getByText('arta@northline.example')).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await shot(page, 'gmail-settings');

  // A quotation, approved.
  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();
  await expect(workspace.getByLabel('Subject')).toHaveValue('Quotation for 50 ST-14 laptop stands');
  await workspace.getByRole('button', { name: 'Approve this version' }).click();

  // Into Gmail as a draft.
  await workspace.getByRole('button', { name: 'Put in Gmail as a draft' }).click();
  await expect(workspace.getByText(/The draft to mira@lisi\.example is in Gmail \(arta@northline\.example\)/)).toBeVisible();
  expect(google.drafts.size).toBe(1);
  const message = FakeGoogle.decode([...google.drafts.values()][0]?.raw ?? '');
  expect(message.headers.to).toBe('mira@lisi.example');
  expect(message.headers.subject).toBe('Quotation for 50 ST-14 laptop stands');
  expect(message.body).toContain('EUR 920.00 excluding VAT');
  await shot(page, 'gmail-draft-placed');

  await workspace.getByRole('button', { name: 'Open Gmail' }).first().click();
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls)).toEqual([
    'https://mail.google.com/mail/?authuser=arta%40northline.example#drafts',
  ]);

  // The employee presses Send in Gmail: the draft leaves the drafts folder.
  google.removeDraft([...google.drafts.keys()][0] ?? '');
  await workspace.getByRole('button', { name: 'Check Gmail' }).click();
  await expect(workspace.getByText(/no longer in Gmail: it was sent or deleted/)).toBeVisible();
  await shot(page, 'gmail-draft-gone');
  await workspace.getByRole('button', { name: 'I sent it' }).click();
  await expect(workspace.getByText('Waiting for client').first()).toBeVisible();

  // Deskfolk never asked Google to send anything.
  expect(google.sendAttempts).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
  await google.stop();
});
