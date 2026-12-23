import { describe, expect, it } from 'vitest';
import type { Office } from '../src/index.ts';
import { DREN, createTestOffice, fixture, pasteMessage, run, settle } from './helpers.ts';

const INQUIRY = fixture('sales/inquiry.txt');
const WORDS_ONLY = 'Hi Arta,\n\nWe would like 50 ST-14 laptop stands. What would that cost before VAT?\n\nThanks,\nMira';
const MORE = 'Hi Arta,\n\nthank you. Could you also offer 10 ST-140 desk stands?\n\nBest regards\nMira';
const STRANGER = 'From: Besa Demo <besa@riva.example>\nCompany: Riva Atelier\nSubject: Laptop stands\n\nHello,\n\nwhat does one ST-14 laptop stand cost?\n\nBesa';

async function salesOffice(options: Parameters<typeof createTestOffice>[0] = {}) {
  const test = createTestOffice(options);
  for (const name of ['prices.csv', 'stock.csv']) await run(test.office, 'demo.importSample', { name });
  return test;
}

const glance = (office: Office, text: string) => run(office, 'capture.glance', { text });
const reply = (office: Office, text: string, more: Record<string, unknown> = {}) => run(office, 'capture.reply', { text, ...more });
const cases = (office: Office) => run(office, 'cases.list');
const detail = (office: Office, id: string) => run(office, 'cases.get', { id });
const idOf = (office: Office, company: string) => office.clients.identify({ company }).client?.id ?? '';

async function opened(office: Office, text: string, more: Record<string, unknown> = {}): Promise<string> {
  const started = await reply(office, text, more);
  if (started.outcome !== 'opened') throw new Error(`Not opened: ${started.outcome}`);
  return started.summary.id;
}

async function approve(office: Office, id: string) {
  const { approvals, drafts } = await detail(office, id);
  const acknowledged = drafts.find((draft) => draft.isCurrent)?.warnings.map((warning) => warning.key) ?? [];
  return office.execute('approvals.approve', { id: approvals.find((approval) => approval.status === 'pending')?.id ?? '', acknowledged });
}

describe('one click from a message to a reply', () => {
  it('opens the case at once, and the assistants read, check and write on their own', async () => {
    const { office } = await salesOffice();
    const started = await reply(office, INQUIRY);
    expect(started).toMatchObject({ outcome: 'opened', summary: { clientName: 'Lisi Studio', status: 'in_progress', title: '50 ST-14 stands for our new office \u2014 Lisi Studio' } });
    await settle(office);
    const [summary, ...others] = await cases(office);
    expect(others).toEqual([]);
    expect(summary).toMatchObject({ workflow: 'quote-reply', status: 'awaiting_review', title: 'Quote: 50 ST-14 \u2014 Lisi Studio' });
    const ready = await detail(office, summary?.id ?? '');
    expect(ready.drafts.find((draft) => draft.isCurrent)?.body).toContain('EUR 920.00 excluding VAT');
    // The address in the message says who wrote it, so there is nothing to confirm.
    expect(ready.clientQuestion).toBeNull();
    expect((await approve(office, ready.summary.id)).ok).toBe(true);
    expect((await run(office, 'cases.copyApproved', { id: ready.summary.id })).body).toContain('EUR 920.00');
  });

  it('works the same for another department, in Albanian', async () => {
    const { office } = createTestOffice({ profile: DREN });
    await run(office, 'demo.importSample', { name: 'orders.csv' });
    const id = await pasteMessage(office, fixture('operations/request.txt'));
    expect(await detail(office, id)).toMatchObject({ summary: { workflow: 'order-status-reply', status: 'awaiting_review' }, client: { name: 'Drini Office' } });
  });

  it('opens one case for a double click, and finds the message again later', async () => {
    const { office } = await salesOffice();
    const [first, second] = await Promise.all([reply(office, INQUIRY), reply(office, INQUIRY)]);
    expect([first.outcome, second.outcome]).toEqual(['opened', 'already-here']);
    await settle(office);
    // Copied again without its first lines, and with other line breaks.
    expect((await reply(office, INQUIRY.split('\n\n').slice(1).join('\r\n\r\n'))).outcome).toBe('already-here');
    expect(await cases(office)).toHaveLength(1);
  });

  it('sends the employee\u2019s own words back to be confirmed, and starts nothing', async () => {
    const { office } = createTestOffice();
    const kinds = {
      reminder: 'Remind me to call the supplier on Thursday at 10',
      question: 'What did I promise this week?',
      notes: fixture('general/meeting-notes.txt'),
      unknown: 'Summarise this document',
    };
    for (const [kind, text] of Object.entries(kinds)) {
      expect(await glance(office, text), text).toEqual({ kind, client: null });
      expect(await reply(office, text), text).toMatchObject({ outcome: 'ask', analysis: { kind } });
    }
    expect(await cases(office)).toEqual([]);
    expect((await run(office, 'capture.reply', { text: kinds.question, asMessage: true })).outcome).toBe('opened');
  });

  it('refuses an empty and an endless text', async () => {
    const { office } = createTestOffice();
    expect(await office.execute('capture.reply', { text: '  \n ' })).toMatchObject({ ok: false, error: { kind: 'rule' } });
    expect((await office.execute('capture.reply', { text: 'a'.repeat(20_001) })).ok).toBe(false);
    expect(await cases(office)).toEqual([]);
  });

  it('needs no AI to open the case, and says there what went wrong with one that fails', async () => {
    const { office } = createTestOffice();
    office.updateSettings({ runtime: { kind: 'claude' } });
    const id = await opened(office, INQUIRY);
    await settle(office);
    const failed = await detail(office, id);
    expect(failed.messages).toHaveLength(1);
    expect(failed.runs[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/key/i) });
  });

  it('waits for the Claude app when that writes the replies', async () => {
    const { office } = await salesOffice();
    office.updateSettings({ runtime: { kind: 'claude-app' } });
    const id = await opened(office, INQUIRY);
    await settle(office);
    expect(await detail(office, id)).toMatchObject({ summary: { nextAction: 'Waiting for your Claude app' }, runs: [{ status: 'waiting_for_input' }] });
    expect((await run(office, 'office.snapshot')).waitingForClaude).toBe(1);
  });
});

