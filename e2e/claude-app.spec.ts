import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { AddOn } from '../packages/core/test/claude-addon.ts';
import { GOOD_REPLY, INQUIRY, parseWork } from '../packages/core/test/pretend-claude-app.ts';
import { FIXTURES, ROOT, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot, sq } from './app';

const { unzipSync } = createRequire(join(ROOT, 'packages/core/package.json'))('fflate') as { unzipSync: (data: Uint8Array) => Record<string, Uint8Array> };

/** The real Claude app of whoever runs these tests must never open. */
async function catchOpening(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openPath = async (path) => (opened.push(path), '');
    shell.openExternal = async (url) => void opened.push(url);
    shell.showItemInFolder = (path) => void opened.push(path);
  });
  return () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
}

/** Installs the add-on file as the Claude app does: unpacks it and starts the command in its manifest. */
function install(file: string, dir: string): AddOn {
  const files = unzipSync(new Uint8Array(readFileSync(file)));
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), data);
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { manifest_version: string; server: { entry_point: string; mcp_config: { command: string; args: string[]; env: Record<string, string> } } };
  expect(manifest.manifest_version).toBe('0.3');
  expect(manifest.server.mcp_config).toMatchObject({ command: 'node', args: ['${__dirname}/server/index.js'] });
  return new AddOn(join(dir, manifest.server.entry_point), manifest.server.mcp_config.env);
}

const ADD_ON = join(ROOT, 'apps/desktop/src/claude-addon/server.mjs');
/** What people copy out of an e-mail: the words, without the lines that say who sent them. */
const WORDS_ONLY = readFileSync(join(FIXTURES, 'sales/inquiry.txt'), 'utf8').split('\n\n').slice(1).join('\n\n');

/** An office whose replies the Claude app writes, in one of the two languages, with the sample lists. */
async function useClaudeApp(page: Page, language: 'en' | 'sq'): Promise<void> {
  await page.evaluate(async (uiLanguage) => {
    const state = await window.deskfolk.invoke('app.state', {});
    if (!state.ok) throw new Error('no state');
    const profile = structuredClone(state.value.profile);
    profile.preferences.uiLanguage = uiLanguage;
    await window.deskfolk.invoke('profile.update', { profile });
    await window.deskfolk.invoke('settings.update', { patch: { runtime: { kind: 'claude-app' } } });
    for (const name of ['prices.csv', 'stock.csv'] as const) await window.deskfolk.invoke('demo.importSample', { name });
  }, language);
}

