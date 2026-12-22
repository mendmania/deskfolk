import type { ApiSource, ApiSourceInput, ApiSourcePreview, Paging } from '../contracts/api-source.ts';
import { tableFrom } from '../documents/json.ts';
import { checkApiAddress, readApi, type ApiReading } from '../integrations/api-source.ts';
import { LocalizedError } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import type { FetchLike } from '../runtime/openclaw.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { DocumentService } from './documents.ts';

type Row = Omit<ApiSource, 'host' | 'paging'> & { paging: string };

/** Data this recent is used as it is when a reply is prepared. */
const FRESH_MINUTES = 5;
/** After a failure, wait this long before trying by itself again. */
const RETRY_MINUTES = 5;
/** While a reply waits, the system gets less time to answer than a planned update. */
const WAITING_TIMEOUT_MS = 8_000;

interface Dependencies {
  documents: DocumentService;
  getKey: (id: string) => Promise<string | null>;
  fetch?: FetchLike;
  /** Brings open cases up to date after new data arrived. */
  changed: (reason: string, exceptCaseId: string | null) => void;
}

/**
 * Lists read from the company's own systems.
 *
 * Every update becomes a version of an ordinary Library source, so column
 * meanings, evidence, conflicts and client rules work as they do for files.
 * An update that fails, or looks incomplete, changes nothing.
 */