describe('a reply whose list is not in Deskfolk yet', () => {
  const missing = async (office: Office, id: string) => (await detail(office, id)).missingLists;
  const body = async (office: Office, id: string) => (await detail(office, id)).drafts.find((draft) => draft.isCurrent)?.body ?? '';

  it('says which list, and is written again as soon as it is there', async () => {
    const { office } = createTestOffice();
    const id = await pasteMessage(office, INQUIRY);
    expect(await missing(office, id)).toEqual(['price-list', 'stock-list']);
    expect(await body(office, id)).not.toContain('EUR');

    await run(office, 'demo.importSample', { name: 'prices.csv' });
    await settle(office);
    expect(await missing(office, id)).toEqual(['stock-list']);
    expect(await body(office, id)).toContain('EUR 920.00 excluding VAT');

    await run(office, 'demo.importSample', { name: 'stock.csv' });
    await settle(office);
    expect(await missing(office, id)).toEqual([]);
    expect(await body(office, id)).toContain('32 units available');
  });

  it('still counts a list as missing while nobody knows which column holds the price', async () => {
    const { office } = createTestOffice();
    const id = await pasteMessage(office, INQUIRY);
    await office.importDocument({ filename: 'prices.csv', bytes: Buffer.from('sku,col1,col2\nST-14,18.40,EUR\n'), scope: 'organization' });
    await settle(office);
    expect(await missing(office, id)).toContain('price-list');
  });

  it('asks for the list the question is about, and for none when a reply needs none', async () => {
    const { office } = createTestOffice({ profile: DREN });
    expect(await missing(office, await pasteMessage(office, fixture('operations/request.txt')))).toEqual(['order-list']);
    expect(await missing(office, await pasteMessage(office, 'Hello Dren,\n\nthank you for the visit yesterday. When can we meet again?\n\nNora'))).toEqual([]);
  });

  it('never counts another client\u2019s own list', async () => {
    const { office } = createTestOffice();
    const id = await pasteMessage(office, INQUIRY);
    await office.importDocument({ filename: 'prices.csv', bytes: Buffer.from(fixture('sales/prices.csv')), scope: 'client', clientId: idOf(office, 'Drini Office') });
    await settle(office);
    expect(await missing(office, id)).toContain('price-list');
    expect(await body(office, id)).not.toContain('18.40');
  });
});

