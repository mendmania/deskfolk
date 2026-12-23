import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GMAIL_SCOPES, GmailMailbox, GoogleAuth, RuntimeError } from '../src/index.ts';
import { buildRawMessage } from '../src/integrations/mime.ts';
import { PolicyEngine } from '../src/domain/policy.ts';
import { DREN, createTestOffice, fixture, openSalesCase, run, settle } from './helpers.ts';
import { FakeGoogle } from './fake-google.ts';

let google: FakeGoogle;
beforeEach(async () => {
  google = await new FakeGoogle().start();
});
afterEach(async () => {
  await google.stop();
});

function memoryVault() {
  let stored: string | null = null;
  return { load: async () => stored, save: async (token: string | null) => void (stored = token), peek: () => stored };
}

/** Plays the employee's browser: follows Google's redirect back to the app's loopback address. */
const browser = async (url: string) => {
  await fetch(url);
};

function auth(vault = memoryVault()) {
  return {
    vault,
    auth: new GoogleAuth({ clientId: 'test-client.apps.googleusercontent.com', clientSecret: null, endpoints: google.endpoints }, { openBrowser: browser, loadRefreshToken: vault.load, saveRefreshToken: vault.save }),
  };
}

describe('Google sign-in for a desktop app', () => {
  it('uses the system browser, a loopback redirect, PKCE and offline access, and asks only for draft permission', async () => {
    const { auth: googleAuth, vault } = auth();
    const { account } = await googleAuth.connect();
    expect(account).toBe('arta@northline.example');
    expect(vault.peek()).toMatch(/^refresh-/);

    const params = google.authorizeParams[0];
    expect(params?.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(params?.get('code_challenge_method')).toBe('S256');
    expect(params?.get('access_type')).toBe('offline');
    expect(params?.get('prompt')).toBe('consent');
    expect(params?.get('scope')?.split(' ')).toEqual(GMAIL_SCOPES);
    expect(params?.get('scope')).not.toMatch(/gmail\.send|mail\.google\.com|gmail\.modify|readonly/);
    // The token exchange proved possession of the PKCE verifier (the fake checks it).
    expect(google.tokenRequests[0]?.get('code_verifier')).toBeTruthy();
  });

  it('refreshes access, and forgets a grant Google has withdrawn', async () => {
    const { auth: googleAuth, vault } = auth();
    await googleAuth.connect();
    const refresh = vault.peek() ?? '';
    const fresh = new GoogleAuth({ clientId: 'c', clientSecret: null, endpoints: google.endpoints }, { openBrowser: browser, loadRefreshToken: vault.load, saveRefreshToken: vault.save });
    expect(await fresh.getAccessToken()).toMatch(/^access-/);

    google.revoked.add(refresh);
    const later = new GoogleAuth({ clientId: 'c', clientSecret: null, endpoints: google.endpoints }, { openBrowser: browser, loadRefreshToken: vault.load, saveRefreshToken: vault.save });
    await expect(later.getAccessToken()).rejects.toMatchObject({ code: 'unauthorized' });
    expect(vault.peek()).toBeNull();
  });

  it('rejects a reply whose state does not match, and revokes on disconnect', async () => {
    const vault = memoryVault();
    const forged = new GoogleAuth(
      { clientId: 'c', clientSecret: null, endpoints: google.endpoints },
      {
        openBrowser: async (url) => {
          const redirect = new URL(new URL(url).searchParams.get('redirect_uri') ?? '');
          redirect.searchParams.set('code', 'stolen');
          redirect.searchParams.set('state', 'not-the-state');
          await fetch(redirect);
        },
        loadRefreshToken: vault.load,
        saveRefreshToken: vault.save,
      },
    );
    await expect(forged.connect()).rejects.toBeInstanceOf(RuntimeError);
    expect(vault.peek()).toBeNull();

    const { auth: googleAuth, vault: kept } = auth();
    await googleAuth.connect();
    const refresh = kept.peek();
    await googleAuth.disconnect();
    expect(kept.peek()).toBeNull();
    expect(google.revoked.has(refresh ?? '')).toBe(true);
  });
});

describe('message format', () => {
  it('builds a UTF-8 plain-text message with an encoded Albanian subject', () => {
    const { raw } = buildRawMessage({ from: 'dren@northline.example', to: 'nora@drini.example', subject: 'Porosia PO-88: statusi i dorëzimit', body: 'Përshëndetje Nora,\n\nTë 12 kutitë janë paketuar.' });
    const decoded = FakeGoogle.decode(raw);
    expect(decoded.headers.to).toBe('nora@drini.example');
    expect(decoded.headers.subject).toBe('Porosia PO-88: statusi i dorëzimit');
    expect(decoded.headers['content-type']).toBe('text/plain; charset="UTF-8"');
    expect(decoded.body).toBe('Përshëndetje Nora,\n\nTë 12 kutitë janë paketuar.');
  });

  it('refuses anything that could add or change recipients', () => {
    for (const to of ['a@b.example, c@d.example', 'a@b.example\r\nBcc: x@y.example', 'Mira <mira@lisi.example>', 'not an address']) {
      expect(() => buildRawMessage({ from: 'arta@northline.example', to, subject: 's', body: 'b' }), to).toThrow();
    }
  });
});

async function gmailOffice(options: { connect?: boolean; profile?: typeof DREN } = {}) {
  const ctx = createTestOffice({ profile: options.profile, mailbox: { getAccessToken: async () => 'static-token', baseUrl: google.url } });
  await run(ctx.office, 'settings.update', { patch: { mailbox: { provider: 'gmail', clientId: 'test-client' } } });
  if (options.connect !== false) ctx.office.setMailboxAccount('arta@northline.example');
  return ctx;
}

async function approved(office: Awaited<ReturnType<typeof gmailOffice>>['office']) {
  const { caseId } = await openSalesCase(office);
  const detail = await run(office, 'cases.get', { id: caseId });
  await run(office, 'approvals.approve', { id: detail.approvals.find((a) => a.status === 'pending')?.id, acknowledged: [] });
  return caseId;
}

describe('placing an approved reply in Gmail as a draft', () => {
  it('creates exactly the approved text, to the client, from the connected account', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    const approvedText = detail.drafts.find((d) => d.isCurrent);

    const draft = await run(office, 'mailbox.placeDraft', { caseId });
    expect(draft).toMatchObject({ status: 'in-mailbox', recipient: 'mira@lisi.example', account: 'arta@northline.example', matchesApproval: true });
    const [stored] = [...google.drafts.values()];
    const message = FakeGoogle.decode(stored?.raw ?? '');
    expect(message.headers.to).toBe('mira@lisi.example');
    expect(message.headers.from).toBe('arta@northline.example');
    expect(message.headers.subject).toBe(approvedText?.subject);
    expect(message.body).toBe(approvedText?.body);

    const after = await run(office, 'cases.get', { id: caseId });
    expect(after.summary.status).toBe('approved_for_copy');
    expect(after.summary.nextAction).toMatch(/Open Gmail, check the draft and send it there/);
    expect(after.timeline.some((e) => e.kind === 'mailbox.draft')).toBe(true);
    expect(google.sendAttempts).toEqual([]);
  });

  it('refuses before approval, without a connected account, and without a client e-mail address', async () => {
    const { office } = await gmailOffice();
    const { caseId } = await openSalesCase(office);
    expect(await office.execute('mailbox.placeDraft', { caseId })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/exact approved version/) } });

    const notConnected = await gmailOffice({ connect: false });
    const other = await approved(notConnected.office);
    expect(await notConnected.office.execute('mailbox.placeDraft', { caseId: other })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/Connect your Google account/) } });

    const noEmail = await gmailOffice();
    const client = (await run(noEmail.office, 'clients.list')).find((c) => c.name === 'Lisi Studio');
    const contact = noEmail.office.clients.contacts(client?.id ?? '')[0];
    noEmail.office.db.run('UPDATE contacts SET email = NULL WHERE id = ?', [contact?.id ?? '']);
    const third = await approved(noEmail.office);
    expect(await noEmail.office.execute('mailbox.placeDraft', { caseId: third })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/exactly one recipient/) } });
    expect(google.drafts.size).toBe(0);
  });

  it('collapses a double click into one draft', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    await run(office, 'mailbox.placeDraft', { caseId });
    await run(office, 'mailbox.placeDraft', { caseId });
    expect(google.drafts.size).toBe(1);
    // Exactly one request reached Gmail: the second click neither creates nor replaces anything.
    expect(google.requests.filter((r) => r.method === 'POST' || r.method === 'PUT')).toHaveLength(1);
  });

  it('replaces the Gmail draft, not duplicates it, after an edit and a new approval', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    const first = await run(office, 'mailbox.placeDraft', { caseId });
    const [draftId] = [...google.drafts.keys()];

    const current = (await run(office, 'cases.get', { id: caseId })).drafts.find((d) => d.isCurrent);
    await run(office, 'cases.saveDraft', { id: caseId, subject: current?.subject, body: `${current?.body}\n\nP.S. Happy holidays.` });
    let detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.mailboxDraft).toMatchObject({ id: first.id, matchesApproval: false });
    expect(detail.canCopy).toBe(false);

    await run(office, 'approvals.approve', { id: detail.approvals.find((a) => a.status === 'pending')?.id, acknowledged: [] });
    const second = await run(office, 'mailbox.placeDraft', { caseId });
    expect(second.matchesApproval).toBe(true);
    expect([...google.drafts.keys()]).toEqual([draftId]);
    expect(FakeGoogle.decode(google.drafts.get(draftId ?? '')?.raw ?? '').body).toContain('P.S. Happy holidays.');
    expect(google.requests.filter((r) => r.method === 'PUT')).toHaveLength(1);
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.timeline.some((e) => /Replaced the Gmail draft/.test(e.summary))).toBe(true);
  });

  it('never retries a request whose outcome is unknown, and lets the employee say what they found', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    google.nextWrite = { drop: true };
    const result = await office.execute('mailbox.placeDraft', { caseId });
    expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/did not confirm/) } });
    expect((await run(office, 'cases.get', { id: caseId })).mailboxDraft?.status).toBe('uncertain');

    // Clicking again does not send a second request.
    const writes = google.requests.filter((r) => r.method === 'POST').length;
    expect((await office.execute('mailbox.placeDraft', { caseId })).ok).toBe(false);
    expect(google.requests.filter((r) => r.method === 'POST').length).toBe(writes);

    // The employee looked: the draft is there.
    expect((await run(office, 'mailbox.resolve', { caseId, outcome: 'found' }))?.status).toBe('in-mailbox');
  });

  it('can try again after Gmail clearly refused', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    google.nextWrite = { status: 403 };
    expect(await office.execute('mailbox.placeDraft', { caseId })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/administrator may need to allow/) } });
    expect((await run(office, 'cases.get', { id: caseId })).mailboxDraft).toBeNull();
    expect((await run(office, 'mailbox.placeDraft', { caseId })).status).toBe('in-mailbox');
  });

  it('notices the draft left Gmail and asks rather than guesses', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    await run(office, 'mailbox.placeDraft', { caseId });
    expect((await run(office, 'mailbox.check', { caseId }))?.status).toBe('in-mailbox');

    // The employee sent (or deleted) it in Gmail.
    google.removeDraft([...google.drafts.keys()][0] ?? '');
    const gone = await run(office, 'mailbox.check', { caseId });
    expect(gone?.status).toBe('gone');
    // It cannot be placed again until the employee says whether it was sent.
    expect((await office.execute('mailbox.placeDraft', { caseId })).ok).toBe(false);
    let detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('approved_for_copy');
    expect(detail.summary.nextAction).toMatch(/sent or deleted/);

    // Only the employee's word moves the case to waiting.
    await run(office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('waiting_for_customer');
    expect(detail.mailboxDraft?.status).toBe('sent');
    expect(google.sendAttempts).toEqual([]);
  });

  it('lets the employee say it was deleted and place it again', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    await run(office, 'mailbox.placeDraft', { caseId });
    google.removeDraft([...google.drafts.keys()][0] ?? '');
    await run(office, 'mailbox.check', { caseId });
    expect((await run(office, 'mailbox.resolve', { caseId, outcome: 'deleted' }))?.status).toBe('deleted');
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.nextAction).toMatch(/Place the approved reply in Gmail again/);
    // Placing again creates a fresh draft under the same approval.
    expect((await run(office, 'mailbox.placeDraft', { caseId })).status).toBe('in-mailbox');
    expect(google.drafts.size).toBe(1);
  });

  it('invalidates approvals when the sending account changes', async () => {
    const { office } = await gmailOffice();
    const caseId = await approved(office);
    office.setMailboxAccount('someone.else@northline.example');
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.approvals.find((a) => a.status === 'approved')).toBeUndefined();
    expect(detail.summary.status).toBe('awaiting_review');
  });

  it('places an Albanian reply for an Albanian-speaking employee', async () => {
    const { office } = await gmailOffice({ profile: DREN });
    const orders = await run(office, 'demo.importSample', { name: 'orders.csv' });
    const summary = await run(office, 'capture.start', { text: fixture('operations/request.txt'), workflow: 'order-status-reply', documentIds: [orders.id] });
    await settle(office);
    // Only the order says whose it is, so the employee confirms the client before anything goes out.
    const { clientQuestion } = await run(office, 'cases.get', { id: summary.id });
    expect(clientQuestion?.guess?.name).toBe('Drini Office');
    await run(office, 'cases.setClient', { id: summary.id, clientId: clientQuestion?.guess?.id });
    const detail = await run(office, 'cases.get', { id: summary.id });
    await run(office, 'approvals.approve', { id: detail.approvals.find((a) => a.status === 'pending')?.id, acknowledged: [] });
    await run(office, 'mailbox.placeDraft', { caseId: summary.id });
    const message = FakeGoogle.decode([...google.drafts.values()][0]?.raw ?? '');
    expect(message.headers.to).toBe('nora@drini.example');
    expect(message.body).toContain('Të 12 kutitë e porosisë PO-88 janë paketuar.');
  });
});

describe('Deskfolk cannot send', () => {
  it('has no send operation and no send endpoint anywhere in the mailbox code', () => {
    const source = readFileSync(join(import.meta.dirname, '../src/integrations/gmail.ts'), 'utf8') + readFileSync(join(import.meta.dirname, '../src/services/mailbox.ts'), 'utf8');
    expect(source).not.toMatch(/\/send\b|messages\/send|drafts\/send|gmail\.send/);
    const methods = Object.getOwnPropertyNames(GmailMailbox.prototype);
    expect(methods.filter((name) => /send/i.test(name))).toEqual([]);
  });

  it('keeps sending denied by policy for everyone, while drafts need the employee', () => {
    const policy = new PolicyEngine();
    expect(policy.decide('send-external-message', { actor: 'employee' }).effect).toBe('deny');
    expect(policy.decide('create-external-draft', { actor: 'employee' }).effect).toBe('allow');
    expect(policy.decide('create-external-draft', { actor: 'assistant' }).effect).toBe('require-approval');
    expect(policy.decide('create-external-draft', { actor: 'automation' }).effect).toBe('require-approval');
  });
});