test('a message pasted into the Claude app becomes a case, and the employee says who wrote it', async () => {
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir);
  const opened = await catchOpening(app);
  await finishOnboarding(page);
  await useClaudeApp(page, 'en');

  // An add-on from before this was possible still connects, and Deskfolk offers the newer one.
  const old = new AddOn(ADD_ON, { DESKFOLK_DATA_DIR: dataDir });
  await old.call('list_waiting_work');
  old.close();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  await expect(page.getByText('There is a newer add-on')).toBeVisible();
  await page.getByText('Answer this with Deskfolk.').scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-sentences');
  await page.getByText('There is a newer add-on').scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-outdated');
  await page.getByRole('button', { name: 'Add it again' }).first().click();
  await expect.poll(async () => (await opened()).at(-1)).toBe(join(dataDir, 'claude-app', 'Deskfolk.mcpb'));
  const claude = install(join(dataDir, 'claude-app', 'Deskfolk.mcpb'), join(freshDataDir(), 'extension'));
  await claude.request('initialize', { protocolVersion: '2025-06-18' });
  await expect(page.getByText('There is a newer add-on')).toBeHidden();

  // Pasted without its "From" line: Deskfolk has only the name the employee told Claude.
  const reading = parseWork((await claude.call('add_client_message', { message: WORDS_ONLY, company: 'Lisi Studio' })).text);
  const writing = parseWork((await claude.call('save_work', { id: reading?.id, answer: INQUIRY })).text);
  expect((await claude.call('save_work', { id: writing?.id, answer: GOOD_REPLY })).text).toContain('The person confirms it in the case, with one click.');
  await page.getByRole('radio', { name: 'Queue' }).or(page.getByRole('button', { name: 'Queue' })).first().click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
  await page.getByRole('button', { name: /ST-14.*ready for review/ }).first().click();
  await expect(page.getByText('Is this message from Lisi Studio?')).toBeVisible();
  await expect(page.getByText('Say who this message is from', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve and copy' })).toBeDisabled();
  await shot(page, 'claude-app-who');
  await page.getByText('You gave this message to Claude, which passed it on here.').scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-passed-on');
  await page.getByRole('button', { name: 'Yes, Lisi Studio' }).click();
  await expect(page.getByText('Is this message from Lisi Studio?')).toBeHidden();
  await page.getByRole('button', { name: 'Approve and copy' }).click();
  await expect(page.getByRole('button', { name: 'Copy again' })).toBeVisible();

  // Somebody new: Deskfolk opens the case, and never adds a client by itself.
  const stranger = 'From: Besa Demo <besa@riva.example>\nCompany: Riva Atelier\nSubject: Opening hours\n\nHello,\n\nwhen are you open on Friday?\n\nBesa';
  await claude.call('add_client_message', { message: stranger });
  await page.getByText('Opening hours').first().click();
  await expect(page.getByText('Who is this message from?')).toBeVisible();
  await expect(page.getByLabel('Name of the new client')).toHaveValue('Riva Atelier');
  await shot(page, 'claude-app-new-client');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Riva Atelier' })).toBeVisible();
  await expect(page.getByText('Who is this message from?')).toBeHidden();
  expect(errors).toEqual([]);
  await app.close();
  claude.close();
});

test('the wrong client is corrected before a reply can go out, in Albanian', async () => {
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir);
  await catchOpening(app);
  await finishOnboarding(page);
  await useClaudeApp(page, 'sq');
  const claude = new AddOn(ADD_ON, { DESKFOLK_DATA_DIR: dataDir });
  const reading = parseWork((await claude.call('add_client_message', { message: WORDS_ONLY, company: 'Lisi Studio' })).text);
  const writing = parseWork((await claude.call('save_work', { id: reading?.id, answer: INQUIRY })).text);
  await claude.call('save_work', { id: writing?.id, answer: GOOD_REPLY });
  // Until the screen has heard of it, the assistant's own row names the case, too.
  await page.getByRole('button', { name: /ST-14.*gati për shqyrtim/ }).click();
  await expect(page.getByText('A është ky mesazh nga Lisi Studio?')).toBeVisible();
  await expect(page.getByRole('button', { name: sq('Approve and copy') })).toBeDisabled();
  await shot(page, 'claude-app-who-sq');
  await page.getByRole('button', { name: 'Jo, nga dikush tjetër' }).click();
  await page.getByLabel('Emri i klientit të ri').fill('Riva Atelier');
  await shot(page, 'claude-app-somebody-else-sq');
  await page.getByRole('button', { name: 'Ruaj', exact: true }).click();
  // The reply was written for somebody else, so Claude is asked for another one.
  await expect(page.getByText('Kërkojini Claude-it ta përgatisë këtë')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Riva Atelier/ })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Gati për shqyrtim')).toBeHidden();
  await shot(page, 'claude-app-again-sq');
  expect((await claude.call('get_work')).text).not.toContain('Lisi');
  expect(errors).toEqual([]);
  await app.close();
  claude.close();
});

