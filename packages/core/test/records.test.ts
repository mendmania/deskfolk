import { describe, expect, it } from 'vitest';
import { buildIndex, companyKey, keysIn, sameCompany } from '../src/domain/records.ts';
import type { CaseDetail, ColumnChoice, Office } from '../src/index.ts';
import { DREN, createTestOffice, fixture, fixtureBytes, run, settle } from './helpers.ts';

const index = (...values: string[]) => buildIndex(values.map((value, id) => ({ id, value })));
const codes = (text: string, ...values: string[]) => keysIn(text, index(...values), 'code').map((match) => match.written);
const names = (text: string, ...values: string[]) => keysIn(text, index(...values), 'name').map((match) => match.written);

describe('finding a row by what a message says', () => {
  it('matches whole codes only', () => {
    expect(codes('Is ST-14 in stock?', 'ST-14', 'ST-140', 'ST-1')).toEqual(['ST-14']);
    expect(codes('porosia PO-880.', 'PO-88', 'PO-880')).toEqual(['PO-880']);
    expect(codes('kodi: st 14', 'ST-14')).toEqual(['ST-14']);
  });

  it('does not take ordinary numbers and words for codes', () => {
    expect(codes('We need 12 boxes by 2026', '12', '2026')).toEqual([]);
    expect(codes('Po, e konfirmoj. A ka?', 'PO', 'KA')).toEqual([]);
    expect(codes('Send the abc list', 'ABC')).toEqual([]);
    expect(codes('Send the ABC list', 'ABC')).toEqual(['ABC']);
    // The same number counts once something says it is a reference.
    expect(codes('Kërkesa nr. 2041 është hapur', '2041')).toEqual(['2041']);
    expect(codes('invoice 88', '88')).toEqual(['88']);
    expect(codes('8606012345678', '8606012345678')).toEqual(['8606012345678']);
    expect(keysIn('about 2041', index('2041'), 'code', ['2041'])).toHaveLength(1);
  });

  it('prefers the longest name and ignores accents and capitals', () => {
    expect(names('For drini office please', 'Drini', 'Drini Office')).toEqual(['Drini Office']);
    expect(names('sa kushton tavoline pune?', 'Tavolinë pune')).toEqual(['Tavolinë pune']);
    expect(names('a ka oda', 'Oda')).toEqual([]);
  });

  it('knows a company with and without its legal form, and nothing looser', () => {
    expect(sameCompany('Drini Office Sh.p.k.', 'DRINI OFFICE')).toBe(true);
    expect(sameCompany('Drini Office LLC', 'Drini Office')).toBe(true);
    expect(sameCompany('Drini Offices', 'Drini Office')).toBe(false);
    expect(sameCompany('Drini', 'Drini Office')).toBe(false);
    expect(companyKey('LLC')).toBe('llc');
  });
});

const fact = (detail: CaseDetail, label: string) => detail.facts.find((entry) => entry.label === label);
const draftOf = (detail: CaseDetail) => detail.drafts.find((entry) => entry.isCurrent);
const add = (office: Office, path: string) => office.importDocument({ filename: path.split('/').at(-1) ?? path, bytes: fixtureBytes(path), scope: 'organization' });
const clientId = async (office: Office, name: string) => (await run(office, 'clients.list')).find((client) => client.name === name)?.id ?? null;
async function ask(office: Office, text: string, client: string | null, workflow: 'general-reply' | 'order-status-reply' | 'quote-reply' = 'general-reply') {
  const { id } = await run(office, 'capture.start', { text, workflow, clientId: client ? await clientId(office, client) : null });
  await settle(office);
  return run(office, 'cases.get', { id });
}
const TICKETS: ColumnChoice = { columns: { 'record-id': 'Nr. i kërkesës', 'record-name': null, customer: 'Klienti' }, currency: null, tax: null, share: ['Tema', 'Gjendja', 'Afati'] };
const WARRANTY: ColumnChoice = { columns: { 'record-id': null, 'record-name': 'Produkti' }, currency: null, tax: null, share: ['Garancia', 'Kthimi'] };
async function supportOffice() {
  const { office } = createTestOffice();
  const tickets = await add(office, 'general/kerkesat.csv');
  const warranty = await add(office, 'general/garancia.csv');
  await run(office, 'documents.setColumns', { id: tickets.id, choice: TICKETS });
  await run(office, 'documents.setColumns', { id: warranty.id, choice: WARRANTY });
  return { office, tickets, warranty };
}

