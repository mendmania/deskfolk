import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, copied, finishOnboarding, freshDataDir, goTo, launch, messageBox, nextOpenDialog, shot, sq, startSample } from './app';

const INQUIRY = readFileSync(join(FIXTURES, 'sales/inquiry.txt'), 'utf8').trim();
const english = (text: string) => text;

/** What the employee really clicks, counted by the page. */
async function countClicks(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const state = window as unknown as { clicks: number };
    state.clicks = 0;
    addEventListener('click', (event) => void (event.isTrusted && (state.clicks += 1)), true);
  });
  return () => page.evaluate(() => (window as unknown as { clicks: number }).clicks);
}

/** Pasting right after coming from another program, with nothing selected. The real clipboard is never read. */
async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((words) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', words);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

/** What somebody does who double-clicks everything. The second click lands on whatever is there by then. */
async function doubleClick(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  if (!box) throw new Error('There is nothing to click.');
  await page.mouse.dblclick(box.x + 20, box.y + box.height / 2, { delay: 70 });
  // Time for a second click to do damage, if it could.
  await page.waitForTimeout(400);
}

/** The promise this product makes. Every click added to this path has to be worth it. */
for (const [language, t] of [['en', english], ['sq', sq]] as const) {
  test(`three clicks from a client's message to an answer that is on its way (${language})`, async () => {
    const { app, page, errors } = await launch(freshDataDir());
    await page.getByRole('radio', { name: language === 'sq' ? 'Shqip' : 'English' }).click();
    await page.getByRole('button', { name: t('Continue') }).click();
    await page.getByRole('button', { name: t('Continue') }).click();
    await page.getByRole('button', { name: t('Use the sample lists') }).click();
    await expect(page.getByText('orders.csv')).toBeVisible();
    await page.getByRole('button', { name: t('Go to my office') }).click();
    // The two languages also cover the two views.
    if (language === 'sq') await page.getByRole('radio', { name: t('Queue') }).click();
    const box = page.getByLabel(t('Client message, or what you need'));
    await expect(box).toBeVisible();
    await shot(page, `message-0-first-screen-${language}`);

    const clicks = await countClicks(page);
    await paste(page, INQUIRY);
    await expect(box).toHaveValue(INQUIRY);
    await expect(page.getByLabel(t('From'), { exact: true }).locator('option:checked')).toHaveText('Lisi Studio');
    await expect(page.getByRole('button', { name: t('Prepare the reply') })).toBeFocused();
    await shot(page, `message-1-pasted-${language}`);

    await page.getByRole('button', { name: t('Prepare the reply') }).click();
    const reply = page.getByLabel(t('Message'), { exact: true });
    await expect(reply).toHaveValue(/EUR 920\.00/);
    await shot(page, `message-2-check-${language}`);

    await page.getByRole('button', { name: t('Approve and copy') }).click();
    await expect.poll(() => copied(app)).toBe(await reply.inputValue());
    await expect(page.getByText(t('Approved, not sent')).first()).toBeVisible();
    await shot(page, `message-3-send-${language}`);

    await page.getByRole('button', { name: t('I sent it') }).click();
    await expect(page.getByText(t('Waiting for client')).first()).toBeVisible();
    await shot(page, `message-4-wait-${language}`);
    expect(await clicks()).toBe(3);
    expect(errors).toEqual([]);
    await app.close();
  });
}

test('a double click counts once, also when it puts another button in the same place', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  const heading = page.getByRole('heading', { level: 1 });
  await doubleClick(page, page.getByRole('button', { name: 'Continue' }));
  await expect(heading).toHaveText('Who writes your replies?');
  await doubleClick(page, page.getByRole('button', { name: 'Continue' }));
  await expect(heading).toHaveText('Where do you look things up?');
  await doubleClick(page, page.getByRole('button', { name: 'Use the sample lists' }));
  await doubleClick(page, page.getByRole('button', { name: 'Go to my office' }));

  await doubleClick(page, page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }));
  await doubleClick(page, page.getByRole('button', { name: 'Prepare the reply' }));
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await doubleClick(page, workspace.getByRole('button', { name: 'Approve and copy' }));
  // "I sent it" stands where "Approve and copy" was. Nobody has said that yet.
  await expect(workspace.getByText('Approved, not sent')).toBeVisible();
  await doubleClick(page, workspace.getByRole('button', { name: 'I sent it' }));
  await expect(workspace.getByText('Waiting for client').first()).toBeVisible();
  await expect(workspace.getByRole('textbox', { name: 'Client reply' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The window opens under the pointer, and the second click must not count as one beside it.
  const more = page.getByRole('button', { name: 'More', exact: true });
  await doubleClick(page, more);
  await expect(page.getByRole('button', { name: 'Less', exact: true })).toBeVisible();
  await goTo(page, 'Calendar');
  await doubleClick(page, page.getByRole('button', { name: /^Paste a message or say what you need/ }));
  await expect(page.getByRole('dialog', { name: 'New work' })).toBeVisible();
  await page.keyboard.press('Escape');
  await doubleClick(page, page.getByRole('button', { name: /^Search/ }));
  await expect(page.getByRole('dialog', { name: 'Search and commands' })).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('changes are approved together with the reply, and an invented price is stopped on the way', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page);
  await startSample(page);
  const workspace = page.getByRole('dialog', { name: 'Case' });

  // A reply without numbers is of no use, so the case asks for the lists right where they are missing.
  await expect(workspace.getByText('Not in Deskfolk yet: price list, stock list')).toBeVisible();
  await shot(page, 'message-missing-lists');
  await workspace.getByRole('button', { name: 'Use the sample lists' }).click();
  const reply = workspace.getByLabel('Message');
  await expect(reply).toHaveValue(/EUR 920\.00/);
  await expect(workspace.getByText('Not in Deskfolk yet', { exact: false })).toHaveCount(0);

  const approve = workspace.getByRole('button', { name: 'Approve and copy' });
  const change = async (from: string, to: string) => {
    const text = (await reply.inputValue()).replace(from, to);
    await reply.fill(text);
    return text;
  };
  const kinder = await change('Hi Mira,', 'Hello Mira,');
  await approve.click();
  await expect.poll(() => copied(app)).toBe(kinder);
  await expect(workspace.getByText('Approved, not sent')).toBeVisible();

  // Changed again after approving: the approval was for other words, so it is asked for once more.
  const formal = await change('Hello Mira,', 'Dear Mira,');
  await expect(workspace.getByText('You changed the text after approving it.')).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'I sent it' })).toHaveCount(0);
  await approve.click();
  await expect.poll(() => copied(app)).toBe(formal);

  // The click that approves also checks, and a price from nowhere goes no further.
  await change('EUR 18.40 per unit', 'EUR 15.00 per unit');
  await approve.click();
  await expect(page.getByText('Saved, but not approved yet: look at the points marked below your text.')).toBeVisible();
  await expect(workspace.getByText(/EUR 15\.00/).last()).toBeVisible();
  await expect(approve).toBeDisabled();
  expect(await copied(app)).toBe(formal);
  await shot(page, 'message-invented-price');
  expect(errors).toEqual([]);
  await app.close();
});

