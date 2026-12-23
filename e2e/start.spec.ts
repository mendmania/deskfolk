import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sq as SQ } from '../apps/desktop/src/renderer/locales/sq';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

const sq = (text: string, vars: Record<string, string | number> = {}) => Object.entries(vars).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), SQ[text] ?? `missing: ${text}`);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** From an empty office to a working one, the way a new colleague meets it: no demo data, nothing prepared. */
test('a new employee is led from an empty office to clients, company data and newer copies', async () => {
  const dir = freshDataDir();
  const { app, page, errors } = await launch(dir, { demo: false });
  await finishOnboarding(page, 'office');
  const nav = page.getByRole('navigation', { name: 'Main' });
  const strip = page.getByRole('region', { name: 'Set up Deskfolk' });
  await expect(strip.getByText('0 of 7 done')).toBeVisible();
  await expect(strip.getByText('Next: Your name and signature')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)\.$/ })).toBeVisible();
  await shot(page, 'start-office');

  await strip.getByRole('button', { name: 'Continue' }).click();
  const step = (name: string) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });
  await expect(step('Your name and signature')).toContainText('Do this next');
  // Nothing is reported as connected that is not.
  await expect(step('The AI that writes your replies')).toContainText('To do');
  await expect(step('Gmail')).toContainText('Waiting for IT');
  await expect(step('Google Chat')).toContainText('Waiting for IT');
  await shot(page, 'start-guide');

  await step('Your name and signature').getByRole('button', { name: 'Fill in' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Arta Demo');
  await page.getByLabel('Role', { exact: true }).selectOption('b2b-sales');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'See what is set up' }).click();
  await expect(step('Your name and signature')).toContainText('Done');
  await step('The AI that writes your replies').getByRole('button', { name: 'I do not need this' }).click();
  await expect(step('The AI that writes your replies')).toContainText('Not needed');
  await expect(step('Your clients')).toContainText('Do this next');

  // Clients: the whole list at once, checked before anything is stored.
  await nextOpenDialog(app, [join(FIXTURES, 'sales/klientet.csv')]);
  await step('Your clients').getByRole('button', { name: 'Add a list of clients' }).click();
  const list = page.getByRole('dialog', { name: 'Clients from klientet.csv' });
  await expect(list.getByLabel('Company name')).toHaveValue('Klienti');
  await expect(list.getByLabel('E-mail')).toHaveValue('E-mail');
  await expect(list.getByText('New clients: 8')).toBeVisible();
  await expect(list.getByText('teuta@vesa.example, agon@vesa.example')).toBeVisible();
  await expect(list.getByText('1 row(s) without a company name are left out.')).toBeVisible();
  await shot(page, 'start-clients');
  await list.getByRole('button', { name: 'Add 8 client(s)' }).click();
  await expect(step('Your clients')).toContainText('8 clients, 7 of them with an e-mail address.');

  // Company data, one of the lists already old.
  const stock = join(dir, 'stock.csv');
  const newer = join(dir, 'stock (1).csv');
  const prices = join(dir, 'prices.csv');
  writeFileSync(prices, `sku,description,unit_price,currency,tax_basis,as_of\nST-14,Aluminium laptop stand,18.40,EUR,excl_vat,${daysAgo(1)}\n`);
  writeFileSync(stock, `sku,available_units,confirmed_delivery,as_of\nST-14,32,,${daysAgo(10)}\n`);
  writeFileSync(newer, `sku,available_units,confirmed_delivery,as_of\nST-14,60,,${daysAgo(0)}\n`);
  await expect(step('Your company’s data')).toContainText('Still missing: price list, stock list.');
  await nextOpenDialog(app, [prices, stock]);
  await step('Your company’s data').getByRole('button', { name: 'Add files' }).click();
  await expect(step('Your company’s data')).toContainText('2 in use.');
  await expect(step('Your first reply')).toContainText('Do this next');

  await nav.getByRole('button', { name: /^Office/ }).click();
  await expect(page.getByText('One list needs a newer copy.', { exact: false })).toBeVisible();
  await shot(page, 'start-old-list');
  await page.getByRole('button', { name: /stock\.csv.*10 days old\. Add a newer copy/ }).click();
  await expect(page.getByText('10 days old')).toBeVisible();
  await shot(page, 'start-library');

  // Adding the newer file is enough: Deskfolk asks once whether it replaces the old one.
  await nextOpenDialog(app, [newer]);
  await page.getByRole('button', { name: 'Add files' }).click();
  const question = page.getByRole('dialog', { name: 'Is this a newer copy?' });
  await expect(question.getByText('“stock (1).csv” looks like a newer copy of “stock.csv”', { exact: false })).toBeVisible();
  await shot(page, 'start-newer-copy');
  await question.getByRole('button', { name: 'Yes, replace the old one' }).click();
  await expect(question).toBeHidden();
  await expect(page.getByText('10 days old')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'stock (1).csv', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'stock.csv', exact: true })).toHaveCount(0);

  await nav.getByRole('button', { name: /^Office/ }).click();
  await strip.getByRole('button', { name: 'Hide' }).click();
  await expect(strip).toHaveCount(0);
  await app.close();

  // What was hidden, added and replaced is still so after a restart.
  const again = await launch(dir, { demo: false });
  await expect(again.page.getByText('A clear desk')).toBeVisible();
  await expect(again.page.getByRole('region', { name: 'Set up Deskfolk' })).toHaveCount(0);
  expect([...errors, ...again.errors]).toEqual([]);
  await again.app.close();
});

