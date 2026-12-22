import { describe, expect, it } from 'vitest';
import { byProduct, splitFactKey } from '../src/index.ts';
import type { CaseDetail, Office } from '../src/index.ts';
import { FakeClaude } from './fake-claude.ts';
import { DREN, createTestOffice, run, settle } from './helpers.ts';

const text = (content: string) => new TextEncoder().encode(content);
const PRICES = 'sku,unit_price,currency,tax_basis\nST-14,18.40,EUR,excl_vat\nST-140,31.00,EUR,excl_vat\nDK-200,1250.00,EUR,excl_vat\n';
const STOCK = 'sku,available_units,confirmed_delivery\nST-14,32,\nST-140,260,2026-12-23\nDK-200,4,2026-12-28\n';
const MESSAGE = 'Hi Arta,\n\nWe would like 50 ST-14 laptop stands, 10 ST-140 desk stands and 2 DK-200.\nWhat would that cost?\n\nThanks,\nMira';

async function office(files: { prices?: string; stock?: string } = {}, options: Parameters<typeof createTestOffice>[0] = {}) {
  const context = createTestOffice(options);
  for (const [name, content] of [['prices.csv', files.prices ?? PRICES], ['stock.csv', files.stock ?? STOCK]] as const) await context.office.importDocument({ filename: name, bytes: text(content), scope: 'organization' });
  return context.office;
}
async function quote(on: Office, message = MESSAGE, clientName: string | null = 'Lisi Studio'): Promise<CaseDetail> {
  const client = (await run(on, 'clients.list')).find((entry) => entry.name === clientName);
  const { id } = await run(on, 'capture.start', { text: message, workflow: 'quote-reply', clientId: client?.id });
  await settle(on);
  return run(on, 'cases.get', { id });
}
const reload = (on: Office, detail: CaseDetail) => run(on, 'cases.get', { id: detail.summary.id });
const fact = (detail: CaseDetail, key: string) => detail.facts.find((entry) => entry.key === key);
const draftOf = (detail: CaseDetail) => detail.drafts.find((entry) => entry.isCurrent);
const table = (detail: CaseDetail) => byProduct(detail.facts).map((product) => [product.item?.raw, product.requested_units?.raw, product.unit_price?.display, product.subtotal?.display, product.shortage?.raw]);

