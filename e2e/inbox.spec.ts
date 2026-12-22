import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeGoogle } from '../packages/core/test/fake-google.ts';
import { FIXTURES, finishOnboarding, freshDataDir, launch, nextOpenDialog, shot } from './app';

const fixture = (name: string) => readFileSync(join(FIXTURES, name), 'utf8').trim();
const MIRA = 'Mira Demo <mira@lisi.example>';

/** The navigation, whatever the interface language calls it. */
const rail = (page: Page, name: RegExp) => page.getByRole('navigation').getByRole('button', { name });

/**
 * Nothing is pasted: a client's e-mail arrives, becomes a case, is answered in
 * the same conversation, and the client's reply comes back to that case.
 * Google is played by a local fake.
 */
test('a client e-mail is read from Gmail, answered in its conversation, and its reply comes back to the case', async () => {
  const google = await new FakeGoogle().start();
  const inquiry = google.deliver({ from: MIRA, subject: '50 ST-14 stands for our new office', body: fixture('sales/inquiry.txt').split('\n\n').slice(1).join('\n\n'), minutesAgo: 90, attachments: ['floor-plan.pdf'] });
  google.deliver({ from: 'Mum <mum@family.example>', subject: 'Dinner on Sunday', body: 'PRIVATE see you at seven', minutesAgo: 30 });

  const { app, page, errors } = await launch(freshDataDir(), { env: { DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) } });
  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as unknown as { openedUrls: string[] }).openedUrls = opened;
    shell.openExternal = async (url: string) => {
      if (url.includes('/o/oauth2/')) await fetch(url);
      else opened.push(url);
    };
  });
  await finishOnboarding(page, 'office');
  await expect(rail(page, /^Inbox/)).toHaveCount(0);

  // First without reading: then Google is asked for drafts only.
  await rail(page, /^Settings/).click();
  await page.getByRole('switch', { name: 'Place approved replies in Gmail as drafts' }).click();
  await page.getByText('Google app settings (set by IT)').click();
  await page.getByLabel('OAuth client ID').fill('test-client.apps.googleusercontent.com');
  await page.getByLabel('OAuth client ID').blur();
  await page.getByRole('button', { name: 'Connect Google account' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  expect(google.authorizeParams.at(-1)?.get('scope')).not.toContain('readonly');

  // Switching the Inbox on needs one more sign-in.
  await page.getByRole('switch', { name: 'Show my clients’ e-mails in Deskfolk' }).click();
  await expect(page.getByText('Google has not allowed this yet')).toBeVisible();
  await shot(page, 'inbox-settings');
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByText('Google has not allowed this yet')).toHaveCount(0);
  expect(google.authorizeParams.at(-1)?.get('scope')).toContain('gmail.readonly');

  // The demo banner no longer says that nothing leaves this computer.
  await expect(page.getByText('With live data from Gmail. Approved replies go to your Gmail as drafts.')).toBeVisible();

  // Only the client's e-mail is there.
  await rail(page, /^Inbox.*1 waiting/).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '50 ST-14 stands for our new office' })).toBeVisible();
  await expect(main.getByText('floor-plan.pdf')).toBeVisible();
  await expect(page.getByText(/Dinner|PRIVATE/)).toHaveCount(0);
  expect(google.textRead).toEqual([inquiry.id]);
  await shot(page, 'inbox');
  await main.getByRole('button', { name: 'Show in Gmail' }).click();
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { openedUrls: string[] }).openedUrls))
    .toEqual([`https://mail.google.com/mail/?authuser=arta%40northline.example#search/${encodeURIComponent(`rfc822msgid:${inquiry.id}@mail.example`)}`]);

  // One click to a prepared reply.
  await main.getByRole('button', { name: 'Start', exact: true }).click();
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await nextOpenDialog(app, [join(FIXTURES, 'sales/prices.csv'), join(FIXTURES, 'sales/stock.csv')]);
  await workspace.getByRole('button', { name: 'Add files' }).click();
  await expect(workspace.getByLabel('Subject')).toHaveValue('Re: 50 ST-14 stands for our new office');
  await expect(workspace.getByLabel('Message')).toHaveValue(/EUR 920\.00/);
  await workspace.getByRole('button', { name: 'Approve this version' }).click();
  await workspace.getByRole('button', { name: 'Put in Gmail as a draft' }).click();
  await expect(workspace.getByText(/Deskfolk notices within a few minutes/)).toBeVisible();
  const [draft] = [...google.drafts.values()];
  expect(draft?.threadId).toBe(inquiry.threadId);
  await shot(page, 'inbox-draft-in-conversation');

  // Sent in Gmail: nobody has to say so.
  google.sendDraft(draft?.id ?? '', { minutesAgo: 60 });
  await workspace.getByRole('button', { name: 'Check Gmail' }).click();
  await expect(workspace.getByText('Sent from Gmail')).toBeVisible();
  await expect(workspace.getByText('Waiting for client').first()).toBeVisible();

  // The client answers.
  google.deliver({ from: MIRA, subject: 'Re: 50 ST-14 stands for our new office', body: `${fixture('sales/reply.txt')}\n\nOn Mon, Arta <arta@northline.example> wrote:\n> At EUR 18.40 per unit`, threadId: inquiry.threadId, minutesAgo: 1 });
  await page.keyboard.press('Escape');
  await main.getByRole('button', { name: 'Check Gmail now' }).click();
  await rail(page, /^Office/).click();
  await page.getByRole('button', { name: /Mira.*replied|Lisi Studio replied/ }).first().click();
  await expect(workspace.getByText('We can consider a partial shipment.')).toBeInViewport();
  await expect(workspace.getByText('Older messages quoted below it are left out.')).toBeVisible();
  await shot(page, 'inbox-client-answered');
  await workspace.getByRole('button', { name: 'Prepare the answer' }).click();
  await expect(workspace.getByText('Waiting for information').first()).toBeVisible();

  expect(google.sendAttempts).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
  await google.stop();
});

