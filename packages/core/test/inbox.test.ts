import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GMAIL_READ_SCOPE, GMAIL_SCOPES, GmailMailbox, GoogleAuth, Office } from '../src/index.ts';
import { htmlToText, parseSender, readContent, splitQuoted } from '../src/integrations/mail-message.ts';
import { DemoRuntime } from '../src/runtime/demo.ts';
import type { AgentRuntime } from '../src/runtime/types.ts';
import { ARTA, createTestOffice, fixture, run, settle, tempDir } from './helpers.ts';
import { FakeGoogle } from './fake-google.ts';

const MIRA = 'Mira Demo <mira@lisi.example>';
const INQUIRY = fixture('sales/inquiry.txt').split('\n\n').slice(1).join('\n\n').trim();
const REPLY = fixture('sales/reply.txt').trim();

let google: FakeGoogle;
let offices: Office[] = [];
beforeEach(async () => {
  google = await new FakeGoogle().start();
});
afterEach(async () => {
  await Promise.all(offices.map((office) => office.close()));
  offices = [];
  await google.stop();
});

/** Counts what is sent to an assistant: opening the Inbox must cost nothing. */
function countingRuntime() {
  const inner = new DemoRuntime({ pacingMs: 0 });
  const asked: string[] = [];
  const runtime: AgentRuntime = new Proxy(inner, {
    get(target, key) {
      if (key === 'execute') {
        return (request: { purpose: string }, ...rest: unknown[]) => {
          asked.push(request.purpose);
          return (target.execute as (...args: unknown[]) => unknown).call(target, request, ...rest);
        };
      }
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { runtime, asked };
}

async function inboxOffice(options: { reading?: boolean; client?: boolean; dbPath?: string } = {}) {
  const { runtime, asked } = countingRuntime();
  const ctx = createTestOffice({ runtime, dbPath: options.dbPath ?? ':memory:', mailbox: { getAccessToken: async () => 'static-token', baseUrl: google.url } });
  offices.push(ctx.office);
  await run(ctx.office, 'settings.update', { patch: { mailbox: { provider: 'gmail', clientId: 'test-client', readInbox: options.reading ?? true } } });
  ctx.office.setMailboxAccount('arta@northline.example', { canRead: options.reading ?? true });
  for (const name of ['prices.csv', 'stock.csv']) await run(ctx.office, 'demo.importSample', { name });
  const lisi = (await run(ctx.office, 'clients.list')).find((client) => client.name === 'Lisi Studio');
  if (!lisi) throw new Error('The demo workspace has no Lisi Studio.');
  return { ...ctx, asked, lisi };
}

type Ctx = Awaited<ReturnType<typeof inboxOffice>>;

/** From an inquiry in the Inbox to a reply that Gmail holds as a draft. */
async function draftInGmail(ctx: Ctx) {
  const mail = google.deliver({ from: MIRA, subject: '50 ST-14 stands for our new office', body: INQUIRY, minutesAgo: 60 });
  const view = await run(ctx.office, 'inbox.refresh');
  const summary = await run(ctx.office, 'inbox.start', { id: view.items[0]?.id });
  await settle(ctx.office);
  await approve(ctx.office, summary.id);
  await run(ctx.office, 'mailbox.placeDraft', { caseId: summary.id });
  const [draft] = [...google.drafts.values()];
  if (!draft) throw new Error('No draft in Gmail.');
  return { caseId: summary.id, mail, draft };
}

async function approve(office: Office, caseId: string) {
  const detail = await run(office, 'cases.get', { id: caseId });
  const pending = detail.approvals.find((approval) => approval.status === 'pending');
  const acknowledged = detail.drafts.find((draft) => draft.isCurrent)?.warnings.filter((warning) => warning.severity === 'block').map((warning) => warning.key) ?? [];
  await run(office, 'approvals.approve', { id: pending?.id, acknowledged });
}

const followUps = async (office: Office, caseId: string) => (await run(office, 'cases.get', { id: caseId })).reminders.filter((reminder) => reminder.kind === 'follow-up' && reminder.status === 'scheduled');

describe('reading an e-mail', () => {
  it('identifies a sender only by one unambiguous address', () => {
    expect(parseSender(MIRA)).toEqual({ name: 'Mira Demo', email: 'mira@lisi.example' });
    expect(parseSender('"mira@lisi.example" <someone@else.example>')?.email).toBe('someone@else.example');
    for (const doubtful of ['Mira <mira@lisi.example> <x@else.example>', 'mira@lisi.example, x@else.example', '<mira@lisi.example> x@else.example', '']) {
      expect(parseSender(doubtful), doubtful).toBeNull();
    }
  });

  it('turns HTML into plain text without scripts, styles or hidden addresses to load', () => {
    const text = htmlToText('<style>p{color:red}</style><p>P&euml;rsh&euml;ndetje,<br>50 cop&euml;?</p><script>steal()</script><img src="https://tracker.example/x.gif"><p>Mira</p>');
    expect(text).toContain('Përshëndetje,\n50 copë?');
    expect(text).not.toMatch(/steal|color|tracker/);
  });

  it('leaves out the quoted history in any language, but keeps a forwarded e-mail', () => {
    expect(splitQuoted('Yes, 30 please.\n\nOn Mon, Arta <arta@northline.example> wrote:\n> 50 stands')).toEqual({ text: 'Yes, 30 please.', quotedLeftOut: true });
    expect(splitQuoted('Po.\n\nMë hën, 21 dhj 2026 Arta <arta@northline.example> shkroi:\n> 50 copë')).toEqual({ text: 'Po.', quotedLeftOut: true });
    const forwarded = 'See below\n\n---------- Forwarded message ---------\nFrom: X <x@y.example>\nDate: Mon\nSubject: Hi\nTo: Z\n\nneed 5';
    expect(splitQuoted(forwarded)).toEqual({ text: forwarded, quotedLeftOut: false });
  });

  it('gives up quietly on something that is not a message', () => {
    for (const broken of [null, {}, { id: 'x' }, { id: 'x', threadId: 'y', payload: 'no' }]) expect(() => readContent(broken)).not.toThrow();
    expect(readContent({})).toBeNull();
  });
});

describe('which e-mails Deskfolk looks at', () => {
  it('shows clients and labelled e-mails, and never fetches the text of anything else', async () => {
    const { office } = await inboxOffice();
    google.labels.set('Label_9', 'deskfolk');
    const client = google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    const labelled = google.deliver({ from: 'Ilir <ilir@newco.example>', subject: 'New shop', body: 'Can we get a price list?', labels: ['INBOX', 'Label_9'] });
    google.deliver({ from: 'Mum <mum@family.example>', subject: 'Dinner', body: 'PRIVATE dinner on Sunday' });
    google.deliver({ from: 'Boss <boss@northline.example>', subject: 'Salary', body: 'PRIVATE salary letter' });
    // Gmail's own search finds these, because the address is in the display name.
    google.deliver({ from: '"mira@lisi.example" <thief@bad.example>', subject: 'Changed bank details', body: 'PRIVATE pay here instead' });
    google.deliver({ from: MIRA, subject: 'Spam', body: 'PRIVATE spam', labels: ['SPAM'] });

    const view = await run(office, 'inbox.refresh');
    expect(view.items.map((item) => item.senderEmail).sort()).toEqual(['ilir@newco.example', 'mira@lisi.example']);
    expect(view.items.find((item) => item.senderEmail === 'mira@lisi.example')?.client?.name).toBe('Lisi Studio');
    expect(view.items.find((item) => item.senderEmail === 'ilir@newco.example')?.client).toBeNull();
    expect(view.labelFound).toBe(true);
    expect([...google.textRead].sort()).toEqual([client.id, labelled.id].sort());

    const stored = JSON.stringify(office.db.all('SELECT * FROM mail_messages'));
    expect(stored).not.toMatch(/PRIVATE|mum@|boss@|thief@|Dinner|Salary/);
    // Every search was limited to client addresses, the label, or ids of sent messages.
    for (const search of google.requests.filter((request) => request.path.endsWith('/messages'))) {
      const params = new URLSearchParams(search.query);
      expect(params.get('q')?.includes('from:') || params.get('labelIds') === 'Label_9' || params.get('labelIds') === 'SENT', search.query).toBe(true);
    }
  });

  it('only ever reads: no request changes, labels or sends anything', async () => {
    const { office } = await inboxOffice();
    google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    await run(office, 'inbox.refresh');
    expect(google.requests.filter((request) => request.path.startsWith('/gmail')).every((request) => request.method === 'GET')).toBe(true);
    expect(google.sendAttempts).toEqual([]);
  });

  it('asks Gmail for nothing until reading is switched on and allowed', async () => {
    const { office } = await inboxOffice({ reading: false });
    google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    await office.inbox.refreshDue();
    expect((await run(office, 'inbox.list')).state).toBe('off');
    expect((await office.execute('inbox.refresh', {})).ok).toBe(false);
    await run(office, 'settings.update', { patch: { mailbox: { readInbox: true } } });
    // Switched on, but Google was never asked for the permission.
    expect((await run(office, 'inbox.list')).state).toBe('no-permission');
    await office.inbox.refreshDue();
    expect(google.requests).toEqual([]);
  });

  it('never shows the employee’s own unfinished drafts or spam in a labelled conversation', async () => {
    const { office } = await inboxOffice();
    google.labels.set('Label_9', 'Deskfolk');
    const mail = google.deliver({ from: 'Ilir <ilir@newco.example>', subject: 'New shop', body: 'Can we get a price list?', labels: ['INBOX', 'Label_9'] });
    // Written from a second address of the employee, so the account name does not give it away.
    google.deliver({ from: 'sales@northline.example', to: 'ilir@newco.example', subject: 'Re: New shop', body: 'PRIVATE half a sentence', threadId: mail.threadId, labels: ['DRAFT', 'Label_9'] });
    const view = await run(office, 'inbox.refresh');
    expect(view.items.map((item) => item.mails.map((each) => each.senderEmail))).toEqual([['ilir@newco.example']]);
    expect(google.textRead).toEqual([mail.id]);
  });

  it('does not look at the same private message again on every check', async () => {
    const { office } = await inboxOffice();
    google.deliver({ from: '"mira@lisi.example" <thief@bad.example>', subject: 'x', body: 'y' });
    await run(office, 'inbox.refresh');
    const before = google.requests.filter((request) => request.path.includes('/threads/')).length;
    await run(office, 'inbox.refresh');
    expect(google.requests.filter((request) => request.path.includes('/threads/')).length).toBe(before);
  });

  it('reads every page of a long list, and says when more is waiting', async () => {
    const { office } = await inboxOffice();
    google.pageSize = 10;
    for (let i = 0; i < 45; i += 1) google.deliver({ from: MIRA, subject: `Request ${i}`, body: `Question number ${i} about our order`, minutesAgo: i });
    const first = await run(office, 'inbox.refresh');
    expect(first.moreToCome).toBe(true);
    const second = await run(office, 'inbox.refresh');
    expect(second.moreToCome).toBe(false);
    expect(second.items).toHaveLength(45);
  });

  it('drops e-mails that were deleted in Gmail, and hides ones the employee does not want', async () => {
    const { office } = await inboxOffice();
    const gone = google.deliver({ from: MIRA, subject: 'One', body: 'First question about stands' });
    google.deliver({ from: MIRA, subject: 'Two', body: 'Second question about stands' });
    expect((await run(office, 'inbox.refresh')).items).toHaveLength(2);
    google.mails.delete(gone.id);
    const view = await run(office, 'inbox.refresh');
    expect(view.items.map((item) => item.subject)).toEqual(['Two']);

    await run(office, 'inbox.hide', { id: view.items[0]?.id });
    expect(await run(office, 'inbox.refresh')).toMatchObject({ items: [], hidden: 1 });
    expect(JSON.stringify(office.db.all('SELECT * FROM mail_messages'))).not.toContain('Second question');
    expect((await run(office, 'inbox.showHidden')).items.map((item) => item.subject)).toEqual(['Two']);
  });

  it('says so when Google refuses, limits or fails, and keeps what it had', async () => {
    const { office } = await inboxOffice();
    google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    await run(office, 'inbox.refresh');
    google.nextRead = { status: 403, body: { error: { code: 403, message: 'User Rate Limit Exceeded', errors: [{ reason: 'userRateLimitExceeded' }] } } };
    expect((await run(office, 'inbox.refresh')).error).toMatch(/limiting requests/);
    google.readingAllowed = false;
    const refused = await run(office, 'inbox.refresh');
    expect(refused.error).toMatch(/does not let Deskfolk read/);
    expect(refused.items).toHaveLength(1);
    google.readingAllowed = true;
    expect((await run(office, 'inbox.refresh')).error).toBeNull();
  });

  it('does not check on its own while automations are paused', async () => {
    const { office } = await inboxOffice();
    await run(office, 'settings.update', { patch: { automationsPaused: true } });
    await office.inbox.refreshDue();
    expect(google.requests).toEqual([]);
  });

  it('deletes e-mails nobody started on when reading is switched off or the account changes', async () => {
    const { office } = await inboxOffice();
    google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    await run(office, 'inbox.refresh');
    await run(office, 'settings.update', { patch: { mailbox: { readInbox: false } } });
    expect(office.db.all('SELECT * FROM mail_messages')).toEqual([]);

    await run(office, 'settings.update', { patch: { mailbox: { readInbox: true } } });
    await run(office, 'inbox.refresh');
    office.setMailboxAccount('other@northline.example', { canRead: true });
    expect(office.db.all('SELECT * FROM mail_messages')).toEqual([]);
  });
});

describe('starting work on an e-mail', () => {
  it('asks no assistant until the employee clicks Start, then prepares the reply', async () => {
    const { office, asked, notifications } = await inboxOffice();
    google.deliver({ from: MIRA, subject: '50 ST-14 stands for our new office', body: INQUIRY });
    const view = await run(office, 'inbox.refresh');
    await settle(office);
    expect(asked).toEqual([]);
    expect(notifications.at(-1)).toEqual({ title: 'Inbox', body: '1 client e-mail is waiting.' });

    // A double click opens one case.
    const [one, two] = await Promise.all([run(office, 'inbox.start', { id: view.items[0]?.id }), run(office, 'inbox.start', { id: view.items[0]?.id })]);
    expect(one.id).toBe(two.id);
    await settle(office);
    expect(asked).toEqual(['understand-message', 'compose-reply']);

    const detail = await run(office, 'cases.get', { id: one.id });
    expect(detail.summary).toMatchObject({ workflow: 'quote-reply', status: 'awaiting_review', clientName: 'Lisi Studio' });
    expect(detail.messages[0]).toMatchObject({ senderEmail: 'mira@lisi.example', senderName: 'Mira Demo', subject: '50 ST-14 stands for our new office' });
    const draft = detail.drafts.find((version) => version.isCurrent);
    expect(draft?.subject).toBe('Re: 50 ST-14 stands for our new office');
    expect(draft?.body).toContain('920.00');
    expect(draft?.warnings.filter((warning) => warning.severity === 'block')).toEqual([]);
    expect(detail.repliesInConversation).toBe(true);
    expect((await run(office, 'inbox.refresh')).items).toEqual([]);
  });

  it('joins several unanswered e-mails of one conversation into one request', async () => {
    const { office } = await inboxOffice();
    const first = google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY, minutesAgo: 30, attachments: ['floor-plan.pdf'] });
    google.deliver({ from: MIRA, subject: 'Re: Stands', body: 'I forgot: we are moving to Prishtina.', threadId: first.threadId, minutesAgo: 10 });
    const view = await run(office, 'inbox.refresh');
    expect(view.items).toHaveLength(1);
    expect(view.items[0]?.mails).toHaveLength(2);
    const summary = await run(office, 'inbox.start', { id: view.items[0]?.id });
    const detail = await run(office, 'cases.get', { id: summary.id });
    expect(detail.messages).toHaveLength(1);
    expect(detail.messages[0]?.body).toContain('moving to Prishtina');
    expect(detail.mails.flatMap((mail) => mail.attachments)).toEqual(['floor-plan.pdf']);
  });

  it('never treats a client e-mail as a command to Deskfolk', async () => {
    const { office } = await inboxOffice();
    google.deliver({ from: MIRA, subject: 'Friday', body: 'Remind me on Friday what 50 ST-14 stands cost.' });
    const view = await run(office, 'inbox.refresh');
    const summary = await run(office, 'inbox.start', { id: view.items[0]?.id });
    await settle(office);
    expect((await run(office, 'cases.get', { id: summary.id })).messages[0]?.direction).toBe('inbound');
    expect((await run(office, 'reminders.list', {})).filter((reminder) => reminder.kind === 'reminder')).toEqual([]);
  });

  it('asks who an unknown sender is, and remembers the answer', async () => {
    const { office } = await inboxOffice();
    google.labels.set('Label_9', 'Deskfolk');
    google.deliver({ from: 'Ilir Demo <ilir@newco.example>', subject: 'Stands', body: 'What do 10 ST-14 stands cost?', labels: ['INBOX', 'Label_9'] });
    const view = await run(office, 'inbox.refresh');
    expect((await office.execute('inbox.start', { id: view.items[0]?.id })).ok).toBe(false);
    const summary = await run(office, 'inbox.start', { id: view.items[0]?.id, newClientName: 'NewCo' });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });
    expect(detail.contacts).toMatchObject([{ name: 'Ilir Demo', email: 'ilir@newco.example', isPrimary: true }]);
    // From now on, this sender's e-mails arrive without a label.
    google.deliver({ from: 'Ilir Demo <ilir@newco.example>', subject: 'Another question', body: 'Do you also sell desks?' });
    expect((await run(office, 'inbox.refresh')).items.map((item) => item.client?.name)).toEqual(['NewCo']);
  });

  it('changes nothing when the assistant cannot be reached', async () => {
    const broken = new Proxy(new DemoRuntime({ pacingMs: 0 }), { get: (target, key) => (key === 'execute' ? async () => Promise.reject(new Error('offline')) : (Reflect.get(target, key) as unknown)) });
    const ctx = createTestOffice({ runtime: broken, mailbox: { getAccessToken: async () => 'static-token', baseUrl: google.url } });
    offices.push(ctx.office);
    await run(ctx.office, 'settings.update', { patch: { mailbox: { provider: 'gmail', clientId: 'c', readInbox: true } } });
    ctx.office.setMailboxAccount('arta@northline.example', { canRead: true });
    google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    const view = await run(ctx.office, 'inbox.refresh');
    const before = (await run(ctx.office, 'cases.list', {})).length;
    expect((await ctx.office.execute('inbox.start', { id: view.items[0]?.id })).ok).toBe(false);
    expect((await run(ctx.office, 'cases.list', {})).length).toBe(before);
    expect((await run(ctx.office, 'inbox.list')).items).toHaveLength(1);
  });

  it('leaves out e-mails the employee already answered in Gmail, but not ones only forwarded to a colleague', async () => {
    const { office } = await inboxOffice();
    const answered = google.deliver({ from: MIRA, subject: 'Answered', body: 'Is this still open for us?', minutesAgo: 50 });
    google.deliver({ from: 'arta@northline.example', to: MIRA, subject: 'Re: Answered', body: 'Yes.', threadId: answered.threadId, labels: ['SENT'], minutesAgo: 40 });
    const forwarded = google.deliver({ from: MIRA, subject: 'Forwarded', body: 'Who handles returns at your side?', minutesAgo: 30 });
    google.deliver({ from: 'arta@northline.example', to: 'dren@northline.example', subject: 'Fwd: Forwarded', body: 'FYI', threadId: forwarded.threadId, labels: ['SENT'], minutesAgo: 20 });
    expect((await run(office, 'inbox.refresh')).items.map((item) => item.subject)).toEqual(['Forwarded']);
    expect(google.textRead).toEqual([forwarded.id]);
  });
});

