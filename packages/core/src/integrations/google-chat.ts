import { phrase } from '../i18n/index.ts';
import { RuntimeError } from '../runtime/types.ts';
import type { GmailDependencies } from './gmail.ts';
import { readBody } from './read-body.ts';

export const CHAT_API = 'https://chat.googleapis.com';

export type ChatKind = 'direct' | 'group' | 'space';

export interface ChatSpace {
  /** Google's name for it, such as "spaces/AAAA". */
  id: string;
  kind: ChatKind;
  /** Direct and unnamed group chats have none. */
  name: string | null;
  /** People outside the company may take part. */
  external: boolean;
  lastActiveAt: string | null;
  url: string | null;
}

export interface ChatPerson {
  id: string;
  name: string | null;
}

export interface ChatMessage {
  id: string;
  threadId: string | null;
  sender: (ChatPerson & { email: string | null }) | null;
  /** False for messages written by an app. */
  fromPerson: boolean;
  text: string;
  truncated: boolean;
  /** Names only. */
  attachments: string[];
  /** Precise, and comparable as text. */
  sentAt: string;
}

/**
 * What Deskfolk may do in Google Chat: list the employee's chats by name, say
 * who is in one, and read the messages of one chat it is told to read. There
 * is deliberately no way to write.
 */
export interface ChatReader {
  spaces(): Promise<{ found: ChatSpace[]; complete: boolean }>;
  people(spaceId: string): Promise<ChatPerson[]>;
  /** Oldest first. `complete` is false when the chat holds more than one check reads. */
  messages(spaceId: string, after: string): Promise<{ found: ChatMessage[]; complete: boolean }>;
}

const SPACES_PER_PAGE = 1000;
const MAX_SPACE_PAGES = 5;
const MESSAGES_PER_PAGE = 100;
const MAX_MESSAGE_PAGES = 3;
const MAX_ANSWER_BYTES = 12 * 1024 * 1024;
const MAX_TEXT = 8_000;
const KINDS: Record<string, ChatKind> = { DIRECT_MESSAGE: 'direct', GROUP_CHAT: 'group', SPACE: 'space' };
const SPACE_ID = /^spaces\/[A-Za-z0-9_-]{1,120}$/;
const CHAT_HOSTS = ['chat.google.com', 'mail.google.com'];

/** The employee is no longer in this chat, or it was deleted. The other chats are not affected. */
export class ChatGoneError extends RuntimeError {
  constructor() {
    super('failed', phrase('You are no longer in this chat, or it was deleted.'));
    this.name = 'ChatGoneError';
  }
}

export class GoogleChat implements ChatReader {
  private readonly base: string;

  constructor(private readonly deps: GmailDependencies) {
    this.base = deps.baseUrl ?? CHAT_API;
  }

  async spaces(): Promise<{ found: ChatSpace[]; complete: boolean }> {
    const found: ChatSpace[] = [];
    const complete = await this.pages('/v1/spaces', { pageSize: String(SPACES_PER_PAGE) }, MAX_SPACE_PAGES, 'spaces', (entry) => {
      const space = toSpace(entry);
      if (space) found.push(space);
    });
    return { found, complete };
  }

  async people(spaceId: string): Promise<ChatPerson[]> {
    const people: ChatPerson[] = [];
    await this.pages(`/v1/${checked(spaceId)}/members`, { pageSize: '100', filter: 'member.type = "HUMAN"' }, 1, 'memberships', (entry) => {
      const person = toPerson((entry as { member?: unknown }).member);
      if (person) people.push(person);
    });
    return people;
  }

  async messages(spaceId: string, after: string): Promise<{ found: ChatMessage[]; complete: boolean }> {
    const found: ChatMessage[] = [];
    const complete = await this.pages(`/v1/${checked(spaceId)}/messages`, { pageSize: String(MESSAGES_PER_PAGE), filter: `createTime > "${precise(after)}"` }, MAX_MESSAGE_PAGES, 'messages', (entry) => {
      const message = toMessage(entry, spaceId);
      if (message && message.sentAt > precise(after)) found.push(message);
    });
    return { found: found.sort((a, b) => a.sentAt.localeCompare(b.sentAt)), complete };
  }

  /** Reads every page up to a limit and says whether that was everything. */
  private async pages(path: string, query: Record<string, string>, limit: number, field: string, each: (entry: unknown) => void): Promise<boolean> {
    let pageToken: string | null = null;
    for (let page = 0; page < limit; page += 1) {
      const params = new URLSearchParams({ ...query, ...(pageToken ? { pageToken } : {}) });
      const answer = (await this.read(`${path}?${params}`)) as Record<string, unknown> | null;
      const entries = answer?.[field];
      if (Array.isArray(entries)) entries.forEach(each);
      pageToken = typeof answer?.nextPageToken === 'string' && answer.nextPageToken !== '' ? answer.nextPageToken : null;
      if (!pageToken) return true;
    }
    return false;
  }

