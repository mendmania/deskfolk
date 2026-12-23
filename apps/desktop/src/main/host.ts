import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { type BrowserWindow, app, clipboard, dialog, shell } from 'electron';
import {
  HOST_API,
  newId,
  normalizeClaudeKey,
  parseProfileJson,
  stageRestore,
  type CommandResult,
  type Diagnostics,
  type HostName,
  type HostOutput,
  type Office,
} from '@deskfolk/core';
import type { z } from 'zod';
import type { ClaudeAppConnection } from './claude-app';
import type { CopiedMessage } from './copied-message';
import type { MailboxConnection } from './google';
import { HostError } from './host-error';
import { tryNotification } from './notifications';
import { rememberMode, type WorkspacePaths } from './paths';
import { SecretStore } from './secrets';

export interface HostContext {
  office: Office;
  paths: WorkspacePaths;
  tokens: SecretStore;
  claudeKey: SecretStore;
  mailbox: MailboxConnection;
  claudeApp: ClaudeAppConnection;
  copied: CopiedMessage;
  googleClientSecret: SecretStore;
  googleRefreshToken: SecretStore;
  window: () => BrowserWindow | null;
  startupMs: () => number | null;
  applyBackgroundSettings: () => void;
}

type HostHandlers = { [K in HostName]: (input: z.output<(typeof HOST_API)[K]>) => Promise<HostOutput<K>> };

const DOCUMENT_FILTERS = [
  { name: 'Supported documents', extensions: ['csv', 'xlsx', 'json', 'pdf', 'txt', 'md'] },
  { name: 'Tables', extensions: ['csv', 'xlsx', 'json'] },
  { name: 'Text and PDF', extensions: ['pdf', 'txt', 'md'] },
];

/**
 * Capabilities only the desktop host has: native dialogs, the clipboard and
 * OS-protected secrets. Each is a narrow, named operation — there is no
 * generic file, shell or path bridge.
 */