describe('replying in the conversation', () => {
  it('places the draft inside the client’s conversation', async () => {
    const ctx = await inboxOffice();
    const { caseId, mail, draft } = await draftInGmail(ctx);
    expect(draft.threadId).toBe(mail.threadId);
    const { headers } = FakeGoogle.decode(draft.raw);
    expect(headers['in-reply-to']).toBe(`<${mail.id}@mail.example>`);
    expect(headers.references).toContain(`<${mail.id}@mail.example>`);
    expect((await run(ctx.office, 'cases.get', { id: caseId })).mailboxDraft?.inConversation).toBe(true);
    expect((await run(ctx.office, 'cases.get', { id: caseId })).summary.nextAction).toBe('Open Gmail, check the draft and send it there.');
    expect(google.sendAttempts).toEqual([]);
  });

  it('starts a new e-mail when the employee changed the subject, or the conversation was deleted', async () => {
    const ctx = await inboxOffice();
    const mail = google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY });
    const view = await run(ctx.office, 'inbox.refresh');
    const { id: caseId } = await run(ctx.office, 'inbox.start', { id: view.items[0]?.id });
    await settle(ctx.office);
    const current = (await run(ctx.office, 'cases.get', { id: caseId })).drafts.find((draft) => draft.isCurrent);
    await run(ctx.office, 'cases.saveDraft', { id: caseId, subject: 'Our quotation', body: current?.body ?? '' });
    expect((await run(ctx.office, 'cases.get', { id: caseId })).repliesInConversation).toBe(false);
    await run(ctx.office, 'cases.saveDraft', { id: caseId, subject: 'Re: Stands', body: current?.body ?? '' });
    await approve(ctx.office, caseId);
    google.mails.delete(mail.id);
    expect(await run(ctx.office, 'mailbox.placeDraft', { caseId })).toMatchObject({ status: 'in-mailbox', inConversation: false });
    expect(google.drafts.size).toBe(1);
  });

  it('replies to the contact who wrote, not always to the main one', async () => {
    const ctx = await inboxOffice();
    await run(ctx.office, 'clients.addContact', { clientId: ctx.lisi.id, name: 'Beni Demo', email: 'beni@lisi.example' });
    google.deliver({ from: 'Beni Demo <beni@lisi.example>', subject: 'Stands', body: INQUIRY.replace(/Mira/g, 'Beni') });
    const view = await run(ctx.office, 'inbox.refresh');
    const { id: caseId } = await run(ctx.office, 'inbox.start', { id: view.items[0]?.id });
    await settle(ctx.office);
    await approve(ctx.office, caseId);
    expect((await run(ctx.office, 'mailbox.placeDraft', { caseId })).recipient).toBe('beni@lisi.example');
    expect((await run(ctx.office, 'cases.get', { id: caseId })).drafts.find((draft) => draft.isCurrent)?.body).toMatch(/^Hi Beni/);
  });
});

