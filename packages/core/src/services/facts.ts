import type { Conflict, ConflictOption, EvidenceRef, Fact, FactStatus } from '../contracts/domain.ts';
import { fingerprint } from '../domain/fingerprint.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';

export interface NewEvidence {
  versionId?: string | null;
  messageId?: string | null;
  sheet?: string | null;
  rowNo?: number | null;
  columnName?: string | null;
  locator?: string | null;
  quote: string;
}

export interface NewFact {
  key: string;
  label: string;
  display: string;
  raw: string | null;
  unit: Fact['unit'];
  currency?: string | null;
  status: FactStatus;
  detail?: string | null;
  evidence?: NewEvidence[];
}

type ConflictRow = Omit<Conflict, 'options'> & { options: string; optionsFingerprint: string };

type EvidenceRow = Omit<EvidenceRef, 'isCurrentVersion' | 'filename' | 'documentId'> & {
  filename: string | null;
  documentId: string | null;
  isCurrent: number | null;
  senderName: string | null;
};

export type Settlement =
  | { state: 'none' }
  | { state: 'single'; option: ConflictOption }
  | { state: 'open'; conflict: Conflict }
  | { state: 'resolved'; option: ConflictOption; conflict: Conflict };

/** Persistence for what research established about a case: facts, their evidence, and source conflicts. */
export class FactStore {
  constructor(private readonly ctx: OfficeContext) {}

