import { app, shell } from 'electron';
import { GOOGLE_ENDPOINTS, GoogleAuth, type GoogleEndpoints, type GoogleGrant, type Office } from '@deskfolk/core';
import { HostError } from './host-error';
import type { SecretStore } from './secrets';

interface TestEndpoints extends GoogleEndpoints {
  gmail: string;
  chat?: string;
}

/**
 * Development and test builds may point the Google sign-in and Gmail at
 * local fake servers. Packaged builds always talk to Google itself.
 */
export function googleEndpointOverride(): TestEndpoints | null {
  if (app.isPackaged) return null;
  const raw = process.env.DESKFOLK_GOOGLE_ENDPOINTS;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TestEndpoints>;
    if (parsed.authorize && parsed.token && parsed.revoke && parsed.gmail) return parsed as TestEndpoints;
  } catch {
    // Ignored: an invalid override means the real endpoints are used.
  }
  return null;
}

/** The employee's Google sign-in for this workspace. Tokens live only in the main process and OS-protected storage. */
export class MailboxConnection {
  private auth: GoogleAuth | null = null;
  private authClientId = '';

  constructor(
    private readonly office: () => Office,
    private readonly refreshToken: SecretStore,
    private readonly clientSecret: SecretStore,
  ) {}

  readonly endpoints = googleEndpointOverride();

  private async current(): Promise<GoogleAuth> {
    const clientId = this.office().state().settings.mailbox.clientId.trim();
    if (!clientId) throw new HostError('Ask IT to enter the Google OAuth client ID in Settings first.');
    if (!this.auth || this.authClientId !== clientId) {
      this.authClientId = clientId;
      this.auth = new GoogleAuth(
        { clientId, clientSecret: await this.clientSecret.get(), endpoints: this.endpoints ?? GOOGLE_ENDPOINTS },
        {
          openBrowser: async (url) => {
            // Google's sign-in page opens in the employee's own browser, never inside Deskfolk.
            if (!/^https:\/\//.test(url) && !this.endpoints) throw new HostError('Refused to open an unexpected sign-in address.');
            await shell.openExternal(url);
          },
          loadRefreshToken: () => this.refreshToken.get(),
          saveRefreshToken: async (token) => (token ? this.refreshToken.set(token) : this.refreshToken.clear()),
        },
      );
    }
    return this.auth;
  }

  /** Asks Google to allow reading only for what the employee has switched on. */
  async connect(): Promise<GoogleGrant> {
    if (!(await this.refreshToken.isProtectionAvailable())) throw new HostError('This computer cannot protect secrets right now, so Gmail cannot be connected.');
    const { readInbox, readChat } = this.office().state().settings.mailbox;
    return (await this.current()).connect({ readMail: readInbox, readChat });
  }

  async disconnect(): Promise<void> {
    if (this.auth) await this.auth.disconnect();
    else this.refreshToken.clear();
    this.auth = null;
  }

  getAccessToken = async (): Promise<string> => (await this.current()).getAccessToken();

  /** Forget the cached sign-in so a new client secret or client ID takes effect. */
  reset(): void {
    this.auth = null;
  }
}