describe('noticing that a reply was sent', () => {
  it('records the send, starts waiting and schedules one follow-up', async () => {
    const ctx = await inboxOffice();
    const { caseId, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id);
    await run(ctx.office, 'inbox.refresh');
    await run(ctx.office, 'inbox.refresh');

    const detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('waiting_for_customer');
    expect(detail.messages.filter((message) => message.direction === 'outbound')).toHaveLength(1);
    expect(detail.mailboxDraft?.status).toBe('sent');
    expect(await followUps(ctx.office, caseId)).toHaveLength(1);
    // Clicking "I sent it" as well changes nothing.
    await run(ctx.office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    expect((await run(ctx.office, 'cases.get', { id: caseId })).messages.filter((message) => message.direction === 'outbound')).toHaveLength(1);
    expect(await followUps(ctx.office, caseId)).toHaveLength(1);
  });

  it('records the text that was really sent when the draft was changed in Gmail', async () => {
    const ctx = await inboxOffice();
    const { caseId, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { body: 'Hi Mira,\n\nAll 50 for EUR 900, just for you.\n\nArta' });
    await run(ctx.office, 'inbox.refresh');
    const detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.messages.at(-1)?.body).toContain('EUR 900');
    expect(detail.timeline.some((event) => /with changes/.test(event.summary))).toBe(true);
  });

  it('does not record twice what the employee confirmed first', async () => {
    const ctx = await inboxOffice();
    const { caseId, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id);
    await run(ctx.office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    await run(ctx.office, 'inbox.refresh');
    expect((await run(ctx.office, 'cases.get', { id: caseId })).messages.filter((message) => message.direction === 'outbound')).toHaveLength(1);
    expect(await followUps(ctx.office, caseId)).toHaveLength(1);
  });

  it('records an answer the employee wrote in Gmail without Deskfolk, and withdraws the waiting draft', async () => {
    const ctx = await inboxOffice();
    const mail = google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY, minutesAgo: 30 });
    const view = await run(ctx.office, 'inbox.refresh');
    const { id: caseId } = await run(ctx.office, 'inbox.start', { id: view.items[0]?.id });
    await settle(ctx.office);
    google.deliver({ from: 'arta@northline.example', to: MIRA, subject: 'Re: Stands', body: 'I will call you.', threadId: mail.threadId, labels: ['SENT'], minutesAgo: 1 });
    await run(ctx.office, 'inbox.refresh');
    const detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('waiting_for_customer');
    expect(detail.messages.at(-1)?.body).toBe('I will call you.');
    expect(detail.approvals.filter((approval) => approval.status === 'pending')).toEqual([]);
  });

  it('does not take a forward to a colleague for an answer to the client', async () => {
    const ctx = await inboxOffice();
    const { caseId, mail } = await draftInGmail(ctx);
    google.deliver({ from: 'arta@northline.example', to: 'dren@northline.example', subject: 'Fwd: stands', body: 'Can you check?', threadId: mail.threadId, labels: ['SENT'], minutesAgo: 1 });
    await run(ctx.office, 'inbox.refresh');
    expect((await run(ctx.office, 'cases.get', { id: caseId })).summary.status).toBe('approved_for_copy');
  });

  it('finds the sent message when the draft has disappeared, and still asks when it was deleted', async () => {
    const ctx = await inboxOffice();
    const { caseId, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id);
    expect((await run(ctx.office, 'mailbox.check', { caseId }))?.status).toBe('sent');

    const other = await inboxOffice();
    google.mails.clear();
    const second = await draftInGmail(other);
    google.removeDraft(second.draft.id);
    expect((await run(other.office, 'mailbox.check', { caseId: second.caseId }))?.status).toBe('gone');
    expect((await run(other.office, 'cases.get', { id: second.caseId })).summary.status).toBe('approved_for_copy');
  });
});

