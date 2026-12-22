import { RuntimeError } from '../runtime/types.ts';
import type { FetchLike } from '../runtime/openclaw.ts';
import { readContent, readHeaders, type MailContent, type MailHeaders } from './mail-message.ts';
import { buildRawMessage, type PlainMessage } from './mime.ts';

export const GMAIL_API = 'https://gmail.googleapis.com';

export interface MailboxDraftRef {
  draftId: string;
  messageId: string | null;
  threadId: string | null;
}

export interface MailRef {
  id: string;
  threadId: string;
}

/**
 * What Deskfolk may read, once the Inbox is switched on. Searching returns
 * ids only and `conversation` returns headers only: text is fetched one
 * message at a time, after the sender has been checked.
 */
export interface MailboxReader {
  labelId(name: string): Promise<string | null>;
  /** `complete` is false when Gmail holds more matches than were asked for. */
  search(filter: { query: string; labelId?: string }): Promise<{ found: MailRef[]; complete: boolean }>;
  conversation(threadId: string): Promise<MailHeaders[]>;
  /** Null when the message has been deleted in the meantime. */
  message(id: string): Promise<MailContent | null>;
}

const PAGE = 500;
const MAX_SEARCH_PAGES = 10;
const MAX_ANSWER_BYTES = 12 * 1024 * 1024;
const SHOWN_HEADERS = ['From', 'To', 'Cc', 'Subject', 'Message-ID', 'References'];

/**
 * What Deskfolk may change in a mailbox: create a draft and replace a draft's
 * content. It can also check whether a draft still exists. There is
 * deliberately no way to send. Google offers no draft-only permission (gmail.compose also
 * allows sending), so this interface is where "never sends" is enforced.
 */
export interface MailboxProvider {
  readonly provider: 'gmail';
  /** With `threadId`, the draft becomes a reply inside that conversation. */
  createDraft(message: PlainMessage, threadId?: string | null, signal?: AbortSignal): Promise<MailboxDraftRef>;
  replaceDraft(draftId: string, message: PlainMessage, threadId?: string | null, signal?: AbortSignal): Promise<MailboxDraftRef>;
  /** `gone` means sent or deleted; the draft permission alone cannot tell which. */
  draftStatus(draftId: string, signal?: AbortSignal): Promise<'present' | 'gone'>;
}

export interface GmailDependencies {
  getAccessToken: () => Promise<string>;
  fetch?: FetchLike;
  /** Overridable for tests. */
  baseUrl?: string;
  timeoutMs?: number;
}

/** Thrown when a request may or may not have reached Gmail. Never retried automatically. */
export class UncertainOutcomeError extends RuntimeError {
  constructor() {
    super('unavailable', 'Gmail did not confirm the request. It may or may not have created the draft.', false);
    this.name = 'UncertainOutcomeError';
  }
}

export class GmailMailbox implements MailboxProvider, MailboxReader {
  readonly provider = 'gmail' as const;
  private readonly fetchImpl: FetchLike;
  private readonly base: string;

  constructor(private readonly deps: GmailDependencies) {
    this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
    this.base = deps.baseUrl ?? GMAIL_API;
  }

  async createDraft(message: PlainMessage, threadId: string | null = null, signal?: AbortSignal): Promise<MailboxDraftRef> {
    const { raw } = buildRawMessage(message);
    const response = await this.call('POST', '/gmail/v1/users/me/drafts', { message: { raw, ...(threadId ? { threadId } : {}) } }, signal, true);
    return toRef(await response.json());
  }

  async replaceDraft(draftId: string, message: PlainMessage, threadId: string | null = null, signal?: AbortSignal): Promise<MailboxDraftRef> {
    const { raw } = buildRawMessage(message);
    const response = await this.call('PUT', `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`, { id: draftId, message: { raw, ...(threadId ? { threadId } : {}) } }, signal, true);
    return toRef(await response.json());
  }

  async draftStatus(draftId: string, signal?: AbortSignal): Promise<'present' | 'gone'> {
    try {
      await this.call('GET', `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}?format=minimal`, undefined, signal, false);
      return 'present';
    } catch (error) {
      if (error instanceof RuntimeError && error.code === 'failed' && error.vars?.status === 404) return 'gone';
      throw error;
    }
  }

  async labelId(name: string): Promise<string | null> {
    const { labels } = (await this.read('/gmail/v1/users/me/labels')) as { labels?: { id?: unknown; name?: unknown }[] };
    const label = labels?.find((candidate) => typeof candidate.name === 'string' && candidate.name.toLowerCase() === name.toLowerCase());
    return typeof label?.id === 'string' ? label.id : null;
  }