describe('a quote for several products', () => {
  it('gives every product its own evidence, and one exact total', async () => {
    const detail = await quote(await office());
    expect(table(detail)).toEqual([
      ['ST-14', '50', 'EUR 18.40', 'EUR 920.00', '18'],
      ['ST-140', '10', 'EUR 31.00', 'EUR 310.00', '0'],
      ['DK-200', '2', 'EUR 1250.00', 'EUR 2500.00', '0'],
    ]);
    expect(fact(detail, 'unit_price@3')?.evidence[0]).toMatchObject({ filename: 'prices.csv', rowNo: 4, columnName: 'unit_price' });
    expect(fact(detail, 'quote_total')).toMatchObject({ display: 'EUR 3730.00', status: 'computed', label: 'Total (excluding VAT)' });
    const draft = draftOf(detail);
    expect(draft?.body).toContain('50 × ST-14: EUR 18.40 each, EUR 920.00\n10 × ST-140: EUR 31.00 each, EUR 310.00\n2 × DK-200: EUR 1250.00 each, EUR 2500.00\nTotal: EUR 3730.00 excluding VAT');
    expect(draft?.warnings).toEqual([]);
    expect(detail.summary.status).toBe('awaiting_review');
    expect(detail.tasks.map((task) => task.title)).toEqual(['Check earliest availability for the remaining 18 ST-14 units']);
  });

  it('writes the same quote in Albanian without warnings', async () => {
    const on = await office({}, { profile: { ...DREN, employee: { ...DREN.employee, role: 'b2b-sales' } } });
    const draft = draftOf(await quote(on, 'Përshëndetje,\n\nna duhen 50 ST-14 dhe 10 ST-140. Sa është çmimi?\n\nFaleminderit,\nMira', null));
    expect(draft).toMatchObject({ language: 'sq', body: expect.stringContaining('Gjithsej: EUR 1230.00 pa TVSH'), warnings: [] });
  });

  it('changes nothing for a quote with one product', async () => {
    const detail = await quote(await office(), 'Hi Arta,\n\nWhat would 50 ST-14 laptop stands cost?\n\nMira');
    expect(detail.facts.some((entry) => splitFactKey(entry.key).product > 0 || entry.key === 'quote_total')).toBe(false);
    expect(fact(detail, 'unit_price')?.label).toBe('Unit price');
  });

  it('gives no total while anything is missing or cannot be added up, and says why', async () => {
    const reason = async (prices: string, message = MESSAGE) => fact(await quote(await office({ prices }), message), 'quote_total');
    expect(await reason(PRICES.replace('DK-200,1250.00', 'XX-1,1250.00'))).toMatchObject({ status: 'missing', detail: expect.stringMatching(/Not every product/) });
    expect(await reason(PRICES.replace('1250.00,EUR', '1250.00,USD'))).toMatchObject({ status: 'missing', detail: expect.stringMatching(/different currencies/) });
    expect(await reason(PRICES.replace('1250.00,EUR,excl_vat', '1250.00,EUR,incl_vat'))).toMatchObject({ status: 'missing', detail: expect.stringMatching(/include VAT and others do not/) });
    expect(await reason(PRICES, MESSAGE.replace('2 DK-200', 'some DK-200'))).toMatchObject({ status: 'missing' });
    const partial = draftOf(await quote(await office({ prices: PRICES.replace('DK-200,1250.00', 'XX-1,1250.00') })));
    expect(partial?.body).toContain('2 × DK-200: I do not yet have a confirmed price');
    expect(partial?.body).not.toMatch(/Total/);
    expect(partial?.warnings).toEqual([]);
  });

  it('reports a product the reader missed, whichever model read the message', async () => {
    const claude = await new FakeClaude().start();
    claude.answer = (request) => ('message' in request.data ? { output: { language: 'en', senderName: 'Mira', senderEmail: null, company: 'Lisi Studio', subject: null, intent: 'quote', items: [{ identifier: 'ST-14', quantity: 50, label: null }], orderIds: [], quantities: [], asks: ['price'], deadlineText: null, statedPreferences: [], summary: 'Asks for prices.' } } : { output: { subject: 'Quotation', body: 'Hi Mira,\n\nThank you.\n\nArta' } });
    try {
      const on = await office({ prices: `${PRICES}77012,5.00,EUR,excl_vat\n` }, { getClaudeKey: async () => claude.key, claudeBaseUrl: claude.url });
      await run(on, 'settings.update', { patch: { runtime: { kind: 'claude', maxRetries: 0 } } });
      const detail = await quote(on, 'Hi Arta,\n\nWe need 50 ST-14, 10 ST-140 and 3 of 77012.\n\nMira');
      expect(fact(detail, 'unread_items')).toMatchObject({ status: 'missing', display: 'ST-140, 77012' });
      await run(on, 'cases.setItems', { id: detail.summary.id, items: [{ identifier: 'ST-14', quantity: 50 }, { identifier: 'ST-140', quantity: 10 }] });
      await settle(on);
      expect(fact(await reload(on, detail), 'unread_items')).toBeUndefined();
    } finally {
      await claude.stop();
    }
  });

  it('names a repeated product once', async () => {
    const same = await quote(await office(), 'Hi,\n\nWe need 50 ST-14. Again: 50 ST-14 and 10 ST-140. What is the price?\n\nMira');
    expect(table(same).map((row) => row[1])).toEqual(['50', '10']);
    expect(fact(same, 'unread_items')).toBeUndefined();
  });

  it('blocks approval until a price conflict on any product is decided', async () => {
    const on = await office();
    await on.importDocument({ filename: 'prices-2.csv', bytes: text('sku,unit_price,currency,tax_basis\nST-140,33.00,EUR,excl_vat\n'), scope: 'organization' });
    const detail = await quote(on);
    expect(detail.summary.status).toBe('blocked');
    expect(fact(detail, 'quote_total')?.status).toBe('missing');
    await run(on, 'cases.resolveConflict', { conflictId: detail.conflicts[0]?.id, chosenIndex: 1 });
    await settle(on);
    expect(fact(await reload(on, detail), 'quote_total')?.display).toBe('EUR 3750.00');
  });
});

