import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Decrypter, Encrypter } from 'age-encryption';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { sha256 } from '../domain/fingerprint.ts';
import { Db } from '../infra/db.ts';
import { MIGRATIONS, currentSchemaVersion } from '../infra/migrations.ts';
import { english, type Tr } from '../i18n/index.ts';
import { RuleError, type OfficeContext } from './context.ts';

export const BACKUP_FORMAT = 1;
const COUNTED_TABLES = ['clients', 'cases', 'messages', 'documents', 'document_versions', 'draft_versions', 'approvals', 'reminders', 'memory_facts', 'tasks'];
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

export interface BackupManifest {
  format: number;
  app: 'deskfolk';
  createdAt: string;
  schemaVersion: number;
  workspaceId: string;
  /** SHA-256 of every file in the archive. */
  files: Record<string, string>;
  counts: Record<string, number>;
  /** Deliberately excluded. Listed so nobody assumes they came along. */
  excludes: string[];
}

export interface BackupOptions {
  /** scrypt work factor (log2 N). Lowered only in tests. */
  workFactor?: number;
}

/**
 * Encrypted workspace backups in the age format (https://age-encryption.org),
 * passphrase-protected with scrypt. The archive holds a consistent database
 * snapshot, the managed document snapshots and a manifest with checksums.
 *
 * It never contains OS credentials or the AI gateway token: those are
 * re-enrolled on the destination.
 */
export class BackupService {
  constructor(private readonly ctx: OfficeContext) {}

  async create(targetPath: string, passphrase: string, scratchDir: string, options: BackupOptions = {}): Promise<BackupManifest> {
    this.ctx.policy.enforce('export-backup', { actor: 'employee' });
    assertPassphrase(passphrase);
    mkdirSync(scratchDir, { recursive: true });
    const snapshotPath = join(scratchDir, `snapshot-${Date.now()}.sqlite`);
    rmSync(snapshotPath, { force: true });

    try {
      this.ctx.db.snapshotTo(snapshotPath);
      const files: Record<string, Uint8Array> = { 'workspace.sqlite': readFileSync(snapshotPath) };
      if (this.ctx.documentsDir && existsSync(this.ctx.documentsDir)) {
        for (const name of readdirSync(this.ctx.documentsDir)) {
          files[`documents/${name}`] = readFileSync(join(this.ctx.documentsDir, name));
        }
      }
      const counts: Record<string, number> = {};
      for (const table of COUNTED_TABLES) {
        counts[table] = this.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? 0;
      }
      const manifest: BackupManifest = {
        format: BACKUP_FORMAT,
        app: 'deskfolk',
        createdAt: this.ctx.now(),
        schemaVersion: currentSchemaVersion(this.ctx.db),
        workspaceId: this.ctx.db.get<{ id: string }>('SELECT id FROM workspace LIMIT 1')?.id ?? '',
        files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)])),
        counts,
        excludes: ['AI gateway token', 'operating-system credentials', 'employee profile template'],
      };
      const archive = zipSync({ ...files, 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)) }, { level: 6 });
      const encrypter = new Encrypter();
      if (options.workFactor) encrypter.setScryptWorkFactor(options.workFactor);
      encrypter.setPassphrase(passphrase);
      writeFileSync(targetPath, await encrypter.encrypt(archive), { mode: 0o600 });
      this.ctx.log({ actor: 'employee', kind: 'backup.created', summary: this.ctx.tr('Created an encrypted backup') });
      this.ctx.emit('activity');
      return manifest;
    } finally {
      rmSync(snapshotPath, { force: true });
    }
  }
}

/**
 * Decrypts a backup into `stagingDir` and verifies it completely before
 * anything live is touched: checksums, schema version and record counts.
 * A failure leaves the staging directory removed and the current workspace as it was.
 */
export async function stageRestore(backupPath: string, passphrase: string, stagingDir: string, tr: Tr = english): Promise<BackupManifest> {
  const encrypted = readFileSync(backupPath);
  if (encrypted.byteLength > MAX_BACKUP_BYTES) throw new RuleError('This backup file is too large.');
  let archive: Uint8Array;
  try {
    const decrypter = new Decrypter();
    decrypter.addPassphrase(passphrase);
    archive = await decrypter.decrypt(encrypted);
  } catch {
    throw new RuleError('The backup could not be opened. Check the passphrase, and that the file is a Deskfolk backup.');
  }

  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(join(stagingDir, 'documents'), { recursive: true });
  try {
    let total = 0;
    const files = unzipSync(archive, {
      filter: (file) => {
        total += file.originalSize;
        if (total > MAX_BACKUP_BYTES) throw new RuleError('This backup expands to an unreasonable size.');
        return /^(manifest\.json|workspace\.sqlite|documents\/[A-Za-z0-9_.-]+)$/.test(file.name);
      },
    });
    const manifestBytes = files['manifest.json'];
    if (!manifestBytes) throw new RuleError('The backup has no manifest.');
    const manifest = JSON.parse(strFromU8(manifestBytes)) as BackupManifest;
    if (manifest.app !== 'deskfolk' || manifest.format !== BACKUP_FORMAT) throw new RuleError('This backup format is not supported by this version.');
    const latest = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
    if (manifest.schemaVersion > latest) throw new RuleError('This backup was made by a newer version of Deskfolk. Update the app first.');

    for (const [name, expected] of Object.entries(manifest.files)) {
      const bytes = files[name];
      if (!bytes || sha256(bytes) !== expected) throw new RuleError('The backup is damaged: {file} does not match its checksum.', { file: name });
      writeFileSync(join(stagingDir, name), bytes, { mode: 0o600 });
    }

    const staged = Db.open(join(stagingDir, 'workspace.sqlite'));
    try {
      const integrity = staged.get<{ integrity_check: string }>('PRAGMA integrity_check');
      if (integrity?.integrity_check !== 'ok') throw new RuleError('The backup database failed its integrity check.');
      for (const [table, expected] of Object.entries(manifest.counts)) {
        if (!COUNTED_TABLES.includes(table)) continue;
        const actual = staged.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n ?? -1;
        if (actual !== expected) throw new RuleError('The backup is incomplete: {table} has {actual} records, expected {expected}.', { table, actual, expected });
      }
      // Anything approved on the old machine must be reviewed again here.
      staged.run("UPDATE approvals SET status = 'invalidated', invalidationReason = ? WHERE status IN ('pending','approved')", [tr('Restored from a backup. Review again.')]);
      staged.run("UPDATE runs SET status = 'cancelled', error = ? WHERE status IN ('queued','running','waiting_for_input')", [tr('Restored from a backup.')]);
      staged.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      staged.close();
    }
    return manifest;
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error instanceof RuleError ? error : new RuleError('The backup could not be read. Nothing was changed.');
  }
}

function assertPassphrase(passphrase: string): void {
  if (passphrase.length < 12) throw new RuleError('Use a passphrase of at least 12 characters.');
}
