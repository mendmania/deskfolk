import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RuntimeError } from '../runtime/types.ts';
import type { FetchLike } from '../runtime/openclaw.ts';

/** Google's documented endpoints for installed apps (developers.google.com/identity/protocols/oauth2/native-app). */
export const GOOGLE_ENDPOINTS = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
};
export type GoogleEndpoints = typeof GOOGLE_ENDPOINTS;

/**
 * `gmail.compose` is the narrowest Google permission that can create drafts.
 * Google describes it as "Manage drafts and send emails": it also allows
 * sending, so not sending is enforced by Deskfolk's code (see GmailMailbox).
 */
export const GMAIL_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.compose'];

/**
 * Asked for only when the Inbox is switched on. Google has no narrower
 * permission for reading: it covers the whole mailbox, so showing only client
 * e-mails is enforced by Deskfolk's code (see InboxService).
 */
export const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/**
 * Asked for only when Google Chat is switched on: the messages, the list of
 * chats, and who is in a direct chat (it has no name of its own). They cover
 * every chat the employee is in, so reading only the chosen ones is enforced
 * by Deskfolk's code (see ChatService).
 */
export const CHAT_READ_SCOPES = [
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
];

/** Who signed in, and what Google really granted. The employee or an administrator may refuse a part. */
export interface GoogleGrant {
  account: string;
  /** Google's number for this person, which is also how Google Chat names them. */
  userId: string | null;
  canRead: boolean;
  canReadChat: boolean;
}

export interface GoogleAuthConfig {
  clientId: string;
  /** Desktop clients' secrets are not confidential per Google, but are still kept out of files. */
  clientSecret: string | null;
  endpoints?: GoogleEndpoints;
}

export interface GoogleAuthDependencies {
  /** Opens the system browser. Deskfolk never shows Google's sign-in page itself. */
  openBrowser: (url: string) => Promise<void> | void;
  loadRefreshToken: () => Promise<string | null>;
  saveRefreshToken: (token: string | null) => Promise<void>;
  fetch?: FetchLike;
  /** How long to wait for the employee to finish signing in. */
  signInTimeoutMs?: number;
}

const CALLBACK_PAGE = (ok: boolean) => `<!doctype html><meta charset="utf-8"><title>Deskfolk</title>
<body style="font:16px system-ui;margin:15vh auto;max-width:34em;color:#1c2a2b">
<h1 style="font-size:20px">${ok ? 'Deskfolk is connected to Google.' : 'Deskfolk was not connected.'}</h1>
<p>${ok ? 'You can close this tab and return to Deskfolk.' : 'You can close this tab and try again from Deskfolk.'}</p>
<p lang="sq" style="color:#56655f">${ok ? 'Deskfolk u lidh me Google. Mund ta mbyllni këtë skedë.' : 'Deskfolk nuk u lidh. Mbyllni këtë skedë dhe provoni sërish.'}</p></body>`;

/**
 * Google sign-in for a desktop app: system browser, loopback redirect to
 * 127.0.0.1 on a random port, PKCE (S256), offline access for a refresh token.
 * Access tokens are kept in memory only; the refresh token goes to the host's
 * OS-protected storage.
 */
export class GoogleAuth {
  private accessToken: { value: string; expiresAt: number } | null = null;
  private readonly fetchImpl: FetchLike;
  private readonly endpoints: GoogleEndpoints;

  constructor(
    private readonly config: GoogleAuthConfig,
    private readonly deps: GoogleAuthDependencies,
  ) {
    this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
    this.endpoints = config.endpoints ?? GOOGLE_ENDPOINTS;
  }

  /** Runs the sign-in, asking only for what is switched on. */
  async connect(options: { readMail?: boolean; readChat?: boolean } = {}): Promise<GoogleGrant> {
    if (!this.config.clientId) throw new RuntimeError('misconfigured', 'Ask IT to enter the Google OAuth client ID in Settings first.');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(24).toString('base64url');
    const { server, redirectUri, code } = await this.listenForCode(state);
    try {
      const url = new URL(this.endpoints.authorize);
      url.search = new URLSearchParams({
        client_id: this.config.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: [...GMAIL_SCOPES, ...(options.readMail ? [GMAIL_READ_SCOPE] : []), ...(options.readChat ? CHAT_READ_SCOPES : [])].join(' '),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
        access_type: 'offline',
        prompt: 'consent',
      }).toString();
      await this.deps.openBrowser(url.toString());
      const authorizationCode = await code;
      const tokens = await this.tokenRequest({
        grant_type: 'authorization_code',
        code: authorizationCode,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      });
      if (!tokens.refresh_token) throw new RuntimeError('failed', 'Google did not grant lasting access. Try connecting again.');
      const { account, userId } = identityFrom(tokens.id_token);
      if (!account) throw new RuntimeError('failed', 'Google did not say which account signed in. Try connecting again.');
      await this.deps.saveRefreshToken(tokens.refresh_token);
      this.remember(tokens);
      const granted = (tokens.scope ?? '').split(' ');
      return {
        account,
        userId,
        canRead: Boolean(options.readMail) && granted.includes(GMAIL_READ_SCOPE),
        // Without the employee's own number their messages could not be told apart from other people's.
        canReadChat: Boolean(options.readChat) && userId !== null && CHAT_READ_SCOPES.every((scope) => granted.includes(scope)),
      };
    } finally {
      server.close();
    }
  }

