import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { FIXTURES, finishOnboarding, freshDataDir, launch, messageBox, nextOpenDialog, shot } from './app';

test('a support table: say what clients may see, answer one client, withhold another client’s request', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page);
  const nav = page.getByRole('navigation', { name: 'Main' });

  await nav.getByRole('button', { name: /^Library/ }).click();
  await nextOpenDialog(app, [join(FIXTURES, 'general/kerkesat.csv')]);
  await page.getByRole('button', { name: 'Add files' }).click();
  await page.getByRole('button', { name: 'Check columns' }).click();
  const dialog = page.getByRole('dialog', { name: 'Columns of kerkesat.csv' });
  const confirm = dialog.getByRole('button', { name: 'Confirm columns' });
  await dialog.getByLabel('Code or number of each row').selectOption('Nr. i kërkesës');
  await dialog.getByLabel('Client the row belongs to').selectOption('Klienti');
  await expect(confirm).toBeDisabled();
  for (const column of ['Tema', 'Gjendja', 'Afati']) await dialog.getByRole('checkbox', { name: column }).check();
  await expect(dialog.getByRole('checkbox', { name: /Shënime të brendshme looks internal/ })).not.toBeChecked();
  await shot(page, 'records-dialog');
  await confirm.click();
  await expect(dialog).toBeHidden();

  const ask = async (text: string) => {
    await page.getByRole('button', { name: /Paste a message/ }).click();
    const capture = page.getByRole('dialog', { name: 'New work' });
    await messageBox(page).fill(text);
    return capture;
  };
  const startCase = async (number: string) => {
    const capture = await ask(`From: Mira Demo <mira@lisi.example>\nCompany: Lisi Studio\nSubject: Request nr. ${number}\n\nHi Arta,\n\nAny news on request nr. ${number}?\n\nThanks,\nMira`);
    await capture.getByRole('button', { name: 'Prepare the reply' }).click();
    return { capture, workspace: page.getByRole('dialog', { name: 'Case' }) };
  };

  const { workspace: own } = await startCase('2041');
  await expect(own.getByLabel('Message')).toHaveValue(/Gjendja \(2041\): Zëvendësimi u miratua/);
  await expect(own.getByText('Klient i vështirë')).toHaveCount(0);
  await shot(page, 'records-case');
  await own.getByRole('button', { name: 'Close', exact: true }).click();

  // Lisi Studio has a case already, and only the employee knows whether this belongs to it.
  const { capture, workspace: other } = await startCase('2042');
  await expect(capture.getByText('Lisi Studio has an open case. Is this message part of it?')).toBeVisible();
  await shot(page, 'records-which-case');
  await capture.getByRole('button', { name: 'No, it is something new' }).click();
  await expect(other.getByText('Row 3 of kerkesat.csv belongs to Drini Office, not to Lisi Studio. Nothing from it was used.')).toBeVisible();
  await expect(other.getByLabel('Message')).not.toHaveValue(/shqyrtim|Drini/);
  await other.getByRole('button', { name: 'Close', exact: true }).click();

  // The employee's own question shows the whole row, without a case and without AI.
  const answer = await ask('Ku është kërkesa nr. 2042?');
  await answer.getByRole('button', { name: 'Continue' }).click();
  await expect(answer.getByText('2042 in kerkesat.csv, row 3')).toBeVisible();
  await expect(answer.getByText(/Gabim yni/)).toBeVisible();
  await expect(answer.getByRole('button', { name: 'A client asked this: prepare a reply' })).toBeVisible();
  await shot(page, 'records-answer');
  expect(errors).toEqual([]);
  await app.close();
});
