import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { safeStorage } from 'electron';
import { HostError } from './host-error';

/**
 * Stores one secret (the AI gateway token, the Google refresh token, …)
 * encrypted with a key held by the operating system (Keychain on macOS,
 * DPAPI on Windows, a secret service on Linux).
 *
 * Fails closed: if the OS cannot protect the secret, nothing is stored. Secrets
 * never reach the renderer, logs, settings, profiles, backups or support bundles.
 */
export class SecretStore {
  constructor(private readonly filePath: string) {}

  async isProtectionAvailable(): Promise<boolean> {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    // On Linux without a keyring Electron falls back to a hard-coded key; that is not protection.
    return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
  }

  backend(): string {
    if (process.platform === 'darwin') return 'macOS Keychain';
    if (process.platform === 'win32') return 'Windows DPAPI';
    return safeStorage.getSelectedStorageBackend();
  }

  has(): boolean {
    return existsSync(this.filePath);
  }

  async set(token: string): Promise<void> {
    if (!(await this.isProtectionAvailable())) {
      throw new HostError('This computer cannot protect secrets right now, so the token was not stored.');
    }
    const encrypted = await safeStorage.encryptStringAsync(token);
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    writeFileSync(this.filePath, encrypted, { mode: 0o600 });
  }

  async get(): Promise<string | null> {
    if (!this.has() || !(await this.isProtectionAvailable())) return null;
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(readFileSync(this.filePath));
      if (shouldReEncrypt) await this.set(result);
      return result;
    } catch {
      return null;
    }
  }

  clear(): void {
    rmSync(this.filePath, { force: true });
  }
}