  async search({ query, labelId }: { query: string; labelId?: string }): Promise<{ found: MailRef[]; complete: boolean }> {
    const found: MailRef[] = [];
    let pageToken: string | null = null;
    for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
      const params = new URLSearchParams({ q: query, maxResults: String(PAGE) });
      if (labelId) params.set('labelIds', labelId);
      if (pageToken) params.set('pageToken', pageToken);
      const answer = (await this.read(`/gmail/v1/users/me/messages?${params}`)) as { messages?: { id?: unknown; threadId?: unknown }[]; nextPageToken?: unknown };
      for (const { id, threadId } of answer.messages ?? []) if (typeof id === 'string' && typeof threadId === 'string') found.push({ id, threadId });
      pageToken = typeof answer.nextPageToken === 'string' && answer.nextPageToken !== '' ? answer.nextPageToken : null;
      if (!pageToken) return { found, complete: true };
    }
    return { found, complete: false };
  }

  async conversation(threadId: string): Promise<MailHeaders[]> {
    const params = new URLSearchParams({ format: 'metadata' });
    for (const header of SHOWN_HEADERS) params.append('metadataHeaders', header);
    const answer = await this.unlessGone(this.read(`/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?${params}`));
    const messages = (answer as { messages?: unknown[] } | null)?.messages ?? [];
    return messages
      .map(readHeaders)
      .filter((headers): headers is MailHeaders => headers !== null)
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  }

  async message(id: string): Promise<MailContent | null> {
    return readContent(await this.unlessGone(this.read(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`)));
  }

  private async unlessGone<T>(request: Promise<T>): Promise<T | null> {
    try {
      return await request;
    } catch (error) {
      if (error instanceof RuntimeError && error.code === 'failed' && error.vars?.status === 404) return null;
      throw error;
    }
  }

  /** Reading is always a GET, and never keeps an answer larger than a message can reasonably be. */
  private async read(path: string): Promise<unknown> {
    const response = await this.call('GET', path, undefined, undefined, false, 'read');
    const decoder = new TextDecoder();
    let received = 0;
    let text = '';
    try {
      for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        received += chunk.byteLength;
        if (received > MAX_ANSWER_BYTES) break;
        text += decoder.decode(chunk, { stream: true });
      }
    } catch {
      throw new RuntimeError('unavailable', 'Gmail could not be reached. Check the internet connection and try again.', true);
    }
    if (received > MAX_ANSWER_BYTES) throw new RuntimeError('failed', 'An e-mail is too large to read.');
    try {
      return JSON.parse(text + decoder.decode()) as unknown;
    } catch {
      throw new RuntimeError('failed', 'Gmail sent an answer Deskfolk could not read.');
    }
  }

  /**
   * One request. A write whose response never arrived is reported as
   * uncertain rather than failed, so nobody retries it blindly and creates
   * a second draft.
   */
  private async call(method: 'GET' | 'POST' | 'PUT', path: string, body: unknown, signal: AbortSignal | undefined, isWrite: boolean, purpose: 'drafts' | 'read' = 'drafts'): Promise<Response> {
    const token = await this.deps.getAccessToken();
    const timeout = AbortSignal.timeout(this.deps.timeoutMs ?? 20_000);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      if (isWrite) throw new UncertainOutcomeError();
      throw new RuntimeError('unavailable', 'Gmail could not be reached. Check the internet connection and try again.', true);
    }
    if (response.ok) return response;
    const reason = await response.text().catch(() => '');
    if (response.status === 401) throw new RuntimeError('unauthorized', 'Gmail no longer accepts this connection. Connect your Google account again.');
    const limited = response.status === 429 || (response.status === 403 && /rate.?limit.?exceeded|quota.?exceeded/i.test(reason));
    if (response.status === 403 && !limited) {
      if (purpose === 'read') throw new RuntimeError('unauthorized', 'Google does not let Deskfolk read e-mails. Sign in again in Settings → Email and allow it, or ask your Workspace administrator.');
      throw new RuntimeError('unauthorized', 'Google refused access. Your Workspace administrator may need to allow Deskfolk to manage Gmail drafts.');
    }
    if (limited) throw new RuntimeError('rate-limited', 'Gmail is limiting requests for the moment. Try again in a minute.');
    throw new RuntimeError('failed', 'Gmail reported an error (HTTP {status}).', response.status >= 500, { status: response.status });
  }
}

function toRef(payload: unknown): MailboxDraftRef {
  const draft = payload as { id?: unknown; message?: { id?: unknown; threadId?: unknown } };
  if (typeof draft.id !== 'string') throw new UncertainOutcomeError();
  return {
    draftId: draft.id,
    messageId: typeof draft.message?.id === 'string' ? draft.message.id : null,
    threadId: typeof draft.message?.threadId === 'string' ? draft.message.threadId : null,
  };
}