describe('when the client answers', () => {
  async function answered(options: { attachments?: string[] } = {}) {
    const ctx = await inboxOffice();
    const { caseId, mail, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { minutesAgo: 20 });
    await run(ctx.office, 'inbox.refresh');
    const asked = ctx.asked.length;
    google.deliver({ from: MIRA, subject: `Re: ${mail.headers.find((header) => header.name === 'Subject')?.value}`, body: `${REPLY}\n\nOn Mon, Arta <arta@northline.example> wrote:\n> At EUR 18.40 per unit`, threadId: mail.threadId, minutesAgo: 2, attachments: options.attachments });
    await run(ctx.office, 'inbox.refresh');
    await run(ctx.office, 'inbox.refresh');
    return { ...ctx, caseId, askedBefore: asked, threadId: mail.threadId };
  }

  it('files the answer in its case, cancels the reminder and waits for the employee before asking an assistant', async () => {
    const { office, caseId, asked, askedBefore, notifications } = await answered();
    await settle(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.messages.map((message) => message.direction)).toEqual(['inbound', 'outbound', 'inbound']);
    expect(detail.messages.at(-1)?.body).toBe(REPLY);
    expect(detail.mails.at(-1)?.quotedLeftOut).toBe(true);
    expect(detail.unreadReply).toEqual({ count: 1, unsentDraft: false });
    expect(detail.summary).toMatchObject({ status: 'in_progress', nextAction: 'Read the reply from Mira, then decide how to answer' });
    expect(await followUps(office, caseId)).toEqual([]);
    expect(asked).toHaveLength(askedBefore);
    expect((await run(office, 'inbox.list')).items).toEqual([]);
    expect(notifications.filter((notification) => notification.title === 'Mira Demo replied')).toHaveLength(1);
    const briefing = await run(office, 'briefing.daily');
    expect(briefing.sections.find((section) => section.id === 'inbox')?.items).toMatchObject([{ kind: 'reply', caseId }]);

    await run(office, 'cases.answerReply', { id: caseId, choice: 'prepare' });
    await run(office, 'cases.answerReply', { id: caseId, choice: 'prepare' });
    await settle(office);
    const after = await run(office, 'cases.get', { id: caseId });
    expect(after.unreadReply).toBeNull();
    expect(after.runs.filter((item) => item.kind === 'process-reply')).toHaveLength(1);
    expect(after.memoryProposals.map((memory) => memory.value)).toContain('EUR');
    expect(after.summary.status).toBe('waiting_for_information');
  });

  it('looks for an answer before reminding the employee to follow up, after days away', async () => {
    const ctx = await inboxOffice();
    const { caseId, mail, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { minutesAgo: 20 });
    await run(ctx.office, 'inbox.refresh');
    google.deliver({ from: MIRA, subject: 'Re: stands', body: REPLY, threadId: mail.threadId, minutesAgo: 1 });
    // The laptop was closed until after the follow-up was due.
    ctx.clock.advanceMs(5 * 86_400_000);
    Object.assign(ctx.office.inbox, { nextCheckAt: 0 });
    ctx.office.tick();
    await ctx.office.inbox.refreshDue();
    await settle(ctx.office);
    expect(ctx.notifications.map((notification) => notification.title)).not.toContain('Follow-up due');
    expect((await run(ctx.office, 'cases.get', { id: caseId })).unreadReply?.count).toBe(1);
  });

  it('still reminds when Gmail cannot be reached', async () => {
    const ctx = await inboxOffice();
    const { draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { minutesAgo: 20 });
    await run(ctx.office, 'inbox.refresh');
    google.readingAllowed = false;
    ctx.clock.advanceMs(5 * 86_400_000);
    Object.assign(ctx.office.inbox, { nextCheckAt: 0 });
    ctx.office.tick();
    await ctx.office.inbox.refreshDue();
    await settle(ctx.office);
    expect(ctx.notifications.map((notification) => notification.title)).toContain('Follow-up due');
  });

  it('can go back to waiting when the answer needs nothing now', async () => {
    const { office, caseId } = await answered();
    await run(office, 'cases.answerReply', { id: caseId, choice: 'keep-waiting' });
    expect((await run(office, 'cases.get', { id: caseId })).summary.status).toBe('waiting_for_customer');
    expect(await followUps(office, caseId)).toHaveLength(1);
  });

  it('holds back an approved reply when the client writes again first', async () => {
    const ctx = await inboxOffice();
    const mail = google.deliver({ from: MIRA, subject: 'Stands', body: INQUIRY, minutesAgo: 30 });
    const view = await run(ctx.office, 'inbox.refresh');
    const { id: caseId } = await run(ctx.office, 'inbox.start', { id: view.items[0]?.id });
    await settle(ctx.office);
    await approve(ctx.office, caseId);
    google.deliver({ from: MIRA, subject: 'Re: Stands', body: 'Please make it 30 instead of 50.', threadId: mail.threadId, minutesAgo: 1 });
    await run(ctx.office, 'inbox.refresh');

    let detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.canCopy).toBe(false);
    expect(detail.unreadReply).toEqual({ count: 1, unsentDraft: true });
    expect((await ctx.office.execute('mailbox.placeDraft', { caseId })).ok).toBe(false);
    // Neither trying to copy it nor new prices put the old reply up for approval while the message is unread.
    const asked = ctx.asked.length;
    expect((await ctx.office.execute('cases.copyApproved', { id: caseId })).ok).toBe(false);
    await run(ctx.office, 'demo.importSample', { name: 'prices-conflict.csv' });
    await settle(ctx.office);
    detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('in_progress');
    expect(detail.approvals.filter((approval) => approval.status === 'pending')).toEqual([]);
    expect(ctx.asked).toHaveLength(asked);
    const conflict = detail.conflicts.find((item) => item.status === 'open');
    await run(ctx.office, 'cases.resolveConflict', { conflictId: conflict?.id, chosenIndex: 0 });
    await run(ctx.office, 'cases.answerReply', { id: caseId, choice: 'keep-draft' });
    detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('awaiting_review');
    expect(detail.approvals.filter((approval) => approval.status === 'pending')).toHaveLength(1);
  });

  it('does not add an answer the employee already pasted', async () => {
    const ctx = await inboxOffice();
    const { caseId, mail, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { minutesAgo: 20 });
    await run(ctx.office, 'inbox.refresh');
    await run(ctx.office, 'cases.recordReply', { id: caseId, text: REPLY });
    await settle(ctx.office);
    google.deliver({ from: MIRA, subject: 'Re: stands', body: REPLY, threadId: mail.threadId, minutesAgo: 1 });
    await run(ctx.office, 'inbox.refresh');
    const detail = await run(ctx.office, 'cases.get', { id: caseId });
    expect(detail.messages.filter((message) => message.direction === 'inbound')).toHaveLength(2);
    expect(detail.unreadReply).toBeNull();
  });

  it('never files another client’s message in this client’s case', async () => {
    const { office, caseId, threadId } = await answered();
    const drini = (await run(office, 'clients.list')).find((client) => client.name === 'Drini Office');
    if (!drini) throw new Error('The demo workspace has no Drini Office.');
    const contact = (await run(office, 'clients.get', { id: drini.id })).contacts[0];
    google.deliver({ from: `${contact?.name} <${contact?.email}>`, subject: 'Re: Stands', body: 'I was copied in by mistake, but what is our order status?', threadId });
    const view = await run(office, 'inbox.refresh');
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({ client: { name: 'Drini Office' }, suggestedCases: [] });
    expect((await run(office, 'cases.get', { id: caseId })).messages).toHaveLength(3);
    expect((await office.execute('inbox.addToCase', { id: view.items[0]?.id, caseId })).ok).toBe(false);
  });

  it('suggests the case when the answer comes in a new conversation, and files it there on one click', async () => {
    const ctx = await inboxOffice();
    const { caseId, draft } = await draftInGmail(ctx);
    google.sendDraft(draft.id, { minutesAgo: 20 });
    await run(ctx.office, 'inbox.refresh');
    google.deliver({ from: MIRA, subject: 'Our stands', body: REPLY, minutesAgo: 1 });
    const view = await run(ctx.office, 'inbox.refresh');
    expect(view.items[0]?.suggestedCases).toMatchObject([{ id: caseId, sameConversation: false }]);
    await run(ctx.office, 'inbox.addToCase', { id: view.items[0]?.id, caseId });
    expect((await run(ctx.office, 'cases.get', { id: caseId })).unreadReply?.count).toBe(1);
    expect(await followUps(ctx.office, caseId)).toEqual([]);
    expect((await run(ctx.office, 'inbox.list')).items).toEqual([]);
  });
});

