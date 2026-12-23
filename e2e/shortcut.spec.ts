import { expect, test, type ElectronApplication } from '@playwright/test';
import { finishOnboarding, freshDataDir, launch, shot } from './app';

/** What another program does: puts a text on the clipboard. */
const copyElsewhere = (app: ElectronApplication, text: string) => app.evaluate(({ clipboard }, copied) => clipboard.writeText(copied), text);

/** Stands in for the operating system, so that no test takes keys from whoever uses this computer. */
async function pretendKeys(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ globalShortcut }) => {
    const keys = new Map<string, () => void>();
    const state = globalThis as unknown as { pressKeys: (accelerator: string) => boolean; takenElsewhere: boolean };
    state.takenElsewhere = false;
    state.pressKeys = (accelerator) => {
      keys.get(accelerator)?.();
      return keys.has(accelerator);
    };
    globalShortcut.register = (accelerator, callback) => {
      if (!state.takenElsewhere) keys.set(accelerator, callback);
      return keys.has(accelerator);
    };
    globalShortcut.unregister = (accelerator) => void keys.delete(accelerator);
    globalShortcut.isRegistered = (accelerator) => keys.has(accelerator);
  });
}

const press = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { pressKeys: (accelerator: string) => boolean }).pressKeys('Control+Alt+R'));
const MESSAGE = 'From: Mira Demo <mira@lisi.example>\nSubject: Desk stands\n\nHi Arta,\n\nwhat do 3 ST-140 desk stands cost?\n\nMira';

test('a message copied in another program opens here with one shortcut', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await pretendKeys(app);
  await finishOnboarding(page);

  // An office beside the employee's own leaves the keys alone until someone asks for them.
  expect(await press(app)).toBe(false);
  await page.getByRole('button', { name: 'Settings' }).click();
  const keys = page.getByRole('switch', { name: /Take a copied message/ });
  await expect(keys).not.toBeChecked();
  await keys.click();
  await expect(keys).toBeChecked();
  await shot(page, 'shortcut-setting');

  await copyElsewhere(app, MESSAGE);
  expect(await press(app)).toBe(true);
  const dialog = page.getByRole('dialog', { name: 'New work' });
  await expect(dialog.getByLabel('Client message, or what you need')).toHaveValue(MESSAGE);
  await expect(dialog.getByLabel('From', { exact: true })).toHaveText(/Lisi Studio/);
  await expect(dialog.getByRole('button', { name: 'Prepare the reply' })).toBeFocused();
  await shot(page, 'shortcut-message');

  // A second message does not swallow what was typed in the meantime.
  await dialog.getByLabel('Client message, or what you need').fill('half a thought');
  await copyElsewhere(app, 'Hello, do you repair chairs?');
  await press(app);
  await expect(dialog.getByLabel('Client message, or what you need')).toHaveValue('Hello, do you repair chairs?');
  await dialog.getByRole('button', { name: 'Bring back the text that was here before' }).click();
  await expect(dialog.getByLabel('Client message, or what you need')).toHaveValue('half a thought');

  // Nothing copied: the window opens empty and says why.
  await page.keyboard.press('Escape');
  await copyElsewhere(app, '');
  await press(app);
  await expect(dialog.getByLabel('Client message, or what you need')).toHaveValue('');
  await expect(page.getByText('There was no text to take.')).toBeVisible();
  await page.keyboard.press('Escape');

  // Enter is enough to start, wherever the employee was.
  await copyElsewhere(app, MESSAGE);
  await press(app);
  await expect(dialog.getByRole('button', { name: 'Prepare the reply' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /ST-140/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Switched off, the keys do nothing. Taken by another program, the setting says so.
  await page.getByRole('button', { name: 'Settings' }).click();
  await keys.click();
  await expect(keys).not.toBeChecked();
  expect(await press(app)).toBe(false);
  await app.evaluate(() => void ((globalThis as unknown as { takenElsewhere: boolean }).takenElsewhere = true));
  await keys.click();
  await expect(page.getByText('Another program uses these keys.')).toBeVisible();

  expect(errors).toEqual([]);
  await app.close();
});

test('the keys wait until the welcome is finished', async () => {
  const { app, page } = await launch(freshDataDir());
  await pretendKeys(app);
  await page.evaluate(() => window.deskfolk.invoke('host.setBackground', { shortcut: true }));
  await copyElsewhere(app, MESSAGE);
  expect(await press(app)).toBe(true);
  await finishOnboarding(page);
  await expect(page.getByLabel('Client message, or what you need')).toHaveValue('');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await app.close();
});

test('an employee can find out whether reminders appear on this computer', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await finishOnboarding(page);
  // Stands in for the operating system, so that no test puts a notification on anyone's screen.
  const systemSays = (answer: 'show' | 'failed') =>
    app.evaluate(({ Notification }, event) => {
      Notification.prototype.show = function () {
        this.emit(event);
      };
    }, answer);
  await page.getByRole('button', { name: 'Settings' }).click();
  const check = page.getByRole('button', { name: 'Show me one now' });

  await systemSays('show');
  await check.click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent. If nothing appeared' })).toBeVisible();
  await systemSays('failed');
  await check.click();
  await expect(page.getByRole('status').filter({ hasText: /Your computer did not allow it|This copy runs from the source code/ })).toBeVisible();
  await shot(page, 'reminder-check');

  await page.getByRole('switch', { name: 'Show desktop notifications', exact: true }).click();
  await expect(check).toBeHidden();
  expect(errors).toEqual([]);
  await app.close();
});