describe('answering any team’s questions from its own tables', () => {
  it('uses nothing from a table until the employee says what may be used', async () => {
    const { office } = createTestOffice();
    const tickets = await add(office, 'general/kerkesat.csv');
    expect(tickets).toMatchObject({ category: 'data-table', columnStatus: 'check' });
    const overview = await run(office, 'documents.columns', { id: tickets.id });
    expect(overview.columns.find((column) => column.name === 'Shënime të brendshme')?.internal).toBe(true);
    expect(overview.columns.find((column) => column.name === 'Tema')?.internal).toBe(false);
    const detail = await ask(office, 'Hi, any news on request nr. 2041? Mira', 'Lisi Studio');
    expect(detail.facts.some((entry) => entry.key.startsWith('record:'))).toBe(false);
  });

  it('answers a support question from the right row, with evidence, and keeps internal columns inside', async () => {
    const { office } = await supportOffice();
    const detail = await ask(office, 'Përshëndetje, çka u bë me kërkesën nr. 2041?\n\nMira', 'Lisi Studio');
    expect(fact(detail, 'Gjendja (2041)')).toMatchObject({ display: 'Zëvendësimi u miratua', status: 'verified', evidence: [expect.objectContaining({ filename: 'kerkesat.csv', rowNo: 2, columnName: 'Gjendja' })] });
    expect(fact(detail, 'Afati (2041)')).toMatchObject({ unit: 'date', raw: '2026-12-23' });
    expect(draftOf(detail)?.body).toContain('Zëvendësimi u miratua');
    expect(draftOf(detail)?.warnings).toEqual([]);
    expect(JSON.stringify(detail)).not.toMatch(/Klient i vështirë/);
  });

  it('never uses another client’s row, and says why', async () => {
    const { office } = await supportOffice();
    const detail = await ask(office, 'Hi, what about request nr. 2042?\n\nMira', 'Lisi Studio');
    expect(fact(detail, '2042')).toMatchObject({ status: 'missing', detail: expect.stringMatching(/belongs to Drini Office, not to Lisi Studio/) });
    expect(draftOf(detail)?.body).not.toMatch(/Faturë|shqyrtim|Drini/);
  });

  it('waits until the client is known, then follows the choice', async () => {
    const { office } = await supportOffice();
    const before = await ask(office, 'Hello, what about request nr. 2041?', null);
    expect(fact(before, '2041')?.detail).toMatch(/Choose the client of this case first/);
    await run(office, 'cases.update', { id: before.summary.id, patch: { clientId: await clientId(office, 'Lisi Studio') } });
    await settle(office);
    const after = await run(office, 'cases.get', { id: before.summary.id });
    expect(fact(after, 'Gjendja (2041)')?.status).toBe('verified');
    expect(draftOf(after)?.body).toContain('Zëvendësimi u miratua');
  });

  it('finds the client’s own row when the message names none', async () => {
    const { office } = await supportOffice();
    expect(fact(await ask(office, 'Hi, any news on my request?\n\nMira', 'Lisi Studio'), 'Tema (Lisi Studio)')?.display).toBe('Ndërrim i mbajtëses së dëmtuar');
    const many = await office.importDocument({ filename: 'shitesit.csv', bytes: new TextEncoder().encode(`Shitësi;Klienti;Faza\n${[1, 2, 3, 4].map((n) => `Dyqani ${n};Lisi Studio;Faza ${n}`).join('\n')}`), scope: 'organization' });
    await run(office, 'documents.setColumns', { id: many.id, choice: { columns: { 'record-name': 'Shitësi', customer: 'Klienti' }, currency: null, tax: null, share: ['Faza'] } });
    expect(fact(await ask(office, 'Hi, how is it going?\n\nMira', 'Lisi Studio'), 'shitesit.csv')?.detail).toMatch(/4 rows .* Ask which one/);
  });

  it('finds a product by name and by code, across tables', async () => {
    const { office } = await supportOffice();
    await run(office, 'demo.importSample', { name: 'stock.csv' });
    const byName = await ask(office, 'Hi, what is the warranty on the tavolinë pune?\n\nMira', 'Lisi Studio');
    expect(fact(byName, 'Garancia (Tavolinë pune)')?.display).toBe('36 muaj');
    const byCode = await ask(office, 'Hi, what is the warranty on ST-14?\n\nMira', 'Lisi Studio');
    expect(fact(byCode, 'Garancia (ST-14)')?.display).toBe('24 muaj');
    expect(byCode.facts.find((entry) => entry.key === 'available_units')?.raw).toBe('32');
    expect(JSON.stringify(byCode)).not.toMatch(/Marzhi|41%/);
    // The draft may only repeat what the row says.
    await run(office, 'cases.saveDraft', { id: byCode.summary.id, subject: 'Garancia', body: 'Hi Mira,\n\nThe warranty is 60 months.\n\nArta' });
    expect(draftOf(await run(office, 'cases.get', { id: byCode.summary.id }))?.warnings.map((warning) => warning.code)).toEqual(['unsupported-number']);
  });

  it('sends the AI only the allowed columns of the matching row', async () => {
    const { office } = await supportOffice();
    const detail = await ask(office, 'Hi, any news on request nr. 2041?\n\nMira', 'Lisi Studio');
    const brief = JSON.stringify(office.workflows.buildBrief(detail.summary.id));
    expect(brief).toContain('Zëvendësimi u miratua');
    expect(brief).not.toMatch(/vështirë|2042|Drini|Faturë|Marzhi/);
  });

  it('rejects a table setup that could not work', async () => {
    const { office } = createTestOffice();
    const { id } = await add(office, 'general/kerkesat.csv');
    const attempt = (choice: Partial<ColumnChoice>) => office.execute('documents.setColumns', { id, choice: { ...TICKETS, ...choice } });
    expect(await attempt({ columns: { customer: 'Klienti' } })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/code or the name/) } });
    expect(await attempt({ share: [] })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/at least one column/) } });
    expect(await attempt({ share: ['Nuk ekziston'] })).toMatchObject({ ok: false });
  });
});