test('replies are written by the employee\u2019s own Claude app, and only they approve', async () => {
  const dataDir = freshDataDir();
  const first = await launch(dataDir);
  const { page } = first;
  const opened = await catchOpening(first.app);
  await finishOnboarding(page);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  await page.getByText('Connection settings (normally set by IT)').click();
  await page.getByLabel('Assistant runtime').selectOption('claude-app');
  await expect(page.getByText('Your Claude app is not connected yet.')).toBeVisible();
  await page.getByText('Protect your clients’ messages').scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-setup');
  await page.getByRole('button', { name: 'Add to Claude' }).click();
  await expect.poll(opened).toEqual([join(dataDir, 'claude-app', 'Deskfolk.mcpb')]);

  const claude = install(join(dataDir, 'claude-app', 'Deskfolk.mcpb'), join(freshDataDir(), 'extension'));
  await claude.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  await expect(page.getByText('Connected to your Claude app.')).toBeVisible();
  await shot(page, 'claude-app-connected');

  // Nothing has read the message, so Deskfolk does not pretend to know what it is about.
  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await expect(page.getByRole('button', { name: 'Prepare with Claude' })).toBeVisible();
  await page.getByRole('button', { name: 'Something else…' }).click();
  await expect(page.getByLabel('What should happen').locator('option:checked')).toHaveText('Claude decides when it reads the message');
  await shot(page, 'claude-app-new-work');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByText('Ask Claude to prepare this')).toBeVisible();
  await nextOpenDialog(first.app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();
  await expect(workspace.getByText('prices.csv').first()).toBeVisible();
  await shot(page, 'claude-app-waiting');
  await workspace.getByRole('button', { name: 'Open Claude' }).click();
  await expect.poll(async () => (await opened()).at(-1)).toBe('claude://claude.ai/new?q=Prepare%20my%20Deskfolk%20replies.');

  // Waiting work survives closing Deskfolk, and the first screen says that it waits.
  await first.app.close();
  expect((await claude.call('get_work')).text).toContain('open Deskfolk');
  const second = await launch(dataDir);
  await catchOpening(second.app);
  await expect(second.page.getByText('1 case is waiting for Claude')).toBeVisible();
  await expect(second.page.getByText('Nothing needs you right now.')).toHaveCount(0);
  await shot(second.page, 'claude-app-office');
  await second.page.getByRole('radio', { name: 'Queue' }).or(second.page.getByRole('button', { name: 'Queue' })).first().click();
  await expect(second.page.getByText('1 case is waiting for Claude')).toBeVisible();
  await shot(second.page, 'claude-app-today');

  const reading = parseWork((await claude.call('get_work')).text);
  const writing = parseWork((await claude.call('save_work', { id: reading?.id, answer: INQUIRY })).text);
  expect(await claude.call('save_work', { id: writing?.id, answer: { ...GOOD_REPLY, body: GOOD_REPLY.body.replace('920.00', '900.00') } })).toMatchObject({ isError: true });
  expect((await claude.call('save_work', { id: writing?.id, answer: GOOD_REPLY })).text).toContain('1 reply is ready in Deskfolk');
  await expect(second.page.getByText('1 case is waiting for Claude')).toBeHidden();

  await second.page.getByRole('button', { name: /ST-14.*ready for review/ }).first().click();
  const ready = second.page;
  await expect(ready.getByLabel('Message')).toHaveValue(GOOD_REPLY.body);
  await shot(second.page, 'claude-app-ready');
  await ready.getByRole('button', { name: 'Shorten' }).click();
  await expect(ready.getByText('Ask Claude to prepare this')).toBeVisible();
  await ready.getByRole('button', { name: 'Stop waiting' }).click();
  await ready.getByRole('button', { name: 'Approve and copy' }).click();
  await expect(ready.getByRole('button', { name: 'Copy again' })).toBeVisible();
  expect([...first.errors, ...second.errors]).toEqual([]);
  await second.app.close();
  claude.close();
});

test('a new employee without a key connects their own Claude app, in Albanian', async () => {
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir, { demo: false });
  const opened = await catchOpening(app);
  await finishOnboarding(page);
  await page.evaluate(async () => {
    const state = await window.deskfolk.invoke('app.state', {});
    if (!state.ok) throw new Error('no state');
    const profile = structuredClone(state.value.profile);
    profile.preferences.uiLanguage = 'sq';
    await window.deskfolk.invoke('profile.update', { profile });
  });
  await page.getByRole('button', { name: /^Cilësimet/ }).click();
  const offer = page.getByRole('button', { name: 'Përdor aplikacionin tim Claude' });
  await offer.scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-offer-sq');
  await offer.click();
  await page.getByRole('button', { name: 'Shto në Claude' }).click();
  const claude = install(join(dataDir, 'claude-app', 'Deskfolk.mcpb'), join(freshDataDir(), 'extension'));
  await claude.request('initialize', { protocolVersion: '2025-11-25' });
  await expect(page.getByText('I lidhur', { exact: true }).or(page.getByText('E lidhur', { exact: true })).first()).toBeVisible();
  await page.getByText('Mbrojini mesazhet e klientëve tuaj').scrollIntoViewIfNeeded();
  await shot(page, 'claude-app-setup-sq');

  await page.keyboard.press('ControlOrMeta+n');
  await page.getByRole('dialog').getByRole('textbox').first().fill(readFileSync(join(FIXTURES, 'operations/request.txt'), 'utf8'));
  // One click opens the case here and Claude beside it, with the sentence that starts it already written.
  await page.getByRole('button', { name: sq('Prepare with Claude') }).click();
  await expect(page.getByText('Kërkojini Claude-it ta përgatisë këtë')).toBeVisible();
  await expect.poll(async () => (await opened()).at(-1)).toMatch(/^claude:\/\/claude\.ai\/new\?q=/);
  await expect(page.getByRole('heading', { name: 'A është nisur porosia PO-88?' })).toBeVisible();
  await shot(page, 'claude-app-waiting-sq');
  expect((await claude.call('list_waiting_work')).text).toContain('1 piece(s) of work');
  expect(errors).toEqual([]);
  await app.close();
  claude.close();
});
