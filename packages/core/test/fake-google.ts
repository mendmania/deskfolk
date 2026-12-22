import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeDraft {
  id: string;
  messageId: string;
  raw: string;
}

/**
 * A stand-in for Google sign-in and the Gmail draft endpoints, on loopback.
 * It implements only what the documentation describes for installed apps
 * (authorization code + PKCE, refresh, revoke) and users.drafts
 * create / update / get. Anything under a send path is recorded as a violation.
 */
export class FakeGoogle {
  account = 'arta@northline.example';
  readonly drafts = new Map<string, FakeDraft>();
  readonly requests: { method: string; path: string; body: string; auth: string | undefined }[] = [];
  readonly sendAttempts: string[] = [];
  readonly authorizeParams: URLSearchParams[] = [];
  readonly tokenRequests: URLSearchParams[] = [];
  revoked = new Set<string>();
  /** Next draft write: drop the connection without answering, or answer with this status. */
  nextWrite: { drop?: boolean; status?: number } | null = null;
  private codes = new Map<string, { challenge: string; redirectUri: string }>();
  private accessTokens = new Set<string>();
  private counter = 0;
  private server: Server | null = null;

  get url(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo | null)?.port ?? 0}`;
  }

  get endpoints() {
    return { authorize: `${this.url}/o/oauth2/v2/auth`, token: `${this.url}/token`, revoke: `${this.url}/revoke`, gmail: this.url };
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

  /** What the employee does in Gmail: send or delete the draft. Either way it leaves the drafts. */
  removeDraft(id: string): void {
    this.drafts.delete(id);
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
    this.requests.push({ method: request.method ?? '', path: url.pathname, body, auth: request.headers.authorization });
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
      this.codes.set(code, { challenge: url.searchParams.get('code_challenge') ?? '', redirectUri });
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
        return json(200, { access_token: access, refresh_token: this.next('refresh-'), id_token: `x.${claims}.y`, expires_in: 3599 });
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
    if (url.pathname.startsWith('/gmail/v1/users/me/drafts') && !this.accessTokens.has(token) && token !== 'static-token') {
      return json(401, { error: { code: 401, message: 'Invalid Credentials' } });
    }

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
            const draft = { id: this.next('r-'), messageId: this.next('m-'), raw };
            this.drafts.set(draft.id, draft);
          }
          return void request.socket.destroy();
        }
        if (plan.status) return json(plan.status, { error: { code: plan.status, message: 'refused' } });
      }
      if (request.method === 'POST' && !id) {
        const raw = (JSON.parse(body) as { message: { raw: string } }).message.raw;
        const draft = { id: this.next('r-'), messageId: this.next('m-'), raw };
        this.drafts.set(draft.id, draft);
        return json(200, { id: draft.id, message: { id: draft.messageId, threadId: 't-1', labelIds: ['DRAFT'] } });
      }
      if (request.method === 'PUT' && id) {
        if (!this.drafts.has(id)) return json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
        const raw = (JSON.parse(body) as { message: { raw: string } }).message.raw;
        const draft = { id, messageId: this.next('m-'), raw };
        this.drafts.set(id, draft);
        return json(200, { id, message: { id: draft.messageId } });
      }
      if (request.method === 'GET' && id) {
        const draft = this.drafts.get(id);
        return draft ? json(200, { id, message: { id: draft.messageId } }) : json(404, { error: { code: 404, message: 'Requested entity was not found.' } });
      }
    }
    return json(404, { error: { code: 404, message: 'Not found' } });
  }
}
