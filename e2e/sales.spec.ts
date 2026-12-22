import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

/**
 * The first complete business scenario, driven through the real desktop app:
 * the 21 steps listed in the product brief, in order, across two restarts.
 */
test('B2B sales: Lisi Studio quotation from request to forgotten memory', async () => {
  const dataDir = freshDataDir();

  // 1. Launch the application.
  let { app, page, errors } = await launch(dataDir);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Welcome');
  await shot(page, '01-welcome');

  // 2. Import an employee profile (through the native file dialog).
  await nextOpenDialog(app, [join(FIXTURES, 'profiles/arta-sales.deskfolk.json')]);
  await page.getByRole('button', { name: 'Import my profile' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Arta.');
  await expect(page.getByText("Arta's Sales Office")).toBeVisible();
  await finishOnboarding(page, 'sample');

  // 3. Create the B2B case from the pasted inquiry.
  await expect(page.getByRole('dialog', { name: 'New work' })).toBeVisible();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await expect(page.getByText('Recognised from the sender’s e-mail address.')).toBeVisible();
  await expect(page.getByLabel('Client')).toHaveValue(/.+/);
  await shot(page, '02-capture');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByRole('heading', { level: 1 })).toContainText('50 ST-14');

  // 4. Import the sample price and stock files (native dialog, attached to the case).
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();

  // 5. The reply is prepared with the expected figures.
  await expect(workspace.getByLabel('Subject')).toHaveValue('Quotation for 50 ST-14 laptop stands');
  const body = workspace.getByLabel('Message');
  await expect(body).toHaveValue(/At EUR 18\.40 per unit, 50 ST-14 laptop stands would cost EUR 920\.00 excluding VAT\./);
  await expect(body).toHaveValue(/Our latest stock list shows 32 units available\./);
  await expect(body).toHaveValue(/I cannot currently confirm Friday delivery for all 50 units\./);
  await expect(body).toHaveValue(/remaining 18 units\?/);
  await expect(body).not.toHaveValue(/ST-140|31\.00|260/);
  await expect(workspace.getByText('Every amount, date and promise in this draft is supported by the evidence.')).toBeVisible();
  await shot(page, '03-case-draft');

  // 6. Inspect supporting evidence: row 2 of the price list, unit_price column.
  await workspace.getByRole('button', { name: /prices\.csv, row 2/ }).first().click();
  const evidence = page.getByRole('dialog', { name: 'prices.csv' });
  await expect(evidence.getByText('Highlighted: row 2, column “unit_price”.')).toBeVisible();
  await expect(evidence.locator('tr.bg-accent-soft')).toContainText('18.40');
  await expect(evidence.locator('tr.bg-accent-soft')).toContainText('ST-14');
  await shot(page, '04-evidence');
  await evidence.getByRole('button', { name: 'Close' }).click();

  // 7. Introduce conflicting information.
  await workspace.getByRole('button', { name: 'prices-conflict.csv' }).click();
  await expect(workspace.getByText('Two sources disagree on the unit price of ST-14')).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Approve this version' })).toHaveCount(0);
  await expect(workspace.getByText('Needs your decision')).toBeVisible();
  await shot(page, '05-conflict');

  // 8. Resolve the conflict; the decision is recorded.
  await workspace.getByRole('radio').first().check();
  await workspace.getByLabel('Reason').fill('Official December list');
  await workspace.getByRole('button', { name: 'Use this value' }).click();
  await expect(workspace.getByText(/You decided the unit price of ST-14: EUR 18\.40/)).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Approve this version' })).toBeEnabled();

  // 9. Edit the draft.
  const original = await body.inputValue();
  await body.fill(original.replace('Hi Mira,', 'Hello Mira,'));
  await expect(workspace.getByRole('button', { name: 'Approve this version' })).toBeDisabled();
  await workspace.getByRole('button', { name: 'Save changes' }).click();
  await expect(workspace.getByRole('button', { name: 'Approve this version' })).toBeEnabled();

  // 10. Approve the draft.
  await workspace.getByRole('button', { name: 'Approve this version' }).click();
  await expect(workspace.getByText('Approved, not sent')).toBeVisible();

  // 11. Copy the approved version; the clipboard holds exactly the approved text.
  await workspace.getByRole('button', { name: 'Copy approved reply' }).click();
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('Hello Mira,');
  const clipboard = await app.evaluate(({ clipboard: c }) => c.readText());
  expect(clipboard).toContain('Quotation for 50 ST-14 laptop stands');
  expect(clipboard).toContain('EUR 920.00 excluding VAT');
  // Copying is not sending.
  await expect(workspace.getByText('Approved, not sent')).toBeVisible();
  await shot(page, '06-approved');

  // 12–13. Confirm it was sent manually; the follow-up is scheduled two business days later.
  await workspace.getByRole('button', { name: 'I sent it' }).click();
  await expect(workspace.getByText('Waiting for client')).toBeVisible();
  await expect(workspace.getByText(/Follow-up reminder: Wed 23 Dec, 09:15/)).toBeVisible();
  await shot(page, '07-waiting');
  expect(errors).toEqual([]);

  // 14–15. Restart the application; the case and the reminder are still there.
  await app.close();
  ({ app, page, errors } = await launch(dataDir));
  await page.getByRole('button', { name: 'Calendar' }).click();
  await expect(page.getByText(/Follow up with Mira/)).toBeVisible();
  await expect(page.getByText('Wed 23 Dec, 09:15')).toBeVisible();
  await page.getByRole('button', { name: 'Cases' }).click();
  await page.getByRole('radio', { name: 'Waiting' }).click();
  await page.getByRole('button', { name: /Quote: 50 ST-14/ }).click();
  const pane = page.getByRole('main');
  await expect(pane.getByText('Waiting for client').first()).toBeVisible();
  await expect(pane.getByLabel('Message')).toHaveValue(/Hello Mira,/);

  // 16. Record the customer's reply.
  await pane.getByRole('button', { name: 'Record client reply' }).click();
  await page.getByLabel('Client reply').fill(readFileSync(join(FIXTURES, 'sales/reply.txt'), 'utf8'));
  await page.getByRole('button', { name: 'Record reply', exact: true }).click();

  // 17. The waiting-for-reply reminder was cancelled, and the case is actionable again.
  await expect(pane.getByText(/cancelled: The client replied\./)).toBeVisible();
  await expect(pane.getByText('Needs information').first()).toBeVisible();
  await expect(pane.getByText(/Check the shipping rate for the first shipment/).first()).toBeVisible();
  await expect(pane.getByText('EUR 588.80')).toBeVisible();
  await shot(page, '08-reply-recorded');

  // 18. Confirm the new memory.
  await expect(pane.getByText('preferred currency: EUR')).toBeVisible();
  await expect(pane.getByText('Would be remembered for Lisi Studio only.')).toBeVisible();
  await pane.getByRole('button', { name: 'Remember', exact: true }).click();

  // 19. The memory is scoped to the correct client.
  await page.getByRole('button', { name: 'Memory' }).click();
  const memory = page.getByRole('main');
  await expect(memory.getByText('EUR', { exact: true })).toBeVisible();
  await expect(memory.getByText('Only Lisi Studio')).toBeVisible();
  await shot(page, '09-memory');

  // 20. Delete the memory.
  await memory.getByRole('button', { name: 'Forget' }).click();
  await page.getByRole('dialog', { name: 'Forget this?' }).getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(memory.getByText('Nothing remembered yet')).toBeVisible();
  expect(errors).toEqual([]);

  // 21. Restart and verify it stays forgotten.
  await app.close();
  ({ app, page, errors } = await launch(dataDir));
  await page.getByRole('button', { name: 'Memory' }).click();
  await expect(page.getByRole('main').getByText('Nothing remembered yet')).toBeVisible();
  await expect(page.getByRole('main').getByText('Only Lisi Studio')).toHaveCount(0);
  expect(errors).toEqual([]);
  await app.close();
});
