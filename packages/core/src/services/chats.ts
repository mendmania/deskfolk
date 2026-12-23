import type { AvailableChat, CaseSummary, ChatItem, ChatKind, ChatLine, ChatView, ChosenChat, Client, WorkflowKind } from '../contracts/domain.ts';
import { clientNamedIn } from '../domain/matching.ts';
import { ChatGoneError, precise, type ChatMessage, type ChatReader } from '../integrations/google-chat.ts';
import { LocalizedError, phrase } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import type { Understanding } from '../runtime/types.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import type { ColleagueNotes } from './colleague-notes.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { ReceivedMail, StartRequest } from './intake.ts';
import type { WorkflowService } from './workflows.ts';

const EVERY_MS = 3 * 60_000;
const MAX_CHOSEN = 20;
/** A newly chosen chat starts with its last few days, not with years of history. */
const FIRST_LOOK_BACK_MS = 3 * 86_400_000;
/** Direct chats have no name of their own; asking who is in them takes one request each. */
const MAX_LOOKED_UP = 60;
const AT_ONCE = 5;
const MAX_REQUEST = 18_000;
/** The employee's own last messages stay visible, so an answer can be read with its question. */
const OWN_KEPT = 5;
const MAX_CASES = 30;
export const REPLY_WORKFLOWS: readonly WorkflowKind[] = ['quote-reply', 'order-status-reply', 'general-reply'];

interface Services {
  clients: ClientService;
  cases: CaseService;
  workflows: WorkflowService;
  notes: ColleagueNotes;
  /** Reads a client's message with an assistant. */
  readMessage: (text: string, clientName: string | null) => Promise<{ understanding: Understanding; workflow: WorkflowKind; title: string }>;
  startCase: (request: StartRequest, message: ReceivedMail) => CaseSummary;
}

interface SpaceRow {
  id: string;
  name: string | null;
  kind: ChatKind;
  external: number;
  who: 'client' | 'colleagues';
  /** The employee said that these really are colleagues. */
  sure: number;
  clientId: string | null;
  clientName: string | null;
  url: string | null;
  handledUntil: string;
  more: number;
  lastError: string | null;
}

interface MessageRow {
  id: string;
  spaceId: string;
  googleId: string;
  threadId: string | null;
  senderName: string | null;
  senderEmail: string | null;
  own: number;
  text: string;
  truncated: number;
  attachments: string;
  sentAt: string;
  handled: number;
}

interface CheckState {
  lastOkAt: string | null;
  lastError: string | null;
}

type SpaceAnswer = { found: ChatMessage[]; complete: boolean } | { gone: string };

/**
 * Messages from the Google Chat conversations the employee chose, read-only.
 *
 * Google's permission covers every chat the employee is in, so the limit is
 * here: choosing shows names only, and messages are fetched for chosen chats
 * and no others. No assistant reads a message until the employee starts work
 * on it, or confirms what a colleague said.
 */