  /** A valid access token, refreshed when needed. Fails with `unauthorized` if access was withdrawn. */
  async getAccessToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) return this.accessToken.value;
    const refresh = await this.deps.loadRefreshToken();
    if (!refresh) throw new RuntimeError('unauthorized', 'No Google account is connected. Connect it in Settings → Email.');
    try {
      const tokens = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh });
      this.remember(tokens);
      return tokens.access_token;
    } catch (error) {
      if (error instanceof RuntimeError && error.code === 'unauthorized') {
        // The grant was revoked, expired or blocked by an administrator: forget it so the next step is a clean reconnect.
        await this.deps.saveRefreshToken(null);
        this.accessToken = null;
      }
      throw error;
    }
  }

  /** Revokes Deskfolk's access at Google (best effort) and forgets the tokens. */
  async disconnect(): Promise<void> {
    const refresh = await this.deps.loadRefreshToken();
    this.accessToken = null;
    await this.deps.saveRefreshToken(null);
    if (!refresh) return;
    try {
      await this.fetchImpl(this.endpoints.revoke, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refresh }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Already forgotten locally; the employee can also remove access at myaccount.google.com.
    }
  }

  private remember(tokens: { access_token: string; expires_in?: number }): void {
    this.accessToken = { value: tokens.access_token, expiresAt: Date.now() + (tokens.expires_in ?? 3000) * 1000 };
  }

  private async tokenRequest(params: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string }> {
    const body = new URLSearchParams({ client_id: this.config.clientId, ...params });
    if (this.config.clientSecret) body.set('client_secret', this.config.clientSecret);
    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoints.token, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new RuntimeError('unavailable', 'Google could not be reached. Check the internet connection and try again.', true);
    }
    const payload = (await response.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
    if (!response.ok || typeof payload.access_token !== 'string') {
      if (payload.error === 'invalid_grant' || payload.error === 'admin_policy_enforced' || response.status === 401) {
        throw new RuntimeError('unauthorized', 'Google access has expired or was withdrawn. Connect your Google account again in Settings → Email.');
      }
      throw new RuntimeError('failed', 'Google refused the sign-in (HTTP {status}).', false, { status: response.status });
    }
    return payload as { access_token: string; refresh_token?: string; id_token?: string; expires_in?: number; scope?: string };
  }

  /** A one-time listener on 127.0.0.1 that receives Google's redirect and checks `state`. */
  private listenForCode(state: string): Promise<{ server: Server; redirectUri: string; code: Promise<string> }> {
    return new Promise((resolveListening, rejectListening) => {
      let settle!: { resolve: (code: string) => void; reject: (error: Error) => void };
      const code = new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
      const server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (url.pathname !== '/callback') {
          response.writeHead(404).end();
          return;
        }
        const ok = url.searchParams.get('state') === state && Boolean(url.searchParams.get('code'));
        response.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end(CALLBACK_PAGE(ok));
        if (ok) settle.resolve(url.searchParams.get('code') ?? '');
        else if (url.searchParams.get('error') === 'access_denied') settle.reject(new RuntimeError('cancelled', 'Google access was not granted.'));
        else settle.reject(new RuntimeError('failed', 'The sign-in reply from Google was not valid. Try again.'));
      });
      const timer = setTimeout(() => settle.reject(new RuntimeError('timeout', 'Signing in to Google took too long. Try again.')), this.deps.signInTimeoutMs ?? 5 * 60_000);
      void code.finally(() => clearTimeout(timer)).catch(() => undefined);
      server.once('error', rejectListening);
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as AddressInfo).port;
        resolveListening({ server, redirectUri: `http://127.0.0.1:${port}/callback`, code });
      });
    });
  }
}

/** Who signed in, from an ID token received directly from Google's token endpoint over TLS. */
function identityFrom(idToken: string | undefined): { account: string | null; userId: string | null } {
  const nobody = { account: null, userId: null };
  const payload = idToken?.split('.')[1];
  if (!payload) return nobody;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { email?: unknown; email_verified?: unknown; sub?: unknown };
    if (typeof claims.email !== 'string' || claims.email_verified === false) return nobody;
    return { account: claims.email, userId: typeof claims.sub === 'string' && claims.sub !== '' ? claims.sub : null };
  } catch {
    return nobody;
  }
}
