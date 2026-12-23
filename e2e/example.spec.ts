import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { join } from 'node:path';
import { sq as SQ } from '../apps/desktop/src/renderer/locales/sq';
import { AddOn } from '../packages/core/test/claude-addon.ts';
import { GOOD_REPLY, INQUIRY, parseWork } from '../packages/core/test/pretend-claude-app.ts';
import { FIXTURES, ROOT, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

const ADD_ON = join(ROOT, 'apps/desktop/src/claude-addon/server.mjs');
const sq = (text: string) => SQ[text] ?? `missing: ${text}`;

/** The real Claude app of whoever runs these tests must never open. */
async function catchOpening(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = async (url) => void opened.push(url);
  });
  return () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
}

/** The employee's Claude app, connected to an office that has nothing in it. */
async function connectClaude(page: Page, dataDir: string): Promise<AddOn> {
  await page.evaluate(() => window.deskfolk.invoke('settings.update', { patch: { runtime: { kind: 'claude-app' } } }));
  const claude = new AddOn(ADD_ON, { DESKFOLK_DATA_DIR: dataDir });
  await claude.request('initialize', { protocolVersion: '2025-06-18' });
  await claude.call('list_waiting_work');
  return claude;
}

/** What Claude does after the employee pressed Enter there. */
async function answer(claude: AddOn, reply: { subject: string; body: string }, reading: object = INQUIRY): Promise<string> {
  const first = parseWork((await claude.call('get_work')).text);
  const second = parseWork((await claude.call('save_work', { id: first?.id, answer: reading })).text);
  return (await claude.call('save_work', { id: second?.id, answer: reply })).text;
}

test('an employee tries the example in their own empty office, and removes it again', async () => {
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir, { demo: false });
  const opened = await catchOpening(app);
  await finishOnboarding(page, 'office');
  await expect(page.getByText('A clear desk')).toBeVisible();
  // Without an AI that could write it, the example is not offered.
  await expect(page.getByRole('button', { name: 'Try an example' })).toHaveCount(0);

  const claude = await connectClaude(page, dataDir);
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeVisible();
  await shot(page, 'example-offer');
  await page.getByRole('button', { name: 'Try an example' }).click();

  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: 'Example: a quote for Lisi Studio' })).toBeVisible();
  await expect(drawer.getByText('This is an example', { exact: true })).toBeVisible();
  await expect(drawer.getByText('Ask Claude to prepare this')).toBeVisible();
  await shot(page, 'example-ask-claude');
  await drawer.getByRole('button', { name: 'Open Claude' }).click();
  await expect.poll(async () => (await opened()).at(-1)).toContain('q=Prepare%20my%20Deskfolk%20replies.');

  expect(await answer(claude, GOOD_REPLY)).toContain('1 reply is ready in Deskfolk');
  await expect(drawer.getByRole('button', { name: 'Approve this version' })).toBeEnabled();
  await expect(drawer.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await shot(page, 'example-reply');
  await drawer.getByRole('button', { name: 'Approve this version' }).click();
  await expect(drawer.getByText('Now you would send it yourself')).toBeVisible();
  await shot(page, 'example-send');
  await drawer.getByRole('button', { name: 'I sent it' }).click();
  await expect(drawer.getByText('That is all there is to it')).toBeVisible();
  await shot(page, 'example-done');

  await drawer.getByRole('button', { name: 'Remove the example' }).click();
  await expect(page.getByText('The example was removed.')).toBeVisible();
  await expect(page.getByText('A clear desk')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' });
  // It is offered in the other view, and among the first steps, just the same.
  await page.getByRole('radio', { name: 'Queue' }).click();
  await expect(page.getByRole('button', { name: 'Try an example' })).toBeVisible();
  await shot(page, 'example-offer-today');
  await page.getByRole('region', { name: 'Set up Deskfolk' }).getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^Your first reply/ }) }).getByRole('button', { name: 'Try an example' })).toBeVisible();
  await shot(page, 'example-offer-setup');
  await nav.getByRole('button', { name: /^Clients/ }).click();
  await expect(page.getByText('Lisi Studio')).toHaveCount(0);
  await nav.getByRole('button', { name: /^Library/ }).click();
  await expect(page.getByText('(example)')).toHaveCount(0);

  claude.close();
  expect(errors).toEqual([]);
  await app.close();
});

test('the example in Albanian, opened from the welcome screens and found again after a restart', async () => {
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir, { demo: false });
  await nextOpenDialog(app, [join(FIXTURES, 'profiles/dren-operations.deskfolk.json')]);
  await page.getByRole('button', { name: 'Import my profile' }).click();
  await expect(page.getByRole('button', { name: 'Vazhdo' })).toBeVisible();
  const claude = await connectClaude(page, dataDir);
  for (let i = 0; i < 8; i += 1) await page.getByRole('button', { name: 'Vazhdo' }).click();
  await shot(page, 'example-welcome-sq');
  await page.getByRole('button', { name: sq('Try an example') }).click();
  await expect(page.getByRole('heading', { name: 'Shembull: një ofertë për Lisi Studio' })).toBeVisible();
  await expect(page.getByText(sq('Ask Claude to prepare this'))).toBeVisible();
  await shot(page, 'example-ask-claude-sq');

  const reply = {
    subject: 'Ofertë: 50 copë ST-14',
    body: 'Përshëndetje Mira,\n\nMe EUR 18.40 për copë, 50 copë ST-14 kushtojnë EUR 920.00 pa TVSH.\n\nNë stok kemi 32 copë.\n\nPër momentin nuk mund ta konfirmoj dorëzimin e të gjitha 50 copëve deri të premten.\n\nMe respekt,\nDren',
  };
  expect(await answer(claude, reply, { ...INQUIRY, language: 'sq' })).toContain('1 reply is ready in Deskfolk');
  await expect(page.getByRole('button', { name: sq('Approve this version') })).toBeVisible();
  await shot(page, 'example-reply-sq');
  claude.close();
  await app.close();

  const again = await launch(dataDir, { demo: false });
  await again.page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${sq('Cases')}`) }).click();
  await again.page.getByText('Shembull: një ofertë për Lisi Studio').first().click();
  await again.page.getByRole('button', { name: sq('Remove the example') }).click();
  await expect(again.page.getByText(sq('The example was removed.'))).toBeVisible();
  await expect(again.page.getByText('Shembull: një ofertë për Lisi Studio')).toHaveCount(0);
  expect([...errors, ...again.errors]).toEqual([]);
  await again.app.close();
});
