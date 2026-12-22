import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiSourceInput, CaseDetail, Office } from '../src/index.ts';
import { checkApiAddress } from '../src/index.ts';
import { extractDocument } from '../src/documents/extract.ts';
import { readColumns } from '../src/domain/columns.ts';
import { readApi } from '../src/integrations/api-source.ts';
import { FakeClaude, GOOD_REPLY } from './fake-claude.ts';
import { FakeDashboard } from './fake-dashboard.ts';
import { createTestOffice, fixture, run, settle } from './helpers.ts';

let dashboard: FakeDashboard;
beforeEach(async () => {
  dashboard = await new FakeDashboard().start();
});
afterEach(async () => {
  await dashboard.stop();
});

const json = (value: unknown) => extractDocument('x.json', new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)));
const source = (patch: Partial<ApiSourceInput> = {}): ApiSourceInput => ({ name: 'Dashboard products', url: dashboard.url, auth: 'bearer', headerName: null, recordPath: null, paging: { kind: 'none' }, everyMinutes: 15, ...patch });
const many = (count: number) => Array.from({ length: count }, (_, i) => ({ code: `P-${1000 + i}`, price: { amount: i + 1, currency: 'EUR' }, stockQty: i }));

describe('JSON as a table', () => {
  it('finds the list, flattens nested values and keeps numbers exactly as written', async () => {
    const table = await json('{"meta":{"total":1},"data":{"items":[{"sku":"ST-14","price":{"amount":18.40},"id":9007199254740993123,"tags":["a","b"],"off":null,"active":true,"variants":[{"x":1}]}]}}');
    expect(table.rows).toEqual([{ sheet: null, rowNo: 1, cells: { sku: 'ST-14', 'price.amount': '18.40', id: '9007199254740993123', tags: 'a, b', off: '', active: 'true' } }]);
    expect(table.warnings[0]).toMatchObject({ phrase: expect.stringMatching(/left out/), vars: { names: 'variants' } });
  });

  it('fills fields that only some records have, and says when it had to choose a list', async () => {
    const table = await json({ categories: [{ a: 1 }], products: [{ code: 'A' }, { code: 'B', note: 'x' }] });
    expect(table.columns).toEqual(['code', 'note']);
    expect(table.warnings[0]?.vars).toEqual({ name: 'products' });
  });

  it('refuses broken and list-less JSON, and is not harmed by special names', async () => {
    await expect(json('{"a": 1')).rejects.toThrow(/not valid JSON/);
    await expect(json({ message: 'hello' })).rejects.toThrow(/No list of records/);
    const table = await json('[{"code":"A","__proto__":{"polluted":"yes"},"constructor":"c"}]');
    expect(table.columns).toEqual(['code']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('understands the names programs use', () => {
    const { fields } = readColumns(['id', 'code', 'name', 'price.amount', 'price.currency', 'stockQty', 'purchasePrice'], null);
    expect([fields['product-code'].use, fields['unit-price'].use, fields.currency.use, fields['available-units'].use]).toEqual(['code', 'price.amount', 'price.currency', 'stockQty']);
  });
});

describe('reading from a company system', () => {
  it('only reads, and puts the key where it belongs', async () => {
    await readApi(source(), dashboard.key);
    await readApi(source({ auth: 'header', headerName: 'X-API-Key' }), dashboard.key);
    expect(dashboard.requests.map((request) => request.method)).toEqual(['GET', 'GET']);
    expect(dashboard.requests[0]?.headers.authorization).toBe(`Bearer ${dashboard.key}`);
    expect(dashboard.requests[1]?.headers['x-api-key']).toBe(dashboard.key);
    expect(dashboard.requests.map((request) => request.url.href).join()).not.toContain(dashboard.key);
  });

  it('refuses unencrypted addresses and secrets inside the address', () => {
    expect(() => checkApiAddress('http://dashboard.example/api')).toThrow(/https/);
    expect(() => checkApiAddress('https://user:pass@dashboard.example/api')).toThrow(/out of the address/);
    expect(() => checkApiAddress('https://dashboard.example/api?api_key=1')).toThrow(/out of the address/);
    expect(() => checkApiAddress('dashboard')).toThrow(/complete web address/);
    expect(checkApiAddress('https://dashboard.example/api?status=active').host).toBe('dashboard.example');
  });

  it('never follows a redirect or a next page to another server', async () => {
    const elsewhere = await new FakeDashboard().start();
    dashboard.respond = (_request, response) => response.writeHead(302, { location: elsewhere.url }).end();
    await expect(readApi(source(), dashboard.key)).rejects.toThrow(/sent Deskfolk on to another address/);
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { data: many(2), next: elsewhere.url });
    await expect(readApi(source({ paging: { kind: 'next', path: 'next' } }), dashboard.key)).rejects.toThrow(/on another server/);
    expect(elsewhere.requests).toHaveLength(0);
    await elsewhere.stop();
  });

  it('notices when only the first page was read, and suggests how to get the rest', async () => {
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { data: many(50), meta: { total: 120 } });
    expect(await readApi(source(), dashboard.key)).toMatchObject({ complete: false, total: 120, suggestedPaging: { kind: 'page' } });
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { items: many(50), links: { next: '/api/products?cursor=2' } });
    expect(await readApi(source(), dashboard.key)).toMatchObject({ complete: false, suggestedPaging: { kind: 'next', path: 'links.next' } });
  });

  it('reads numbered pages and linked pages to the end', async () => {
    dashboard.products = many(120);
    expect((await readApi(source({ paging: { kind: 'page', param: 'page', start: 1, sizeParam: 'size', size: 50 } }), dashboard.key)).records).toHaveLength(120);
    dashboard.respond = (_request, response, url) => {
      const at = Number(url.searchParams.get('cursor') ?? 0);
      dashboard.json(response, 200, { data: dashboard.products.slice(at, at + 50), next: at + 50 < 120 ? `/api/products?cursor=${at + 50}` : null });
    };
    expect(await readApi(source({ paging: { kind: 'next', path: 'next' } }), dashboard.key)).toMatchObject({ complete: true, records: { length: 120 } });
  });

  it('stops when the system ignores the page number', async () => {
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { data: many(3) });
    await expect(readApi(source({ paging: { kind: 'page', param: 'p', start: 1, sizeParam: null, size: null } }), dashboard.key)).rejects.toThrow(/same page/);
  });

  it.each([
    ['a wrong key', (d: FakeDashboard) => (d.key = 'other'), /did not accept the key/],
    ['a sign-in page', (d: FakeDashboard) => (d.respond = (_q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><form>Sign in</form>')), /often a sign-in page/],
    ['a server error', (d: FakeDashboard) => (d.respond = (_q, r) => d.json(r, 503, {})), /has a problem right now/],
    ['a wrong path', (d: FakeDashboard) => (d.respond = (_q, r) => d.json(r, 404, {})), /nothing at this address/],
    ['broken JSON', (d: FakeDashboard) => (d.respond = (_q, r) => r.writeHead(200).end('{"data":[')), /not valid JSON/],
    ['no list', (d: FakeDashboard) => (d.respond = (_q, r) => d.json(r, 200, { ok: true })), /No list of records/],
  ])('explains %s in plain words', async (_name, change, message) => {
    const sent = dashboard.key;
    change(dashboard);
    await expect(readApi(source(), sent)).rejects.toThrow(message);
  });

  it('tells a certificate problem apart from a system that is off', async () => {
    const failing = (code: string) => ({ fetch: () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) })) });
    await expect(readApi(source(), dashboard.key, failing('SELF_SIGNED_CERT_IN_CHAIN'))).rejects.toThrow(/certificate/);
    await expect(readApi(source(), dashboard.key, failing('UNABLE_TO_VERIFY_LEAF_SIGNATURE'))).rejects.toThrow(/certificate/);
    await expect(readApi(source(), dashboard.key, failing('ECONNREFUSED'))).rejects.toThrow(/cannot be reached/);
  });

  it('gives up on a silent system', async () => {
    dashboard.respond = () => undefined;
    await expect(readApi(source(), dashboard.key, { timeoutMs: 80 })).rejects.toThrow(/too long/);
  });
});

