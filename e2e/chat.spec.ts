import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeGoogle, ME } from '../packages/core/test/fake-google.ts';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

const INQUIRY = readFileSync(join(FIXTURES, 'sales/inquiry.txt'), 'utf8').split('\n\n').slice(1).join('\n\n').trim();
const MIRA = { id: 'users/501', name: 'Mira Demo', email: 'mira@lisi.example' };
const DREN = { id: 'users/502', name: 'Dren Demo', email: 'dren@northline.example' };
const MUM = { id: 'users/503', name: 'Mum', email: 'mum@family.example' };

const rail = (page: Page, name: RegExp) => page.getByRole('navigation').getByRole('button', { name });

async function catchLinks(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { openedUrls: string[] }).openedUrls = opened;
    shell.openExternal = async (url: string) => {
      if (url.includes('/o/oauth2/')) await fetch(url);
      else opened.push(url);
    };
  });
  return () => app.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls);
}

async function connectForChat(page: Page): Promise<void> {
  await rail(page, /^Settings/).click();
  await page.getByRole('switch', { name: 'Place approved replies in Gmail as drafts' }).click();
  await page.getByRole('switch', { name: 'Show chosen Google Chat conversations in Deskfolk' }).click();
  await page.getByText('Google app settings (set by IT)').click();
  await page.getByLabel('OAuth client ID').fill('test-client.apps.googleusercontent.com');
  await page.getByLabel('OAuth client ID').blur();
  await page.getByRole('button', { name: 'Connect Google account' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
}

/**
 * The employee picks the chats; a client's message becomes a case; a
 * colleague's answer reaches the reply only once the employee says so; the
 * reply is copied, never sent. Google is played by a local fake.
 */
test('a client writes in Google Chat, a colleague answers there, and the employee decides what the client is told', async () => {
  const google = await new FakeGoogle().start();
  const lisi = google.addChat({ displayName: 'Lisi Studio and Northline', external: true, members: [MIRA] });
  const dren = google.addChat({ members: [DREN] });
  const family = google.addChat({ members: [MUM] });
  google.say(family, MUM, 'PRIVATE see you at seven', { minutesAgo: 20 });
  google.say(lisi, MIRA, INQUIRY, { minutesAgo: 60 });

  const { app, page, errors } = await launch(freshDataDir(), { env: { DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) } });
  const openedLinks = await catchLinks(app);
  await finishOnboarding(page, 'office');
  await expect(rail(page, /^Inbox/)).toHaveCount(0);
  await connectForChat(page);
  expect(google.authorizeParams.at(-1)?.get('scope')).toContain('chat.messages.readonly');
  expect(google.authorizeParams.at(-1)?.get('scope')).not.toContain('gmail.readonly');
  await shot(page, 'chat-settings');

  // None are shown until they are chosen, and choosing lists names only.
  await rail(page, /^Inbox/).click();
  const main = page.getByRole('main');
  await expect(main.getByText('Which chats may Deskfolk show?')).toBeVisible();
  await shot(page, 'chat-none-chosen');
  await main.getByRole('button', { name: 'Choose chats' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose chats' });
  await picker.getByLabel('Show Lisi Studio and Northline').selectOption({ label: 'Show: client Lisi Studio' });
  await picker.getByLabel('Show Dren Demo').selectOption({ label: 'Show: colleagues' });
  await expect(picker.getByLabel('Show Mum')).toHaveValue('');
  await shot(page, 'chat-choose');
  await picker.getByRole('button', { name: 'Done' }).click();

  await expect(rail(page, /^Inbox.*1 waiting/)).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Lisi Studio and Northline' })).toBeVisible();
  await expect(page.getByText(/PRIVATE/)).toHaveCount(0);
  await shot(page, 'chat-inbox');
  await main.getByRole('button', { name: 'Open in Google Chat' }).click();
  await expect.poll(openedLinks).toHaveLength(1);
  expect((await openedLinks())[0]).toMatch(/^https:\/\/(chat|mail)\.google\.com\//);

  // One click to a prepared reply.
  await main.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();
  await expect(workspace.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await expect(workspace.getByLabel('Message')).not.toHaveValue(/4 January/);
  await shot(page, 'chat-case');

  // A colleague answers. It joins the case, but not the reply.
  google.say(dren, ME, 'When do the other 18 ST-14 for Lisi Studio arrive?', { minutesAgo: 3 });
  google.say(dren, DREN, 'The other 18 stands arrive on 4 January.', { minutesAgo: 1 });
  await page.keyboard.press('Escape');
  await main.getByRole('button', { name: 'Check now' }).click();
  await expect(main.getByRole('heading', { name: 'Dren Demo' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  await shot(page, 'chat-colleague');
  await main.getByRole('button', { name: 'Add to this case' }).click();
  await expect(workspace.getByRole('heading', { name: /What colleagues said/ })).toBeVisible();
  await expect(workspace.getByText('A colleague’s answer waits for you below.', { exact: false })).toBeVisible();
  await expect(workspace.getByLabel('Message')).not.toHaveValue(/4 January/);
  await shot(page, 'chat-colleague-waits');
  await workspace.getByRole('button', { name: 'Use in the reply' }).click();
  await expect(workspace.getByLabel('Message')).toHaveValue(/4 January/);
  await expect(workspace.getByLabel('Message')).not.toHaveValue(/Would you like me to check/);
  await expect(workspace.getByLabel('Subject')).toHaveCount(0);
  await shot(page, 'chat-colleague-used');

  // The reply is copied without a subject, and the employee sends it.
  await workspace.getByRole('button', { name: 'Approve this version' }).click();
  await expect(workspace.getByRole('button', { name: 'Put in Gmail as a draft' })).toHaveCount(0);
  await shot(page, 'chat-approved');
  await workspace.getByRole('button', { name: 'Copy approved reply' }).click();
  await expect(page.getByText('Copied. Paste it into Google Chat and send it yourself.')).toBeVisible();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied).toMatch(/4 January/);
  expect(copied).not.toMatch(/^Subject|^Re:|^Quotation for/);
  await workspace.getByRole('button', { name: 'I sent it' }).click();
  await expect(workspace.getByText('Waiting for client').first()).toBeVisible();
  await shot(page, 'chat-waiting');

  // The client answers in the same chat, and it joins their case.
  google.say(lisi, ME, copied, { minutesAgo: 0.5 });
  google.say(lisi, MIRA, 'We can consider a partial shipment. What would shipping cost?', { minutesAgo: 0.1 });
  await page.keyboard.press('Escape');
  await main.getByRole('button', { name: 'Check now' }).click();
  await main.getByRole('button', { name: 'Add to this case' }).click();
  await expect(workspace.getByText('We can consider a partial shipment.', { exact: false }).first()).toBeVisible();
  await shot(page, 'chat-client-answered');

  expect(google.sendAttempts).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
  await google.stop();
});

test('Google Chat in Albanian, beside e-mails, and stopped again', async () => {
  const google = await new FakeGoogle().start();
  const lisi = google.addChat({ displayName: 'Lisi Studio', external: true, members: [MIRA] });
  const logistics = google.addChat({ displayName: 'Logjistika', members: [DREN] });
  google.say(lisi, MIRA, 'Përshëndetje Arta, sa kushtojnë 10 copë ST-14?', { minutesAgo: 30, attachments: ['plani.pdf'] });
  google.say(logistics, DREN, '10 copët ST-14 për Lisi Studio nisen nesër.', { minutesAgo: 10 });
  google.deliver({ from: 'Mira Demo <mira@lisi.example>', subject: 'Delivery on Friday', body: 'Hi Arta,\n\nCan you confirm Friday for our order?\n\nMira', minutesAgo: 45 });

  const { app, page, errors } = await launch(freshDataDir(), { env: { DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) } });
  await catchLinks(app);
  await finishOnboarding(page, 'office');
  await connectForChat(page);
  await page.getByRole('switch', { name: 'Show my clients’ e-mails in Deskfolk' }).click();
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByText('Google has not allowed this yet')).toHaveCount(0);
  await page.evaluate(async () => {
    const state = await window.deskfolk.invoke('app.state', {});
    if (!state.ok) throw new Error('no state');
    const profile = structuredClone(state.value.profile);
    profile.preferences.uiLanguage = 'sq';
    await window.deskfolk.invoke('profile.update', { profile });
  });

  await rail(page, /^Posta/).click();
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Zgjidhni bisedat' }).click();
  const picker = page.getByRole('dialog', { name: 'Zgjidhni bisedat' });
  // Set to colleagues by mistake: Deskfolk asks here, and again at the message.
  const question = 'A është kjo bisedë me klientin tuaj Lisi Studio?';
  await picker.getByLabel('Shfaq Lisi Studio').selectOption({ label: 'Shfaqe: kolegët' });
  await picker.getByLabel('Shfaq Logjistika').selectOption({ label: 'Shfaqe: kolegët' });
  await expect(picker.getByText(question)).toHaveCount(1);
  await shot(page, 'chat-choose-sq');
  await picker.getByRole('button', { name: 'Kryer' }).click();
  await expect(rail(page, /^Posta.*3/)).toBeVisible();
  await main.getByRole('button', { name: /^Lisi Studio/ }).click();
  await expect(main.getByText('plani.pdf')).toBeVisible();
  await expect(main.getByText(question)).toBeVisible();
  await expect(main.getByRole('button', { name: 'Nis', exact: true })).toHaveCount(0);
  await shot(page, 'chat-looks-like-client-sq');
  await main.getByRole('button', { name: 'Po, është klienti' }).click();
  await expect(main.getByText(question)).toHaveCount(0);
  await shot(page, 'chat-inbox-sq');
  await main.getByRole('button', { name: 'Nis', exact: true }).click();
  const workspace = page.getByRole('dialog');
  await expect(workspace.getByRole('heading', { name: /10 ST-14/ })).toBeVisible();
  await page.keyboard.press('Escape');

  await main.getByRole('button', { name: /^Logjistika/ }).click();
  await main.getByRole('button', { name: 'Shto te ky rast' }).click();
  await expect(workspace.getByRole('heading', { name: /Çfarë thanë kolegët/ })).toBeVisible();
  await expect(workspace.getByText(/Shkruani datën në vend të një fjale si/)).toBeVisible();
  await shot(page, 'chat-colleague-sq');
  await page.keyboard.press('Escape');

  // Taking a chat away is one choice, and its messages go with it.
  google.say(logistics, DREN, 'Edhe diçka tjetër', { minutesAgo: 1 });
  await main.getByRole('button', { name: 'Kontrollo tani' }).click();
  await expect(main.getByText('Edhe diçka tjetër').first()).toBeVisible();
  await main.getByRole('button', { name: /^Bisedat e zgjedhura/ }).click();
  await picker.getByLabel('Shfaq Logjistika').selectOption({ label: 'Mos e shfaq' });
  await picker.getByRole('button', { name: 'Kryer' }).click();
  await expect(main.getByText('Edhe diçka tjetër')).toHaveCount(0);

  expect(google.sendAttempts).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
  await google.stop();
});
