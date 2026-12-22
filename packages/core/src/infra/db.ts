import { DatabaseSync } from 'node:sqlite';

export type SqlValue = string | number | bigint | null | Uint8Array;
export type SqlParam = SqlValue | boolean | undefined;

/**
 * Thin wrapper over the SQLite driver.
 *
 * Everything above this file talks to `Db`, so the driver (currently Node's
 * built-in `node:sqlite`) can be replaced without touching services.
 */
export class Db {
  private depth = 0;

  private constructor(private readonly handle: DatabaseSync) {}

  static open(path: string): Db {
    const handle = new DatabaseSync(path);
    const db = new Db(handle);
    db.exec('PRAGMA foreign_keys = ON');
    if (path !== ':memory:') {
      // WAL keeps readers unblocked and survives crashes; NORMAL is durable enough with WAL.
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
    }
    db.exec('PRAGMA busy_timeout = 4000');
    return db;
  }

  exec(sql: string): void {
    this.handle.exec(sql);
  }

  run(sql: string, params: SqlParam[] = []): { changes: number; lastId: number } {
    const result = this.handle.prepare(sql).run(...params.map(toSql));
    return { changes: Number(result.changes), lastId: Number(result.lastInsertRowid) };
  }

  get<T>(sql: string, params: SqlParam[] = []): T | undefined {
    const row = this.handle.prepare(sql).get(...params.map(toSql));
    return row === undefined ? undefined : ({ ...row } as T);
  }

  all<T>(sql: string, params: SqlParam[] = []): T[] {
    return this.handle.prepare(sql).all(...params.map(toSql)).map((row) => ({ ...row }) as T);
  }

  /**
   * Runs `fn` atomically. Nested calls become savepoints, so services can
   * compose without knowing whether a caller already opened a transaction.
   */
  tx<T>(fn: () => T): T {
    const name = `sp_${this.depth}`;
    this.exec(this.depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
    this.depth += 1;
    try {
      const result = fn();
      this.depth -= 1;
      this.exec(this.depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
      return result;
    } catch (error) {
      this.depth -= 1;
      this.exec(this.depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw error;
    }
  }

  /** Writes a transactionally consistent copy of the database to `targetPath`. */
  snapshotTo(targetPath: string): void {
    this.handle.prepare('VACUUM INTO ?').run(targetPath);
  }

  get closed(): boolean {
    return !this.handle.isOpen;
  }

  close(): void {
    this.handle.close();
  }
}

function toSql(value: SqlParam): SqlValue {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined || text === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
