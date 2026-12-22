import { expect, test } from '@playwright/test';
import { finishOnboarding, freshDataDir, launch, shot } from './app';

/** A first-time employee must be able to tell, on every step, what is happening and what to do next. */
test('A case says where it stands and what to do, from the first message to the answer', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'office');

  // Asking the app to send an e-mail explains how it works, instead of opening a puzzling case.
  await page.keyboard.press('ControlOrMeta+n');
  const capture = page.getByRole('dialog', { name: 'New work' });
  await capture.getByRole('textbox').fill('can u send email for me');
  await capture.getByRole('textbox').press('ControlOrMeta+Enter');
  await expect(capture.getByText('Deskfolk writes the e-mail. You send it.')).toBeVisible();
  await expect(capture.getByText('No case was opened.')).toBeVisible();
  await shot(page, 'guide-0-question');
  await page.keyboard.press('Escape');

  await page.keyboard.press('ControlOrMeta+n');
  await expect(capture.getByRole('button', { name: 'Client reply (Lisi Studio)' })).toHaveCount(0);
  await capture.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await capture.getByRole('button', { name: 'Start', exact: true }).click();

  const workspace = page.getByRole('dialog', { name: 'Case' });
  const step = workspace.getByRole('list', { name: 'Progress' }).locator('[aria-current="step"]');

  await workspace.getByRole('button', { name: 'prices.csv' }).click();
  await workspace.getByRole('button', { name: 'stock.csv' }).click();
  await expect(step).toContainText('You check');
  await expect(workspace.getByText('That does not send it.')).toBeVisible();
  // The reply is on screen without scrolling.
  await expect(workspace.getByLabel('Message')).toBeInViewport();
  await shot(page, 'guide-1-check');

  await workspace.getByRole('button', { name: 'Approve this version' }).click();
  await expect(step).toContainText('You send');
  await expect(workspace.getByText('Deskfolk cannot send e-mails.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Your office, 1 to send', includeHidden: true })).toBeAttached();
  await expect(page.getByText('One approved reply is waiting for you to send it.')).toBeAttached();
  await shot(page, 'guide-2-send');

  await workspace.getByRole('button', { name: 'I sent it' }).click();
  await expect(step).toContainText('Client answers');
  await expect(workspace.getByText('Nothing to do now.')).toBeVisible();
  await shot(page, 'guide-3-wait');

  await workspace.getByRole('button', { name: 'Record client reply' }).click();
  await page.getByRole('button', { name: 'Use a sample reply' }).click();
  await shot(page, 'guide-4-record');
  await page.getByRole('button', { name: 'Record reply', exact: true }).click();
  await expect(step).toContainText('Assistants write');
  await expect(workspace.getByText('Your files do not have the answer.')).toBeVisible();
  // What is missing is the first thing in the list.
  await expect(workspace.getByRole('table').first().getByRole('row').first()).toContainText('Missing');
  await shot(page, 'guide-5-missing');
  expect(errors).toEqual([]);
  await app.close();
});
