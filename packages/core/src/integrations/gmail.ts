import { RuntimeError } from '../runtime/types.ts';
import type { FetchLike } from '../runtime/openclaw.ts';
import { buildRawMessage, type PlainMessage } from './mime.ts';

export const GMAIL_API = 'https://gmail.googleapis.com';

export interface MailboxDraftRef {
  draftId: string;
  messageId: string | null;
}

/**
 * What Deskfolk may do in a mailbox: create a draft, replace a draft's
 * content, and check whether a draft still exists. There is deliberately no
 * way to send. Google offers no draft-only permission (gmail.compose also
 * allows sending), so this interface is where "never sends" is enforced.
 */
export interface MailboxProvider {
  readonly provider: 'gmail';
  createDraft(message: PlainMessage, signal?: AbortSignal): Promise<MailboxDraftRef>;
  replaceDraft(draftId: string, message: PlainMessage, signal?: AbortSignal): Promise<MailboxDraftRef>;
  /** `gone` means sent or deleted; the permission Deskfolk holds cannot tell which. */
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

export class GmailMailbox implements MailboxProvider {
  readonly provider = 'gmail' as const;
  private readonly fetchImpl: FetchLike;
  private readonly base: string;

  constructor(private readonly deps: GmailDependencies) {
    this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
    this.base = deps.baseUrl ?? GMAIL_API;
  }

  async createDraft(message: PlainMessage, signal?: AbortSignal): Promise<MailboxDraftRef> {
    const { raw } = buildRawMessage(message);
    const response = await this.call('POST', '/gmail/v1/users/me/drafts', { message: { raw } }, signal, true);
    return toRef(await response.json());
  }

  async replaceDraft(draftId: string, message: PlainMessage, signal?: AbortSignal): Promise<MailboxDraftRef> {
    const { raw } = buildRawMessage(message);
    const response = await this.call('PUT', `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`, { id: draftId, message: { raw } }, signal, true);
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

  /**
   * One request. A write whose response never arrived is reported as
   * uncertain rather than failed, so nobody retries it blindly and creates
   * a second draft.
   */
  private async call(method: 'GET' | 'POST' | 'PUT', path: string, body: unknown, signal: AbortSignal | undefined, isWrite: boolean): Promise<Response> {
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
    await response.text().catch(() => '');
    if (response.status === 401) throw new RuntimeError('unauthorized', 'Gmail no longer accepts this connection. Connect your Google account again.');
    if (response.status === 403) {
      throw new RuntimeError('unauthorized', 'Google refused access. Your Workspace administrator may need to allow Deskfolk to manage Gmail drafts.');
    }
    if (response.status === 429) throw new RuntimeError('rate-limited', 'Gmail is limiting requests for the moment. Try again in a minute.');
    throw new RuntimeError('failed', 'Gmail reported an error (HTTP {status}).', response.status >= 500, { status: response.status });
  }
}

function toRef(payload: unknown): MailboxDraftRef {
  const draft = payload as { id?: unknown; message?: { id?: unknown } };
  if (typeof draft.id !== 'string') throw new UncertainOutcomeError();
  return { draftId: draft.id, messageId: typeof draft.message?.id === 'string' ? draft.message.id : null };
}