async function connected(patch: Partial<ApiSourceInput> = {}, options: Parameters<typeof createTestOffice>[0] = {}) {
  const context = createTestOffice({ getSourceKey: async () => dashboard.key, ...options });
  const saved = await context.office.apiSources.save(null, source(patch), dashboard.key);
  await run(context.office, 'documents.setColumns', { id: saved.documentId, choice: { columns: { 'product-code': 'code', 'unit-price': 'price.amount', currency: 'price.currency', 'available-units': 'stockQty' }, currency: null, tax: 'excl', share: [] } });
  return { ...context, saved };
}
async function quote(office: Office): Promise<CaseDetail> {
  const { id } = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply' });
  await settle(office);
  return run(office, 'cases.get', { id });
}
const again = (office: Office, detail: CaseDetail) => run(office, 'cases.get', { id: detail.summary.id });
const fact = (detail: CaseDetail, key: string) => detail.facts.find((entry) => entry.key === key);
const draftOf = (detail: CaseDetail) => detail.drafts.find((entry) => entry.isCurrent);
const approve = async (office: Office, detail: CaseDetail) => run(office, 'approvals.approve', { id: detail.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
const later = (clock: { advance?: (ms: number) => void; now: () => Date; set: (iso: string) => void }, minutes: number) => clock.set(new Date(clock.now().getTime() + minutes * 60_000).toISOString());
const setStock = (units: number) => ((dashboard.products[0] as { stockQty: number }).stockQty = units);
const setPrice = (amount: number) => ((dashboard.products[0] as { price: { amount: number } }).price.amount = amount);

describe('live data in daily work', () => {
  it('quotes from the system with evidence, and keeps internal fields and the key out of everything', async () => {
    const { office } = await connected();
    const detail = await quote(office);
    expect(fact(detail, 'subtotal')).toMatchObject({ display: 'EUR 920.00', label: 'Subtotal (excluding VAT)' });
    expect(fact(detail, 'unit_price')?.evidence[0]).toMatchObject({ filename: 'Dashboard products', rowNo: 1, columnName: 'price.amount' });
    expect(draftOf(detail)?.warnings).toEqual([]);
    expect(JSON.stringify(office.workflows.buildBrief(detail.summary.id))).not.toMatch(/purchasePrice|11\.2/);
    const tables = ['api_sources', 'settings', 'events', 'documents', 'document_rows', 'runs'].map((name) => JSON.stringify(office.db.all(`SELECT * FROM ${name}`))).join('');
    expect(tables + JSON.stringify(await run(office, 'sources.list'))).not.toContain(dashboard.key);
  });

  it('asks the system again before preparing a reply, but not twice within minutes', async () => {
    const { office, clock } = await connected();
    setPrice(19.5);
    later(clock, 10);
    expect(fact(await quote(office), 'unit_price')?.display).toBe('EUR 19.50');
    const asked = dashboard.requests.length;
    await quote(office);
    expect(dashboard.requests).toHaveLength(asked);
  });

  it('prepares the reply from the earlier copy when the system is down, and says so once', async () => {
    const { office, clock } = await connected();
    dashboard.respond = (_request, response) => dashboard.json(response, 500, {});
    later(clock, 10);
    expect(fact(await quote(office), 'unit_price')?.display).toBe('EUR 18.40');
    expect((await run(office, 'sources.list'))[0]).toMatchObject({ lastError: expect.stringMatching(/has a problem right now/), records: 2 });
    later(clock, 10);
    await office.apiSources.refreshDue();
    expect(office.db.all("SELECT * FROM events WHERE kind = 'source.failed'")).toHaveLength(1);
  });

  it('updates on schedule, not while automations are paused, and not too often after a failure', async () => {
    const { office, clock } = await connected({ everyMinutes: 60 });
    const start = dashboard.requests.length;
    later(clock, 59);
    await office.apiSources.refreshDue();
    expect(dashboard.requests).toHaveLength(start);
    later(clock, 2);
    await run(office, 'settings.update', { patch: { automationsPaused: true } });
    await office.apiSources.refreshDue();
    expect(dashboard.requests).toHaveLength(start);
    await run(office, 'settings.update', { patch: { automationsPaused: false } });
    await Promise.all([office.apiSources.refreshDue(), office.apiSources.refreshDue()]);
    expect(dashboard.requests).toHaveLength(start + 1);
  });

  it('keeps the earlier copy when a list comes back empty, half as long or cut short', async () => {
    dashboard.products = many(20);
    const { office, clock, saved } = await connected();
    const attempt = async (products: Record<string, unknown>[]) => {
      dashboard.products = products;
      later(clock, 20);
      await office.apiSources.refreshDue();
      return (await run(office, 'sources.list'))[0];
    };
    expect(await attempt([])).toMatchObject({ records: 20, lastError: expect.stringMatching(/empty list|No list of records|no list at/) });
    expect(await attempt(many(5))).toMatchObject({ records: 20, lastError: expect.stringMatching(/Only 5 records arrived/) });
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { data: many(20), meta: { total: 900 } });
    later(clock, 20);
    await office.apiSources.refreshDue();
    expect((await run(office, 'sources.list'))[0]?.lastError).toMatch(/Only 20 of 900/);
    // By hand, the employee can accept a list that really is shorter.
    dashboard.respond = null;
    expect(await run(office, 'sources.refresh', { id: saved.id })).toMatchObject({ records: 5, lastError: null });
  });

  it('refuses to connect a system whose list does not arrive completely', async () => {
    const { office } = createTestOffice();
    dashboard.respond = (_request, response) => dashboard.json(response, 200, { data: many(50), meta: { total: 120 } });
    await expect(office.apiSources.save(null, source(), dashboard.key)).rejects.toThrow(/Only 50 of 120/);
    expect(await run(office, 'sources.list')).toEqual([]);
    expect(await run(office, 'documents.list')).toEqual([]);
  });
});

describe('approvals while data keeps moving', () => {
  it('survive a change elsewhere in the list, and end when this case’s own values change', async () => {
    const { office, clock } = await connected();
    const detail = await quote(office);
    await approve(office, detail);
    (dashboard.products[1] as { stockQty: number }).stockQty = 7;
    later(clock, 20);
    await office.apiSources.refreshDue();
    await settle(office);
    expect((await again(office, detail)).canCopy).toBe(true);

    setPrice(19.5);
    later(clock, 20);
    await office.apiSources.refreshDue();
    await settle(office);
    const after = await again(office, detail);
    expect(after.canCopy).toBe(false);
    expect(draftOf(after)?.body).toContain('EUR 975.00');
  });

  it('does not touch the evidence of a reply that was already sent', async () => {
    const { office, clock } = await connected();
    const detail = await quote(office);
    await approve(office, detail);
    await run(office, 'cases.confirmSent', { id: detail.summary.id, scheduleFollowUp: false });
    for (const price of [20, 21, 22, 23, 24, 25]) {
      setPrice(price);
      later(clock, 20);
      await office.apiSources.refreshDue();
    }
    const after = await again(office, detail);
    expect(fact(after, 'unit_price')?.display).toBe('EUR 18.40');
    const content = await run(office, 'documents.content', { versionId: fact(after, 'unit_price')?.evidence[0]?.versionId });
    expect(content.rows[0]?.cells['price.amount']).toBe('18.4');
    // Other old copies are cleared away.
    expect(office.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_versions')?.n).toBe(4);
  });

  it('pays for a rewrite only when the draft no longer holds', async () => {
    const claude = await new FakeClaude().start();
    const body = 'Hi Mira,\n\n50 ST-14 laptop stands come to EUR 920.00 excluding VAT, at EUR 18.40 each.\n\nKind regards,\nArta';
    claude.answer = (request) => ('message' in request.data ? { output: { language: 'en', senderName: 'Mira Demo', senderEmail: 'mira@lisi.example', company: 'Lisi Studio', subject: null, intent: 'quote', items: [{ identifier: 'ST-14', quantity: 50, label: null }], orderIds: [], quantities: [], asks: ['price'], deadlineText: null, statedPreferences: [], summary: 'x' } } : { output: { ...GOOD_REPLY, body } });
    try {
      const { office, clock } = await connected({}, { getSourceKey: async () => dashboard.key, getClaudeKey: async () => claude.key, claudeBaseUrl: claude.url });
      await run(office, 'settings.update', { patch: { runtime: { kind: 'claude', maxRetries: 0 }, claude: { strongerAllowed: false } } });
      const detail = await quote(office);
      const paid = claude.requests.length;
      for (const units of [31, 30, 29]) {
        setStock(units);
        later(clock, 20);
        await office.apiSources.refreshDue();
        await settle(office);
      }
      expect(fact(await again(office, detail), 'available_units')?.raw).toBe('29');
      expect(claude.requests).toHaveLength(paid);
      setPrice(19);
      later(clock, 20);
      await office.apiSources.refreshDue();
      await settle(office);
      expect(claude.requests).toHaveLength(paid + 1);
    } finally {
      await claude.stop();
    }
  });
});

describe('changing and removing a connection', () => {
  it('never hands a stored key to another server', async () => {
    const elsewhere = await new FakeDashboard().start();
    const { office, saved } = await connected();
    expect(await office.apiSources.keyFor(saved.id, source({ url: `${dashboard.origin}/api/other` }), null)).toBe(dashboard.key);
    await expect(office.apiSources.keyFor(saved.id, source({ url: elsewhere.url }), null)).rejects.toThrow(/another server/);
    expect(await office.apiSources.keyFor(saved.id, source({ url: elsewhere.url }), 'new-key')).toBe('new-key');
    expect(await office.apiSources.keyFor(saved.id, source({ auth: 'none' }), null)).toBeNull();
    expect(elsewhere.requests).toHaveLength(0);
    await elsewhere.stop();
  });

  it('keeps the same source when edited, and stops using it when removed', async () => {
    const { office, saved } = await connected();
    const edited = await office.apiSources.save(saved.id, source({ name: 'Products', everyMinutes: 0 }), dashboard.key);
    expect(edited).toMatchObject({ id: saved.id, documentId: saved.documentId, name: 'Products', everyMinutes: 0 });
    expect((await run(office, 'documents.list'))[0]).toMatchObject({ title: 'Products', columnStatus: 'confirmed' });
    office.apiSources.remove(saved.id);
    expect(await run(office, 'documents.list')).toEqual([]);
    expect(fact(await quote(office), 'unit_price')?.status).toBe('missing');
  });
});