test('an e-mail from someone new, brought in with a label, in Albanian', async () => {
  const google = await new FakeGoogle().start();
  google.labels.set('Label_9', 'Deskfolk');
  google.deliver({ from: 'Ilir Demo <ilir@newco.example>', subject: 'Çmimi për 10 mbajtëse', body: 'Përshëndetje,\n\nSa kushtojnë 10 copë ST-14?\n\nFaleminderit,\nIlir', labels: ['INBOX', 'Label_9'], minutesAgo: 15 });
  google.deliver({ from: MIRA, subject: 'Delivery on Friday', body: 'Hi Arta,\n\nCan you confirm Friday for our order?\n\nMira', minutesAgo: 45 });
  const { app, page, errors } = await launch(freshDataDir(), { env: { DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) } });
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => void (await fetch(url));
  });
  await finishOnboarding(page, 'office');
  await rail(page, /^Settings/).click();
  await page.getByRole('switch', { name: 'Place approved replies in Gmail as drafts' }).click();
  await page.getByRole('switch', { name: 'Show my clients’ e-mails in Deskfolk' }).click();
  await page.getByText('Google app settings (set by IT)').click();
  await page.getByLabel('OAuth client ID').fill('test-client.apps.googleusercontent.com');
  await page.getByLabel('OAuth client ID').blur();
  await page.getByRole('button', { name: 'Connect Google account' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const state = await window.deskfolk.invoke('app.state', {});
    if (!state.ok) throw new Error('no state');
    const profile = structuredClone(state.value.profile);
    profile.preferences.uiLanguage = 'sq';
    await window.deskfolk.invoke('profile.update', { profile });
  });

  await rail(page, /^Posta.*2/).click();
  const main = page.getByRole('main');
  await main.getByRole('button', { name: /Çmimi për 10 mbajtëse/ }).click();
  await expect(main.getByRole('button', { name: 'Nis', exact: true })).toBeDisabled();
  await main.getByPlaceholder('Emri i klientit të ri').fill('NewCo');
  await shot(page, 'inbox-new-sender-sq');
  await main.getByRole('button', { name: 'Nis', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('NewCo').first()).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Subjekti')).toHaveValue(/^Re: Çmimi për 10 mbajtëse/);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Ofertë: 10 ST-14 — NewCo' })).toBeVisible();
  await shot(page, 'inbox-case-sq');
  expect(google.sendAttempts).toEqual([]);
  expect(errors).toEqual([]);
  await app.close();
  await google.stop();
});