describe('who wrote it, while the text is still in the box', () => {
  it('is found by an address or a whole name, where people put them', async () => {
    const { office } = createTestOffice();
    const lisi = { id: idOf(office, 'Lisi Studio'), name: 'Lisi Studio' };
    expect(await glance(office, INQUIRY)).toEqual({ kind: 'message', client: { ...lisi, matchedBy: 'email' } });
    const signed = (signature: string) => glance(office, `Hi Arta,\n\ncan all of it arrive by Friday?\n\n${signature}`);
    expect((await signed('Mira\nmira@lisi.example')).client).toEqual({ ...lisi, matchedBy: 'email' });
    for (const signature of ['Mira Demo', 'Best\nMIRA DEMO | Sales', 'M.\nLisi Studio Sh.p.k.', 'M. Demo \u2013 Lisi Studio']) {
      expect((await signed(signature)).client, signature).toEqual({ ...lisi, matchedBy: 'company-name' });
    }
  });

  it('stays open when a client is only mentioned, two are named, or somebody else says who they are', async () => {
    const { office } = createTestOffice();
    for (const text of [
      'Hi Arta,\n\nplease send us the same stands as Lisi Studio has.\n\nBesa',
      'Hi Arta,\n\nour colleagues will join.\n\nMira Demo, Lisi Studio\nNora Demo, Drini Office',
      'From: Besa Demo <besa@riva.example>\n\nHello,\n\nI got your name from\nLisi Studio',
      'Is Lisi Studio your client?',
      'Hi Arta,\n\ncan you call me?\n\nMira',
    ]) {
      expect((await glance(office, text)).client, text).toBeNull();
    }
  });

  it('leaves out who wrote the older messages below', async () => {
    const { office } = createTestOffice();
    const text = 'Hello,\n\nsee below, can you help?\n\nBesa\n\nOn Mon, 21 Dec 2026 at 09:00, Mira Demo <mira@lisi.example> wrote:\n> Hi Besa,\n> ask Arta.\n> Mira Demo';
    expect((await glance(office, text)).client).toBeNull();
  });

  it('knows a first name while a conversation with exactly one such person is open', async () => {
    const { office } = await salesOffice();
    expect((await glance(office, MORE)).client).toBeNull();
    await opened(office, INQUIRY);
    expect((await glance(office, MORE)).client?.name).toBe('Lisi Studio');
    const drini = idOf(office, 'Drini Office');
    await run(office, 'clients.addContact', { clientId: drini, name: 'Mira Krasniqi', email: 'mk@drini.example' });
    await opened(office, 'Has PO-88 left your warehouse?', { clientId: drini });
    expect((await glance(office, MORE)).client).toBeNull();
  });
});

describe('a client nobody has seen yet', () => {
  it('is confirmed in the case when only a name says who it is', async () => {
    const { office } = await salesOffice();
    const id = await opened(office, `${WORDS_ONLY} Demo`);
    await settle(office);
    expect(await detail(office, id)).toMatchObject({ client: { name: 'Lisi Studio' }, clientQuestion: { guess: { name: 'Lisi Studio' } } });
    expect(await approve(office, id)).toMatchObject({ ok: false, error: { message: 'First say who this message is from.' } });
    await run(office, 'cases.setClient', { id, clientId: idOf(office, 'Lisi Studio') });
    expect((await approve(office, id)).ok).toBe(true);
  });

  it('needs no second yes when the employee saw or chose it in the box', async () => {
    const { office } = await salesOffice();
    const id = await opened(office, WORDS_ONLY, { clientId: idOf(office, 'Lisi Studio') });
    await settle(office);
    expect((await detail(office, id)).clientQuestion).toBeNull();
    expect((await approve(office, id)).ok).toBe(true);
  });

  it('is confirmed when an order in the files names it, because anybody can ask about an order', async () => {
    const { office } = createTestOffice({ profile: DREN });
    await run(office, 'demo.importSample', { name: 'orders.csv' });
    const id = await opened(office, fixture('operations/request.txt'), { clientId: null });
    await settle(office);
    expect((await detail(office, id)).clientQuestion).toMatchObject({ guess: { name: 'Drini Office' }, name: 'Nora' });
    expect((await approve(office, id)).ok).toBe(false);
  });

  it('is never added without a click, and is recognised once the employee has said who it is', async () => {
    const { office } = await salesOffice();
    const known = office.clients.list().length;
    const id = await opened(office, STRANGER);
    await settle(office);
    expect(await detail(office, id)).toMatchObject({ client: null, clientQuestion: { company: 'Riva Atelier', email: 'besa@riva.example' } });
    expect(office.clients.list()).toHaveLength(known);

    // Somebody new at a client the employee names in the box.
    const lisi = idOf(office, 'Lisi Studio');
    const colleague = 'From: Leon Demo <leon@lisi.example>\n\nHello,\n\nwhat does one ST-140 cost?\n\nLeon';
    await opened(office, colleague, { clientId: lisi });
    expect((await run(office, 'clients.get', { id: lisi })).contacts.map((contact) => contact.email).sort()).toEqual(['leon@lisi.example', 'mira@lisi.example']);
    expect((await glance(office, 'From: Leon Demo <leon@lisi.example>\n\nThank you!')).client?.name).toBe('Lisi Studio');
  });
});

