import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DemoRuntime, ManualClock, Office, type EmployeeProfile, type OfficeOptions } from '../src/index.ts';
import { ARTA, FIXTURES, fixture, openSalesCase, run, settle, tempDir } from './helpers.ts';
import { INQUIRY, handIn, take } from './pretend-claude-app.ts';

const BLERTA: EmployeeProfile = { ...ARTA, employee: { ...ARTA.employee, displayName: 'Blerta Test', signature: 'Blerta Test\nNorthline Supply' } };
const ALBANIAN: EmployeeProfile = { ...BLERTA, preferences: { ...BLERTA.preferences, uiLanguage: 'sq' } };

/** An employee's own, still empty office, on a day the bundled lists were not written for. */
function ownOffice(options: Partial<OfficeOptions> = {}) {
  const documentsDir = tempDir();
  const office = new Office({
    dbPath: ':memory:',
    documentsDir,
    mode: 'live',
    clock: new ManualClock('2027-03-10T08:00:00.000Z'),
    fixturesDir: FIXTURES,
    initialProfile: BLERTA,
    runtimeOverride: new DemoRuntime(),
    ...options,
  });
  office.start();
  return { office, files: () => readdirSync(documentsDir) };
}

/** Every row the office holds, except what AI requests used: that is spent, whatever becomes of the case. */
function everything(office: Office): Record<string, unknown[]> {
  const tables = office.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'search_index_*' AND name NOT IN ('sqlite_sequence', 'model_usage') ORDER BY name");
  return Object.fromEntries(tables.map(({ name }) => [name, office.db.all(`SELECT * FROM ${name}`).map((row) => JSON.stringify(row)).sort()]));
}

const detail = (office: Office, id: string) => run(office, 'cases.get', { id });
const factsOf = async (office: Office, id: string) => Object.fromEntries((await detail(office, id)).facts.map((fact) => [fact.key, fact.value]));

async function startExample(office: Office) {
  const summary = await run(office, 'example.start');
  await settle(office);
  return summary.id;
}

async function approve(office: Office, caseId: string) {
  const { approvals, drafts } = await detail(office, caseId);
  const acknowledged = drafts.find((draft) => draft.isCurrent)?.warnings.map((warning) => warning.key) ?? [];
  await run(office, 'approvals.approve', { id: approvals.find((approval) => approval.status === 'pending')?.id, acknowledged });
}