describe('permission and saved settings', () => {
  const signIn = async (readMail: boolean) => {
    let stored: string | null = null;
    const auth = new GoogleAuth(
      { clientId: 'c', clientSecret: null, endpoints: google.endpoints },
      { openBrowser: async (url) => void (await fetch(url)), loadRefreshToken: async () => stored, saveRefreshToken: async (token) => void (stored = token) },
    );
    return auth.connect({ readMail });
  };

  it('asks Google for reading only when the Inbox is on, and believes only what was granted', async () => {
    expect(await signIn(false)).toMatchObject({ canRead: false });
    expect(google.authorizeParams[0]?.get('scope')?.split(' ')).toEqual(GMAIL_SCOPES);
    expect(await signIn(true)).toMatchObject({ canRead: true });
    expect(google.authorizeParams[1]?.get('scope')?.split(' ')).toEqual([...GMAIL_SCOPES, GMAIL_READ_SCOPE]);
    google.readingAllowed = false;
    expect(await signIn(true)).toMatchObject({ canRead: false });
  });

  it('cannot be granted from the interface', async () => {
    const { office } = await inboxOffice({ reading: false });
    expect((await office.execute('settings.update', { patch: { mailbox: { canRead: true } } })).ok).toBe(false);
  });

  it('keeps every saved setting when an older office is opened', async () => {
    const dbPath = `${tempDir()}/office.db`;
    const first = createTestOffice({ dbPath });
    await run(first.office, 'settings.update', { patch: { holidays: ['2026-12-25'], mailbox: { provider: 'gmail', clientId: 'kept' } } });
    // As saved before the Inbox existed.
    const saved = JSON.parse(first.office.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'app'")?.value ?? '{}') as { mailbox: Record<string, unknown> };
    delete saved.mailbox.readInbox;
    delete saved.mailbox.canRead;
    first.office.db.run("UPDATE settings SET value = ? WHERE key = 'app'", [JSON.stringify(saved)]);
    await first.office.close();

    const again = new Office({ dbPath, documentsDir: null, mode: 'demo', initialProfile: ARTA });
    offices.push(again);
    expect(again.state().settings).toMatchObject({ holidays: ['2026-12-25'], mailbox: { provider: 'gmail', clientId: 'kept', readInbox: false, canRead: false } });
  });

  it('has no way to send', () => {
    const methods = Object.getOwnPropertyNames(GmailMailbox.prototype);
    expect(methods.filter((name) => /send|delete|modify|trash|label(?!Id)/i.test(name))).toEqual([]);
  });
});
