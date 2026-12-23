import type { MemoryFact, MemoryScope, MemoryUse } from '../contracts/domain.ts';
import { fingerprint } from '../domain/fingerprint.ts';
import { phrase } from '../i18n/index.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { SearchService } from './search.ts';

type MemoryRow = MemoryFact & { sourceFingerprint: string };

const SELECT = 'SELECT m.*, cl.name AS clientName FROM memory_facts m LEFT JOIN clients cl ON cl.id = m.clientId';

export interface MemoryProposal {
  scope: MemoryScope;
  clientId?: string | null;
  caseId?: string | null;
  category: string;
  value: string;
  sourceKind: MemoryFact['sourceKind'];
  sourceLabel?: string | null;
  sourceQuote?: string | null;
  sourceCaseId?: string | null;
  /** Identifies the originating statement, e.g. the message id. Used to stop a deleted memory coming back. */
  sourceId: string;
}

/**
 * Structured, scoped memory.
 *
 * Retrieval filters by scope in SQL before anything is ranked or returned, so
 * one client's facts are never candidates while working on another client.
 * Nothing a client merely said becomes durable until the employee confirms it.
 */
export class MemoryService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
  ) {}

  /** Records a candidate memory. Returns null if it already exists or was deliberately forgotten. */
  propose(proposal: MemoryProposal): MemoryFact | null {
    this.ctx.policy.enforce('propose-memory', { actor: 'assistant' });
    assertScope(proposal.scope, proposal.clientId ?? null);
    const sourceFingerprint = fingerprint({
      scope: proposal.scope,
      clientId: proposal.clientId ?? null,
      category: proposal.category,
      value: proposal.value.trim().toLowerCase(),
      sourceId: proposal.sourceId,
    });
    if (this.ctx.db.get('SELECT 1 FROM memory_tombstones WHERE sourceFingerprint = ?', [sourceFingerprint])) return null;
    const duplicate = this.ctx.db.get<{ id: string }>(
      "SELECT id FROM memory_facts WHERE scope = ? AND IFNULL(clientId, '') = ? AND category = ? AND lower(value) = ? AND state != 'dismissed'",
      [proposal.scope, proposal.clientId ?? '', proposal.category, proposal.value.trim().toLowerCase()],
    );
    if (duplicate) return null;
    const id = newId('mem');
    const now = this.ctx.now();
    const result = this.ctx.db.run(
      `INSERT OR IGNORE INTO memory_facts
         (id, scope, clientId, caseId, category, value, sourceKind, sourceLabel, sourceQuote, sourceCaseId, sourceFingerprint, state, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`,
      [
        id,
        proposal.scope,
        proposal.clientId ?? null,
        proposal.caseId ?? null,
        proposal.category,
        proposal.value.trim(),
        proposal.sourceKind,
        proposal.sourceLabel ?? null,
        proposal.sourceQuote ?? null,
        proposal.sourceCaseId ?? null,
        sourceFingerprint,
        now,
        now,
      ],
    );
    if (result.changes === 0) return null;
    this.ctx.emit('memory');
    return this.get(id);
  }

  /** The employee writes a memory themselves; it is confirmed by definition. */
  add(input: { scope: MemoryScope; clientId?: string | null; category: string; value: string; expiresAt?: string | null }): MemoryFact {
    this.ctx.policy.enforce('confirm-memory', { actor: 'employee' });
    assertScope(input.scope, input.clientId ?? null);
    if (!input.value.trim()) throw new RuleError('Write what should be remembered.');
    const id = newId('mem');
    const now = this.ctx.now();
    this.ctx.db.run(
      `INSERT INTO memory_facts (id, scope, clientId, category, value, sourceKind, sourceLabel, sourceFingerprint, state, expiresAt, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 'employee', 'Added by you', ?, 'confirmed', ?, ?, ?)`,
      [id, input.scope, input.clientId ?? null, input.category.trim() || 'note', input.value.trim(), fingerprint({ id }), input.expiresAt ?? null, now, now],
    );
    this.reindex(id);
    this.ctx.log({ clientId: input.clientId ?? null, actor: 'employee', kind: 'memory.added', summary: this.ctx.tr('Remembered: {value}', { value: input.value.trim().slice(0, 120) }) });
    this.ctx.emit('memory', 'activity');
    return this.get(id);
  }

  confirm(id: string, edit?: { value?: string; category?: string }): MemoryFact {
    this.ctx.policy.enforce('confirm-memory', { actor: 'employee' });
    const memory = this.get(id);
    if (memory.state === 'dismissed') throw new RuleError('This suggestion was dismissed.');
    this.ctx.db.run("UPDATE memory_facts SET state = 'confirmed', value = ?, category = ?, updatedAt = ? WHERE id = ?", [
      edit?.value?.trim() || memory.value,
      edit?.category?.trim() || memory.category,
      this.ctx.now(),
      id,
    ]);
    this.reindex(id);
    this.invalidateSummaries(memory.clientId);
    const confirmed = this.get(id);
    this.ctx.log({
      caseId: memory.sourceCaseId,
      clientId: memory.clientId,
      actor: 'employee',
      kind: 'memory.confirmed',
      summary: memory.clientName
        ? this.ctx.tr('Confirmed memory for {client}: {category} = {value}', { client: memory.clientName, category: confirmed.category, value: confirmed.value })
        : this.ctx.tr('Confirmed memory: {category} = {value}', { category: confirmed.category, value: confirmed.value }),
    });
    this.ctx.emit('memory', 'activity');
    return confirmed;
  }

  dismiss(id: string): void {
    const memory = this.get(id);
    this.ctx.db.tx(() => {
      this.ctx.db.run("UPDATE memory_facts SET state = 'dismissed', updatedAt = ? WHERE id = ?", [this.ctx.now(), id]);
      this.tombstone(this.fingerprintOf(id));
    });
    this.ctx.log({ clientId: memory.clientId, actor: 'employee', kind: 'memory.dismissed', summary: this.ctx.tr('Dismissed a memory suggestion: {category}', { category: memory.category }) });
    this.ctx.emit('memory', 'activity');
  }

  update(id: string, patch: { value?: string; category?: string; scope?: MemoryScope; clientId?: string | null; expiresAt?: string | null; sensitivity?: 'normal' | 'sensitive' }): MemoryFact {
    this.ctx.policy.enforce('confirm-memory', { actor: 'employee' });
    const memory = this.get(id);
    const scope = patch.scope ?? memory.scope;
    const clientId = scope === 'client' || scope === 'case' ? (patch.clientId === undefined ? memory.clientId : patch.clientId) : null;
    assertScope(scope, clientId);
    this.ctx.db.run(
      'UPDATE memory_facts SET value = ?, category = ?, scope = ?, clientId = ?, expiresAt = ?, sensitivity = ?, updatedAt = ? WHERE id = ?',
      [
        patch.value?.trim() || memory.value,
        patch.category?.trim() || memory.category,
        scope,
        clientId,
        patch.expiresAt === undefined ? memory.expiresAt : patch.expiresAt,
        patch.sensitivity ?? memory.sensitivity,
        this.ctx.now(),
        id,
      ],
    );
    this.reindex(id);
    this.invalidateSummaries(memory.clientId);
    this.invalidateSummaries(clientId);
    this.ctx.log({ clientId, actor: 'employee', kind: 'memory.updated', summary: this.ctx.tr('Corrected a memory: {category}', { category: memory.category }) });
    this.ctx.emit('memory', 'activity');
    return this.get(id);
  }

  /**
   * Forgets a memory: it leaves retrieval and search, summaries built on it
   * are marked stale, and a tombstone stops the same source recreating it.
   * The activity history keeps a line saying *that* something was forgotten,
   * not what it was. Earlier backups are unaffected.
   */
  delete(id: string): void {
    const memory = this.get(id);
    this.ctx.db.tx(() => {
      this.tombstone(this.fingerprintOf(id));
      this.ctx.db.run('DELETE FROM memory_facts WHERE id = ?', [id]);
      this.search.remove('memory', id);
      this.invalidateSummaries(memory.clientId);
    });
    this.ctx.log({
      clientId: memory.clientId,
      actor: 'employee',
      kind: 'memory.deleted',
      summary: this.ctx.tr('Forgot a {scope} memory ({category})', { scope: this.ctx.tr(memory.scope), category: memory.category }),
    });
    this.ctx.emit('memory', 'activity');
  }

  get(id: string): MemoryFact {
    const row = this.ctx.db.get<MemoryRow>(`${SELECT} WHERE m.id = ?`, [id]);
    if (!row) throw new NotFoundError('The memory was not found.');
    return toMemory(row);
  }

  list(filter: { state?: MemoryFact['state'][]; scope?: MemoryScope; clientId?: string; query?: string } = {}): MemoryFact[] {
    const conditions: string[] = ["m.state != 'dismissed'"];
    const params: string[] = [];
    if (filter.state && filter.state.length > 0) {
      conditions.push(`m.state IN (${filter.state.map(() => '?').join(',')})`);
      params.push(...filter.state);
    }
    if (filter.scope) {
      conditions.push('m.scope = ?');
      params.push(filter.scope);
    }
    if (filter.clientId) {
      conditions.push('m.clientId = ?');
      params.push(filter.clientId);
    }
    if (filter.query?.trim()) {
      conditions.push('(m.value LIKE ? OR m.category LIKE ?)');
      const like = `%${filter.query.trim().replace(/[%_]/g, '')}%`;
      params.push(like, like);
    }
    return this.ctx.db
      .all<MemoryRow>(`${SELECT} WHERE ${conditions.join(' AND ')} ORDER BY (m.state = 'proposed') DESC, m.updatedAt DESC LIMIT 500`, params)
      .map(toMemory);
  }

  /**
   * Confirmed, unexpired memories that may inform work on a case:
   * the employee's own, the organisation's, this client's and this case's.
   * The scope filter is part of the query; other clients are never read.
   */
  retrieveForCase(caseId: string, clientId: string | null, purpose: string): MemoryFact[] {
    const decision = this.ctx.policy.decide('read-client-information', { actor: 'assistant', caseClientId: clientId, resourceClientId: clientId });
    if (decision.effect !== 'allow') return [];
    const now = this.ctx.now();
    const rows = this.ctx.db.all<MemoryRow>(
      `${SELECT}
        WHERE m.state = 'confirmed'
          AND (m.expiresAt IS NULL OR m.expiresAt > ?)
          AND ( m.scope IN ('employee','organization')
             OR (m.scope = 'client' AND m.clientId = ?)
             OR (m.scope = 'case' AND m.caseId = ?) )
        ORDER BY m.scope, m.updatedAt DESC LIMIT 60`,
      [now, clientId ?? '', caseId],
    );
    for (const row of rows) {
      this.ctx.db.run('UPDATE memory_facts SET lastUsedAt = ? WHERE id = ?', [now, row.id]);
      this.ctx.db.run('INSERT INTO memory_uses (memoryId, caseId, usedAt, purpose) VALUES (?, ?, ?, ?)', [row.id, caseId, now, purpose]);
    }
    return rows.map(toMemory);
  }

  uses(id: string): MemoryUse[] {
    return this.ctx.db.all<MemoryUse>(
      `SELECT u.caseId, c.title AS caseTitle, u.usedAt, u.purpose
         FROM memory_uses u JOIN cases c ON c.id = u.caseId WHERE u.memoryId = ? ORDER BY u.usedAt DESC LIMIT 50`,
      [id],
    );
  }

  private fingerprintOf(id: string): string {
    return this.ctx.db.get<{ sourceFingerprint: string }>('SELECT sourceFingerprint FROM memory_facts WHERE id = ?', [id])?.sourceFingerprint ?? '';
  }

  /** Deletes what was learned from a case. Unlike `delete`, the same thing may be suggested again. */
  eraseFrom(caseId: string): void {
    for (const { id } of this.ctx.db.all<{ id: string }>('SELECT id FROM memory_facts WHERE sourceCaseId = ? OR caseId = ?', [caseId, caseId])) {
      this.search.remove('memory', id);
      this.ctx.db.run('DELETE FROM memory_facts WHERE id = ?', [id]);
    }
  }

  private tombstone(sourceFingerprint: string): void {
    if (!sourceFingerprint) return;
    this.ctx.db.run('INSERT OR IGNORE INTO memory_tombstones (sourceFingerprint, deletedAt) VALUES (?, ?)', [sourceFingerprint, this.ctx.now()]);
  }

  private invalidateSummaries(clientId: string | null): void {
    if (clientId) this.ctx.db.run('UPDATE summaries SET stale = 1 WHERE clientId = ?', [clientId]);
    else this.ctx.db.run('UPDATE summaries SET stale = 1');
  }

  private reindex(id: string): void {
    const memory = this.get(id);
    if (memory.state !== 'confirmed') return;
    this.search.index('memory', id, { title: memory.category, body: memory.value, clientId: memory.clientId, caseId: memory.caseId });
  }
}

/** Scope words used in history entries. */
export const SCOPE_WORDS = [phrase('employee'), phrase('client'), phrase('case'), phrase('organization')];

function assertScope(scope: MemoryScope, clientId: string | null): void {
  if (scope === 'client' && !clientId) throw new RuleError('A client memory must belong to a client.');
  if ((scope === 'employee' || scope === 'organization') && clientId) {
    throw new RuleError('Information about one client cannot become a personal or company-wide rule.');
  }
}

function toMemory(row: MemoryRow): MemoryFact {
  const { sourceFingerprint: _fp, ...memory } = row;
  return memory;
}