describe('the example an employee can try in their own office', () => {
  it('prepares a whole reply from made-up lists that look like today\u2019s', async () => {
    const { office } = ownOffice();
    const caseId = await startExample(office);
    const { summary, example, messages, documents, drafts, conflicts, outdatedSources } = await detail(office, caseId);
    expect(summary).toMatchObject({ title: 'Example: a quote for Lisi Studio', clientName: 'Lisi Studio (example)', status: 'awaiting_review' });
    expect(example).toBe(true);
    expect(messages[0]?.body).toContain('Hi Blerta,\n\nWe would like 50 ST-14 laptop stands.');
    expect(documents.map((document) => [document.title, document.columnStatus, document.current.effectiveDate])).toEqual([
      ['prices (example).csv', 'recognised', '2027-03-10'],
      ['stock (example).csv', 'recognised', '2027-03-10'],
    ]);
    expect(outdatedSources).toEqual([]);
    expect(conflicts).toEqual([]);
    const reply = drafts.find((draft) => draft.isCurrent)?.body;
    expect(reply).toContain('EUR 920.00');
    expect(reply).toContain('32 units');
    expect(reply).toContain('Blerta');
  });

  it('is written in Albanian for an Albanian office', async () => {
    const { office } = ownOffice({ initialProfile: ALBANIAN });
    const { summary, messages, documents, facts, drafts, conflicts } = await detail(office, await startExample(office));
    expect(summary).toMatchObject({ title: 'Shembull: një ofertë për Lisi Studio', clientName: 'Lisi Studio (shembull)', status: 'awaiting_review' });
    expect(messages[0]).toMatchObject({ language: 'sq', body: expect.stringContaining('Përshëndetje Blerta,\n\nNa duhen 50 copë ST-14') });
    expect(documents.map((document) => [document.title, document.columnStatus, document.current.effectiveDate])).toEqual([
      ['çmimet (shembull).csv', 'recognised', '2027-03-10'],
      ['stoku (shembull).csv', 'recognised', '2027-03-10'],
    ]);
    expect(conflicts).toEqual([]);
    expect(facts.map((fact) => fact.display).join(' | ')).toMatch(/920[.,]00/);
    expect(drafts.find((draft) => draft.isCurrent)).toMatchObject({ language: 'sq', body: expect.stringMatching(/920[.,]00/) });
  });

  it('uses no name, in the message or under the reply, until the employee has filled one in', async () => {
    const { office } = ownOffice({ initialProfile: undefined });
    const { messages, drafts } = await detail(office, await startExample(office));
    expect(messages[0]?.body).toContain('\nHi,\n');
    expect(drafts.find((draft) => draft.isCurrent)?.body).toMatch(/\n\nKind regards,$/);
  });

  it('can be used from start to finish, and is then gone without a trace', async () => {
    const { office, files } = ownOffice();
    const before = everything(office);
    const caseId = await startExample(office);
    await approve(office, caseId);
    await run(office, 'cases.copyApproved', { id: caseId });
    await run(office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    await run(office, 'cases.recordReply', { id: caseId, text: fixture('sales/reply.txt') });
    await settle(office);
    const [proposal] = (await detail(office, caseId)).memoryProposals;
    await run(office, 'memory.confirm', { id: proposal?.id });
    await run(office, 'tasks.add', { title: 'Ask about partial shipping', caseId });
    expect(files()).toHaveLength(2);
    expect(office.db.all('SELECT kind FROM search_index')).not.toEqual([]);

    await run(office, 'example.remove');
    expect(everything(office)).toEqual(before);
    expect(files()).toEqual([]);
    expect(await run(office, 'usage.summary')).toMatchObject({ today: { requests: expect.any(Number) } });
    expect(office.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM model_usage')?.n).toBeGreaterThan(0);
  });

  it('does not count as setting the office up', async () => {
    const { office } = ownOffice();
    const empty = await run(office, 'setup.status');
    expect(empty.example).toBeNull();
    const caseId = await startExample(office);
    await approve(office, caseId);
    expect(await run(office, 'setup.status')).toEqual({ ...empty, example: caseId });

    await run(office, 'clients.create', { name: 'Vesa Print' });
    expect((await run(office, 'setup.status')).clients.total).toBe(1);
  });

  it('never mixes with real lists, in either direction', async () => {
    const { office } = ownOffice();
    const example = await startExample(office);
    const runs = (await detail(office, example)).runs.length;
    const ourLists = {
      'our prices.csv': 'sku,description,unit_price,currency,tax_basis,as_of\nST-14,Aluminium laptop stand,25.00,EUR,excl_vat,2027-03-10\n',
      'our stock.csv': 'sku,available_units,confirmed_delivery,as_of\nST-14,500,2027-03-11,2027-03-10\n',
    };
    for (const [filename, text] of Object.entries(ourLists)) await office.importDocument({ filename, bytes: Buffer.from(text), scope: 'organization' });
    await settle(office);

    const undisturbed = await detail(office, example);
    expect(undisturbed.runs).toHaveLength(runs);
    expect(undisturbed.approvals).toMatchObject([{ status: 'pending' }]);
    await run(office, 'cases.prepareReply', { id: example, mode: 'recompose' });
    await settle(office);
    expect(await detail(office, example)).toMatchObject({ conflicts: [], documents: [{ title: 'prices (example).csv' }, { title: 'stock (example).csv' }] });
    expect(JSON.stringify(await factsOf(office, example))).not.toMatch(/25\.00|2500|500 /);

    expect((await run(office, 'documents.list')).map((document) => document.title).sort()).toEqual(['our prices.csv', 'our stock.csv']);
    // The real company of that name is not taken for the made-up one.
    const text = fixture('sales/inquiry.txt').replace('mira@lisi.example', 'mira@studio.example');
    expect((await run(office, 'capture.analyze', { text })).client).toBeNull();
    const real = await run(office, 'capture.start', { text, workflow: 'quote-reply', newClient: { name: 'Lisi Studio' } });
    await settle(office);
    const own = await detail(office, real.id);
    expect(own.example).toBe(false);
    expect(own.conflicts).toEqual([]);
    expect(own.drafts.find((draft) => draft.isCurrent)?.body).toContain('EUR 1250.00');

    await run(office, 'example.remove');
    expect((await run(office, 'cases.list', {})).map((summary) => summary.id)).toEqual([real.id]);
    expect((await run(office, 'clients.list')).map((client) => client.name)).toEqual(['Lisi Studio']);
    expect((await run(office, 'documents.list')).map((document) => document.title).sort()).toEqual(['our prices.csv', 'our stock.csv']);
  });

  it('opens once and is removed once, however often it is clicked', async () => {
    const { office } = ownOffice();
    const before = everything(office);
    const [first, second] = await Promise.all([run(office, 'example.start'), run(office, 'example.start')]);
    expect(second.id).toBe(first.id);
    await settle(office);
    expect(await run(office, 'cases.list', {})).toHaveLength(1);
    expect((await detail(office, first.id)).documents).toHaveLength(2);
    await Promise.all([run(office, 'example.remove'), run(office, 'example.remove')]);
    expect(everything(office)).toEqual(before);
  });

  it('is removed while an assistant is still working on it', async () => {
    const demo = new DemoRuntime();
    let working = () => {};
    const busy = new Promise<void>((resolve) => (working = resolve));
    const slow = new Proxy(demo, {
      get: (target, key) =>
        key === 'execute'
          ? (_request: unknown, signal?: AbortSignal) =>
              new Promise((_resolve, reject) => {
                working();
                // Like a real connection, it needs a moment to stop.
                signal?.addEventListener('abort', () => setTimeout(() => reject(new Error('stopped')), 20));
              })
          : Reflect.get(target, key),
    });
    const { office, files } = ownOffice({ runtimeOverride: slow });
    const before = everything(office);
    await run(office, 'example.start');
    await busy;
    await run(office, 'example.remove');
    expect(everything(office)).toEqual(before);
    expect(files()).toEqual([]);
    await settle(office);
    expect(everything(office)).toEqual(before);
  });

  it('is removed while it waits for the Claude app, whose late answer changes nothing', async () => {
    const { office } = ownOffice({ runtimeOverride: undefined });
    office.updateSettings({ runtime: { kind: 'claude-app' } });
    await office.claudeApp.handle({ method: 'list' });
    const before = everything(office);
    const caseId = (await run(office, 'example.start')).id;
    await settle(office);
    expect((await detail(office, caseId)).runs).toMatchObject([{ status: 'waiting_for_input' }]);
    const work = await take(office);
    await run(office, 'example.remove');
    expect((await run(office, 'office.snapshot')).waitingForClaude).toBe(0);
    expect(await handIn(office, work.id, INQUIRY)).toMatchObject({ ok: false });
    await settle(office);
    expect(everything(office)).toEqual(before);
  });

  it('is still there, and can still be removed, after a restart', async () => {
    const dbPath = join(tempDir(), 'office.sqlite');
    const first = ownOffice({ dbPath });
    const before = everything(first.office);
    const caseId = await startExample(first.office);
    await first.office.close();

    const { office } = ownOffice({ dbPath });
    expect((await run(office, 'setup.status')).example).toBe(caseId);
    expect((await run(office, 'example.start')).id).toBe(caseId);
    await run(office, 'example.remove');
    expect(everything(office)).toEqual(before);
    await office.close();
  });

  it('leaves a client alone that has become part of real work', async () => {
    const { office } = ownOffice();
    const client = (await detail(office, await startExample(office))).client;
    await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply', clientId: client?.id });
    await settle(office);
    await run(office, 'example.remove');
    expect(await run(office, 'clients.list')).toMatchObject([{ name: 'Lisi Studio (example)' }]);
    expect(await run(office, 'cases.list', {})).toMatchObject([{ clientName: 'Lisi Studio (example)' }]);

    const renamed = ownOffice().office;
    const { client: other } = await detail(renamed, await startExample(renamed));
    await run(renamed, 'clients.update', { id: other?.id, patch: { name: 'Vesa Print' } });
    await run(renamed, 'example.remove');
    expect(await run(renamed, 'clients.list')).toMatchObject([{ name: 'Vesa Print' }]);
  });

  it('puts nothing into Gmail', async () => {
    const { office } = ownOffice({ mailbox: { getAccessToken: async () => 'token', fetch: () => Promise.reject(new Error('Gmail was asked')) } });
    office.updateSettings({ mailbox: { provider: 'gmail', account: 'blerta@northline.example' } });
    const caseId = await startExample(office);
    await approve(office, caseId);
    expect(await office.execute('mailbox.placeDraft', { caseId })).toMatchObject({ ok: false, error: { message: 'This is an example with a made-up client, so nothing goes into your Gmail.' } });
  });

  it('leaves nothing behind when it cannot be opened', async () => {
    const { office, files } = ownOffice({ fixturesDir: tempDir() });
    const before = everything(office);
    expect(await office.execute('example.start', {})).toMatchObject({ ok: false, error: { message: 'Sample files are not available in this build.' } });

    const refused = ownOffice();
    refused.office.documents.import = () => Promise.reject(new Error('disk full'));
    const untouched = everything(refused.office);
    expect(await refused.office.execute('example.start', {})).toMatchObject({ ok: false });
    expect(everything(office)).toEqual(before);
    expect(everything(refused.office)).toEqual(untouched);
    expect([...files(), ...refused.files()]).toEqual([]);
  });

  it('does not change how a real case is prepared', async () => {
    const { office } = ownOffice({ mode: 'demo', clock: new ManualClock('2026-12-21T08:15:00.000Z') });
    await startExample(office);
    const { caseId } = await openSalesCase(office);
    expect(await detail(office, caseId)).toMatchObject({ example: false, conflicts: [], summary: { status: 'awaiting_review' } });
  });
});