export class ApiSourceService {
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly ctx: OfficeContext,
    private readonly deps: Dependencies,
  ) {}

  list(): ApiSource[] {
    return this.ctx.db.all<Row>('SELECT * FROM api_sources ORDER BY createdAt, rowid').map(toSource);
  }

  get(id: string): ApiSource {
    const row = this.ctx.db.get<Row>('SELECT * FROM api_sources WHERE id = ?', [id]);
    if (!row) throw new NotFoundError('The data connection was not found.');
    return toSource(row);
  }

  /**
   * The key to use for a connection that is being tried or saved. A stored key
   * belongs to the server it was entered for: reused after the address changed,
   * it would be handed to whoever runs the new server.
   */
  async keyFor(id: string | null, input: ApiSourceInput, entered: string | null): Promise<string | null> {
    if (input.auth === 'none') return null;
    if (entered) return entered;
    if (!id) return null;
    if (checkApiAddress(this.get(id).url).origin !== checkApiAddress(input.url).origin) {
      throw new RuleError('This address is on another server. Enter the key for it.');
    }
    return this.deps.getKey(id);
  }

  /** Reads the address once and shows what it holds. Stores nothing. */
  async preview(input: ApiSourceInput, key: string | null): Promise<ApiSourcePreview> {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    const reading = await readApi(input, key, { fetch: this.deps.fetch });
    const { columns, rows } = tableFrom(reading.records);
    return {
      records: reading.records.length,
      total: reading.total,
      complete: reading.complete,
      columns: columns.map((name) => ({ name, samples: [...new Set(rows.slice(0, 25).map((row) => row.cells[name] ?? '').filter((value) => value !== ''))].slice(0, 3).map((value) => value.slice(0, 60)) })),
      recordPath: reading.recordPath,
      lists: reading.lists,
      suggestedPaging: reading.suggestedPaging,
    };
  }

  /** Adds or changes a connection. The list must arrive completely before anything is stored. */
  async save(id: string | null, input: ApiSourceInput, key: string | null): Promise<ApiSource> {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    if (input.auth === 'header' && !input.headerName) throw new RuleError('Enter the name of the header that carries the key.');
    const existing = id ? this.ctx.db.get<Row>('SELECT * FROM api_sources WHERE id = ?', [id]) : undefined;
    const reading = await readApi(input, key, { fetch: this.deps.fetch });
    if (reading.records.length === 0) throw new RuleError('The system answered, but its list is empty.');
    this.requireComplete(reading);

    const documentId = (await this.store(input.name, reading, existing?.documentId ?? null)).documentId;
    const sourceId = id ?? newId('api');
    const now = this.ctx.now();
    this.ctx.db.run(
      `INSERT INTO api_sources (id, name, url, auth, headerName, recordPath, paging, everyMinutes, documentId, records, createdAt, lastTriedAt, lastOkAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, url = excluded.url, auth = excluded.auth, headerName = excluded.headerName, recordPath = excluded.recordPath,
         paging = excluded.paging, everyMinutes = excluded.everyMinutes, records = excluded.records, lastTriedAt = excluded.lastTriedAt, lastOkAt = excluded.lastOkAt, lastError = NULL`,
      [sourceId, input.name, input.url.trim(), input.auth, input.auth === 'header' ? input.headerName : null, reading.recordPath, JSON.stringify(input.paging), input.everyMinutes, documentId, reading.records.length, now, now, now],
    );
    const source = this.get(sourceId);
    this.ctx.log({
      actor: 'employee',
      kind: existing ? 'source.changed' : 'source.connected',
      summary: existing ? this.ctx.tr('Changed the data connection {name}', { name: input.name }) : this.ctx.tr('Connected {name} ({host}), read-only', { name: input.name, host: source.host }),
    });
    this.ctx.emit('documents', 'activity');
    this.deps.changed(this.ctx.tr('Current data arrived from {name}.', { name: input.name }), null);
    return source;
  }

  remove(id: string): void {
    const source = this.get(id);
    this.ctx.db.run('DELETE FROM api_sources WHERE id = ?', [id]);
    this.deps.documents.archive(source.documentId);
    this.ctx.log({ actor: 'employee', kind: 'source.disconnected', summary: this.ctx.tr('Disconnected {name}', { name: source.name }) });
    this.ctx.emit('documents', 'activity');
    this.deps.changed(this.ctx.tr('A source was removed.'), null);
  }

  /** The employee asks for current data, and accepts a list that has become much shorter. */
  async refresh(id: string): Promise<ApiSource> {
    await this.update(this.get(id), { actor: 'employee', acceptShorter: true, exceptCaseId: null });
    const source = this.get(id);
    if (source.lastError) throw new RuleError(source.lastError);
    return source;
  }

  /** Planned updates. Called by the scheduler; does nothing while automations are paused. */
  async refreshDue(): Promise<void> {
    if (this.ctx.settings().automationsPaused) return;
    const due = this.list().filter((source) => source.everyMinutes > 0 && this.olderThan(source.lastOkAt, source.everyMinutes) && this.olderThan(source.lastTriedAt, RETRY_MINUTES));
    await Promise.all(due.map((source) => this.update(source, { actor: 'automation', acceptShorter: false, exceptCaseId: null })));
  }

  /** Before a reply is prepared: fetches what has gone stale. A system that does not answer costs seconds, not the reply. */
  async refreshBeforeReply(caseId: string): Promise<void> {
    const stale = this.list().filter((source) => source.everyMinutes > 0 && this.olderThan(source.lastOkAt, FRESH_MINUTES) && this.olderThan(source.lastTriedAt, 1));
    await Promise.all(stale.map((source) => this.update(source, { actor: 'assistant', acceptShorter: false, exceptCaseId: caseId, timeoutMs: WAITING_TIMEOUT_MS })));
  }

  /** One update per connection at a time; whoever comes second waits for the first. */
  private update(source: ApiSource, options: { actor: 'employee' | 'assistant' | 'automation'; acceptShorter: boolean; exceptCaseId: string | null; timeoutMs?: number }): Promise<void> {
    const current = this.running.get(source.id);
    if (current) return current;
    const work = this.fetchInto(source, options).finally(() => this.running.delete(source.id));
    this.running.set(source.id, work);
    return work;
  }

  private async fetchInto(source: ApiSource, { actor, acceptShorter, exceptCaseId, timeoutMs }: { actor: 'employee' | 'assistant' | 'automation'; acceptShorter: boolean; exceptCaseId: string | null; timeoutMs?: number }): Promise<void> {
    this.ctx.policy.enforce('access-external-connector', { actor, automationsPaused: this.ctx.settings().automationsPaused });
    const startedAt = this.ctx.now();
    this.ctx.db.run('UPDATE api_sources SET lastTriedAt = ? WHERE id = ?', [startedAt, source.id]);
    try {
      const reading = await readApi(source, await this.deps.getKey(source.id), { fetch: this.deps.fetch, timeoutMs });
      if (!this.exists(source.id)) return;
      this.requireComplete(reading);
      if (reading.records.length === 0) throw new RuleError('The system answered with an empty list. The earlier copy stays in use.');
      if (!acceptShorter && reading.records.length < source.records / 2) {
        throw new RuleError('Only {n} records arrived; earlier there were {before}. The earlier copy stays in use. If the shorter list is right, update by hand.', { n: reading.records.length, before: source.records });
      }
      const { changed } = await this.store(source.name, reading, source.documentId);
      this.ctx.db.run('UPDATE api_sources SET lastOkAt = ?, lastError = NULL, records = ? WHERE id = ?', [this.ctx.now(), reading.records.length, source.id]);
      this.ctx.emit('documents');
      if (changed) this.deps.changed(this.ctx.tr('Current data arrived from {name}.', { name: source.name }), exceptCaseId);
    } catch (error) {
      if (this.ctx.db.closed || !this.exists(source.id)) return;
      if (!(error instanceof LocalizedError)) throw error;
      const reason = error.localized(this.ctx.tr);
      this.ctx.db.run('UPDATE api_sources SET lastError = ? WHERE id = ?', [reason, source.id]);
      // Said once, not every few minutes while a system is down.
      if (source.lastError !== reason) this.ctx.log({ actor: 'system', kind: 'source.failed', summary: this.ctx.tr('Could not update {name}: {reason}', { name: source.name, reason }) });
      this.ctx.emit('documents', 'activity');
    }
  }

  /** A list that stops halfway would make Deskfolk say "not listed" about things that are. */
  private requireComplete(reading: ApiReading): void {
    if (reading.complete) return;
    throw new RuleError(
      reading.total !== null && reading.total > reading.records.length
        ? 'Only {n} of {total} records were read. Set up how this system splits its list into pages.'
        : 'Only the first {n} records were read, and there are more. Set up how this system splits its list into pages.',
      { n: reading.records.length, total: reading.total ?? 0 },
    );
  }

  private async store(name: string, reading: ApiReading, documentId: string | null): Promise<{ documentId: string; changed: boolean }> {
    const bytes = new TextEncoder().encode(JSON.stringify(reading.records));
    const { document, unchanged } = await this.deps.documents.import({ filename: 'data.json', title: name, bytes, scope: 'organization', asOf: this.ctx.now().slice(0, 10), replaceDocumentId: documentId ?? undefined });
    if (!unchanged) this.deps.documents.pruneVersions(document.id);
    return { documentId: document.id, changed: !unchanged };
  }

  private exists(id: string): boolean {
    return !this.ctx.db.closed && this.ctx.db.get('SELECT 1 AS found FROM api_sources WHERE id = ?', [id]) !== undefined;
  }

  private olderThan(iso: string | null, minutes: number): boolean {
    return iso === null || this.ctx.clock.now().getTime() - Date.parse(iso) >= minutes * 60_000;
  }
}

function toSource(row: Row): ApiSource {
  return { ...row, paging: parseJson<Paging>(row.paging, { kind: 'none' }), host: checkApiAddress(row.url).host };
}