describe('a message that may continue an open case', () => {
  it('asks which one, and joins it only when the employee says so', async () => {
    const { office } = await salesOffice();
    const id = await opened(office, INQUIRY);
    await settle(office);
    await approve(office, id);
    await run(office, 'cases.copyApproved', { id });
    await run(office, 'cases.confirmSent', { id, scheduleFollowUp: true });

    const lisi = idOf(office, 'Lisi Studio');
    const asked = await reply(office, MORE, { clientId: lisi });
    expect(asked).toMatchObject({ outcome: 'which-case', client: 'Lisi Studio', cases: [{ id, status: 'waiting_for_customer' }] });
    expect((await detail(office, id)).messages).toHaveLength(2);

    expect(await reply(office, MORE, { clientId: lisi, caseId: id })).toMatchObject({ outcome: 'added', summary: { id, status: 'in_progress' } });
    await settle(office);
    const later = await detail(office, id);
    expect(later.messages.map((message) => message.direction)).toEqual(['inbound', 'outbound', 'inbound']);
    // The client has answered, so nobody is reminded to chase them.
    expect(later.reminders.filter((reminder) => reminder.status === 'scheduled')).toEqual([]);
    // A new answer waits, and the one that was sent stays as it was.
    expect(later.approvals.filter((approval) => approval.status === 'pending')).toHaveLength(1);
    expect(later.messages[1]?.body).toContain('EUR 920.00');
    expect(await cases(office)).toHaveLength(1);

    const separate = await reply(office, 'Hi Arta,\n\nanother question: do you repair chairs?\n\nMira', { clientId: lisi, isNew: true });
    expect(separate.outcome).toBe('opened');
    expect(await cases(office)).toHaveLength(2);
  });

  it('asks about somebody who is no client yet, too', async () => {
    const { office } = await salesOffice();
    const id = await opened(office, STRANGER);
    expect(await reply(office, 'From: Besa <Besa@riva.example>\n\nHello,\n\nany news?')).toMatchObject({ outcome: 'which-case', client: 'Besa@riva.example', cases: [{ id }] });
  });

  it('never adds it to a closed case or to one of another client', async () => {
    const { office } = await salesOffice();
    const lisi = idOf(office, 'Lisi Studio');
    const other = await opened(office, 'Has PO-88 left your warehouse?', { clientId: idOf(office, 'Drini Office') });
    const mine = await opened(office, INQUIRY);
    await settle(office);
    const refused = { ok: false, error: { kind: 'rule', message: 'This case can no longer take the message. Choose again.' } };
    expect(await office.execute('capture.reply', { text: MORE, clientId: lisi, caseId: other })).toMatchObject(refused);
    await run(office, 'cases.setStatus', { id: mine, status: 'completed' });
    expect(await office.execute('capture.reply', { text: MORE, clientId: lisi, caseId: mine })).toMatchObject(refused);
    expect((await detail(office, other)).messages).toHaveLength(1);
  });

  it('counts the same words as new after an answer', async () => {
    const { office } = await salesOffice();
    const id = await opened(office, INQUIRY);
    await settle(office);
    await approve(office, id);
    await run(office, 'cases.confirmSent', { id, scheduleFollowUp: false });
    expect((await reply(office, INQUIRY)).outcome).toBe('which-case');
  });
});
