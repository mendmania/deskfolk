import { expect, test } from '@playwright/test';
import { startPractice } from '../tools/practice/office.mts';
import { freshDataDir, launch, shot } from './app';

/** `pnpm practice`: a person who only follows the steps on the page reaches the end, and every button it names exists. */
test('the practice office works by following the steps on its page', async () => {
  const practice = await startPractice(freshDataDir(), 0);
  const chatPage = async () => (await fetch(practice.url)).text();
  const steps = await chatPage();
  const named = (label: string) => {
    expect(steps, `the page names “${label}”`).toContain(`<b>${label}</b>`);
    return label;
  };
  /** Presses a button on the page, with the text it suggests or this one. */
  const write = async (chat: number, as: 'other' | 'me', text?: string) => {
    const suggestion = [...(await chatPage()).matchAll(/<textarea[^>]*>([^<]*)<\/textarea>/g)][chat]?.[1] ?? '';
    expect(text ?? suggestion).not.toBe('');
    const response = await fetch(practice.url, { method: 'POST', body: new URLSearchParams({ chat: String(chat), as, text: text ?? suggestion }) });
    expect(response.ok).toBe(true);
  };
  expect((await fetch(practice.url, { method: 'POST', headers: { origin: 'https://example.com' }, body: 'chat=0&as=me&text=x' })).status).toBe(403);

  const { app, page, errors } = await launch(practice.env.DESKFOLK_DATA_DIR, { env: practice.env });
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => void (await fetch(url));
  });
  const main = page.getByRole('main');
  const rail = (name: string) => page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${named(name)}`) });
  const button = (name: string) => page.getByRole('button', { name: named(name), exact: true });

  await rail('Settings').click();
  await expect(main.getByRole('heading', { name: named('Email'), exact: true })).toBeVisible();
  await button('Connect Google account').click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await rail('Inbox').click();
  await button('Choose chats').click();
  await page.getByLabel('Show Lisi Studio').selectOption({ label: named('Show: client Lisi Studio') });
  await page.getByLabel('Show Dren Demo').selectOption({ label: named('Show: colleagues') });
  await button('Done').click();
  await expect(main.getByRole('heading', { name: 'Lisi Studio' })).toBeVisible();
  await expect(page.getByText(/Dinner/)).toHaveCount(0);

  await button('Start').click();
  const reply = page.getByLabel('Message');
  await expect(reply).toHaveValue(/EUR 920\.00/);
  await expect(reply).toHaveValue(/32 units available/);
  named('Write as Dren');
  await write(1, 'other');
  await page.keyboard.press('Escape');
  await button('Check now').click();
  await button('Add to this case').click();
  await expect(page.getByRole('heading', { name: /What colleagues said/ })).toBeVisible();
  await expect(reply).not.toHaveValue(/4 January/);
  await button('Use in the reply').click();
  await expect(reply).toHaveValue(/4 January/);
  await shot(page, 'practice-colleague-used');

  await button('Approve this version').click();
  await button('Copy approved reply').click();
  named('Write as you');
  await write(0, 'me', await app.evaluate(({ clipboard }) => clipboard.readText()));
  await button('I sent it').click();
  await expect(page.getByText('Waiting for client').first()).toBeVisible();

  named('Write as Mira');
  await write(0, 'other');
  await page.keyboard.press('Escape');
  await button('Check now').click();
  await button('Add to this case').click();
  await expect(page.getByRole('dialog').getByText('What would shipping cost?', { exact: false }).first()).toBeVisible();

  expect(errors).toEqual([]);
  await app.close();
  await practice.stop();
});