describe('values beside the wrong product', () => {
  async function codes(body: string): Promise<string[]> {
    const on = await office();
    const detail = await quote(on);
    await run(on, 'cases.saveDraft', { id: detail.summary.id, subject: 'Quotation', body: `Hi Mira,\n\n${body}\n\nArta` });
    return draftOf(await reload(on, detail))?.warnings.map((warning) => `${warning.code}:${warning.severity}`) ?? [];
  }

  it('blocks a price, a line total or a date that belongs to another product', async () => {
    expect(await codes('ST-14: EUR 31.00 each.')).toEqual(['wrong-product:block']);
    expect(await codes('ST-140:\nEUR 920.00 for all of them.')).toContain('wrong-product:block');
    expect(await codes('DK-200 has a confirmed date of 2026-12-23.')).toContain('wrong-product:block');
    expect(await codes('ST-14 costs EUR 3730.00.')).toEqual(['wrong-product:block']);
    expect(await codes('ST-14: 260 units available.')).toEqual(['wrong-product:warn']);
  });

  it('accepts each value beside its own product, and the total on its own line', async () => {
    expect(await codes('50 ST-14: EUR 18.40 each, EUR 920.00\n10 ST-140: EUR 31.00 each, EUR 310.00\nTotal: EUR 3730.00')).toEqual([]);
    expect(await codes('ST-14 and ST-140 are both in our catalogue.')).toEqual([]);
  });

  it('asks for a check when one sentence mixes products and amounts', async () => {
    expect(await codes('ST-14 costs EUR 18.40 and ST-140 costs EUR 31.00.')).toEqual(['wrong-product:warn']);
  });

  it('judges promises product by product', async () => {
    expect(await codes('ST-140: we have all 10 in stock.')).toEqual([]);
    expect(await codes('ST-14: we have all 50 in stock.')).toEqual(['unsupported-promise:block']);
    expect(await codes('We have all products in stock.')).toEqual(['unsupported-promise:block']);
    expect(await codes('ST-140 will be delivered on 2026-12-23.')).toEqual([]);
    expect(await codes('ST-14 will be delivered soon.')).toEqual(['unsupported-promise:block']);
  });
});

