import type { CaseSummary, InboxItem, InboxView, WorkflowKind } from '../contracts/domain.ts';
import type { MailboxReader } from '../integrations/gmail.ts';
import { baseSubject, isSearchableAddress, sameWording, type MailContent, type MailHeaders } from '../integrations/mail-message.ts';
import { LocalizedError } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { localString, toLocal } from '../domain/time.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { DraftService } from './drafts.ts';
import type { ReceivedMail, StartRequest } from './intake.ts';
import type { Understanding } from '../runtime/types.ts';
import type { MailboxService } from './mailbox.ts';
import { toInboxMail, type MailRow, type MailStore } from './mail-store.ts';
import type { WorkflowService } from './workflows.ts';

/** Employees put this label on an e-mail in Gmail to bring it in from someone who is not a client yet. */
export const INBOX_LABEL = 'Deskfolk';

const EVERY_MS = 3 * 60_000;
/** After a longer break than this, clients may have answered in the meantime. */
const BEHIND_MS = 15 * 60_000;
const LOOK_BACK_DAYS = 14;
const MAX_LOOK_BACK_DAYS = 60;
const ADDRESSES_PER_SEARCH = 30;
/** One check stays well inside Google's per-minute allowance; the rest follows on the next one. */
const CONVERSATIONS_PER_CHECK = 40;
const AT_ONCE = 5;
const MAX_REQUEST = 18_000;
const NOT_RECEIVED = ['SENT', 'DRAFT', 'SPAM', 'TRASH'];

interface Services {
  clients: ClientService;
  cases: CaseService;
  drafts: DraftService;
  workflows: WorkflowService;
  mailbox: MailboxService;
  store: MailStore;
  /** Reads a client's e-mail with an assistant. */
  readMail: (text: string, clientName: string | null) => Promise<{ understanding: Understanding; workflow: WorkflowKind; title: string }>;
  startCase: (request: StartRequest, mail: ReceivedMail) => CaseSummary;
}

interface CheckState {
  lastOkAt: string | null;
  lastError: string | null;
  moreToCome: boolean;
  labelFound: boolean | null;
}

type Allowed = { labelId: string | null };

const NEVER_CHECKED: CheckState = { lastOkAt: null, lastError: null, moreToCome: false, labelFound: null };

/**
 * Client e-mails from the employee's Gmail, read-only.
 *
 * Google's permission covers the whole mailbox, so the limit is here: Gmail
 * is searched only for clients' addresses and for the employee's own label,
 * the sender is checked again from the headers, and only then is the text of
 * that one message fetched. No assistant reads an e-mail until the employee
 * starts work on it.
 */
