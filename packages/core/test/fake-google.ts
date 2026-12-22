import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeDraft {
  id: string;
  messageId: string;
  raw: string;
  threadId: string;
}

export interface FakeMail {
  id: string;
  threadId: string;
  labelIds: string[];
  internalDate: string;
  headers: { name: string; value: string }[];
  parts: { mimeType: string; filename: string; text?: string }[];
}

export interface Delivery {
  from: string;
  to?: string;
  cc?: string;
  subject: string;
  body: string;
  html?: string;
  threadId?: string;
  labels?: string[];
  /** Minutes before now. */
  minutesAgo?: number;
  attachments?: string[];
}

export interface FakeChatPerson {
  id: string;
  name: string;
  email?: string;
  bot?: boolean;
}

export interface FakeChat {
  name: string;
  spaceType: 'SPACE' | 'GROUP_CHAT' | 'DIRECT_MESSAGE';
  displayName?: string;
  externalUserAllowed: boolean;
  singleUserBotDm?: boolean;
  members: FakeChatPerson[];
  messages: { name: string; createTime: string; text: string; thread: string; sender: FakeChatPerson; attachments: string[]; deleted: boolean }[];
}

/** The employee, as Google Chat knows them: the same number as in the sign-in. */
export const ME: FakeChatPerson = { id: 'users/123', name: 'Arta Demo', email: 'arta@northline.example' };

/**
 * A stand-in for Google sign-in, Gmail and Google Chat, on loopback.
 * It implements only what the documentation describes for installed apps
 * (authorization code + PKCE, refresh, revoke), users.drafts
 * create / update / get, and reading messages, threads and labels. For Google
 * Chat it lists spaces, members and messages. Anything under a send path, and
 * any write to Google Chat, is recorded as a violation.
 */
export class FakeGoogle {
  account = 'arta@northline.example';
  readonly drafts = new Map<string, FakeDraft>();
  readonly requests: { method: string; path: string; query: string; body: string; auth: string | undefined }[] = [];
  readonly sendAttempts: string[] = [];
  readonly authorizeParams: URLSearchParams[] = [];
  readonly tokenRequests: URLSearchParams[] = [];
  revoked = new Set<string>();
  /** Next draft write: drop the connection without answering, or answer with this status. */
  nextWrite: { drop?: boolean; status?: number } | null = null;
  /** The employee's whole mailbox, private messages included. */
  readonly mails = new Map<string, FakeMail>();
  readonly labels = new Map<string, string>([['Label_1', 'Holidays']]);
  /** Ids of messages whose text was fetched. */
  readonly textRead: string[] = [];
  /** The employee unticks reading on Google's consent page, or an administrator blocks it. */
  readingAllowed = true;
  /** Next read: answer with this status and body. */
  nextRead: { status: number; body: unknown } | null = null;
  pageSize = 500;
  /** Every chat the employee is in, private ones included. */
  readonly chats = new Map<string, FakeChat>();
  chatAllowed = true;
  /** Next Google Chat answer for a path containing this text. */
  nextChat: { path: string; status: number; body: unknown } | null = null;
  /** Runs before Google Chat answers, to change things while a check is under way. */
  beforeChatAnswer: ((path: string) => void | Promise<void>) | null = null;
  private codes = new Map<string, { challenge: string; redirectUri: string; scope: string }>();
  private accessTokens = new Set<string>();
  private counter = 0;
  private server: Server | null = null;