  replace(caseId: string, facts: NewFact[]): void {
    this.ctx.db.tx(() => {
      this.ctx.db.run('DELETE FROM facts WHERE caseId = ?', [caseId]);
      facts.forEach((fact, ordinal) => {
        const factId = newId('fct');
        this.ctx.db.run(
          'INSERT INTO facts (id, caseId, key, label, display, raw, unit, currency, status, detail, ordinal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [factId, caseId, fact.key, fact.label, fact.display, fact.raw, fact.unit, fact.currency ?? null, fact.status, fact.detail ?? null, ordinal],
        );
        for (const evidence of fact.evidence ?? []) {
          this.ctx.db.run(
            'INSERT INTO evidence (id, factId, versionId, messageId, sheet, rowNo, columnName, locator, quote) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
              newId('evd'),
              factId,
              evidence.versionId ?? null,
              evidence.messageId ?? null,
              evidence.sheet ?? null,
              evidence.rowNo ?? null,
              evidence.columnName ?? null,
              evidence.locator ?? null,
              evidence.quote.slice(0, 600),
            ],
          );
        }
      });
    });
  }

  list(caseId: string): Fact[] {
    const facts = this.ctx.db.all<Omit<Fact, 'evidence'>>(
      'SELECT id, caseId, key, label, display, raw, unit, currency, status, detail FROM facts WHERE caseId = ? ORDER BY ordinal',
      [caseId],
    );
    const evidence = this.ctx.db.all<EvidenceRow>(
      `SELECT e.id, e.factId, e.versionId, e.messageId, e.sheet, e.rowNo, e.columnName, e.locator, e.quote,
              v.filename, v.documentId, v.isCurrent, m.senderName
         FROM evidence e
         JOIN facts f ON f.id = e.factId
         LEFT JOIN document_versions v ON v.id = e.versionId
         LEFT JOIN messages m ON m.id = e.messageId
        WHERE f.caseId = ?`,
      [caseId],
    );
    return facts.map((fact) => ({
      ...fact,
      evidence: evidence
        .filter((row) => row.factId === fact.id)
        .map((row) => ({
          id: row.id,
          factId: row.factId,
          versionId: row.versionId,
          documentId: row.documentId,
          messageId: row.messageId,
          isCurrentVersion: row.versionId ? row.isCurrent === 1 : true,
          filename: row.filename ?? (row.senderName ? this.ctx.tr('Message from {name}', { name: row.senderName }) : this.ctx.tr('Client message')),
          sheet: row.sheet,
          rowNo: row.rowNo,
          columnName: row.columnName,
          locator: row.locator,
          quote: row.quote,
        })),
    }));
  }

  /** Source versions the current facts rest on; part of what an approval is bound to. */
  sourceVersions(caseId: string): { versionId: string; sha256: string }[] {
    return this.ctx.db.all<{ versionId: string; sha256: string }>(
      `SELECT DISTINCT v.id AS versionId, v.sha256
         FROM evidence e JOIN facts f ON f.id = e.factId JOIN document_versions v ON v.id = e.versionId
        WHERE f.caseId = ? ORDER BY v.id`,
      [caseId],
    );
  }

  /**
   * The sources an approval is bound to. A file is bound to its exact content.
   * A live list changes all day for reasons that have nothing to do with this
   * case, so only its identity counts; the values taken from it are bound as facts.
   */
  approvedSources(caseId: string): { versionId: string; sha256: string }[] {
    const live = new Set(this.ctx.db.all<{ id: string }>('SELECT v.id FROM document_versions v JOIN api_sources a ON a.documentId = v.documentId').map((row) => row.id));
    const documentOf = (versionId: string) => this.ctx.db.get<{ documentId: string }>('SELECT documentId FROM document_versions WHERE id = ?', [versionId])?.documentId ?? versionId;
    return this.sourceVersions(caseId).map((source) => (live.has(source.versionId) ? { versionId: documentOf(source.versionId), sha256: 'live' } : source));
  }

  conflicts(caseId: string, includeSuperseded = false): Conflict[] {
    return this.ctx.db
      .all<ConflictRow>(
        `SELECT * FROM conflicts WHERE caseId = ? ${includeSuperseded ? '' : "AND status != 'superseded'"} ORDER BY createdAt, rowid`,
        [caseId],
      )
      .map(toConflict);
  }

  openConflicts(caseId: string): Conflict[] {
    return this.conflicts(caseId).filter((conflict) => conflict.status === 'open');
  }

  /**
   * Reconciles the candidate values found for one fact.
   * Several distinct values never resolve themselves: a conflict is opened
   * and stays open until the employee decides. A recorded decision only keeps
   * applying while the same options are on the table.
   */
  settle(caseId: string, key: string, label: string, options: ConflictOption[]): Settlement {
    const distinct: ConflictOption[] = [];
    for (const option of options) {
      if (!distinct.some((existing) => existing.raw === option.raw)) distinct.push(option);
    }
    const existing = this.ctx.db.get<ConflictRow>(
      "SELECT * FROM conflicts WHERE caseId = ? AND key = ? AND status != 'superseded' ORDER BY createdAt DESC LIMIT 1",
      [caseId, key],
    );

    if (distinct.length <= 1) {
      if (existing) this.supersede(existing.id);
      const only = distinct[0];
      return only ? { state: 'single', option: only } : { state: 'none' };
    }

    const optionsFingerprint = fingerprint(distinct.map((o) => [o.raw, o.versionId, o.rowNo, o.columnName]));
    if (existing && existing.optionsFingerprint === optionsFingerprint) {
      const conflict = toConflict(existing);
      const chosen = conflict.chosenIndex === null ? undefined : conflict.options[conflict.chosenIndex];
      return conflict.status === 'resolved' && chosen ? { state: 'resolved', option: chosen, conflict } : { state: 'open', conflict };
    }

    if (existing) this.supersede(existing.id);
    const id = newId('cnf');
    this.ctx.db.run(
      "INSERT INTO conflicts (id, caseId, key, label, options, optionsFingerprint, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)",
      [id, caseId, key, label, JSON.stringify(distinct), optionsFingerprint, this.ctx.now()],
    );
    this.ctx.log({
      caseId,
      actor: 'research',
      kind: 'conflict.found',
      summary: this.ctx.tr('Sources disagree on {what}: {options}', {
        what: label,
        options: distinct.map((o) => this.ctx.tr('{value} ({file}, row {row})', { value: o.display, file: o.filename, row: o.rowNo })).join(this.ctx.tr(' vs ')),
      }),
    });
    return { state: 'open', conflict: this.conflict(id) };
  }

  conflict(id: string): Conflict {
    const row = this.ctx.db.get<ConflictRow>('SELECT * FROM conflicts WHERE id = ?', [id]);
    if (!row) throw new NotFoundError('The conflict was not found.');
    return toConflict(row);
  }

  /** Records the employee's decision. Nothing else may close a conflict. */
  resolve(id: string, chosenIndex: number, note: string | null): Conflict {
    this.ctx.policy.enforce('resolve-conflict', { actor: 'employee' });
    const conflict = this.conflict(id);
    if (conflict.status !== 'open') throw new RuleError('This conflict has already been decided or no longer applies.');
    const chosen = conflict.options[chosenIndex];
    if (!chosen) throw new RuleError('Choose one of the listed values.');
    this.ctx.db.run("UPDATE conflicts SET status = 'resolved', chosenIndex = ?, note = ?, resolvedAt = ? WHERE id = ?", [
      chosenIndex,
      note?.trim() || null,
      this.ctx.now(),
      id,
    ]);
    this.ctx.log({
      caseId: conflict.caseId,
      actor: 'employee',
      kind: 'decision',
      summary:
        this.ctx.tr('Decided {what}: {value} (from {file}, row {row})', { what: conflict.label, value: chosen.display, file: chosen.filename, row: chosen.rowNo }) +
        (note?.trim() ? ` \u2014 ${note.trim()}` : ''),
      data: { conflictId: id, chosen, rejected: conflict.options.filter((_, i) => i !== chosenIndex) },
    });
    return this.conflict(id);
  }

  private supersede(id: string): void {
    this.ctx.db.run("UPDATE conflicts SET status = 'superseded' WHERE id = ?", [id]);
  }
}

function toConflict(row: ConflictRow): Conflict {
  const { optionsFingerprint: _fp, options, ...rest } = row;
  return { ...rest, options: parseJson<ConflictOption[]>(options, []) };
}