describe('correcting the products', () => {
  it('recalculates, rewrites the draft and ends an earlier approval', async () => {
    const on = await office();
    const detail = await quote(on);
    await run(on, 'approvals.approve', { id: detail.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
    await run(on, 'cases.setItems', { id: detail.summary.id, items: [{ identifier: 'ST-14', quantity: 30 }, { identifier: 'DK-200', quantity: 1 }] });
    await settle(on);
    const after = await reload(on, detail);
    expect(table(after).map((row) => row.slice(0, 2))).toEqual([['ST-14', '30'], ['DK-200', '1']]);
    expect(fact(after, 'quote_total')?.display).toBe('EUR 1802.00');
    expect(fact(after, 'requested_units')?.detail).toBe('Entered by you.');
    expect(after.canCopy).toBe(false);
    expect(draftOf(after)).toMatchObject({ body: expect.stringContaining('EUR 1802.00'), warnings: [] });
    expect(after.timeline.some((event) => event.summary === 'Changed the products of this quote: 30 ST-14, 1 DK-200')).toBe(true);
  });

  it('keeps suggested tasks in step, and leaves the employee\u2019s own decisions alone', async () => {
    const on = await office();
    const detail = await quote(on);
    const id = detail.summary.id;
    const titles = async () => (await reload(on, detail)).tasks.filter((task) => task.status === 'proposed').map((task) => task.title);
    const set = async (quantity: number) => {
      await run(on, 'cases.setItems', { id, items: [{ identifier: 'ST-14', quantity }, { identifier: 'DK-200', quantity: 1 }] });
      await settle(on);
    };
    await set(40);
    expect(await titles()).toEqual(['Check earliest availability for the remaining 8 ST-14 units']);
    await set(30);
    expect(await titles()).toEqual([]);
    await set(50);
    const [task] = (await reload(on, detail)).tasks;
    await run(on, 'tasks.setStatus', { id: task?.id, status: 'cancelled' });
    await set(60);
    expect(await titles()).toEqual([]);
  });

  it('adds products to a message that named none, and refuses doubles and other workflows', async () => {
    const on = await office();
    const detail = await quote(on, 'Hi Arta,\n\nWhat would two of the big desks cost?\n\nMira');
    expect(fact(detail, 'item')?.status).toBe('missing');
    await run(on, 'cases.setItems', { id: detail.summary.id, items: [{ identifier: 'dk-200', quantity: 2 }] });
    await settle(on);
    expect(fact(await reload(on, detail), 'subtotal')?.display).toBe('EUR 2500.00');
    expect(await on.execute('cases.setItems', { id: detail.summary.id, items: [{ identifier: 'ST-14', quantity: 1 }, { identifier: 'st-14', quantity: 2 }] })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/only once/) } });
    const other = await run(on, 'capture.start', { text: 'Hello there', workflow: 'general-reply' });
    expect((await on.execute('cases.setItems', { id: other.id, items: [{ identifier: 'ST-14', quantity: 1 }] })).ok).toBe(false);
  });

  it('points out a changed request in a later message instead of following or ignoring it', async () => {
    const on = await office();
    const detail = await quote(on);
    const id = detail.summary.id;
    await run(on, 'approvals.approve', { id: detail.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
    await run(on, 'cases.confirmSent', { id, scheduleFollowUp: false });
    await run(on, 'cases.recordReply', { id, text: 'Hi Arta,\n\nPlease make it 30 ST-14 and add 5 KB-9.\n\nMira' });
    await settle(on);
    const after = await reload(on, detail);
    expect(fact(after, 'changed_items')).toMatchObject({ display: '30 ST-14, 5 KB-9', status: 'missing' });
    expect(fact(after, 'requested_units')?.raw).toBe('50');
    await run(on, 'cases.setItems', { id, items: [{ identifier: 'ST-14', quantity: 30 }, { identifier: 'KB-9', quantity: 5 }] });
    await settle(on);
    expect(fact(await reload(on, detail), 'changed_items')).toBeUndefined();
  });

  it('calculates a first shipment for every product', async () => {
    const on = await office();
    const detail = await quote(on);
    const id = detail.summary.id;
    await run(on, 'approvals.approve', { id: detail.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
    await run(on, 'cases.confirmSent', { id, scheduleFollowUp: false });
    await run(on, 'cases.recordReply', { id, text: 'Hi Arta,\n\nWe can consider a partial shipment.\n\nMira' });
    await settle(on);
    const after = await reload(on, detail);
    expect(byProduct(after.facts).map((product) => product.first_shipment_units?.raw)).toEqual(['32', '10', '2']);
    expect(fact(after, 'first_shipment_total')?.display).toBe('EUR 3398.80');
    expect(draftOf(after)?.warnings).toEqual([]);
  });
});

describe('a real model writing the quote', () => {
  it('gets one line of facts per product, and a swapped price goes to a stronger model', async () => {
    const claude = await new FakeClaude().start();
    const items = [{ identifier: 'ST-14', quantity: 50, label: null }, { identifier: 'ST-140', quantity: 10, label: null }];
    const right = { subject: 'Quotation', body: 'Hi Mira,\n\n50 ST-14: EUR 18.40 each, EUR 920.00\n10 ST-140: EUR 31.00 each, EUR 310.00\n\nTotal: EUR 1,230.00 excluding VAT.\n\nArta' };
    claude.answer = (request) => {
      if ('message' in request.data) return { output: { language: 'en', senderName: 'Mira', senderEmail: null, company: 'Lisi Studio', subject: null, intent: 'quote', items, orderIds: [], quantities: [], asks: ['price'], deadlineText: null, statedPreferences: [], summary: 'Asks for prices.' } };
      return { output: request.model.includes('opus') ? right : { ...right, body: right.body.replace('EUR 18.40', 'EUR x').replace('EUR 31.00', 'EUR 18.40').replace('EUR x', 'EUR 31.00') } };
    };
    try {
      const on = await office({}, { getClaudeKey: async () => claude.key, claudeBaseUrl: claude.url });
      await run(on, 'settings.update', { patch: { runtime: { kind: 'claude', maxRetries: 0 } } });
      const detail = await quote(on);
      expect(claude.modelsAsked().at(-1)).toContain('opus');
      expect(draftOf(detail)).toMatchObject({ body: right.body, warnings: [] });
      const sent = claude.requests.at(-1)?.data as { facts: { label: string; display: string }[]; guidance: string[] };
      expect(sent.facts).toContainEqual(expect.objectContaining({ label: 'Unit price (ST-140)', display: 'EUR 31.00' }));
      expect(sent.guidance.join(' ')).toMatch(/one line per product/);
    } finally {
      await claude.stop();
    }
  });
});