export class InboxService {
  private running: Promise<void> | null = null;
  private nextCheckAt = 0;
  private readonly starting = new Map<string, Promise<CaseSummary>>();
  /**
   * Messages looked at and left alone, with what was allowed at the time.
   * Kept in memory only: nothing about other people's mail is stored.
   */
  private readonly leftAlone = new Map<string, string>();

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
    private readonly reader: () => MailboxReader | null,
  ) {}

  view(): InboxView {
    const { provider, account, readInbox, canRead } = this.ctx.settings().mailbox;
    const state = provider === 'none' || !readInbox ? 'off' : !account ? 'not-connected' : !canRead ? 'no-permission' : 'ready';
    const check = this.checkState();
    return {
      state,
      account,
      checkedAt: check.lastOkAt,
      checking: this.running !== null,
      error: check.lastError,
      moreToCome: check.moreToCome,
      labelFound: check.labelFound,
      hidden: state === 'ready' ? this.s.store.hiddenCount() : 0,
      items: state === 'ready' ? this.items() : [],
    };
  }

  /** Conversations nobody has answered or started on, newest first. */
  items(): InboxItem[] {
    if (!this.reader()) return [];
    const groups = new Map<string, MailRow[]>();
    for (const row of this.s.store.waiting()) {
      const key = this.groupKey(row);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()].map((rows) => this.toItem(rows)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  }

  /** Whether Gmail has not been looked at for a while: the computer was asleep, or Deskfolk was closed. */
  isBehind(): boolean {
    if (!this.reader() || this.ctx.settings().automationsPaused) return false;
    const { lastOkAt } = this.checkState();
    return lastOkAt === null || this.ctx.clock.now().getTime() - Date.parse(lastOkAt) > BEHIND_MS;
  }

  /** Called by the scheduler. Waits its turn, and does nothing while automations are paused. */
  async refreshDue(): Promise<void> {
    if (this.running) return this.running;
    if (!this.reader() || this.ctx.settings().automationsPaused || Date.now() < this.nextCheckAt) return;
    await this.check('automation');
  }

  /** The employee asked for a check now. A failure is shown to them. */
  async refresh(): Promise<InboxView> {
    if (!this.reader()) throw new RuleError('Switch on the Inbox and connect your Google account in Settings → Email first.');
    await this.check('employee');
    return this.view();
  }

  /** Whether Gmail now shows a sent message in this conversation for the case. Used when a draft has disappeared. */
  async lookForSent(caseId: string, threadId: string): Promise<boolean> {
    const reader = this.reader();
    if (!reader) return false;
    this.ctx.policy.enforce('read-client-email', { actor: 'employee' });
    const account = this.s.store.account();
    const headers = await reader.conversation(threadId);
    const wanted = headers.filter((mail) => mail.labelIds.includes('SENT') && this.isNew(mail.id) && this.sentTo(threadId, mail) === caseId);
    const contents = (await Promise.all(wanted.map((mail) => reader.message(mail.id)))).filter((mail) => mail !== null);
    if (this.changedMeanwhile(account)) return false;
    let found = false;
    this.ctx.db.tx(() => {
      for (const mail of contents) found = this.applySent(mail) || found;
    });
    return found;
  }

  // ------------------------------------------------------------------
  // What the employee does with an e-mail
  // ------------------------------------------------------------------

  /** Reads the conversation with an assistant and opens a case. A second click joins the first. */
  start(id: string, options: { workflow?: WorkflowKind; clientId?: string | null; newClientName?: string | null }): Promise<CaseSummary> {
    const row = this.require(id);
    if (row.status === 'in-case' && row.caseId) return Promise.resolve(this.s.cases.get(row.caseId));
    const key = this.groupKey(row);
    const already = this.starting.get(key);
    if (already) return already;
    const work = this.open(row, options).finally(() => this.starting.delete(key));
    this.starting.set(key, work);
    return work;
  }

  private async open(row: MailRow, options: { workflow?: WorkflowKind; clientId?: string | null; newClientName?: string | null }): Promise<CaseSummary> {
    this.ctx.policy.enforce('read-client-email', { actor: 'employee' });
    const rows = this.conversationOf(row);
    const known = this.clientOf(row);
    const newClientName = known || options.clientId ? null : options.newClientName?.trim() || null;
    if (!known && !options.clientId && !newClientName) throw new RuleError('Choose the client this e-mail is from, or add a new one.');
    const chosen = known?.id ?? (options.clientId ? this.s.clients.get(options.clientId).id : null);
    const { header, body } = this.asRequest(rows);
    const reading = await this.s.readMail(`${header}\n\n${body}`, chosen ? this.s.clients.get(chosen).name : newClientName);

    return this.ctx.db.tx(() => {
      // Reading takes seconds; the e-mails may have been handled in the meantime.
      const current = rows.map((mail) => this.s.store.get(mail.id));
      const taken = current.find((mail) => mail?.status === 'in-case');
      if (taken?.caseId) return this.s.cases.get(taken.caseId);
      if (current.some((mail) => mail?.status !== 'new')) throw new RuleError('This e-mail was answered or removed in the meantime.');

      const clientId = chosen ?? this.s.clients.create({ name: newClientName as string }).id;
      if (!known) this.addSender(clientId, row);
      const summary = this.s.startCase(
        { text: body, workflow: options.workflow ?? reading.workflow, title: reading.title, clientId },
        { understanding: reading.understanding, senderName: row.senderName, senderEmail: row.senderEmail, subject: row.subject ?? '', receivedAt: row.receivedAt },
      );
      const message = this.s.cases.latestInbound(summary.id);
      for (const mail of rows) this.s.store.link(mail.id, summary.id, message?.id ?? null);
      this.ctx.emit('inbox');
      return summary;
    });
  }

  /** The employee says which case an e-mail belongs to. */
  addToCase(id: string, caseId: string): CaseSummary {
    const row = this.requireWaiting(id);
    const summary = this.s.cases.get(caseId);
    const client = this.clientOf(row);
    if (summary.status === 'completed' || summary.status === 'cancelled') throw new RuleError('This case is closed. Reopen it first.');
    if (client && summary.clientId !== client.id) throw new RuleError('This case belongs to a different client.');
    this.ctx.db.tx(() => {
      if (!client && summary.clientId) this.addSender(summary.clientId, row);
      for (const mail of this.conversationOf(row)) {
        const message = this.s.workflows.receiveClientReply(caseId, { ...mail, subject: mail.subject ?? '', body: mail.body ?? '', actor: 'employee' });
        this.s.store.link(mail.id, caseId, message.id);
      }
    });
    this.ctx.emit('inbox');
    return this.s.cases.get(caseId);
  }

  hide(id: string): void {
    for (const mail of this.conversationOf(this.requireWaiting(id))) this.s.store.retire(mail.id, 'hidden');
    this.ctx.emit('inbox');
  }

  /** Hidden e-mails were not kept, so Gmail is asked for them again. */
  async showHidden(): Promise<InboxView> {
    this.s.store.forgetHidden();
    return this.refresh();
  }

  /** Reading was switched off, or another account was connected. */
  clear(): void {
    this.s.store.clear();
    this.leftAlone.clear();
    this.nextCheckAt = 0;
    this.saveState(NEVER_CHECKED);
    this.ctx.emit('inbox');
  }

  // ------------------------------------------------------------------
  // Checking Gmail
  // ------------------------------------------------------------------

  private check(actor: 'employee' | 'automation'): Promise<void> {
    this.running ??= this.runCheck(actor).finally(() => {
      this.running = null;
      if (!this.ctx.db.closed) this.ctx.emit('inbox');
    });
    return this.running;
  }

  private async runCheck(actor: 'employee' | 'automation'): Promise<void> {
    this.ctx.policy.enforce('read-client-email', { actor, automationsPaused: this.ctx.settings().automationsPaused });
    const reader = this.reader();
    if (!reader) return;
    const account = this.s.store.account();
    const before = this.checkState();
    this.nextCheckAt = Date.now() + EVERY_MS;
    try {
      const result = await this.read(reader, account, before);
      if (this.changedMeanwhile(account)) return;
      const { unread, ...state } = result;
      if (unread) this.nextCheckAt = 0;
      this.saveState({ lastOkAt: this.ctx.now(), lastError: null, ...state });
    } catch (error) {
      if (this.changedMeanwhile(account)) return;
      if (!(error instanceof LocalizedError)) throw error;
      this.saveState({ ...before, lastError: error.localized(this.ctx.tr) });
    }
  }

  private async read(reader: MailboxReader, account: string, before: CheckState): Promise<{ unread: boolean; moreToCome: boolean; labelFound: boolean }> {
    const days = this.lookBackDays(before.lastOkAt);
    const recent = `newer_than:${days}d`;
    const labelId = await reader.labelId(INBOX_LABEL);
    const addresses = this.clientAddresses(account);
    const found = new Map<string, string>();
    let complete = true;
    const searches = chunk(addresses, ADDRESSES_PER_SEARCH).map((group) => ({ query: `{${group.map((address) => `from:${address}`).join(' ')}} ${recent}` }));
    for (const filter of [...searches, ...(labelId ? [{ query: recent, labelId }] : [])]) {
      const answer = await reader.search(filter);
      complete &&= answer.complete;
      for (const mail of answer.found) found.set(mail.id, mail.threadId);
    }
    // Ids only: tells which conversations the employee has written in.
    const sent = await reader.search({ query: recent, labelId: 'SENT' });

    const allowed: Allowed = { labelId };
    const signature = `${addresses.join(' ')}|${labelId ?? ''}`;
    const fresh = (id: string) => !this.s.store.isKnown(id) && this.leftAlone.get(id) !== signature;
    const waitingIn = new Set(this.s.store.waiting().map((row) => row.threadId));
    const threads = new Set<string>();
    for (const mail of sent.found) {
      if (fresh(mail.id) && (waitingIn.has(mail.threadId) || this.s.store.casesFollowing(mail.threadId).length > 0)) threads.add(mail.threadId);
    }
    for (const [id, threadId] of found) if (fresh(id)) threads.add(threadId);

    const now = [...threads].slice(0, CONVERSATIONS_PER_CHECK);
    const arrived: MailRow['id'][] = [];
    const replies: { caseId: string; name: string }[] = [];
    for (const group of chunk(now, AT_ONCE)) {
      const conversations = await Promise.all(group.map((threadId) => this.fetchConversation(reader, threadId, found, allowed)));
      if (this.changedMeanwhile(account)) return { unread: false, moreToCome: false, labelFound: labelId !== null };
      for (const { headers, contents } of conversations) {
        const news = this.ctx.db.tx(() => this.apply(headers, contents, found, allowed));
        arrived.push(...news.arrived);
        replies.push(...news.replies);
        // Whatever was not stored was looked at and is none of Deskfolk's business.
        for (const mail of headers) if (!this.s.store.isKnown(mail.id)) this.leftAlone.set(mail.id, signature);
      }
    }
    const unread = threads.size > now.length;
    if (complete && !unread) this.dropRemoved(found, days);
    this.announce(arrived, replies, before.lastOkAt === null);
    return { unread, moreToCome: unread || !complete, labelFound: labelId !== null };
  }

  /** Headers of the whole conversation, and the text of only those messages that will be shown or recorded. */
  private async fetchConversation(reader: MailboxReader, threadId: string, found: Map<string, string>, allowed: Allowed): Promise<{ headers: MailHeaders[]; contents: MailContent[] }> {
    const headers = await reader.conversation(threadId);
    const followed = this.s.store.casesFollowing(threadId).length > 0;
    const wanted = headers.filter((mail) => {
      if (this.s.store.isKnown(mail.id)) return false;
      if (mail.labelIds.includes('SENT')) return this.sentTo(threadId, mail) !== null;
      return this.permitted(mail, found, allowed) && (followed || !answered(mail, headers));
    });
    const contents = await Promise.all(wanted.map((mail) => reader.message(mail.id)));
    // The answer is checked once more: it must be the message that was asked for, from the same sender.
    return { headers, contents: contents.filter((mail, i): mail is MailContent => mail !== null && mail.id === wanted[i]?.id && mail.from?.email === wanted[i]?.from?.email) };
  }

  /** The one place that decides whether an e-mail may be shown. */
  private permitted(mail: MailHeaders, found: Map<string, string>, allowed: Allowed): boolean {
    if (!found.has(mail.id) || !mail.from || mail.labelIds.some((label) => NOT_RECEIVED.includes(label))) return false;
    if (mail.from.email.toLowerCase() === this.s.store.account().toLowerCase()) return false;
    if (allowed.labelId !== null && mail.labelIds.includes(allowed.labelId)) return true;
    return this.s.clients.identify({ email: mail.from.email }).client !== null;
  }

  /** Records one conversation, oldest message first, so a case reads in the order things happened. */
  private apply(headers: MailHeaders[], contents: MailContent[], found: Map<string, string>, allowed: Allowed): { arrived: string[]; replies: { caseId: string; name: string }[] } {
    const arrived: string[] = [];
    const replies: { caseId: string; name: string }[] = [];
    for (const header of headers) {
      if (this.s.store.isKnown(header.id)) continue;
      const mail = contents.find((candidate) => candidate.id === header.id);
      if (header.labelIds.includes('SENT')) {
        if (mail) this.applySent(mail);
        continue;
      }
      if (!this.permitted(header, found, allowed) || !header.from) continue;
      const client = this.s.clients.identify({ email: header.from.email }).client;
      const following = client ? this.s.store.casesFollowing(header.threadId).find((candidate) => candidate.clientId === client.id) : undefined;
      const pasted = client && mail ? this.alreadyPasted(client.id, mail.body) : null;
      if (mail && pasted) {
        this.s.store.add(mail, 'in-case', pasted);
      } else if (mail && following) {
        const message = this.s.workflows.receiveClientReply(following.id, { subject: mail.subject, body: mail.body, senderName: header.from.name, senderEmail: header.from.email, receivedAt: header.receivedAt, actor: 'system' });
        this.s.store.add(mail, 'in-case', { caseId: following.id, caseMessageId: message.id });
        replies.push({ caseId: following.id, name: header.from.name ?? client?.name ?? header.from.email });
      } else if (answered(header, headers)) {
        this.s.store.add(header, 'answered');
      } else if (mail) {
        arrived.push(this.s.store.add(mail, 'new'));
      }
    }
    // Waiting e-mails the employee has answered in Gmail need nothing more from Deskfolk.
    for (const row of this.s.store.waiting()) {
      const header = headers.find((mail) => mail.id === row.gmailId);
      if (header && answered(header, headers)) this.s.store.retire(row.id, 'answered');
    }
    return { arrived, replies };
  }

  /** A message the employee sent to the client in a conversation that a case follows. */
  private applySent(mail: MailContent): boolean {
    const caseId = this.sentTo(mail.threadId, mail);
    if (!caseId || !this.isNew(mail.id)) return false;
    const last = this.s.store.lastRecordedAt(caseId, mail.threadId);
    if (last !== null && mail.receivedAt <= last) return false;

    const messages = this.s.cases.messages(caseId);
    const latest = messages.at(-1);
    if (latest?.direction === 'outbound' && !this.s.store.hasMail(latest.id)) {
      // Already recorded when the employee clicked "I sent it".
      this.s.store.add(mail, 'in-case', { caseId, caseMessageId: latest.id });
      this.s.mailbox.markSent(caseId);
      return true;
    }
    const current = this.s.drafts.current(caseId);
    const version = this.s.mailbox.placedIn(caseId, mail.threadId)?.version ?? (current && sameWording(current.body, mail.body) ? current : null);
    const answeredLater = this.s.store
      .mailsOf(caseId)
      .filter((other) => other.receivedAt > mail.receivedAt)
      .map((other) => other.caseMessageId);
    const message = this.s.workflows.recordSentInMailbox(caseId, { version, subject: mail.subject, body: mail.body, sentAt: mail.receivedAt, key: mail.id, answeredLater });
    this.s.store.add(mail, 'in-case', { caseId, caseMessageId: message.id });
    this.s.mailbox.markSent(caseId);
    return true;
  }

  /** The case a sent message belongs to. Forwarding a conversation to a colleague is not answering the client. */
  private sentTo(threadId: string, mail: MailHeaders): string | null {
    const recipients = new Set(mail.recipients.map((address) => address.toLowerCase()));
    const match = this.s.store.casesFollowing(threadId).find(({ id, clientId }) => {
      const contacts = clientId ? this.s.clients.contacts(clientId).map((contact) => contact.email) : [];
      return [...contacts, this.s.mailbox.placedIn(id, threadId)?.recipient].some((address) => address && recipients.has(address.toLowerCase()));
    });
    return match?.id ?? null;
  }

  /** The employee pasted this e-mail by hand before the Inbox saw it. */
  private alreadyPasted(clientId: string, body: string): { caseId: string; caseMessageId: string } | null {
    const flat = body.replace(/\s+/g, ' ').trim();
    if (flat.length < 20) return null;
    const recent = this.ctx.db.all<{ id: string; caseId: string; body: string }>(
      `SELECT m.id, m.caseId, m.body FROM messages m JOIN cases c ON c.id = m.caseId
        WHERE c.clientId = ? AND m.direction = 'inbound' AND NOT EXISTS (SELECT 1 FROM mail_messages e WHERE e.caseMessageId = m.id)
        ORDER BY m.at DESC LIMIT 50`,
      [clientId],
    );
    const match = recent.find((message) => message.body.replace(/\s+/g, ' ').includes(flat));
    return match ? { caseId: match.caseId, caseMessageId: match.id } : null;
  }

  /** E-mails deleted, unlabelled or no longer from a client leave the Inbox too. Older ones than were searched for stay. */
  private dropRemoved(found: Map<string, string>, days: number): void {
    const searchedSince = new Date(Date.now() - (days - 1) * 86_400_000).toISOString();
    for (const row of this.s.store.waiting()) if (row.receivedAt > searchedSince && !found.has(row.gmailId)) this.s.store.remove(row.id);
  }

  private announce(arrived: string[], replies: { caseId: string; name: string }[], first: boolean): void {
    const tr = this.ctx.tr;
    for (const { caseId, name } of replies) this.ctx.notify({ title: tr('{name} replied', { name }), body: this.s.cases.get(caseId).title, caseId });
    const rows = arrived.map((id) => this.s.store.get(id)).filter((row) => row?.status === 'new');
    if (rows.length === 0) return;
    if (first || rows.length > 2) {
      this.ctx.notify({ title: tr('Inbox'), body: rows.length === 1 ? tr('1 client e-mail is waiting.') : tr('{n} client e-mails are waiting.', { n: rows.length }), caseId: null, screen: 'inbox' });
      return;
    }
    for (const row of rows) this.ctx.notify({ title: tr('New e-mail from {name}', { name: row?.senderName ?? row?.senderEmail ?? '' }), body: tr('Open the Inbox to read it.'), caseId: null, screen: 'inbox' });
  }

  // ------------------------------------------------------------------

  private clientAddresses(account: string): string[] {
    const rows = this.ctx.db.all<{ email: string }>("SELECT DISTINCT LOWER(TRIM(email)) AS email FROM contacts WHERE email IS NOT NULL AND TRIM(email) != '' ORDER BY 1");
    return rows.map((row) => row.email).filter((email) => isSearchableAddress(email) && email !== account.toLowerCase());
  }

  /** After a holiday, the search reaches back to the last successful check. */
  private lookBackDays(lastOkAt: string | null): number {
    const since = lastOkAt ? Math.ceil((this.ctx.clock.now().getTime() - Date.parse(lastOkAt)) / 86_400_000) + 2 : 0;
    return Math.min(MAX_LOOK_BACK_DAYS, Math.max(LOOK_BACK_DAYS, since));
  }

  private isNew(gmailId: string): boolean {
    return !this.s.store.isKnown(gmailId);
  }

  private changedMeanwhile(account: string): boolean {
    return this.ctx.db.closed || this.reader() === null || this.s.store.account() !== account;
  }

  private clientOf(row: MailRow): { id: string; name: string } | null {
    const client = row.senderEmail ? this.s.clients.identify({ email: row.senderEmail }).client : null;
    return client ? { id: client.id, name: client.name } : null;
  }

  /** Two clients writing in one conversation are never shown, or answered, as one. */
  private groupKey(row: MailRow): string {
    return `${row.threadId}|${this.clientOf(row)?.id ?? row.senderEmail?.toLowerCase() ?? ''}`;
  }

  private conversationOf(row: MailRow): MailRow[] {
    const key = this.groupKey(row);
    return this.s.store.waiting().filter((candidate) => this.groupKey(candidate) === key);
  }

  private require(id: string): MailRow {
    const row = this.s.store.get(id);
    if (!row) throw new NotFoundError('This e-mail is no longer in the Inbox.');
    return row;
  }

  private requireWaiting(id: string): MailRow {
    const row = this.require(id);
    if (row.status !== 'new') throw new RuleError('This e-mail was answered or removed in the meantime.');
    return row;
  }

  private addSender(clientId: string, row: MailRow): void {
    if (!row.senderEmail) return;
    this.s.clients.addContact(clientId, { name: row.senderName ?? row.senderEmail.split('@')[0] ?? row.senderEmail, email: row.senderEmail, isPrimary: this.s.clients.contacts(clientId).length === 0 });
  }

  /** The unanswered messages as one request, in the form a pasted e-mail has. */
  private asRequest(rows: MailRow[]): { header: string; body: string } {
    const newest = rows.at(-1) as MailRow;
    const sender = newest.senderName ? `${newest.senderName} <${newest.senderEmail}>` : newest.senderEmail;
    const zone = this.ctx.calendar().timeZone;
    const parts = rows.map((row, i) => (i === 0 ? (row.body ?? '') : `[${localString(toLocal(new Date(row.receivedAt), zone)).replace('T', ' ')}]\n${row.body ?? ''}`));
    return { header: `From: ${sender}\nSubject: ${newest.subject ?? ''}`, body: parts.join('\n\n').trim().slice(0, MAX_REQUEST) || this.ctx.tr('(This e-mail has no text.)') };
  }

  private toItem(rows: MailRow[]): InboxItem {
    const newest = rows.at(-1) as MailRow;
    const client = this.clientOf(newest);
    const inConversation = this.s.store.casesFollowing(newest.threadId).filter((candidate) => !client || candidate.clientId === client.id);
    const awaiting = client ? this.s.cases.list({ clientId: client.id, status: ['waiting_for_customer', 'follow_up_due'], limit: 5 }) : [];
    const suggested = [...inConversation.map(({ id, title }) => ({ id, title, sameConversation: true })), ...awaiting.map(({ id, title }) => ({ id, title, sameConversation: false }))];
    return {
      id: newest.id,
      subject: baseSubject(newest.subject ?? '') || this.ctx.tr('(no subject)'),
      client,
      senderName: newest.senderName,
      senderEmail: newest.senderEmail ?? '',
      receivedAt: newest.receivedAt,
      mails: rows.map(toInboxMail),
      suggestedCases: suggested.filter((candidate, i) => suggested.findIndex((other) => other.id === candidate.id) === i),
    };
  }

  private checkState(): CheckState {
    return { ...NEVER_CHECKED, ...parseJson<Partial<CheckState>>(this.ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'inbox'")?.value, {}) };
  }

  private saveState(state: CheckState): void {
    this.ctx.db.run("INSERT INTO settings (key, value, updatedAt) VALUES ('inbox', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt", [JSON.stringify(state), this.ctx.now()]);
  }
}

/** Whether the employee has already written back to this sender later in the conversation. */
function answered(mail: MailHeaders, conversation: MailHeaders[]): boolean {
  const sender = mail.from?.email.toLowerCase();
  return conversation.some((other) => other.labelIds.includes('SENT') && other.receivedAt > mail.receivedAt && other.recipients.some((address) => address.toLowerCase() === sender));
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