test('the same start in Albanian, for an operations employee', async () => {
  const { app, page, errors } = await launch(freshDataDir(), { demo: false });
  await nextOpenDialog(app, [join(FIXTURES, 'profiles/dren-operations.deskfolk.json')]);
  await page.getByRole('button', { name: 'Import my profile' }).click();
  for (let i = 0; i < 8; i += 1) await page.getByRole('button', { name: 'Vazhdo' }).click();
  await page.getByRole('button', { name: sq('Go to my office') }).click();
  const strip = page.getByRole('region', { name: sq('Set up Deskfolk') });
  await expect(strip.getByText(sq('{done} of {total} done', { done: 1, total: 7 }))).toBeVisible();
  await shot(page, 'start-today-sq');
  await strip.getByRole('button', { name: 'Vazhdo' }).click();
  await expect(page.getByText(sq('Prices, stock and orders in a reply come only from your own lists. Still missing: {lists}.', { lists: 'listë porosish, listë stoku' }))).toBeVisible();
  await shot(page, 'start-guide-sq');
  await nextOpenDialog(app, [join(FIXTURES, 'sales/klientet.csv')]);
  await page.getByRole('button', { name: sq('Add a list of clients') }).click();
  await page.getByText(sq('Perhaps already here: {n}', { n: 1 })).scrollIntoViewIfNeeded();
  await shot(page, 'start-clients-sq');
  await page.getByRole('button', { name: sq('Add {n} client(s)', { n: 8 }) }).click();
  await expect(page.getByText(sq('{n} clients, {m} of them with an e-mail address.', { n: 8, m: 7 }))).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('a reply built on a list that has grown old says so until the list is updated or confirmed', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page, 'office');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /^Library/ }).click();
  await page.getByRole('button', { name: 'prices.csv', exact: true }).click();
  await page.getByRole('button', { name: 'stock.csv', exact: true }).click();
  await page.getByRole('button', { name: 'stock.csv', exact: true }).click();
  await page.getByLabel('Ask me for a newer copy').selectOption('Every day');

  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await expect(workspace.getByText('stock.csv is 1 day old')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Next day' }).click();
  await nav.getByRole('button', { name: /^Cases/ }).click();
  await page.getByRole('button', { name: /50 ST-14/ }).first().click();
  await expect(page.getByText('stock.csv is 1 day old')).toBeVisible();
  await shot(page, 'start-case-old-list');
  await page.getByRole('button', { name: 'Update it' }).click();
  await page.getByRole('button', { name: 'It is still correct' }).click();
  await expect(page.getByText('1 day old')).toHaveCount(0);
  await nav.getByRole('button', { name: /^Cases/ }).click();
  await page.getByRole('button', { name: /50 ST-14/ }).first().click();
  await expect(page.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await expect(page.getByText('stock.csv is 1 day old')).toHaveCount(0);
  expect(errors).toEqual([]);
  await app.close();
});