test('nothing that was typed or prepared gets lost on the first screen or in a case', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page);

  // Something stands in the box already. A second message opens beside it.
  await messageBox(page).fill('Remind me to call the supplier');
  await messageBox(page).blur();
  await paste(page, INQUIRY);
  const second = page.getByRole('dialog', { name: 'New work' });
  await expect(second.getByLabel('Client message, or what you need')).toHaveValue(INQUIRY);
  await expect(second.getByRole('button', { name: 'Prepare the reply' })).toBeFocused();
  await shot(page, 'message-beside-unfinished');
  await page.keyboard.press('Enter');
  const workspace = page.getByRole('dialog', { name: 'Case' });
  await expect(workspace.getByRole('heading', { level: 1 })).toContainText('50 ST-14');

  // Escape closes what is on top, and nothing below it.
  await workspace.getByRole('button', { name: 'Close case' }).click();
  const question = page.getByRole('dialog', { name: 'Close this case?' });
  await expect(question).toBeVisible();
  await shot(page, 'message-close-case');
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(workspace.getByRole('heading', { level: 1 })).toContainText('50 ST-14');
  await page.keyboard.press('Escape');
  await expect(workspace).toBeHidden();
  await expect(messageBox(page)).toHaveValue('Remind me to call the supplier');

  // The same message again finds its case instead of opening another one.
  await messageBox(page).fill(INQUIRY);
  await page.getByRole('button', { name: 'Prepare the reply' }).click();
  await expect(page.getByText('Deskfolk already has this message. This is its case.')).toBeVisible();
  await expect(messageBox(page)).toHaveValue('');

  // Closing a case is asked first, and can be taken back.
  await workspace.getByRole('button', { name: 'Close case' }).click();
  await question.getByRole('button', { name: 'Close case' }).click();
  await expect(question).toBeHidden();
  await expect(workspace.getByRole('button', { name: 'Close case' })).toHaveCount(0);
  await shot(page, 'message-closed');
  await workspace.getByRole('button', { name: 'Reopen case' }).click();
  await expect(workspace.getByRole('button', { name: 'Close case' })).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('the menu shows what a day needs, and stays open for whoever wants all of it', async () => {
  const dataDir = freshDataDir();
  const first = await launch(dataDir);
  await finishOnboarding(first.page);
  const menu = first.page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('button')).toHaveText(['Office', 'Cases', 'Clients', 'Library', 'More', 'Settings']);
  await menu.getByRole('button', { name: 'More' }).click();
  await expect(menu.getByRole('button')).toHaveText(['Office', 'Cases', 'Clients', 'Library', 'Less', 'Approvals', 'Calendar', 'Memory', 'Assistants', 'Automations', 'Activity', 'Settings']);
  await shot(first.page, 'menu-open');
  await first.app.close();

  const again = await launch(dataDir);
  await goTo(again.page, 'Calendar');
  const open = again.page.getByRole('navigation', { name: 'Main' });
  await open.getByRole('button', { name: 'Less' }).click();
  // Folded again, it still shows where the employee is.
  await expect(open.getByRole('button')).toHaveText(['Office', 'Cases', 'Clients', 'Library', 'More', 'Calendar', 'Settings']);
  await shot(again.page, 'menu-folded-on-calendar');
  expect([...first.errors, ...again.errors]).toEqual([]);
  await again.app.close();
});