  /** Every request is a GET. */
  private async read(path: string): Promise<unknown> {
    const token = await this.deps.getAccessToken();
    const unreachable = () => new RuntimeError('unavailable', 'Google Chat could not be reached. Check the internet connection and try again.', true);
    let response: Response;
    let text: string | null;
    try {
      response = await (this.deps.fetch ?? fetch)(`${this.base}${path}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(this.deps.timeoutMs ?? 20_000),
      });
      text = await readBody(response, MAX_ANSWER_BYTES);
    } catch {
      throw unreachable();
    }
    if (!response.ok) throw this.refusal(response.status, text ?? '', path !== '/v1/spaces' && !path.startsWith('/v1/spaces?'));
    if (text === null) throw new RuntimeError('failed', 'Google Chat sent more than Deskfolk can read at once.');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new RuntimeError('failed', 'Google Chat sent an answer Deskfolk could not read.');
    }
  }

  private refusal(status: number, reason: string, oneChat: boolean): RuntimeError {
    if (status === 401) return new RuntimeError('unauthorized', 'Google no longer accepts this connection. Sign in again in Settings → Email.');
    if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit.?exceeded/i.test(reason)) return new RuntimeError('rate-limited', 'Google Chat is limiting requests for the moment. Try again in a minute.');
    if (/SERVICE_DISABLED|accessNotConfigured/.test(reason)) return new RuntimeError('misconfigured', 'The Google Chat API is not switched on for your company\u2019s Google app. Ask IT to switch it on.');
    if (status === 403 && (!oneChat || /SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(reason))) {
      return new RuntimeError('unauthorized', 'Google does not let Deskfolk read Google Chat. Sign in again in Settings → Email and allow it, or ask your Workspace administrator.');
    }
    if (oneChat && (status === 403 || status === 404)) return new ChatGoneError();
    return new RuntimeError('failed', 'Google Chat reported an error (HTTP {status}).', status >= 500, { status });
  }
}

function checked(spaceId: string): string {
  if (!SPACE_ID.test(spaceId)) throw new RuntimeError('failed', 'This is not a Google Chat conversation.');
  return spaceId;
}

/** Google writes up to nine decimals, and leaves out zeros. Written out in full, times compare as text. */
export function precise(time: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(?:Z|\+00:00)$/.exec(time);
  if (match) return `${match[1]}.${(match[2] ?? '').padEnd(9, '0')}Z`;
  const parsed = Date.parse(time);
  if (Number.isNaN(parsed)) throw new RuntimeError('failed', 'Google Chat sent an answer Deskfolk could not read.');
  return precise(new Date(parsed).toISOString());
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

function toSpace(entry: unknown): ChatSpace | null {
  const space = entry as { name?: unknown; spaceType?: unknown; displayName?: unknown; singleUserBotDm?: unknown; externalUserAllowed?: unknown; lastActiveTime?: unknown; spaceUri?: unknown };
  const kind = KINDS[String(space?.spaceType)];
  if (typeof space?.name !== 'string' || !SPACE_ID.test(space.name) || !kind || space.singleUserBotDm === true) return null;
  return {
    id: space.name,
    kind,
    name: text(space.displayName),
    external: space.externalUserAllowed === true,
    lastActiveAt: text(space.lastActiveTime),
    url: chatUrl(space.spaceUri),
  };
}

/** Only addresses of Google Chat itself are ever opened. */
function chatUrl(value: unknown): string | null {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === 'https:' && CHAT_HOSTS.includes(url.hostname) ? url.toString() : null;
}

function toPerson(entry: unknown): ChatPerson | null {
  const user = entry as { name?: unknown; displayName?: unknown; type?: unknown } | undefined;
  return typeof user?.name === 'string' && user.type !== 'BOT' ? { id: user.name, name: text(user.displayName) } : null;
}

function toMessage(entry: unknown, spaceId: string): ChatMessage | null {
  const message = entry as { name?: unknown; sender?: unknown; createTime?: unknown; deleteTime?: unknown; text?: unknown; thread?: { name?: unknown }; attachment?: unknown };
  // An answer about another chat than the one asked for is not accepted.
  if (typeof message?.name !== 'string' || !message.name.startsWith(`${spaceId}/messages/`) || typeof message.createTime !== 'string' || message.deleteTime) return null;
  const sender = toPerson(message.sender);
  const written = text(message.text) ?? '';
  const files = Array.isArray(message.attachment) ? (message.attachment as { contentName?: unknown }[]) : [];
  return {
    id: message.name,
    threadId: text(message.thread?.name),
    sender: sender ? { ...sender, email: text((message.sender as { email?: unknown }).email)?.toLowerCase() ?? null } : null,
    fromPerson: sender !== null,
    text: written.slice(0, MAX_TEXT),
    truncated: written.length > MAX_TEXT,
    attachments: files.map((file) => text(file.contentName)).filter((name) => name !== null),
    sentAt: precise(message.createTime),
  };
}
