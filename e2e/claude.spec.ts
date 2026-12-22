import { expect, test } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { FakeClaude, GOOD_REPLY } from '../packages/core/test/fake-claude.ts';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

/**
 * The direct Claude connection, from entering the key to a reply written by a
 * stronger model. Claude is played by a local fake (development builds only
 * honour DESKFOLK_CLAUDE_BASE_URL; packaged builds ignore it).
 */
test('connect Claude with a key, get a reply from the right models, ask for a stronger one, see the cost', async () => {
  const claude = await new FakeClaude().start();
  const dataDir = freshDataDir();
  const { app, page, errors } = await launch(dataDir, { env: { DESKFOLK_CLAUDE_BASE_URL: claude.url } });
  await finishOnboarding(page, 'office');

  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /^Settings/ }).click();
  await page.getByText('Connection settings (normally set by IT)').click();
  await page.getByLabel('Assistant runtime').selectOption('claude');
  await expect(page.getByText('Claude is not connected yet.')).toBeVisible();
  await expect(page.getByText('Fictional data. Text for tasks goes to Claude.')).toBeVisible();

  // A subscription token is refused; an ordinary key is stored and checked.
  const key = page.getByLabel('Claude API key');
  await key.fill('sk-ant-oat01-abcdefghijklmnopqrstuvwxyz');
  await page.getByRole('button', { name: 'Store key' }).click();
  await expect(page.getByText(/sign-in token from a personal Claude plan/)).toBeVisible();
  await key.fill(claude.key);
  await page.getByRole('button', { name: 'Store key' }).click();
  await expect(page.getByText('Connected to Claude.')).toBeVisible();
  await expect(page.getByText('This key can use Haiku 5.5, Sonnet 5.6, Opus 5.6.')).toBeVisible();
  await expect(key).toHaveValue('');
  await page.getByText('Which model does what').scrollIntoViewIfNeeded();
  await shot(page, 'claude-settings');

  await page.getByRole('button', { name: /Paste a message/ }).click();
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();
  await expect(workspace.getByLabel('Subject')).toHaveValue(GOOD_REPLY.subject);
  expect(claude.modelsAsked().filter((model) => model.includes('haiku'))).toHaveLength(1);
  expect(claude.modelsAsked().at(-1)).toBe('claude-sonnet-5-6');

  claude.answer = () => ({ output: { ...GOOD_REPLY, body: GOOD_REPLY.body.replace('Kind regards', 'Best regards') } });
  await workspace.getByRole('button', { name: 'Try a stronger model' }).click();
  await expect(workspace.getByLabel('Message')).toHaveValue(/Best regards/);
  expect(claude.modelsAsked().at(-1)).toBe('claude-opus-5-6');
  await workspace.getByRole('button', { name: 'Try a stronger model' }).scrollIntoViewIfNeeded();
  await shot(page, 'claude-draft');

  await workspace.getByRole('button', { name: 'Close', exact: true }).click();
  await nav.getByRole('button', { name: /^Assistants/ }).click();
  await expect(page.getByText(/AI use: about \$0\.0\d of \$20 this month/)).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Opus 5.6' })).toBeVisible();
  await shot(page, 'claude-usage');
  await app.close();

  // The key is on disk only in its protected file.
  const files = readdirSync(dataDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !/Cache|SingletonLock/.test(entry.parentPath));
  for (const file of files) expect(readFileSync(join(file.parentPath, file.name)).includes(claude.key), file.name).toBe(false);
  expect(errors).toEqual([]);
  await claude.stop();
});