test('the welcome asks who you are, who writes and which lists, and keeps what was typed', async () => {
  const { app, page, errors } = await launch(freshDataDir(), { demo: false });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Deskfolk.');
  const signature = page.getByLabel('E-mail signature');
  await page.getByLabel('Name', { exact: true }).fill('Besa Demo');
  await page.getByLabel('Company').fill('Riva Atelier');
  await expect(signature).toHaveValue('Besa Demo\nRiva Atelier');
  await page.getByLabel('Role', { exact: true }).selectOption('b2b-sales');
  await shot(page, 'welcome-1');

  // Somebody who reads Albanian first loses nothing by saying so.
  await page.getByRole('radio', { name: 'Shqip' }).click();
  await expect(page.getByLabel(sq('Name'), { exact: true })).toHaveValue('Besa Demo');
  await expect(page.getByLabel(sq('E-mail signature'))).toHaveValue('Besa Demo\nRiva Atelier');
  await page.getByRole('radio', { name: 'English' }).click();

  // A signature of their own no longer follows the name.
  await signature.fill('Best,\nBesa');
  await page.getByLabel('Name', { exact: true }).fill('Besa D. Demo');
  await expect(signature).toHaveValue('Best,\nBesa');
  await page.keyboard.press('Enter');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Who writes your replies?');
  await page.getByRole('radio', { name: /^A key from IT/ }).click();
  await expect(page.getByLabel('Claude API key')).toBeVisible();
  await page.getByRole('radio', { name: /^My own Claude app/ }).click();
  await expect(page.getByRole('button', { name: 'Add to Claude' })).toBeVisible();
  await expect(page.getByLabel('Claude API key')).toHaveCount(0);
  await shot(page, 'welcome-2');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where do you look things up?');
  await nextOpenDialog(app, [join(FIXTURES, 'sales/stock.csv'), join(FIXTURES, 'sales/cmimorja.csv')]);
  await page.getByRole('button', { name: 'Choose files' }).click();
  await expect(page.getByText('Deskfolk is not sure what some columns mean.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check columns' })).toBeVisible();
  await shot(page, 'welcome-3');
  await page.getByRole('button', { name: 'Go to my office' }).click();

  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Besa\.$/ })).toBeVisible();
  await expect(messageBox(page)).toBeVisible();
  await shot(page, 'welcome-done');
  const state = await page.evaluate(async () => window.deskfolk.invoke('app.state', {}));
  expect(state).toMatchObject({ ok: true, value: { profile: { employee: { displayName: 'Besa D. Demo', role: 'b2b-sales', signature: 'Best,\nBesa' }, brand: { company: 'Riva Atelier', monogram: 'RA' }, preferences: { uiLanguage: 'en' } } } });
  expect(errors).toEqual([]);
  await app.close();
});