  get url(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo | null)?.port ?? 0}`;
  }

  get endpoints() {
    return { authorize: `${this.url}/o/oauth2/v2/auth`, token: `${this.url}/token`, revoke: `${this.url}/revoke`, gmail: this.url, chat: this.url };
  }

  async start(): Promise<this> {
    this.server = createServer((request, response) => void this.handle(request, response));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  addChat(chat: { displayName?: string; type?: FakeChat['spaceType']; external?: boolean; members?: FakeChatPerson[]; botDm?: boolean }): FakeChat {
    const stored: FakeChat = {
      name: `spaces/${this.next('chat-')}`,
      spaceType: chat.type ?? (chat.displayName ? 'SPACE' : 'DIRECT_MESSAGE'),
      displayName: chat.displayName,
      externalUserAllowed: chat.external ?? false,
      singleUserBotDm: chat.botDm,
      members: [ME, ...(chat.members ?? [])],
      messages: [],
    };
    this.chats.set(stored.name, stored);
    return stored;
  }

  /** Somebody writes in a chat. */
  say(chat: FakeChat, sender: FakeChatPerson, text: string, options: { minutesAgo?: number; thread?: string; attachments?: string[] } = {}): FakeChat['messages'][number] {
    const id = this.next('msg-');
    // Google gives more digits than a millisecond, and leaves out zeros at the end.
    const time = new Date(Date.now() - (options.minutesAgo ?? 5) * 60_000).toISOString().replace('Z', `${String(this.counter).padStart(3, '0')}Z`);
    const message = { name: `${chat.name}/messages/${id}`, createTime: time, text, thread: `${chat.name}/threads/${options.thread ?? id}`, sender, attachments: options.attachments ?? [], deleted: false };
    chat.messages.push(message);
    return message;
  }

  /** The employee deletes a draft in Gmail. */
  removeDraft(id: string): void {
    this.drafts.delete(id);
  }

  /** An e-mail arrives, or with the SENT label, was written by the employee in Gmail. */
  deliver(mail: Delivery): FakeMail {
    const id = this.next('mail-');
    const stored: FakeMail = {
      id,
      threadId: mail.threadId ?? this.next('thread-'),
      labelIds: mail.labels ?? ['INBOX', 'UNREAD'],
      internalDate: String(Date.now() - (mail.minutesAgo ?? 5) * 60_000),
      headers: [
        { name: 'From', value: mail.from },
        { name: 'To', value: mail.to ?? this.account },
        ...(mail.cc ? [{ name: 'Cc', value: mail.cc }] : []),
        { name: 'Subject', value: mail.subject },
        { name: 'Message-ID', value: `<${id}@mail.example>` },
        { name: 'X-Internal', value: 'never asked for' },
      ],
      parts: [
        { mimeType: 'text/plain', filename: '', text: mail.body },
        ...(mail.html ? [{ mimeType: 'text/html', filename: '', text: mail.html }] : []),
        ...(mail.attachments ?? []).map((filename) => ({ mimeType: 'application/octet-stream', filename })),
      ],
    };
    this.mails.set(id, stored);
    return stored;
  }

  /** The employee sends a draft in Gmail, perhaps after changing it. As documented, the draft disappears and a new message appears. */
  sendDraft(id: string, changes: { body?: string; minutesAgo?: number } = {}): FakeMail {
    const draft = this.drafts.get(id);
    if (!draft) throw new Error(`No draft ${id}`);
    this.drafts.delete(id);
    const { headers, body } = FakeGoogle.decode(draft.raw);
    return this.deliver({ from: headers.from ?? '', to: headers.to, subject: headers.subject ?? '', body: (changes.body ?? body).replace(/\n/g, '\r\n'), threadId: draft.threadId, labels: ['SENT'], minutesAgo: changes.minutesAgo ?? 0 });
  }

  /** Decodes a draft's raw message into headers and a UTF-8 body. */
  static decode(raw: string): { headers: Record<string, string>; body: string } {
    const text = Buffer.from(raw, 'base64url').toString('utf8');
    const [head = '', ...rest] = text.split('\r\n\r\n');
    const headers: Record<string, string> = {};
    for (const line of head.split('\r\n')) {
      const index = line.indexOf(':');
      headers[line.slice(0, index).toLowerCase()] = line.slice(index + 1).trim();
    }
    const subject = headers.subject ?? '';
    const encoded = /^=\?UTF-8\?B\?(.*)\?=$/.exec(subject);
    if (encoded) headers.subject = Buffer.from(encoded[1] ?? '', 'base64').toString('utf8');
    return { headers, body: Buffer.from(rest.join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8').replace(/\r\n/g, '\n') };
  }

  private next(prefix: string): string {
    this.counter += 1;
    return `${prefix}${this.counter}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url ?? '/', this.url);
    this.requests.push({ method: request.method ?? '', path: url.pathname, query: url.search, body, auth: request.headers.authorization });
    const json = (status: number, payload: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(payload));
    };

    if (/\/send\b/.test(url.pathname) || /messages\/send|drafts\/send/.test(url.pathname)) {
      this.sendAttempts.push(`${request.method} ${url.pathname}`);
      return json(500, { error: 'send is not allowed in this test' });
    }

    if (url.pathname === '/o/oauth2/v2/auth') {
      this.authorizeParams.push(url.searchParams);
      const code = this.next('code-');
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      this.codes.set(code, { challenge: url.searchParams.get('code_challenge') ?? '', redirectUri, scope: url.searchParams.get('scope') ?? '' });
      // The employee signed in and allowed access: Google redirects back to the loopback address.
      const target = new URL(redirectUri);
      target.searchParams.set('code', code);
      target.searchParams.set('state', url.searchParams.get('state') ?? '');
      response.writeHead(302, { location: target.toString() });
      return void response.end();
    }

    if (url.pathname === '/token') {
      const params = new URLSearchParams(body);
      this.tokenRequests.push(params);
      if (params.get('grant_type') === 'authorization_code') {
        const issued = this.codes.get(params.get('code') ?? '');
        const verifier = params.get('code_verifier') ?? '';
        const ok = issued && issued.redirectUri === params.get('redirect_uri') && createHash('sha256').update(verifier).digest('base64url') === issued.challenge;
        if (!ok) return json(400, { error: 'invalid_grant' });
        this.codes.delete(params.get('code') ?? '');
        const access = this.next('access-');
        this.accessTokens.add(access);
        const claims = Buffer.from(JSON.stringify({ email: this.account, email_verified: true, sub: '123' })).toString('base64url');
        return json(200, { access_token: access, refresh_token: this.next('refresh-'), id_token: `x.${claims}.y`, expires_in: 3599, scope: issued.scope.split(' ').filter((scope) => (this.readingAllowed || !scope.endsWith('gmail.readonly')) && (this.chatAllowed || !scope.includes('/auth/chat.'))).join(' ') });
      }
      if (params.get('grant_type') === 'refresh_token') {
        if (this.revoked.has(params.get('refresh_token') ?? '')) return json(400, { error: 'invalid_grant' });
        const access = this.next('access-');
        this.accessTokens.add(access);
        return json(200, { access_token: access, expires_in: 3599 });
      }
      return json(400, { error: 'unsupported_grant_type' });
    }

    if (url.pathname === '/revoke') {
      this.revoked.add(new URLSearchParams(body).get('token') ?? '');
      return json(200, {});
    }

    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (/^\/(?:gmail\/v1\/users\/me|v1\/spaces)/.test(url.pathname) && !this.accessTokens.has(token) && token !== 'static-token') {
      return json(401, { error: { code: 401, message: 'Invalid Credentials' } });
    }

    if (url.pathname.startsWith('/v1/spaces')) {
      if (request.method !== 'GET') {
        this.sendAttempts.push(`${request.method} ${url.pathname}`);
        return json(500, { error: 'writing is not allowed in this test' });
      }
      return this.readChat(url, json);
    }

    if (request.method === 'GET' && !url.pathname.includes('/drafts')) return this.read(url, json);

    const draftMatch = /^\/gmail\/v1\/users\/me\/drafts(?:\/([^/]+))?$/.exec(url.pathname);
    if (draftMatch) {
      const id = draftMatch[1] ? decodeURIComponent(draftMatch[1]) : null;
      const isWrite = request.method === 'POST' || request.method === 'PUT';
      if (isWrite && this.nextWrite) {
        const plan = this.nextWrite;
        this.nextWrite = null;
        if (plan.drop) {
          // The request arrived (and may have been applied), but the answer never comes back.
          if (request.method === 'POST') {
            const raw = (JSON.parse(body) as { message: { raw: string } }).message.raw;
            const draft = { id: this.next('r-'), messageId: this.next('m-'), raw, threadId: this.next('thread-') };
            this.drafts.set(draft.id, draft);
          }
          return void request.socket.destroy();
        }
        if (plan.status) return json(plan.status, { error: { code: plan.status, message: 'refused' } });
      }
      if (request.method === 'POST' && !id) {
        const { raw, threadId } = (JSON.parse(body) as { message: { raw: string; threadId?: string } }).message;
        if (threadId && ![...this.mails.values()].some((mail) => mail.threadId === threadId)) return json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
        const draft = { id: this.next('r-'), messageId: this.next('m-'), raw, threadId: threadId ?? this.next('thread-') };
        this.drafts.set(draft.id, draft);
        return json(200, { id: draft.id, message: { id: draft.messageId, threadId: draft.threadId, labelIds: ['DRAFT'] } });
      }
      if (request.method === 'PUT' && id) {
        if (!this.drafts.has(id)) return json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
        const { raw, threadId } = (JSON.parse(body) as { message: { raw: string; threadId?: string } }).message;
        const draft = { id, messageId: this.next('m-'), raw, threadId: threadId ?? this.next('thread-') };
        this.drafts.set(id, draft);
        return json(200, { id, message: { id: draft.messageId, threadId: draft.threadId } });
      }
      if (request.method === 'GET' && id) {
        const draft = this.drafts.get(id);
        return draft ? json(200, { id, message: { id: draft.messageId } }) : json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      }
    }
    return json(404, { error: { code: 404, message: 'Not found' } });
  }

  private async readChat(url: URL, json: (status: number, payload: unknown) => void): Promise<void> {
    await this.beforeChatAnswer?.(url.pathname);
    if (this.nextChat && url.pathname.includes(this.nextChat.path)) {
      const plan = this.nextChat;
      this.nextChat = null;
      return json(plan.status, plan.body);
    }
    if (!this.chatAllowed) return json(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } });
    const page = <T>(field: string, all: T[], present: (entry: T) => unknown) => {
      const size = Number(url.searchParams.get('pageSize') ?? 100);
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      const part = all.slice(offset, offset + size);
      return json(200, { ...(part.length > 0 ? { [field]: part.map(present) } : {}), nextPageToken: offset + size < all.length ? String(offset + size) : '' });
    };
    const user = ({ id, name, email, bot }: FakeChatPerson) => ({ name: id, type: bot ? 'BOT' : 'HUMAN', displayName: name, ...(email ? { email } : {}) });
    if (url.pathname === '/v1/spaces') {
      return page('spaces', [...this.chats.values()], (chat) => ({
        name: chat.name,
        spaceType: chat.spaceType,
        ...(chat.displayName ? { displayName: chat.displayName } : {}),
        ...(chat.externalUserAllowed ? { externalUserAllowed: true } : {}),
        ...(chat.singleUserBotDm ? { singleUserBotDm: true } : {}),
        ...(chat.messages.length > 0 ? { lastActiveTime: chat.messages.map((message) => message.createTime).sort().at(-1) } : {}),
        spaceUri: `https://chat.google.com/room/${chat.name.split('/')[1]}?cls=11`,
      }));
    }
    const [, id = '', field] = /^\/v1\/(spaces\/[^/]+)\/(members|messages)$/.exec(url.pathname) ?? [];
    const chat = this.chats.get(id);
    if (!chat) return json(404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } });
    if (field === 'members') return page('memberships', chat.members.filter((member) => !member.bot), (member) => ({ name: `${chat.name}/members/${member.id.split('/')[1]}`, state: 'JOINED', member: user(member) }));
    const after = /createTime > "([^"]+)"/.exec(url.searchParams.get('filter') ?? '')?.[1];
    if (!after) return json(400, { error: { code: 400, message: 'A filter was expected.' } });
    const full = (time: string) => time.replace('Z', '').padEnd(29, '0');
    const wanted = chat.messages.filter((message) => !message.deleted && full(message.createTime) > full(after)).sort((a, b) => full(a.createTime).localeCompare(full(b.createTime)));
    return page('messages', wanted, (message) => ({
      name: message.name,
      createTime: message.createTime,
      sender: user(message.sender),
      ...(message.text ? { text: message.text } : {}),
      thread: { name: message.thread },
      space: { name: chat.name },
      ...(message.attachments.length > 0 ? { attachment: message.attachments.map((contentName) => ({ name: `${message.name}/attachments/1`, contentName })) } : {}),
    }));
  }

  private read(url: URL, json: (status: number, payload: unknown) => void): void {
    if (this.nextRead) {
      const plan = this.nextRead;
      this.nextRead = null;
      return json(plan.status, plan.body);
    }
    if (!this.readingAllowed) return json(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED' } });
    const path = url.pathname.replace('/gmail/v1/users/me/', '');
    if (path === 'labels') return json(200, { labels: [...this.labels].map(([id, name]) => ({ id, name, type: 'user' })) });
    if (path === 'messages') {
      const wanted = [...this.mails.values()].filter((mail) => this.matches(mail, url.searchParams)).sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
      const offset = Number(url.searchParams.get('pageToken') ?? 0);
      const page = wanted.slice(offset, offset + this.pageSize);
      const next = offset + page.length;
      // As documented, an empty result has no `messages` at all.
      return json(200, { ...(page.length > 0 ? { messages: page.map(({ id, threadId }) => ({ id, threadId })) } : {}), ...(next < wanted.length ? { nextPageToken: String(next) } : {}), resultSizeEstimate: wanted.length });
    }
    const [kind, id = ''] = path.split('/');
    if (kind === 'threads') {
      const mails = [...this.mails.values()].filter((mail) => mail.threadId === decodeURIComponent(id));
      return mails.length > 0 ? json(200, { id, messages: mails.map((mail) => this.present(mail, url.searchParams)) }) : json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
    }
    const mail = kind === 'messages' ? this.mails.get(decodeURIComponent(id)) : undefined;
    return mail ? json(200, this.present(mail, url.searchParams)) : json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
  }

  /** Like Gmail, `from:` also finds an address that only appears in the display name. */
  private matches(mail: FakeMail, params: URLSearchParams): boolean {
    const query = params.get('q') ?? '';
    const days = Number(/newer_than:(\d+)d/.exec(query)?.[1] ?? 36_500);
    const senders = [...query.matchAll(/from:([^\s}]+)/g)].map((match) => (match[1] ?? '').toLowerCase());
    const from = (mail.headers.find((header) => header.name === 'From')?.value ?? '').toLowerCase();
    return (
      !mail.labelIds.some((label) => label === 'SPAM' || label === 'TRASH') &&
      params.getAll('labelIds').every((label) => mail.labelIds.includes(label)) &&
      (senders.length === 0 || senders.some((sender) => from.includes(sender))) &&
      Date.now() - Number(mail.internalDate) < days * 86_400_000
    );
  }

  private present(mail: FakeMail, params: URLSearchParams): unknown {
    const { id, threadId, labelIds, internalDate } = mail;
    if (params.get('format') === 'metadata') {
      const names = params.getAll('metadataHeaders').map((name) => name.toLowerCase());
      return { id, threadId, labelIds, internalDate, snippet: mail.parts[0]?.text?.slice(0, 40), payload: { mimeType: 'multipart/mixed', headers: mail.headers.filter((header) => names.length === 0 || names.includes(header.name.toLowerCase())) } };
    }
    this.textRead.push(id);
    const parts = mail.parts.map((part, i) => ({
      partId: String(i),
      mimeType: part.mimeType,
      filename: part.filename,
      headers: [{ name: 'Content-Type', value: `${part.mimeType}; charset="UTF-8"` }],
      body: part.text === undefined ? { attachmentId: `att-${i}`, size: 48_000 } : { data: Buffer.from(part.text, 'utf8').toString('base64url'), size: part.text.length },
    }));
    return { id, threadId, labelIds, internalDate, payload: { mimeType: 'multipart/mixed', filename: '', headers: mail.headers, body: { size: 0 }, parts } };
  }
}