describe('one client is never told about another client’s order', () => {
  it('withholds the order and explains it', async () => {
    const { office } = createTestOffice();
    await run(office, 'demo.importSample', { name: 'orders.csv' });
    for (const workflow of ['order-status-reply', 'general-reply'] as const) {
      const detail = await ask(office, 'Hi, has order PO-88 been shipped?\n\nThanks, Mira', 'Lisi Studio', workflow);
      expect(detail.facts.find((entry) => entry.key === 'order_status'), workflow).toMatchObject({ status: 'missing', detail: expect.stringMatching(/belongs to Drini Office, not to Lisi Studio/) });
      expect(draftOf(detail)?.body, workflow).not.toMatch(/packed|12 boxes|Drini/);
    }
  });

  it('still answers the order’s own client, with or without the legal form', async () => {
    const { office } = createTestOffice({ profile: DREN });
    await office.importDocument({ filename: 'orders.csv', bytes: new TextEncoder().encode(fixture('operations/orders.csv').replace('Drini Office', 'DRINI OFFICE SH.P.K.')), scope: 'organization' });
    const detail = await ask(office, fixture('operations/request.txt'), 'Drini Office', 'order-status-reply');
    expect(detail.facts.find((entry) => entry.key === 'order_status')?.raw).toBe('packed');
  });
});

describe('a quotation for several products', () => {
  it('does not pass over the second product in silence', async () => {
    const { office } = createTestOffice();
    await run(office, 'demo.importSample', { name: 'prices.csv' });
    const detail = await ask(office, 'Hi Arta,\n\nWhat would 50 ST-14 and 10 ST-140 cost?\n\nMira', 'Lisi Studio', 'quote-reply');
    expect(detail.facts.find((entry) => entry.key === 'other_items')).toMatchObject({ display: 'ST-140', status: 'missing' });
  });
});

describe('the employee’s own quick questions', () => {
  it('answers from whole rows without AI, and leaves messages alone', async () => {
    const { office } = await supportOffice();
    const answer = await run(office, 'capture.analyze', { text: 'Ku është kërkesa nr. 2042?' });
    expect(answer).toMatchObject({ kind: 'question', answer: { items: [{ title: '2042 in kerkesat.csv, row 3', detail: expect.stringContaining('Gabim yni') }] } });
    expect((await run(office, 'capture.analyze', { text: 'ST-14' })).kind).toBe('question');
    expect((await run(office, 'capture.analyze', { text: 'Ku është kërkesa nr. 2042?', asMessage: true })).kind).toBe('message');
    expect((await run(office, 'capture.analyze', { text: 'Hi, where is request nr. 2042?' })).kind).toBe('message');
    expect((await run(office, 'capture.analyze', { text: 'Prepare an offer for ST-14 for this client today' })).kind).not.toBe('question');
  });
});