export class ChatService {
  private running: Promise<void> | null = null;
  private nextCheckAt = 0;
  private readonly starting = new Map<string, Promise<CaseSummary>>();
  /** The chats Google listed last. Only these can be chosen, with the name Google gave. */
  private readonly listed = new Map<string, AvailableChat & { url: string | null }>();

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
    private readonly reader: () => ChatReader | null,
  ) {}

  view(): ChatView {
    const { provider, account, readChat, canReadChat } = this.ctx.settings().mailbox;
    const state = provider === 'none' || !readChat ? 'off' : !account ? 'not-connected' : !canReadChat ? 'no-permission' : 'ready';
    const check = this.checkState();
    const spaces = state === 'ready' ? this.spaces() : [];
    return {
      state,
      checkedAt: check.lastOkAt,
      checking: this.running !== null,
      error: check.lastError,
      chosen: spaces.map((space) => this.toChosen(space)),
      items: state === 'ready' ? this.items() : [],
    };
  }

  /** Chats with something nobody has dealt with. Those the employee already answered in Google Chat come last. */
  items(): ChatItem[] {
    if (!this.reader()) return [];
    return this.spaces()
      .map((space) => this.toItem(space))
      .filter((item) => item !== null)
      .sort((a, b) => Number(a.answered) - Number(b.answered) || b.newestAt.localeCompare(a.newestAt));
  }

  /** Called by the scheduler. Waits its turn, and does nothing while automations are paused. */
  async refreshDue(): Promise<void> {
    if (this.running) return this.running;
    if (!this.reader() || this.ctx.settings().automationsPaused || Date.now() < this.nextCheckAt) return;
    await this.check('automation');
  }

  async refresh(): Promise<ChatView> {
    this.requireReader();
    await this.check('employee');
    return this.view();
  }

  // ------------------------------------------------------------------
  // Choosing chats
  // ------------------------------------------------------------------

  /** Names only: no message is read to build this list. */
  async available(): Promise<{ chats: AvailableChat[]; complete: boolean }> {
    const reader = this.requireReader();
    this.ctx.policy.enforce('read-chosen-chats', { actor: 'employee' });
    const account = this.account();
    const { found, complete } = await reader.spaces();
    const recent = found.sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
    const names = new Map<string, string>();
    for (const group of chunk(recent.filter((space) => space.name === null).slice(0, MAX_LOOKED_UP), AT_ONCE)) {
      const people = await Promise.all(group.map((space) => reader.people(space.id).catch(ignoreGone)));
      group.forEach((space, i) => names.set(space.id, this.nameFrom(people[i] ?? [])));
    }
    if (this.changedMeanwhile(account)) return { chats: [], complete: false };
    this.listed.clear();
    const chats = recent.map((space) => ({ ...space, name: space.name ?? (names.get(space.id) || null) }));
    for (const chat of chats) {
      this.listed.set(chat.id, chat);
      this.ctx.db.run('UPDATE chat_spaces SET name = COALESCE(?, name), external = ?, url = ? WHERE id = ?', [chat.name, chat.external, chat.url, chat.id]);
    }
    this.ctx.emit('inbox');
    return { chats: chats.map(({ url: _url, ...chat }) => chat), complete };
  }

  /** With a client, the chat is one with that client; without, it is one with colleagues. */
  choose(id: string, clientId: string | null): ChatView {
    this.requireReader();
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    const client = clientId ? this.s.clients.get(clientId) : null;
    const who = client ? 'client' : 'colleagues';
    if (this.space(id)) {
      this.ctx.db.run('UPDATE chat_spaces SET who = ?, clientId = ?, sure = 0 WHERE id = ?', [who, clientId, id]);
      this.ctx.emit('inbox');
      return this.view();
    }
    const chat = this.listed.get(id);
    if (!chat) throw new RuleError('Load the list of chats again, then choose.');
    if (this.spaces().length >= MAX_CHOSEN) throw new RuleError('You can choose up to {n} chats. Remove one first.', { n: MAX_CHOSEN });
    this.ctx.db.run('INSERT INTO chat_spaces (id, name, kind, external, who, clientId, url, handledUntil, chosenAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      chat.id,
      chat.name,
      chat.kind,
      chat.external,
      who,
      clientId,
      chat.url,
      // Google's times are real ones, also in the demo office with its own clock.
      precise(new Date(Date.now() - FIRST_LOOK_BACK_MS).toISOString()),
      this.ctx.now(),
    ]);
    this.log('chat.chosen', this.ctx.tr('You let Deskfolk show the chat “{name}”', { name: this.nameOf(chat) }), clientId);
    this.nextCheckAt = 0;
    return this.view();
  }

  /** The employee was asked whether this is a client's chat, and says it is not. */
  keepColleagues(id: string): ChatView {
    const space = this.require(id);
    if (space.who !== 'colleagues') throw new RuleError('This chat was assigned to someone else in the meantime.');
    this.ctx.db.run('UPDATE chat_spaces SET sure = 1 WHERE id = ?', [id]);
    this.log('chat.confirmed', this.ctx.tr('You said that the chat “{name}” is with colleagues', { name: this.nameOf(space) }), null);
    return this.view();
  }

  /** The chat is no longer read, and its waiting messages are deleted here. Cases keep what was added to them. */
  remove(id: string): ChatView {
    const space = this.require(id);
    this.ctx.db.run('DELETE FROM chat_spaces WHERE id = ?', [id]);
    this.log('chat.removed', this.ctx.tr('Deskfolk no longer reads the chat “{name}”', { name: this.nameOf(space) }), space.clientId);
    return this.view();
  }

  /** Reading was switched off, or another account was connected. */
  clear(): void {
    this.ctx.db.run('DELETE FROM chat_spaces');
    this.listed.clear();
    this.nextCheckAt = 0;
    this.saveState({ lastOkAt: null, lastError: null });
    this.ctx.emit('inbox');
  }

  /** The page of a chat in Google Chat, as Google gave it. */
  addressOf(id: string): string | null {
    return (
      this.space(id)?.url ??
      this.ctx.db.get<{ url: string | null }>("SELECT json_extract(context, '$.chat.url') AS url FROM cases WHERE json_extract(context, '$.chat.id') = ? ORDER BY updatedAt DESC", [id])?.url ??
      null
    );
  }

  // ------------------------------------------------------------------
  // What the employee does with messages
  // ------------------------------------------------------------------

  /** Reads the chosen messages of a client with an assistant and opens a case. A second click joins the first. */
  start(id: string, messageIds: string[], options: { workflow?: WorkflowKind } = {}): Promise<CaseSummary> {
    const already = this.starting.get(id);
    if (already) return already;
    const work = this.open(id, messageIds, options).finally(() => this.starting.delete(id));
    this.starting.set(id, work);
    return work;
  }

  private async open(id: string, messageIds: string[], options: { workflow?: WorkflowKind }): Promise<CaseSummary> {
    this.ctx.policy.enforce('read-chosen-chats', { actor: 'employee' });
    const space = this.require(id);
    if (!space.clientId) throw new RuleError('Only a chat with a client can start a case. Add a colleague\u2019s message to an existing one.');
    const client = this.s.clients.get(space.clientId);
    const rows = this.pick(space, messageIds);
    const writer = this.writerOf(rows, client.id);
    const body = this.asText(rows);
    const reading = await this.s.readMessage(`From: ${writer.email ? `${writer.name ?? ''} <${writer.email}>`.trim() : (writer.name ?? client.name)}\n\n${body}`, client.name);

    return this.ctx.db.tx(() => {
      // Reading takes seconds; the messages may have been changed or handled in the meantime.
      const current = this.require(id);
      if (current.clientId !== client.id) throw new RuleError('This chat was assigned to someone else in the meantime.');
      const now = this.pick(current, messageIds);
      if (now.some((row, i) => row.text !== rows[i]?.text)) throw new RuleError(CHANGED);
      this.addWriter(client.id, writer);
      const summary = this.s.startCase(
        { text: body, workflow: options.workflow ?? reading.workflow, title: reading.title, clientId: client.id },
        { understanding: reading.understanding, senderName: writer.name, senderEmail: writer.email, subject: null, receivedAt: receivedAt(rows) },
      );
      this.s.cases.patchContext(summary.id, { chat: chatOf(space) });
      this.finish(id, rows);
      return summary;
    });
  }

  /** The client's words become a message of the case; a colleague's become a note the employee still has to confirm. */
  addToCase(id: string, messageIds: string[], caseId: string): CaseSummary {
    const space = this.require(id);
    const summary = this.s.cases.get(caseId);
    if (summary.status === 'completed' || summary.status === 'cancelled') throw new RuleError('This case is closed. Reopen it first.');
    if (space.clientId && summary.clientId !== space.clientId) throw new RuleError('This case belongs to a different client.');
    if (!REPLY_WORKFLOWS.includes(summary.workflow)) throw new RuleError('This case does not prepare a reply, so a message cannot be added to it.');
    const rows = this.pick(space, messageIds);
    this.ctx.db.tx(() => {
      if (space.clientId) {
        const writer = this.writerOf(rows, space.clientId);
        this.addWriter(space.clientId, writer);
        this.s.workflows.receiveClientReply(caseId, { via: 'chat', subject: null, body: this.asText(rows), senderName: writer.name, senderEmail: writer.email, receivedAt: receivedAt(rows), actor: 'employee' });
        this.s.cases.patchContext(caseId, { chat: chatOf(space) });
      } else {
        const authors = [...new Set(rows.map((row) => row.senderName ?? this.ctx.tr('A colleague')))];
        this.s.notes.add(caseId, { author: authors.join(', '), chatName: space.name, saidAt: receivedAt(rows), question: this.questionBefore(rows), text: this.asText(rows) });
      }
      this.finish(id, rows);
    });
    return this.s.cases.get(caseId);
  }

  /** Nothing to do for these messages. They stay in Google Chat. */
  done(id: string, messageIds: string[]): void {
    const space = this.require(id);
    const open = new Set(this.messages(id).filter((row) => waits(space, row, this.account())).map((row) => row.id));
    const rows = this.messages(id).filter((row) => messageIds.includes(row.id) && open.has(row.id));
    this.ctx.db.tx(() => this.finish(id, rows));
  }

  // ------------------------------------------------------------------
  // Reading Google Chat
  // ------------------------------------------------------------------

  private check(actor: 'employee' | 'automation'): Promise<void> {
    this.running ??= this.runCheck(actor).finally(() => {
      this.running = null;
      if (!this.ctx.db.closed) this.ctx.emit('inbox');
    });
    return this.running;
  }

  private async runCheck(actor: 'employee' | 'automation'): Promise<void> {
    this.ctx.policy.enforce('read-chosen-chats', { actor, automationsPaused: this.ctx.settings().automationsPaused });
    const reader = this.reader();
    if (!reader) return;
    const account = this.account();
    this.nextCheckAt = Date.now() + EVERY_MS;
    try {
      for (const group of chunk(this.spaces(), AT_ONCE)) {
        const answers = await Promise.all(group.map((space) => this.read(reader, space)));
        if (this.changedMeanwhile(account)) return;
        this.ctx.db.tx(() => group.forEach((space, i) => this.apply(space.id, answers[i] as SpaceAnswer)));
      }
      this.saveState({ lastOkAt: this.ctx.now(), lastError: null });
    } catch (error) {
      if (this.changedMeanwhile(account)) return;
      if (!(error instanceof LocalizedError)) throw error;
      this.saveState({ ...this.checkState(), lastError: error.localized(this.ctx.tr) });
    }
  }

  /** One chat the employee has left must not keep the others from being read. */
  private async read(reader: ChatReader, space: SpaceRow): Promise<SpaceAnswer> {
    try {
      return await reader.messages(space.id, space.handledUntil);
    } catch (error) {
      if (error instanceof ChatGoneError) return { gone: error.localized(this.ctx.tr) };
      throw error;
    }
  }

  /** Google's answer replaces what was stored, so messages edited or deleted there change here too. */
  private apply(id: string, answer: SpaceAnswer): void {
    // Removed, or worked on, while Google was answering.
    const space = this.space(id);
    if (!space) return;
    if ('gone' in answer) {
      this.ctx.db.run('UPDATE chat_spaces SET lastError = ? WHERE id = ?', [answer.gone, id]);
      return;
    }
    const me = `users/${this.ctx.settings().mailbox.userId}`;
    const found = answer.found.filter((message) => message.fromPerson && message.sentAt > space.handledUntil);
    const readUntil = answer.complete ? null : (answer.found.at(-1)?.sentAt ?? space.handledUntil);
    const kept = new Set(found.map((message) => message.id));
    for (const row of this.messages(id)) {
      if (!kept.has(row.googleId) && (readUntil === null || row.sentAt <= readUntil)) this.ctx.db.run('DELETE FROM chat_messages WHERE id = ?', [row.id]);
    }
    for (const message of found) {
      this.ctx.db.run(
        `INSERT INTO chat_messages (id, spaceId, googleId, threadId, senderName, senderEmail, own, text, truncated, attachments, sentAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(googleId) DO UPDATE SET text = excluded.text, truncated = excluded.truncated, attachments = excluded.attachments, senderName = excluded.senderName, senderEmail = excluded.senderEmail`,
        [newId('cht'), id, message.id, message.threadId, message.sender?.name ?? null, message.sender?.email ?? null, message.sender?.id === me, message.text, message.truncated, JSON.stringify(message.attachments), message.sentAt],
      );
    }
    this.ctx.db.run('UPDATE chat_spaces SET more = ?, lastError = NULL WHERE id = ?', [!answer.complete, id]);
    this.moveOn(id);
  }

  /** Marks messages as dealt with. */
  private finish(id: string, rows: MessageRow[]): void {
    for (const row of rows) this.ctx.db.run('UPDATE chat_messages SET handled = 1 WHERE id = ?', [row.id]);
    this.moveOn(id);
    // The next messages of a long chat can follow at once.
    if (this.space(id)?.more) this.nextCheckAt = 0;
    this.ctx.emit('inbox');
  }

  /** Forgets everything before the first message that still waits, except the employee's last words before it. */
  private moveOn(id: string): void {
    const space = this.require(id);
    const rows = this.messages(id);
    const firstWaiting = rows.findIndex((row) => waits(space, row, this.account()));
    const before = firstWaiting === -1 ? rows : rows.slice(0, firstWaiting);
    const lastOther = before.findLastIndex((row) => row.own === 0);
    const until = before[Math.max(lastOther, before.length - 1 - OWN_KEPT)];
    if (!until) return;
    this.ctx.db.run('UPDATE chat_spaces SET handledUntil = ? WHERE id = ?', [until.sentAt, id]);
    this.ctx.db.run('DELETE FROM chat_messages WHERE spaceId = ? AND sentAt <= ?', [id, until.sentAt]);
  }

  // ------------------------------------------------------------------

  private toItem(space: SpaceRow): ChatItem | null {
    const account = this.account();
    const rows = this.messages(space.id);
    const waiting = rows.filter((row) => waits(space, row, account));
    const newest = waiting.at(-1);
    if (!newest) return null;
    const lines: ChatLine[] = rows
      .filter((row) => row.handled === 0)
      .map((row) => ({
        id: row.id,
        senderName: row.senderName,
        own: row.own === 1,
        waiting: waiting.includes(row),
        text: row.text,
        truncated: row.truncated === 1,
        attachments: parseJson<string[]>(row.attachments, []),
        sentAt: row.sentAt,
      }));
    return {
      chat: this.toChosen(space),
      canOpen: space.url !== null,
      lines,
      newestAt: newest.sentAt,
      answered: rows.some((row) => row.sentAt > newest.sentAt && row.handled === 0 && (space.kind !== 'space' || row.threadId === newest.threadId)),
      more: space.more === 1,
      cases: this.casesFor(space, waiting.map((row) => row.text).join('\n')),
    };
  }

  private toChosen(space: SpaceRow): ChosenChat {
    return {
      id: space.id,
      name: space.name,
      kind: space.kind,
      external: space.external === 1,
      who: space.who,
      client: space.clientId ? { id: space.clientId, name: space.clientName ?? '' } : null,
      looksLike: this.clientInDisguise(space),
      error: space.lastError,
    };
  }

  /**
   * A client's chat set to colleagues by mistake offers no way to answer the
   * client, and their words could pass for a colleague's. A client's address
   * is a sure sign. A client's name is one only where people from outside can
   * be: teams often name an internal chat after a client.
   */
  private clientInDisguise(space: SpaceRow): { id: string; name: string } | null {
    if (space.who !== 'colleagues' || space.sure === 1) return null;
    const emails = [...new Set(this.messages(space.id).flatMap((row) => (row.own === 0 && row.senderEmail ? [row.senderEmail] : [])))];
    const known = emails.map((email) => this.s.clients.identify({ email }).client).find((client) => client !== null);
    const outsiders = space.external === 1 || emails.some((email) => !sameCompany(email, this.account()));
    const client = known ?? (outsiders && space.name ? this.clientCalled(space.name, space.kind) : null);
    return client ? { id: client.id, name: client.name } : null;
  }

  /** The client a chat is named after, or whose contact it is with: chats without a name show the people in them. */
  private clientCalled(name: string, kind: ChatKind): Client | null {
    return clientNamedIn(this.s.clients.list(), name) ?? (kind === 'space' ? null : this.s.clients.withContactNamed(name.split(', ')));
  }

  /** For a client their own open cases; for colleagues every open case, those the messages name first. */
  private casesFor(space: SpaceRow, text: string): ChatItem['cases'] {
    const open = this.s.cases.list({ openOnly: true, ...(space.clientId ? { clientId: space.clientId } : {}), limit: 100 }).filter((summary) => REPLY_WORKFLOWS.includes(summary.workflow));
    const lowered = text.toLowerCase();
    const named = (word: string | null) => word !== null && word.trim().length >= 3 && lowered.includes(word.trim().toLowerCase());
    const likely = (summary: CaseSummary) => {
      const context = this.s.cases.context(summary.id);
      if (space.clientId) return context.chat?.id === space.id || summary.status === 'waiting_for_customer' || summary.status === 'follow_up_due';
      return named(summary.clientName) || (context.requestedIdentifiers ?? []).some(named);
    };
    return open
      .map((summary) => ({ id: summary.id, title: summary.title, likely: likely(summary) }))
      .sort((a, b) => Number(b.likely) - Number(a.likely))
      .slice(0, MAX_CASES);
  }

  /** The chosen messages, all of which must still be waiting. */
  private pick(space: SpaceRow, messageIds: string[]): MessageRow[] {
    const waiting = this.messages(space.id).filter((row) => waits(space, row, this.account()));
    const rows = waiting.filter((row) => messageIds.includes(row.id));
    if (rows.length === 0 || rows.length !== new Set(messageIds).size) throw new RuleError(CHANGED);
    return rows;
  }

  /** Who wrote last, unless that person is known as a contact of another client. */
  private writerOf(rows: MessageRow[], clientId: string): { name: string | null; email: string | null } {
    const newest = rows.at(-1);
    const email = newest?.senderEmail ?? null;
    const known = email ? this.s.clients.identify({ email }).client : null;
    if (known && known.id !== clientId) throw new RuleError('{name} is saved as a contact of another client ({client}). Check who this chat is with.', { name: newest?.senderName ?? email ?? '', client: known.name });
    return { name: newest?.senderName ?? null, email };
  }

  private addWriter(clientId: string, writer: { name: string | null; email: string | null }): void {
    if (!writer.email || this.s.clients.identify({ email: writer.email }).client) return;
    this.s.clients.addContact(clientId, { name: writer.name ?? writer.email.split('@')[0] ?? writer.email, email: writer.email, isPrimary: this.s.clients.contacts(clientId).length === 0 });
  }

  /** What the employee had asked just before, when their words come directly before the answer. */
  private questionBefore(rows: MessageRow[]): string | null {
    const first = rows[0] as MessageRow;
    const all = this.messages(first.spaceId);
    const before = all[all.findIndex((row) => row.id === first.id) - 1];
    return before?.own === 1 && before.text ? before.text.slice(0, 2000) : null;
  }

  private asText(rows: MessageRow[]): string {
    const text = rows
      .map((row) => row.text)
      .filter((part) => part !== '')
      .join('\n');
    return text.slice(0, MAX_REQUEST) || this.ctx.tr('(This message has no text.)');
  }

  private nameFrom(people: { id: string; name: string | null }[]): string {
    const me = `users/${this.ctx.settings().mailbox.userId}`;
    return people
      .filter((person) => person.id !== me && person.name)
      .map((person) => person.name)
      .slice(0, 4)
      .join(', ');
  }

  private nameOf(chat: { name: string | null }): string {
    return chat.name ?? this.ctx.tr('Chat without a name');
  }

  private spaces(): SpaceRow[] {
    return this.ctx.db.all<SpaceRow>(`${SELECT_SPACE} ORDER BY s.chosenAt, s.rowid`);
  }

  private space(id: string): SpaceRow | undefined {
    return this.ctx.db.get<SpaceRow>(`${SELECT_SPACE} WHERE s.id = ?`, [id]);
  }

  private require(id: string): SpaceRow {
    const space = this.space(id);
    if (!space) throw new NotFoundError('This chat is no longer one of those Deskfolk may show.');
    return space;
  }

  private messages(spaceId: string): MessageRow[] {
    return this.ctx.db.all<MessageRow>('SELECT * FROM chat_messages WHERE spaceId = ? ORDER BY sentAt, rowid', [spaceId]);
  }

  private requireReader(): ChatReader {
    const reader = this.reader();
    if (!reader) throw new RuleError('Switch on Google Chat and connect your Google account in Settings → Email first.');
    return reader;
  }

  private account(): string {
    return this.ctx.settings().mailbox.account ?? '';
  }

  private changedMeanwhile(account: string): boolean {
    return this.ctx.db.closed || this.reader() === null || this.account() !== account;
  }

  private log(kind: string, summary: string, clientId: string | null): void {
    this.ctx.log({ actor: 'employee', kind, summary, clientId });
    this.ctx.emit('inbox', 'activity');
  }

  private checkState(): CheckState {
    return { lastOkAt: null, lastError: null, ...parseJson<Partial<CheckState>>(this.ctx.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'chat'")?.value, {}) };
  }

  private saveState(state: CheckState): void {
    this.ctx.db.run("INSERT INTO settings (key, value, updatedAt) VALUES ('chat', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt", [JSON.stringify(state), this.ctx.now()]);
  }
}

const CHANGED = phrase('A message was changed, deleted or handled in the meantime. Look again, then choose.');

const SELECT_SPACE = `SELECT s.id, s.name, s.kind, s.external, s.who, s.sure, s.clientId, c.name AS clientName, s.url, s.handledUntil, s.more, s.lastError
  FROM chat_spaces s LEFT JOIN clients c ON c.id = s.clientId`;

/** Whether a message still needs the employee. In a chat with a client, colleagues' words are not the client's. */
function waits(space: SpaceRow, row: MessageRow, account: string): boolean {
  if (row.own === 1 || row.handled === 1) return false;
  return space.who === 'colleagues' || !sameCompany(row.senderEmail, account);
}

function sameCompany(email: string | null, account: string): boolean {
  const domain = account.split('@')[1]?.toLowerCase();
  return domain !== undefined && email?.split('@')[1]?.toLowerCase() === domain;
}

function chatOf(space: SpaceRow): { id: string; name: string | null; url: string | null } {
  return { id: space.id, name: space.name, url: space.url };
}

function receivedAt(rows: MessageRow[]): string {
  return new Date((rows.at(-1) as MessageRow).sentAt).toISOString();
}

function ignoreGone(error: unknown): [] {
  if (error instanceof ChatGoneError) return [];
  throw error;
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
