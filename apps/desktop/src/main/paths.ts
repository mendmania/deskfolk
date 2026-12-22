import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

export type Mode = 'demo' | 'live';

export interface WorkspacePaths {
  mode: Mode;
  /** Root for everything Deskfolk stores. Always outside the installation directory. */
  base: string;
  dir: string;
  database: string;
  documents: string;
  scratch: string;
  staging: string;
  restoreMarker: string;
  tokenFile: string;
  /** The Claude API key for this workspace (demo and live are separate). */
  claudeKeyFile: string;
  /** The key of one connection to a company system. */
  sourceKeyFile: (id: string) => string;
  /** Google sign-in for this workspace (demo and live are separate). */
  googleRefreshFile: string;
  googleClientSecretFile: string;
  fixtures: string;
}

function baseDir(): string {
  return process.env.DESKFOLK_DATA_DIR?.trim() || app.getPath('userData');
}

/** Demo mode is chosen by flag, environment or a remembered choice; demo data never mixes with real work. */
export function resolveMode(): Mode {
  if (process.env.DESKFOLK_DEMO === '1' || process.argv.includes('--demo')) return 'demo';
  if (process.env.DESKFOLK_DEMO === '0' || process.argv.includes('--live')) return 'live';
  try {
    const stored = JSON.parse(readFileSync(join(baseDir(), 'mode.json'), 'utf8')) as { mode?: unknown };
    return stored.mode === 'demo' ? 'demo' : 'live';
  } catch {
    return 'live';
  }
}

export function rememberMode(mode: Mode): void {
  mkdirSync(baseDir(), { recursive: true });
  writeFileSync(join(baseDir(), 'mode.json'), JSON.stringify({ mode }), { mode: 0o600 });
}

export function workspacePaths(mode: Mode): WorkspacePaths {
  const base = baseDir();
  const dir = join(base, mode === 'demo' ? 'demo-workspace' : 'workspace');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    mode,
    base,
    dir,
    database: join(dir, 'deskfolk.sqlite'),
    documents: join(dir, 'documents'),
    scratch: join(dir, 'scratch'),
    staging: join(dir, 'restore-staging'),
    restoreMarker: join(dir, 'restore-pending.json'),
    tokenFile: join(base, 'secure', 'gateway-token.bin'),
    claudeKeyFile: join(dir, 'secure', 'claude-api-key.bin'),
    sourceKeyFile: (id) => {
      if (!/^[a-z]{3}_[A-Za-z0-9_-]{6,40}$/.test(id)) throw new Error('Invalid source id.');
      return join(dir, 'secure', `source-${id}.bin`);
    },
    googleRefreshFile: join(dir, 'secure', 'google-refresh-token.bin'),
    googleClientSecretFile: join(dir, 'secure', 'google-client-secret.bin'),
    fixtures: app.isPackaged ? join(process.resourcesPath, 'fixtures') : join(app.getAppPath(), '../../fixtures'),
  };
}

/**
 * If a verified restore is waiting, swap it in before the database is opened.
 * The previous workspace is kept beside it as a rollback copy.
 */
export function applyPendingRestore(paths: WorkspacePaths): string | null {
  if (!existsSync(paths.restoreMarker) || !existsSync(join(paths.staging, 'workspace.sqlite'))) return null;
  const rollback = join(paths.dir, `rollback-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  mkdirSync(rollback, { recursive: true });
  for (const name of ['deskfolk.sqlite', 'deskfolk.sqlite-wal', 'deskfolk.sqlite-shm', 'documents']) {
    if (existsSync(join(paths.dir, name))) renameSync(join(paths.dir, name), join(rollback, name));
  }
  renameSync(join(paths.staging, 'workspace.sqlite'), paths.database);
  if (existsSync(join(paths.staging, 'documents'))) renameSync(join(paths.staging, 'documents'), paths.documents);
  rmSync(paths.staging, { recursive: true, force: true });
  rmSync(paths.restoreMarker, { force: true });
  return rollback;
}