export function createHost(context: HostContext) {
  const { office, paths, tokens } = context;
  const parent = () => context.window() ?? undefined;
  const sourceKey = (id: string) => new SecretStore(paths.sourceKeyFile(id));
  const open = (options: Electron.OpenDialogOptions) => {
    const window = parent();
    return window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options);
  };
  const save = (options: Electron.SaveDialogOptions) => {
    const window = parent();
    return window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options);
  };

  const handlers: HostHandlers = {
    'host.importDocuments': async ({ scope, clientId, caseId, replaceDocumentId }) => {
      const result = await open({
        title: replaceDocumentId ? 'Choose the new version' : 'Choose documents to share with your assistants',
        properties: replaceDocumentId ? ['openFile'] : ['openFile', 'multiSelections'],
        filters: DOCUMENT_FILTERS,
      });
      if (result.canceled) return { imported: [], questions: [], rejected: [], cancelled: true };
      const imported = [];
      const questions = [];
      const rejected = [];
      for (const filePath of result.filePaths) {
        const filename = basename(filePath);
        try {
          // Only the chosen file is read, once. Deskfolk keeps its own snapshot and never revisits the path.
          const bytes = readFileSync(filePath);
          // A file for one case is used there and then; in the Library a second copy of a list would contradict the first.
          const askAboutCopies = !caseId && !replaceDocumentId;
          const { document, earlier } = await office.addSource({ filename, bytes, scope, clientId, caseId, replaceDocumentId, askAboutCopies });
          if (earlier) questions.push({ document, earlier });
          else imported.push(document);
        } catch (error) {
          rejected.push({ filename, reason: office.describeError(error).message });
        }
      }
      return { imported, questions, rejected, cancelled: false };
    },

    'host.readClientList': async () => {
      const result = await open({ title: 'Choose your list of clients', properties: ['openFile'], filters: [{ name: 'Tables', extensions: ['csv', 'xlsx', 'json'] }] });
      const filePath = result.filePaths[0];
      if (result.canceled || !filePath) return { cancelled: true };
      return { cancelled: false, file: await office.readClientList(basename(filePath), readFileSync(filePath)) };
    },

    'host.importProfile': async () => {
      const result = await open({ title: 'Choose your Deskfolk profile', properties: ['openFile'], filters: [{ name: 'Deskfolk profile', extensions: ['json'] }] });
      const filePath = result.filePaths[0];
      if (result.canceled || !filePath) return { cancelled: true };
      if (statSync(filePath).size > 20_000) return { cancelled: false, ok: false, issues: [{ path: '(root)', message: 'file is too large to be a profile' }] };
      const parsed = parseProfileJson(readFileSync(filePath, 'utf8'));
      if (!parsed.ok) return { cancelled: false, ok: false, issues: parsed.issues };
      office.setProfile(parsed.profile);
      return { cancelled: false, ok: true, profile: parsed.profile };
    },

    'host.exportProfile': async ({ profile }) => {
      const slug = profile.employee.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
      const result = await save({ title: 'Save employee profile', defaultPath: `${slug}.deskfolk.json`, filters: [{ name: 'Deskfolk profile', extensions: ['json'] }] });
      if (result.canceled || !result.filePath) return { cancelled: true, path: null };
      writeFileSync(result.filePath, `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600 });
      return { cancelled: false, path: result.filePath };
    },

    'host.copyApproved': async ({ caseId, part }) => {
      const copied = await office.execute('cases.copyApproved', { id: caseId, part });
      if (!copied.ok) throw new HostError(copied.error.message, true);
      const { subject, body } = copied.value;
      await clipboard.writeText(part === 'subject' ? (subject ?? '') : body);
      return copied.value;
    },

    'host.enrollGatewayToken': async ({ token }) => {
      await tokens.set(token.trim());
      return { stored: true };
    },
    'host.clearGatewayToken': async () => {
      tokens.clear();
      return { stored: false };
    },
    'host.gatewayTokenStatus': async () => ({ stored: tokens.has(), secureStorageAvailable: await tokens.isProtectionAvailable() }),

    'host.setClaudeKey': async ({ key }) => {
      await context.claudeKey.set(normalizeClaudeKey(key));
      return { stored: true };
    },
    'host.clearClaudeKey': async () => {
      context.claudeKey.clear();
      return { stored: false };
    },
    'host.claudeKeyStatus': async () => ({ stored: context.claudeKey.has(), secureStorageAvailable: await context.claudeKey.isProtectionAvailable() }),

    'host.addToClaudeApp': async () => ({ opened: await context.claudeApp.addToClaude() }),
    'host.showClaudeAddon': async () => {
      context.claudeApp.showAddon();
      return null;
    },
    'host.openClaudeApp': async () => {
      const opened = await context.claudeApp.openChat();
      if (!opened) await clipboard.writeText(office.claudeApp.request());
      return { opened };
    },

    'host.previewSource': async ({ id, source, key }) => office.apiSources.preview(source, await office.apiSources.keyFor(id, source, key)),
    'host.saveSource': async ({ id, source, key }) => {
      const sourceId = id ?? newId('api');
      const store = sourceKey(sourceId);
      const effective = await office.apiSources.keyFor(id, source, key);
      // Protection is checked before anything is fetched: without it the connection could not work tomorrow.
      if (effective && !(await store.isProtectionAvailable())) throw new HostError('This computer cannot protect secrets right now, so the key was not stored.');
      const saved = await office.apiSources.save(sourceId, source, effective);
      // Never leave an old key behind for a new address, not even when storing the new one fails.
      if (key || !effective) store.clear();
      if (key && effective) await store.set(effective);
      return saved;
    },
    'host.removeSource': async ({ id }) => {
      office.apiSources.remove(id);
      sourceKey(id).clear();
      return null;
    },
    'host.sourceKeyStatus': async ({ id }) => ({ stored: sourceKey(id).has() }),

    'host.createBackup': async ({ passphrase }) => {
      const stamp = office.clock.now().toISOString().slice(0, 10);
      const result = await save({ title: 'Save encrypted backup', defaultPath: `deskfolk-${stamp}.deskfolk-backup`, filters: [{ name: 'Deskfolk backup', extensions: ['deskfolk-backup'] }] });
      if (result.canceled || !result.filePath) return { cancelled: true, path: null, counts: null };
      const manifest = await office.backup.create(result.filePath, passphrase, paths.scratch);
      return { cancelled: false, path: result.filePath, counts: manifest.counts };
    },

    'host.restoreBackup': async ({ passphrase }) => {
      const result = await open({ title: 'Choose a Deskfolk backup', properties: ['openFile'], filters: [{ name: 'Deskfolk backup', extensions: ['deskfolk-backup'] }] });
      const filePath = result.filePaths[0];
      if (result.canceled || !filePath) return { cancelled: true, staged: false, createdAt: null, counts: null };
      // Verified in a staging folder first. The live workspace is only replaced on the next start.
      const manifest = await stageRestore(filePath, passphrase, paths.staging, (phrase, vars) => office.tr(phrase, vars));
      writeFileSync(paths.restoreMarker, JSON.stringify({ stagedAt: new Date().toISOString(), createdAt: manifest.createdAt }), { mode: 0o600 });
      return { cancelled: false, staged: true, createdAt: manifest.createdAt, counts: manifest.counts };
    },

    'host.diagnostics': async () => diagnostics(context),

    'host.exportSupportBundle': async () => {
      const result = await save({ title: 'Save support information', defaultPath: 'deskfolk-support.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (result.canceled || !result.filePath) return { cancelled: true, path: null };
      const settings = office.state().settings;
      // Deliberately no messages, drafts, documents, memories, client names or credentials.
      const bundle = {
        generatedAt: new Date().toISOString(),
        diagnostics: await diagnostics(context),
        mode: office.mode,
        runtime: { kind: settings.runtime.kind, agentId: settings.runtime.agentId, declaredLocation: settings.runtime.declaredLocation, tokenEnrolled: tokens.has(), claudeKeyStored: context.claudeKey.has(), claude: settings.claude },
        runtimeStatus: (await office.runtime().checkHealth()).checks.map((c) => ({ id: c.id, status: c.status, basis: c.basis })),
        recentRuns: office.db.all('SELECT kind, assistantId, status, attempt, error, runtimeName, queuedAt, finishedAt FROM runs ORDER BY queuedAt DESC LIMIT 100'),
        automations: office.db.all('SELECT kind, enabled, lastStatus, lastError, lastRunAt FROM automations'),
      };
      writeFileSync(result.filePath, `${JSON.stringify(bundle, null, 2)}\n`, { mode: 0o600 });
      return { cancelled: false, path: result.filePath };
    },

    'host.setBackground': async (background) => {
      office.updateSettings({ background });
      context.applyBackgroundSettings();
      if (background.shortcut !== undefined) context.copied.listen(background.shortcut);
      return office.state();
    },

    'host.tryNotification': async () => {
      if (await tryNotification(office.tr('This is how Deskfolk reminds you.'))) return { result: 'shown' };
      return { result: app.isPackaged ? 'refused' : 'not-installed' };
    },

    'host.shortcut': async () => ({ state: context.copied.state() }),

    'host.takeCopied': async () => context.copied.take(),

    'host.restart': async () => {
      app.relaunch();
      app.quit();
      return null;
    },

    'host.switchMode': async ({ mode }) => {
      rememberMode(mode);
      app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== '--demo' && arg !== '--live') });
      app.quit();
      return null;
    },

    'host.mailboxConnect': async () => {
      const { account, ...granted } = await context.mailbox.connect();
      office.setMailboxAccount(account, granted);
      return office.state();
    },
    'host.mailboxDisconnect': async () => {
      await context.mailbox.disconnect();
      office.setMailboxAccount(null);
      return office.state();
    },
    'host.mailboxStatus': async () => ({
      connected: context.googleRefreshToken.has() && Boolean(office.state().settings.mailbox.account),
      account: office.state().settings.mailbox.account,
      clientSecretStored: context.googleClientSecret.has(),
      secureStorageAvailable: await context.googleClientSecret.isProtectionAvailable(),
    }),
    'host.mailboxSetClientSecret': async ({ secret }) => {
      if (secret.trim()) await context.googleClientSecret.set(secret.trim());
      else context.googleClientSecret.clear();
      context.mailbox.reset();
      return { stored: context.googleClientSecret.has() };
    },
    'host.openMailbox': async ({ messageId }) => {
      const account = office.state().settings.mailbox.account;
      // One message, or the drafts folder, of the connected account in the employee's browser.
      const place = messageId ? `search/${encodeURIComponent(`rfc822msgid:${messageId.replace(/^<|>$/g, '')}`)}` : 'drafts';
      await shell.openExternal(`https://mail.google.com/mail/?authuser=${encodeURIComponent(account ?? '')}#${place}`);
      return null;
    },

    'host.openChat': async ({ id }) => {
      // The address comes from Google and was checked when it was stored, not from the interface.
      const address = office.chats.addressOf(id);
      if (!address) throw new HostError('Open Google Chat yourself: Deskfolk has no address for this chat.');
      await shell.openExternal(address);
      return null;
    },

    'host.openDataFolder': async () => {
      mkdirSync(paths.dir, { recursive: true });
      await shell.openPath(paths.dir);
      return null;
    },
  };

  return {
    has: (name: string): name is HostName => Object.hasOwn(HOST_API, name),
    async execute<K extends HostName>(name: K, rawInput: unknown): Promise<CommandResult<HostOutput<K>>> {
      const parsed = (HOST_API[name] as z.ZodType).safeParse(rawInput ?? {});
      if (!parsed.success) return { ok: false, error: { kind: 'validation', message: 'Invalid request.' } };
      try {
        const handler = handlers[name] as (input: unknown) => Promise<HostOutput<K>>;
        return { ok: true, value: await handler(parsed.data) };
      } catch (error) {
        // Host-only failures carry a phrase for the employee; everything else is described by the core, in their language.
        if (error instanceof HostError) return { ok: false, error: { kind: 'rule', message: error.translated ? error.message : office.tr(error.message) } };
        const described = office.describeError(error);
        if (described.kind === 'internal') console.error('[deskfolk] host command failed', name, error);
        return { ok: false, error: described.kind === 'internal' ? { kind: 'internal', message: office.tr('That did not work. Nothing was changed.') } : described };
      }
    },
  };
}


async function diagnostics(context: HostContext): Promise<Diagnostics> {
  const { office, paths, tokens } = context;
  const databaseBytes = existsSync(paths.database) ? statSync(paths.database).size : 0;
  const counts: Record<string, number> = {};
  for (const table of ['clients', 'cases', 'documents', 'draft_versions', 'approvals', 'reminders', 'memory_facts', 'tasks', 'runs', 'events']) {
    counts[table] = office.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
  }
  const memory = await process.getProcessMemoryInfo();
  return {
    appVersion: app.getVersion(),
    electron: process.versions.electron ?? '',
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    dataDir: paths.dir,
    databaseBytes,
    schemaVersion: office.state().schemaVersion,
    secureStorage: { available: await tokens.isProtectionAvailable(), backend: tokens.backend() },
    counts,
    startupMs: context.startupMs(),
    memoryMb: Math.round(memory.private / 1024),
  };
}

