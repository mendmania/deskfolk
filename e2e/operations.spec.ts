import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { translator } from '../packages/core/src/i18n/index.ts';
import { FIXTURES, freshDataDir, launch, nextOpenDialog, shot } from './app';

const sq = translator('sq');

/** The second scenario: an operations employee working in Albanian, on the same engine. */
test('Operations in Albanian: order PO-88 status reply', async () => {
  const { app, page, errors } = await launch(freshDataDir());
  await nextOpenDialog(app, [join(FIXTURES, 'profiles/dren-operations.deskfolk.json')]);
  await page.getByRole('button', { name: 'Import my profile' }).click();
  // The interface switches to Albanian as soon as the profile is applied.
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Dren');
  for (let i = 0; i < 8; i += 1) await page.getByRole('button', { name: 'Vazhdo' }).click();
  await page.getByRole('button', { name: 'Provo kërkesën shembull' }).click();

  const capture = page.getByRole('dialog', { name: 'Punë e re' });
  await capture.getByRole('button', { name: 'Order question (Drini Office)' }).click();
  await capture.getByRole('button', { name: 'Nis', exact: true }).click();

  // Queue view is Dren's default, so the case opens in place.
  const pane = page.getByRole('main');
  await expect(pane.getByRole('heading', { level: 1 })).toContainText('PO-88');
  await nextOpenDialog(app, [join(FIXTURES, 'operations/orders.csv')]);
  await pane.getByRole('button', { name: 'Shto skedarë' }).click();

  const body = pane.getByLabel('Mesazhi');
  await expect(body).toHaveValue(/Të 12 kutitë e porosisë PO-88 janë paketuar\./);
  await expect(body).toHaveValue(/Ende nuk kemi konfirmim për nisjen ose dorëzimin/);
  await expect(body).toHaveValue(/Do ta verifikoj me ekipin e dërgesave\./);
  await expect(body).not.toHaveValue(/PO-880|TEST-000|2026-12-22/);
  await expect(pane.getByText('Drini Office').first()).toBeVisible();
  // What the core writes is in Albanian too: the next step, the suggested task and the fact labels.
  await expect(pane.getByText(sq('Review the reply to {name}', { name: 'Nora' })).first()).toBeVisible();
  await expect(pane.getByText(sq('Confirm dispatch of {order} with the dispatch team', { order: 'PO-88' }), { exact: true })).toBeVisible();
  await expect(pane.getByText(sq('Order status'), { exact: true })).toBeVisible();
  await expect(pane.getByText('Review the reply to Nora')).toHaveCount(0);
  await page.waitForTimeout(300);
  await shot(page, 'operations-sq');
  expect(errors).toEqual([]);
  await app.close();
});
