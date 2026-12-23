import { describe, expect, it } from 'vitest';
import { guessClientColumns, planClients } from '../src/domain/client-list.ts';
import { looksLikeSameList } from '../src/domain/freshness.ts';
import { DREN, createTestOffice, fixtureBytes, run, settle } from './helpers.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const DAY = 86_400_000;
const row = (name: string, contact = '', email = '', language = '') => ({ name, contact, email, language });

describe('a spreadsheet of clients', () => {
  it('recognises the columns in both languages and never takes a doubtful one', () => {
    expect(guessClientColumns(['Klienti', 'Personi kontaktues', 'E-mail', 'Gjuha', 'IBAN'])).toEqual({ name: 'Klienti', contact: 'Personi kontaktues', email: 'E-mail', language: 'Gjuha' });
    expect(guessClientColumns(['ID', 'company_name', 'Contact Person', 'Email Address', 'Phone'])).toEqual({ name: 'company_name', contact: 'Contact Person', email: 'Email Address', language: null });
    expect(guessClientColumns(['Company', 'Name', 'Email'])).toEqual({ name: 'Company', contact: null, email: 'Email', language: null });
    expect(guessClientColumns(['Column A', 'Column B'])).toEqual({ name: null, contact: null, email: null, language: null });
  });

  it('puts several people of one company together and reports what it left out', () => {
    const plan = planClients(
      [
        row('Vesa Print', 'Teuta Demo', 'Teuta <TEUTA@vesa.example>', 'shqip'),
        row('vesa  print', 'Agon Demo', 'agon@vesa.example; info@vesa.example'),
        row('Vesa Print', 'Teuta Demo', 'teuta@vesa.example'),
        row('Bregu Hotel', '', 'info@bregu.example', 'English'),
        row('', 'Nobody', 'nobody@x.example'),
        row('Kosova Tex', 'Ilir Demo', 'not an address'),
        row('Other Firm', 'Copy', 'info@bregu.example'),
        row('', '', ''),
      ],
      [],
    );
    expect(plan.fresh).toEqual([
      { name: 'Vesa Print', clientId: null, language: 'sq', similarTo: null, contacts: [{ name: 'Teuta Demo', email: 'teuta@vesa.example' }, { name: 'Agon Demo', email: 'agon@vesa.example' }] },
      { name: 'Bregu Hotel', clientId: null, language: 'en', similarTo: null, contacts: [{ name: 'Bregu Hotel', email: 'info@bregu.example' }] },
      { name: 'Kosova Tex', clientId: null, language: null, similarTo: null, contacts: [{ name: 'Ilir Demo', email: null }] },
      { name: 'Other Firm', clientId: null, language: null, similarTo: null, contacts: [{ name: 'Copy', email: null }] },
    ]);
    expect(plan.left).toEqual({ noName: 1, badEmail: 1, takenEmail: 1 });
  });

  it('adds new clients, new addresses of known ones, and look-alikes only when the employee says so', async () => {
    const { office } = createTestOffice();
    const rows = [
      row('LISI STUDIO', 'Besa Demo', 'besa@lisi.example'),
      row('Lisi Studio', 'Mira Demo', 'mira@lisi.example'),
      row('Lisi Studio Sh.p.k.', 'Someone', 'office@lisi-studio.example'),
      row('Vesa Print', 'Teuta Demo', 'teuta@vesa.example', 'sq'),
      row('Vesa Print', 'Nora Demo', 'nora@drini.example'),
    ];
    const plan = await run(office, 'clients.planImport', { rows });
    expect(plan.fresh.map((client) => client.name)).toEqual(['Vesa Print']);
    expect(plan.similar).toMatchObject([{ name: 'Lisi Studio Sh.p.k.', similarTo: 'Lisi Studio' }]);
    expect(plan.known).toMatchObject([{ name: 'Lisi Studio', contacts: [{ name: 'Besa Demo', email: 'besa@lisi.example' }] }]);
    expect(plan.left.takenEmail).toBe(1);
    expect(office.clients.list()).toHaveLength(2);

    expect(await run(office, 'clients.import', { filename: 'klientet.xlsx', rows, alsoAdd: [] })).toEqual({ added: 1, contacts: 1 });
    expect(office.clients.list().map((client) => client.name)).toEqual(['Drini Office', 'Lisi Studio', 'Vesa Print']);
    expect(office.clients.identify({ email: 'BESA@lisi.example' }).client?.name).toBe('Lisi Studio');
    expect(office.clients.identify({ email: 'nora@drini.example' }).client?.name).toBe('Drini Office');
    expect(office.clients.primaryContact(office.clients.identify({ company: 'Lisi Studio' }).client?.id ?? '')?.name).toBe('Mira Demo');
    // The same file again changes nothing; the look-alike comes in only when chosen.
    expect(await run(office, 'clients.import', { filename: 'klientet.xlsx', rows, alsoAdd: ['Lisi Studio Sh.p.k.'] })).toEqual({ added: 1, contacts: 0 });
    expect(office.clients.list()).toHaveLength(4);
  });

  it('asks about look-alikes inside one file too, and stays quick with thousands of rows', () => {
    const twice = planClients([row('Lisi Studio'), row('Lisi Studio Sh.p.k.'), row('LISI  STUDIO', 'Mira Demo', 'mira@lisi.example')], []);
    expect(twice.fresh).toMatchObject([{ name: 'Lisi Studio', contacts: [{ email: 'mira@lisi.example' }] }]);
    expect(twice.similar).toMatchObject([{ name: 'Lisi Studio Sh.p.k.', similarTo: 'Lisi Studio' }]);

    const many = Array.from({ length: 5000 }, (_, i) => row(`Firma ${i}`, 'Demo', `info${i}@demo.example`));
    const started = performance.now();
    const known = many.slice(0, 2500).map((client, i) => ({ id: `cli_${i}`, name: client.name, emails: [client.email] }));
    expect(planClients(many, known).fresh).toHaveLength(2500);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('reads a file without keeping it, and says when there is no table in it', async () => {
    const { office } = createTestOffice();
    const file = await office.readClientList('klientet.csv', bytes('Klienti;E-mail;Shënime\nVesa Print;teuta@vesa.example;vonon pagesat\n'));
    expect(file).toMatchObject({ total: 1, guess: { name: 'Klienti', email: 'E-mail', contact: null } });
    expect(await run(office, 'documents.list')).toHaveLength(0);
    await expect(office.readClientList('notes.txt', bytes('Vesa Print'))).rejects.toThrow('no table');
  });
});

describe('newer copies of a list', () => {
  it('knows the same list by its columns, or by its name without dates and copies', () => {
    const list = (title: string, columns: string[], category: 'stock-list' | 'price-list' = 'stock-list') => ({ title, columns, category });
    expect(looksLikeSameList(list('export (3).csv', ['sku', 'stock']), list('magazina.xlsx', ['Stock', 'SKU']))).toBe(true);
    expect(looksLikeSameList(list('Stoku_2026-12-21 (1).csv', ['sku', 'stoku', 'raft']), list('stoku nentor.csv', ['sku', 'stoku']))).toBe(true);
    expect(looksLikeSameList(list('stoku.csv', ['sku', 'stoku', 'raft']), list('cmimorja.csv', ['sku', 'cmimi']))).toBe(false);
    expect(looksLikeSameList(list('2026.csv', ['sku', 'stoku', 'raft']), list('2025.csv', ['sku', 'stoku']))).toBe(false);
  });

  it('holds a second stock list back until the employee answers, then replaces the first everywhere', async () => {
    const { office, clock } = createTestOffice();
    await office.importDocument({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices.csv'), scope: 'organization' });
    const first = await office.importDocument({ filename: 'stock.csv', bytes: fixtureBytes('sales/stock.csv'), scope: 'organization' });
    await run(office, 'documents.update', { id: first.id, patch: { updateDays: 1 } });
    clock.advanceMs(DAY);

    const newer = 'sku,available_units,confirmed_delivery,as_of\nST-14,60,2026-12-24,2026-12-22\n';
    const { document, earlier } = await office.addSource({ filename: 'stock (1).csv', bytes: bytes(newer), scope: 'organization', askAboutCopies: true });
    expect(earlier).toEqual({ id: first.id, title: 'stock.csv' });
    // Until then nothing may be looked up in it, and it does not contradict the first.
    expect(office.documents.librarySources().map((source) => source.filename)).toEqual(['prices.csv', 'stock.csv']);
    expect((await run(office, 'documents.list')).find((d) => d.id === first.id)?.outdated).toBe(true);

    const settled = await run(office, 'documents.settleCopy', { id: document.id, earlierId: first.id, answer: 'replace' });
    expect(settled).toMatchObject({ id: first.id, title: 'stock (1).csv', versionCount: 2, updateDays: 1, ageDays: 0, outdated: false });
    expect(office.documents.versions(first.id).map((version) => [version.versionNo, version.isCurrent])).toEqual([[2, true], [1, false]]);
    expect(await run(office, 'documents.list', { includeArchived: true })).toHaveLength(2);
    expect((await run(office, 'search.query', { text: '2026-12-24' })).map((hit) => hit.refId)).toContain(first.id);

    const again = await office.addSource({ filename: 'stock (2).csv', bytes: bytes(newer), scope: 'organization', askAboutCopies: true });
    expect(again).toMatchObject({ unchanged: true, earlier: null, document: { id: first.id } });
    const reused = await office.execute('documents.settleCopy', { id: first.id, earlierId: first.id, answer: 'neither' });
    expect(reused.ok).toBe(false);
    expect(office.documents.get(first.id).versionCount).toBe(2);
  });

  it('keeps both, or neither, when that is the answer', async () => {
    const { office } = createTestOffice();
    const first = await office.importDocument({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices.csv'), scope: 'organization' });
    const add = () => office.addSource({ filename: 'prices-conflict.csv', bytes: fixtureBytes('sales/prices-conflict.csv'), scope: 'organization', askAboutCopies: true });
    expect(await run(office, 'documents.settleCopy', { id: (await add()).document.id, earlierId: first.id, answer: 'neither' })).toBeNull();
    expect(await run(office, 'documents.list', { includeArchived: true })).toHaveLength(1);
    expect(await run(office, 'documents.settleCopy', { id: (await add()).document.id, earlierId: first.id, answer: 'both' })).toMatchObject({ title: 'prices-conflict.csv', status: 'active' });
    expect(office.documents.librarySources()).toHaveLength(2);
  });

  it('does not mistake one client’s list for the company’s', async () => {
    const { office } = createTestOffice();
    await office.importDocument({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices.csv'), scope: 'organization' });
    const clientId = office.clients.identify({ company: 'Lisi Studio' }).client?.id;
    const { earlier } = await office.addSource({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices-conflict.csv'), scope: 'client', clientId, askAboutCopies: true });
    expect(earlier).toBeNull();
  });
});

describe('old data', () => {
  it('asks for a newer copy in the briefing and at the reply, until it is replaced or confirmed', async () => {
    const { office, clock, notifications } = createTestOffice();
    await office.importDocument({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices.csv'), scope: 'organization' });
    const stock = await office.importDocument({ filename: 'stock.csv', bytes: fixtureBytes('sales/stock.csv'), scope: 'organization' });
    const started = await run(office, 'capture.start', { text: 'From: Mira Demo <mira@lisi.example>\nSubject: Stands\n\nWhat would 10 ST-14 cost?', workflow: 'quote-reply', clientId: office.clients.identify({ company: 'Lisi Studio' }).client?.id });
    await settle(office);
    const caseId = started.id;
    expect((await run(office, 'cases.get', { id: caseId })).outdatedSources).toEqual([]);

    clock.advanceMs(6 * DAY);
    expect((await run(office, 'briefing.daily')).sections.find((section) => section.id === 'data')?.items).toEqual([]);
    clock.advanceMs(DAY);
    const briefing = await run(office, 'briefing.daily');
    expect(briefing.sections.find((section) => section.id === 'data')?.items).toMatchObject([{ kind: 'data', title: 'stock.csv', detail: '7 days old. Add a newer copy', documentId: stock.id }]);
    expect(briefing.headline).toContain('1 list needs a newer copy.');
    expect((await run(office, 'cases.get', { id: caseId })).outdatedSources).toEqual([{ id: stock.id, title: 'stock.csv', ageDays: 7 }]);
    office.automations.runNow('aut_stale-sources');
    expect(notifications.at(-1)).toEqual({ title: 'Lists that need a newer copy', body: 'stock.csv' });

    expect(await run(office, 'documents.confirmCurrent', { id: stock.id })).toMatchObject({ ageDays: 0, outdated: false });
    expect((await run(office, 'cases.get', { id: caseId })).outdatedSources).toEqual([]);
    clock.advanceMs(7 * DAY);
    expect(office.documents.get(stock.id).outdated).toBe(true);
    expect(await run(office, 'documents.update', { id: stock.id, patch: { updateDays: 0 } })).toMatchObject({ outdated: false, updateDays: 0 });
  });
});

describe('what is left to set up', () => {
  const stateOf = async (office: ReturnType<typeof createTestOffice>['office']) => {
    const setup = await run(office, 'setup.status');
    return { ...setup, steps: Object.fromEntries(setup.steps.map((step) => [step.id, step.skipped ? 'skipped' : step.state])) };
  };

  it('reads every step from what is really there', async () => {
    const { office } = createTestOffice();
    expect(await stateOf(office)).toMatchObject({
      steps: { profile: 'done', ai: 'done', clients: 'done', data: 'todo', gmail: 'waiting', chat: 'waiting', 'first-reply': 'todo' },
      next: 'data',
      left: 4,
      clients: { total: 2, withEmail: 2 },
      lists: { count: 0, missing: ['price-list', 'stock-list'], unclear: 0 },
    });
    await office.importDocument({ filename: 'prices.csv', bytes: fixtureBytes('sales/prices.csv'), scope: 'organization' });
    expect((await stateOf(office)).lists.missing).toEqual(['stock-list']);
    await office.importDocument({ filename: 'cmimorja.csv', bytes: fixtureBytes('sales/cmimorja.csv'), scope: 'organization' });
    expect(await stateOf(office)).toMatchObject({ steps: { data: 'problem' }, lists: { unclear: 1 } });
  });

  it('lets the employee leave out what they do not need, and follows the role', async () => {
    const { office } = createTestOffice({ profile: DREN });
    expect((await stateOf(office)).lists.missing).toEqual(['order-list', 'stock-list']);
    await run(office, 'settings.update', { patch: { setup: { skipped: ['data', 'gmail', 'chat'], hidden: false } } });
    expect(await stateOf(office)).toMatchObject({ steps: { data: 'skipped', gmail: 'skipped' }, next: 'first-reply', left: 1 });
  });

  it('counts Google as connected only when reading really works', async () => {
    const { office } = createTestOffice();
    await run(office, 'settings.update', { patch: { mailbox: { provider: 'gmail', clientId: 'x.apps.googleusercontent.com', readInbox: true, readChat: true } } });
    expect((await stateOf(office)).steps).toMatchObject({ gmail: 'todo', chat: 'todo' });
    office.setMailboxAccount('arta@northline.example', { canRead: true, canReadChat: false, userId: 'users/1' });
    expect((await stateOf(office)).steps).toMatchObject({ gmail: 'done', chat: 'problem' });
    office.setMailboxAccount('arta@northline.example', { canRead: true, canReadChat: true, userId: 'users/1' });
    // Allowed, but no chat is chosen yet.
    expect(await stateOf(office)).toMatchObject({ steps: { gmail: 'done', chat: 'todo' }, chooseChats: true });
  });
});
