import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  DocumentCategory,
  DocumentContent,
  DocumentRow,
  DocumentScope,
  DocumentSummary,
  DocumentVersion,
} from '../contracts/domain.ts';
import type { ColumnChoice, ColumnOverview, ColumnStatus } from '../contracts/columns.ts';
import { currencyIn, parseDateCell, taxBasisIn } from '../domain/cells.ts';
import { FIELDS_FOR, detectCategory, listDateColumn, looksInternal, readColumns, type ColumnSetup, type SourceReading } from '../domain/columns.ts';
import { buildIndex, type KeyIndex } from '../domain/records.ts';
import { sha256 } from '../domain/fingerprint.ts';
import { daysBetween, looksLikeSameList, updateDaysFor } from '../domain/freshness.ts';
import { localDateString, toLocal } from '../domain/time.ts';
import { findInstructionLikeText } from '../domain/injection.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { extractDocument, type PdfExtractor } from '../documents/extract.ts';
import type { Extraction, LocalizedText } from '../documents/types.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { SearchService } from './search.ts';

export interface ImportRequest {
  filename: string;
  bytes: Uint8Array;
  scope: DocumentScope;
  clientId?: string | null;
  caseId?: string | null;
  category?: DocumentCategory;
  /** Shown instead of the file name, for data that did not come from a file. */
  title?: string;
  /** The day this data describes, when nothing in it says so. */
  asOf?: string;
  /** Import as a new version of this document instead of a new source. */
  replaceDocumentId?: string;
  /** If this looks like a later copy of a list in use, hold it back until the employee says whether it is. */
  askAboutCopies?: boolean;
}

export interface ImportOutcome {
  document: DocumentSummary;
  /** The same content was here already. */
  unchanged: boolean;
  /** Set when the file is held back: the list it seems to be a later copy of. */
  earlier: { id: string; title: string } | null;
}

export interface ScopedSource {
  documentId: string;
  versionId: string;
  filename: string;
  category: DocumentCategory;
  sha256: string;
  effectiveDate: string | null;
  columns: string[];
  /** What each column means, as far as Deskfolk may rely on it. */
  reading: SourceReading;
}

/** Which of these lists nothing can be looked up in yet, judged by their columns and not by what a file is called. */
export function missingLists(wanted: readonly DocumentCategory[], sources: readonly ScopedSource[]): DocumentCategory[] {
  const inProductLists = (field: 'unit-price' | 'available-units') =>
    sources.some((source) => (source.category === 'price-list' || source.category === 'stock-list') && source.reading.fields[field].use !== null);
  const has: Partial<Record<DocumentCategory, boolean>> = {
    'price-list': inProductLists('unit-price'),
    'stock-list': inProductLists('available-units'),
    'order-list': sources.some((source) => source.category === 'order-list' && source.reading.fields.status.use !== null),
  };
  return wanted.filter((category) => has[category] === false);
}

type VersionRow = Omit<DocumentVersion, 'warnings' | 'isCurrent' | 'rowCount' | 'chunkCount'> & {
  warnings: string;
  columns: string;
  isCurrent: number;
  storedName: string | null;
};

type DocumentRowDb = Omit<DocumentSummary, 'current' | 'versionCount' | 'clientName' | 'columnStatus' | 'ageDays' | 'updateDays' | 'outdated'> & {
  clientName: string | null;
  columnSetup: string | null;
  columnsFrom: string | null;
  updateDays: number | null;
  confirmedAt: string | null;
};

export class DocumentService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
    private readonly pdf?: PdfExtractor,
  ) {}

  async import(request: ImportRequest): Promise<ImportOutcome> {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    if (request.scope === 'client' && !request.clientId) throw new RuleError('Choose which client this source belongs to.');
    const filename = (request.title ?? request.filename).replace(/[\\/]/g, '_').slice(0, 200);
    const extraction = await extractDocument(request.filename, request.bytes, this.pdf);
    const effectiveDate = effectiveDateOf(extraction) ?? request.asOf ?? null;
    const hash = sha256(request.bytes);

    if (request.replaceDocumentId) {
      const current = this.currentVersion(request.replaceDocumentId);
      if (current.sha256 === hash) {
        // The same content, seen again today, is as current as today.
        this.ctx.db.run('UPDATE document_versions SET effectiveDate = ? WHERE id = ?', [effectiveDate, current.id]);
        this.ctx.db.run('UPDATE documents SET title = ?, confirmedAt = ? WHERE id = ?', [filename, this.ctx.now(), request.replaceDocumentId]);
        this.ctx.emit('documents');
        return { document: this.get(request.replaceDocumentId), unchanged: true, earlier: null };
      }
    }

    const known = request.replaceDocumentId ? null : this.confirmedBefore(extraction.columns);
    const category = request.category ?? known?.category ?? detectCategory(extraction.columns, filename);
    const inUse = request.askAboutCopies ? this.alreadyInUse(request) : [];
    const same = inUse.find((document) => document.sha256 === hash);
    // Added a second time, the same file only says that it is still right.
    if (same) return { document: this.confirmCurrent(same.id), unchanged: true, earlier: null };
    const earlier = inUse.find((document) => looksLikeSameList(document, { title: filename, category, columns: extraction.columns })) ?? null;

    const now = this.ctx.now();
    const versionId = newId('ver');
    const documentId = request.replaceDocumentId ?? newId('doc');
    const warnings = [...extraction.warnings, ...instructionWarnings(extraction)].map((w) => this.ctx.tr(w.phrase, w.vars));
    const storedName = this.store(versionId, request.filename, request.bytes);

    this.ctx.db.tx(() => {
      let versionNo = 1;
      if (request.replaceDocumentId) {
        const doc = this.rawDocument(documentId);
        versionNo = (this.ctx.db.get<{ n: number }>('SELECT MAX(versionNo) AS n FROM document_versions WHERE documentId = ?', [documentId])?.n ?? 0) + 1;
        this.ctx.db.run('UPDATE document_versions SET isCurrent = 0 WHERE documentId = ?', [documentId]);
        this.ctx.db.run('UPDATE documents SET updatedAt = ?, title = ?, confirmedAt = NULL WHERE id = ?', [now, filename, doc.id]);
      } else {
        this.ctx.db.run(
          'INSERT INTO documents (id, title, category, scope, clientId, caseId, status, createdAt, updatedAt, columnSetup, columnsFrom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            documentId,
            filename,
            category,
            request.scope,
            request.scope === 'organization' ? null : (request.clientId ?? null),
            request.scope === 'case' ? (request.caseId ?? null) : null,
            earlier ? 'archived' : 'active',
            now,
            now,
            known && (!request.category || request.category === known.category) ? known.columnSetup : null,
            known && (!request.category || request.category === known.category) ? known.title : null,
          ],
        );
      }
      this.ctx.db.run(
        `INSERT INTO document_versions
           (id, documentId, versionNo, filename, fileType, sha256, sizeBytes, importedAt, effectiveDate,
            extractionStatus, extractionNote, warnings, columns, storedName, isCurrent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          versionId,
          documentId,
          versionNo,
          filename,
          extraction.fileType,
          hash,
          request.bytes.byteLength,
          now,
          effectiveDate,
          extraction.status,
          extraction.note,
          JSON.stringify(warnings),
          JSON.stringify(extraction.columns),
          storedName,
        ],
      );
      for (const row of extraction.rows) {
        this.ctx.db.run('INSERT INTO document_rows (versionId, sheet, rowNo, cells) VALUES (?, ?, ?, ?)', [
          versionId,
          row.sheet,
          row.rowNo,
          JSON.stringify(row.cells),
        ]);
      }
      for (const chunk of extraction.chunks) {
        this.ctx.db.run('INSERT INTO document_chunks (versionId, ordinal, locator, text) VALUES (?, ?, ?, ?)', [
          versionId,
          chunk.ordinal,
          chunk.locator,
          chunk.text,
        ]);
      }
      if (request.caseId) this.link(request.caseId, documentId);
      const doc = this.rawDocument(documentId);
      if (earlier) return;
      this.search.index('document', documentId, {
        title: filename,
        body: searchableText(extraction),
        clientId: doc.clientId,
        caseId: doc.caseId,
      });
      this.ctx.log({
        caseId: request.caseId ?? null,
        clientId: doc.clientId,
        actor: 'employee',
        kind: request.replaceDocumentId ? 'document.replaced' : 'document.imported',
        summary: request.replaceDocumentId
          ? this.ctx.tr('Replaced {file} with a new version (v{n})', { file: filename, n: versionNo })
          : this.ctx.tr('Imported {file}', { file: filename }),
        data: { documentId, versionId, sha256: hash },
      });
    });
    this.ctx.emit('documents', 'activity');
    return { document: this.get(documentId), unchanged: false, earlier: earlier ? { id: earlier.id, title: earlier.title } : null };
  }

  /** Lists a new file could be a later copy of. A connected system keeps its own list up to date. */
  private alreadyInUse(request: ImportRequest): { id: string; title: string; category: DocumentCategory; sha256: string; columns: string[] }[] {
    return this.ctx.db
      .all<{ id: string; title: string; category: DocumentCategory; sha256: string; columns: string }>(
        `SELECT d.id, d.title, d.category, v.sha256, v.columns FROM documents d JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
          WHERE d.status = 'active' AND d.scope = ? AND d.clientId IS ? AND d.scope != 'case'
            AND NOT EXISTS (SELECT 1 FROM api_sources a WHERE a.documentId = d.id)
          ORDER BY d.updatedAt DESC, d.rowid DESC`,
        [request.scope, request.scope === 'organization' ? null : (request.clientId ?? null)],
      )
      .map((row) => ({ ...row, columns: parseJson<string[]>(row.columns, []) }));
  }

  /**
   * The employee's answer about a file that was held back. "replace" turns it
   * into the next version of the earlier list, so what its columns mean, how
   * often it is updated and its history all stay.
   */
  settleCopy(documentId: string, earlierId: string, answer: 'replace' | 'both' | 'neither'): DocumentSummary | null {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    const held = this.rawDocument(documentId);
    const version = this.versionRow(documentId);
    const used = this.ctx.db.get('SELECT 1 AS found FROM evidence WHERE versionId = ?', [version.id]) !== undefined;
    if (held.status !== 'archived' || version.versionNo !== 1 || used) throw new RuleError('This file is already in use.');

    if (answer === 'neither') {
      this.dropCopies(this.erase(documentId));
      this.ctx.emit('documents');
      return null;
    }
    const targetId = answer === 'replace' ? earlierId : documentId;
    this.ctx.db.tx(() => {
      if (answer === 'replace') {
        const earlier = this.rawDocument(earlierId);
        if (earlier.status !== 'active' || earlier.scope !== held.scope || earlier.clientId !== held.clientId) throw new RuleError('The earlier list is no longer in use.');
        const versionNo = this.versionRow(earlierId).versionNo + 1;
        this.ctx.db.run('UPDATE document_versions SET isCurrent = 0 WHERE documentId = ?', [earlierId]);
        this.ctx.db.run('UPDATE document_versions SET documentId = ?, versionNo = ? WHERE id = ?', [earlierId, versionNo, version.id]);
        this.ctx.db.run('UPDATE documents SET title = ?, updatedAt = ?, confirmedAt = NULL WHERE id = ?', [held.title, this.ctx.now(), earlierId]);
        this.ctx.db.run('DELETE FROM documents WHERE id = ?', [documentId]);
        this.ctx.log({ clientId: held.clientId, actor: 'employee', kind: 'document.replaced', summary: this.ctx.tr('Replaced {file} with a new version (v{n})', { file: held.title, n: versionNo }), data: { documentId: earlierId, versionId: version.id, sha256: version.sha256 } });
      } else {
        this.ctx.db.run("UPDATE documents SET status = 'active' WHERE id = ?", [documentId]);
        this.ctx.log({ clientId: held.clientId, actor: 'employee', kind: 'document.imported', summary: this.ctx.tr('Imported {file}', { file: held.title }), data: { documentId, versionId: version.id, sha256: version.sha256 } });
      }
      this.search.index('document', targetId, { title: held.title, body: searchableText({ rows: this.rows(version.id), chunks: [] }), clientId: held.clientId, caseId: null });
    });
    this.ctx.emit('documents', 'activity');
    return this.get(targetId);
  }

  /** The employee looked at a list and it is still right, so it counts as today's. */
  confirmCurrent(documentId: string): DocumentSummary {
    const doc = this.rawDocument(documentId);
    this.ctx.db.run('UPDATE documents SET confirmedAt = ? WHERE id = ?', [this.ctx.now(), documentId]);
    this.ctx.log({ actor: 'employee', kind: 'document.confirmed', summary: this.ctx.tr('Confirmed that {file} is still right', { file: doc.title }) });
    this.ctx.emit('documents', 'activity');
    return this.get(documentId);
  }

  /** Lists in use that are older than the employee wants them to be, oldest first. */
  outdated(): DocumentSummary[] {
    return this.list().filter((document) => document.outdated).sort((a, b) => b.ageDays - a.ageDays);
  }

  /** The outdated lists that what is known about a case comes from. */
  outdatedFor(caseId: string): DocumentSummary[] {
    return this.ctx.db
      .all<{ id: string }>(
        `SELECT DISTINCT v.documentId AS id FROM facts f JOIN evidence e ON e.factId = f.id JOIN document_versions v ON v.id = e.versionId
           JOIN documents d ON d.id = v.documentId WHERE f.caseId = ? AND d.status = 'active'`,
        [caseId],
      )
      .map(({ id }) => this.get(id))
      .filter((document) => document.outdated);
  }

  list(filter: { caseId?: string; clientId?: string; includeArchived?: boolean } = {}): DocumentSummary[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (!filter.includeArchived) conditions.push("d.status = 'active'");
    if (filter.caseId) {
      conditions.push('d.id IN (SELECT documentId FROM case_documents WHERE caseId = ?)');
      params.push(filter.caseId);
    } else {
      // Made-up lists are seen in the example they belong to, and never among real ones.
      conditions.push("NOT EXISTS (SELECT 1 FROM cases k WHERE d.scope = 'case' AND k.id = d.caseId AND json_extract(k.context, '$.example') IS NOT NULL)");
    }
    if (filter.clientId) {
      conditions.push('d.clientId = ?');
      params.push(filter.clientId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.ctx.db
      .all<DocumentRowDb>(
        `SELECT d.*, c.name AS clientName FROM documents d LEFT JOIN clients c ON c.id = d.clientId ${where} ORDER BY d.updatedAt DESC`,
        params,
      )
      .map((row) => this.toSummary(row));
  }

  get(documentId: string): DocumentSummary {
    const row = this.ctx.db.get<DocumentRowDb>(
      'SELECT d.*, c.name AS clientName FROM documents d LEFT JOIN clients c ON c.id = d.clientId WHERE d.id = ?',
      [documentId],
    );
    if (!row) throw new NotFoundError('The document was not found.');
    return this.toSummary(row);
  }

  versions(documentId: string): DocumentVersion[] {
    return this.ctx.db
      .all<VersionRow>('SELECT * FROM document_versions WHERE documentId = ? ORDER BY versionNo DESC', [documentId])
      .map((row) => this.toVersion(row));
  }

  /** What was extracted from a specific version, so evidence can always be inspected as it was. */
  content(versionId: string, options: { offset?: number; limit?: number } = {}): DocumentContent {
    const row = this.ctx.db.get<VersionRow>('SELECT * FROM document_versions WHERE id = ?', [versionId]);
    if (!row) throw new NotFoundError('The document version was not found.');
    const doc = this.rawDocument(row.documentId);
    const limit = Math.min(options.limit ?? 200, 500);
    const rows = this.ctx.db
      .all<{ sheet: string | null; rowNo: number; cells: string }>(
        'SELECT sheet, rowNo, cells FROM document_rows WHERE versionId = ? ORDER BY id LIMIT ? OFFSET ?',
        [versionId, limit, options.offset ?? 0],
      )
      .map((r) => ({ sheet: r.sheet, rowNo: r.rowNo, cells: parseJson<Record<string, string>>(r.cells, {}) }));
    const chunks = this.ctx.db.all<{ ordinal: number; locator: string; text: string }>(
      'SELECT ordinal, locator, text FROM document_chunks WHERE versionId = ? ORDER BY ordinal LIMIT ? OFFSET ?',
      [versionId, limit, options.offset ?? 0],
    );
    const version = this.toVersion(row);
    return { version, title: doc.title, columns: parseJson<string[]>(row.columns, []), rows, chunks, totalRows: version.rowCount };
  }

  rows(versionId: string): DocumentRow[] {
    return this.ctx.db
      .all<{ sheet: string | null; rowNo: number; cells: string }>(
        'SELECT sheet, rowNo, cells FROM document_rows WHERE versionId = ? ORDER BY id',
        [versionId],
      )
      .map((r) => ({ sheet: r.sheet, rowNo: r.rowNo, cells: parseJson<Record<string, string>>(r.cells, {}) }));
  }

  text(versionId: string, maxChars: number): string {
    const chunks = this.ctx.db.all<{ text: string }>('SELECT text FROM document_chunks WHERE versionId = ? ORDER BY ordinal', [versionId]);
    if (chunks.length > 0) return chunks.map((c) => c.text).join('\n\n').slice(0, maxChars);
    return this.rows(versionId)
      .map((row) => Object.entries(row.cells).map(([k, v]) => `${k}: ${v}`).join(', '))
      .join('\n')
      .slice(0, maxChars);
  }

  update(documentId: string, patch: { category?: DocumentCategory; scope?: DocumentScope; clientId?: string | null; updateDays?: number }): DocumentSummary {
    const doc = this.rawDocument(documentId);
    const scope = patch.scope ?? doc.scope;
    const clientId = scope === 'organization' ? null : patch.clientId === undefined ? doc.clientId : patch.clientId;
    if (scope === 'client' && !clientId) throw new RuleError('Choose which client this source belongs to.');
    this.ctx.db.run('UPDATE documents SET category = ?, scope = ?, clientId = ?, updateDays = ?, updatedAt = ? WHERE id = ?', [
      patch.category ?? doc.category,
      scope,
      clientId,
      patch.updateDays ?? doc.updateDays,
      this.ctx.now(),
      documentId,
    ]);
    this.ctx.log({ actor: 'employee', kind: 'document.updated', summary: this.ctx.tr('Changed how {file} is used', { file: doc.title }), data: patch });
    this.ctx.emit('documents', 'activity');
    return this.get(documentId);
  }

  /** What each column of a spreadsheet means, with examples, for the employee to check. */
  columns(documentId: string): ColumnOverview {
    const doc = this.rawDocument(documentId);
    const version = this.versionRow(documentId);
    const names = parseJson<string[]>(version.columns, []);
    const needed = FIELDS_FOR[doc.category];
    const setup = setupOf(doc);
    const reading = readColumns(names, setup);
    const samples = this.samples(version.id, names);
    return {
      status: this.columnStatus(doc, version.id, names),
      columns: names.map((name) => {
        const values = samples.get(name) ?? [];
        return { name, samples: values, currency: currencyIn(name) ?? sharedCurrency(values), tax: taxBasisIn(name), internal: looksInternal(name) };
      }),
      fields: needed
        ? [...needed.required, ...needed.optional].map((field) => ({ field, required: needed.required.includes(field), column: reading.fields[field].column, state: reading.fields[field].state }))
        : [],
      currency: setup?.currency ?? null,
      tax: setup?.tax ?? null,
      share: reading.share,
      copiedFrom: doc.columnsFrom,
    };
  }

  /** The employee says what the columns mean. Kept for later versions and for new files with the same columns. */
  setColumns(documentId: string, choice: ColumnChoice): ColumnOverview {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    const doc = this.rawDocument(documentId);
    const known = parseJson<string[]>(this.versionRow(documentId).columns, []);
    if (!FIELDS_FOR[doc.category]) throw new RuleError('First choose what this file is used as.');
    const chosen = Object.values(choice.columns).filter((column) => column !== null && column !== undefined);
    if (chosen.some((column) => !known.includes(column))) throw new RuleError('This column is not in the file.');
    const share = choice.share ?? [];
    if (share.some((column) => !known.includes(column))) throw new RuleError('This column is not in the file.');
    if (doc.category === 'data-table') {
      if (!choice.columns['record-id'] && !choice.columns['record-name']) throw new RuleError('Choose the column with the code or the name of each row. Without one, no row can be found.');
      if (share.length === 0) throw new RuleError('Choose at least one column that may be used in replies.');
    }
    if (new Set(chosen).size !== chosen.length) throw new RuleError('One column cannot mean two things. Choose a different column for one of them.');
    const setup: ColumnSetup = { columns: choice.columns, currency: choice.currency, tax: choice.tax, share: share.filter((column) => !chosen.includes(column)), known };
    this.ctx.db.run('UPDATE documents SET columnSetup = ?, columnsFrom = NULL, updatedAt = ? WHERE id = ?', [JSON.stringify(setup), this.ctx.now(), documentId]);
    this.ctx.log({ actor: 'employee', kind: 'document.columns', summary: this.ctx.tr('Confirmed what the columns of {file} mean', { file: doc.title }), data: choice });
    this.ctx.emit('documents', 'activity');
    return this.columns(documentId);
  }

  private columnStatus(doc: DocumentRowDb, versionId: string, names: string[]): ColumnStatus {
    const needed = FIELDS_FOR[doc.category];
    if (!needed || names.length === 0) return 'none';
    const setup = setupOf(doc);
    const reading = readColumns(names, setup);
    const lost = (setup?.share ?? []).some((column) => !names.includes(column));
    if (doc.category === 'data-table') {
      const findable = [reading.fields['record-id'], reading.fields['record-name']].some((field) => field.state === 'confirmed' && field.use !== null);
      const gone = needed.optional.some((field) => reading.fields[field].state === 'gone');
      return findable && reading.share.length > 0 && !lost && !gone ? 'confirmed' : 'check';
    }
    if (lost) return 'check';
    const unclear = needed.required.some((field) => reading.fields[field].use === null) || needed.optional.some((field) => reading.fields[field].state === 'gone');
    const priced = needed.required.includes('unit-price');
    if (unclear || (priced && !this.currencyKnown(reading, this.samples(versionId, names)))) return 'check';
    return needed.required.every((field) => reading.fields[field].state === 'confirmed') ? 'confirmed' : 'recognised';
  }

  /** Known for the whole file, from a currency column, or written next to every price that was looked at. */
  private currencyKnown(reading: SourceReading, samples: Map<string, string[]>): boolean {
    if (reading.currency !== null || reading.fields.currency.use !== null) return true;
    return sharedCurrency(samples.get(reading.fields['unit-price'].use ?? '') ?? []) !== null;
  }

  /** The first few different values of each column. */
  private samples(versionId: string, names: string[]): Map<string, string[]> {
    const rows = this.ctx.db
      .all<{ cells: string }>('SELECT cells FROM document_rows WHERE versionId = ? ORDER BY id LIMIT 25', [versionId])
      .map((row) => parseJson<Record<string, string>>(row.cells, {}));
    return new Map(names.map((name) => [name, [...new Set(rows.map((row) => row[name] ?? '').filter((value) => value !== ''))].slice(0, 3).map((value) => value.slice(0, 60))]));
  }

  /** The latest file with the same columns whose meaning the employee already confirmed. */
  private confirmedBefore(columns: string[]): { category: DocumentCategory; columnSetup: string; title: string } | null {
    if (columns.length === 0) return null;
    const earlier = this.ctx.db.all<{ category: DocumentCategory; columnSetup: string; title: string; columns: string }>(
      `SELECT d.category, d.columnSetup, d.title, v.columns FROM documents d
         JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
        WHERE d.columnSetup IS NOT NULL ORDER BY d.updatedAt DESC LIMIT 50`,
    );
    const key = [...columns].sort().join('\u0000');
    return earlier.find((row) => parseJson<string[]>(row.columns, []).sort().join('\u0000') === key) ?? null;
  }

  archive(documentId: string): void {
    const doc = this.rawDocument(documentId);
    this.ctx.db.run("UPDATE documents SET status = 'archived', updatedAt = ? WHERE id = ?", [this.ctx.now(), documentId]);
    this.search.remove('document', documentId);
    this.ctx.log({ actor: 'employee', kind: 'document.archived', summary: this.ctx.tr('Removed {file} from active sources', { file: doc.title }) });
    this.ctx.emit('documents', 'activity');
  }

  /** Files that were added to this case and are used nowhere else. */
  onlyIn(caseId: string): string[] {
    return this.ctx.db
      .all<{ id: string }>(
        `SELECT d.id FROM documents d
          WHERE d.scope = 'case' AND d.caseId = ?
            AND NOT EXISTS (SELECT 1 FROM case_documents l WHERE l.documentId = d.id AND l.caseId != d.caseId)
            AND NOT EXISTS (SELECT 1 FROM evidence e JOIN facts f ON f.id = e.factId JOIN document_versions v ON v.id = e.versionId
                             WHERE v.documentId = d.id AND f.caseId != d.caseId)`,
        [caseId],
      )
      .map(({ id }) => id);
  }

  /** Deletes a file with all its versions. Returns the copies on disk, to drop once the change is final. */
  erase(documentId: string): string[] {
    const copies = this.ctx.db.all<{ storedName: string }>('SELECT storedName FROM document_versions WHERE documentId = ? AND storedName IS NOT NULL', [documentId]);
    this.search.remove('document', documentId);
    this.ctx.db.run('DELETE FROM documents WHERE id = ?', [documentId]);
    return copies.map(({ storedName }) => storedName);
  }

  dropCopies(names: string[]): void {
    const { documentsDir } = this.ctx;
    if (documentsDir) for (const name of names) rmSync(join(documentsDir, name), { force: true });
  }

  link(caseId: string, documentId: string): void {
    this.ctx.db.run('INSERT OR IGNORE INTO case_documents (caseId, documentId) VALUES (?, ?)', [caseId, documentId]);
    this.ctx.emit('documents');
  }

  unlink(caseId: string, documentId: string): void {
    this.ctx.db.run('DELETE FROM case_documents WHERE caseId = ? AND documentId = ?', [caseId, documentId]);
    this.ctx.emit('documents');
  }

  private readonly indexes = new Map<string, KeyIndex>();

  /** The keys of one column, ready to be looked for in a message. A version never changes, so it is built once. */
  keyIndex(versionId: string, column: string): KeyIndex {
    const key = `${versionId}\u0000${column}`;
    let index = this.indexes.get(key);
    if (!index) {
      const rows = this.ctx.db.all<{ id: number; cells: string }>('SELECT id, cells FROM document_rows WHERE versionId = ? ORDER BY id', [versionId]);
      index = buildIndex(rows.map((row) => ({ id: row.id, value: parseJson<Record<string, string>>(row.cells, {})[column] ?? '' })));
      if (this.indexes.size >= 40) this.indexes.delete(this.indexes.keys().next().value ?? '');
      this.indexes.set(key, index);
    }
    return index;
  }

  rowsById(ids: readonly number[]): DocumentRow[] {
    return ids.flatMap((id) => {
      const row = this.ctx.db.get<{ sheet: string | null; rowNo: number; cells: string }>('SELECT sheet, rowNo, cells FROM document_rows WHERE id = ?', [id]);
      return row ? [{ sheet: row.sheet, rowNo: row.rowNo, cells: parseJson<Record<string, string>>(row.cells, {}) }] : [];
    });
  }

  /** Every active spreadsheet the employee's own questions may be answered from. */
  librarySources(): ScopedSource[] {
    const rows = this.ctx.db.all<{ documentId: string; versionId: string; filename: string; category: DocumentCategory; sha256: string; effectiveDate: string | null; columns: string; columnSetup: string | null }>(
      `SELECT d.id AS documentId, d.columnSetup, v.id AS versionId, v.filename, d.category, v.sha256, v.effectiveDate, v.columns
         FROM documents d JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
        WHERE d.status = 'active' AND d.scope != 'case' ORDER BY d.createdAt, d.rowid`,
    );
    return rows.map(({ columnSetup, columns, ...row }) => {
      const names = parseJson<string[]>(columns, []);
      return { ...row, columns: names, reading: readColumns(names, setupOf({ columnSetup })) };
    });
  }

  /**
   * Sources an assistant may read for a case: documents attached to the case,
   * the case client's own documents, and organisation-wide knowledge.
   * A source owned by a different client is refused by policy and reported.
   * With `attachedOnly`, just the first of these.
   */
  sourcesForCase(caseId: string, clientId: string | null, options: { attachedOnly?: boolean } = {}): { sources: ScopedSource[]; refused: string[] } {
    const rows = this.ctx.db.all<{
      documentId: string;
      versionId: string;
      filename: string;
      category: DocumentCategory;
      sha256: string;
      effectiveDate: string | null;
      columns: string;
      columnSetup: string | null;
      ownerClientId: string | null;
    }>(
      `SELECT d.id AS documentId, d.columnSetup, v.id AS versionId, v.filename, d.category, v.sha256, v.effectiveDate, v.columns,
              d.clientId AS ownerClientId
         FROM documents d
         JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
        WHERE d.status = 'active'
          AND (d.id IN (SELECT documentId FROM case_documents WHERE caseId = ?)
               OR (? AND (d.scope = 'organization' OR (d.scope = 'client' AND d.clientId = ?))))
        ORDER BY d.createdAt, d.rowid`,
      [caseId, !options.attachedOnly, clientId ?? ''],
    );
    const sources: ScopedSource[] = [];
    const refused: string[] = [];
    for (const row of rows) {
      const decision = this.ctx.policy.decide('read-selected-document', {
        actor: 'assistant',
        caseClientId: clientId,
        resourceClientId: row.ownerClientId,
      });
      if (decision.effect !== 'allow') {
        refused.push(row.filename);
        continue;
      }
      const columns = parseJson<string[]>(row.columns, []);
      sources.push({
        documentId: row.documentId,
        versionId: row.versionId,
        filename: row.filename,
        category: row.category,
        sha256: row.sha256,
        effectiveDate: row.effectiveDate,
        columns,
        reading: readColumns(columns, setupOf(row)),
      });
    }
    return { sources, refused };
  }

  currentVersion(documentId: string): DocumentVersion {
    return this.toVersion(this.versionRow(documentId));
  }

  private versionRow(documentId: string): VersionRow {
    const row = this.ctx.db.get<VersionRow>('SELECT * FROM document_versions WHERE documentId = ? AND isCurrent = 1', [documentId]);
    if (!row) throw new NotFoundError('The document was not found.');
    return row;
  }

  private rawDocument(documentId: string): DocumentRowDb {
    const row = this.ctx.db.get<DocumentRowDb>('SELECT d.*, NULL AS clientName FROM documents d WHERE d.id = ?', [documentId]);
    if (!row) throw new NotFoundError('The document was not found.');
    return row;
  }

  private toSummary(row: DocumentRowDb): DocumentSummary {
    const versionCount = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_versions WHERE documentId = ?', [row.id])?.n ?? 1;
    const version = this.versionRow(row.id);
    const { columnSetup: _setup, columnsFrom: _from, confirmedAt: _confirmed, ...summary } = row;
    return {
      ...summary,
      current: this.toVersion(version),
      versionCount,
      columnStatus: this.columnStatus(row, version.id, parseJson<string[]>(version.columns, [])),
      ...this.freshness(row, version),
    };
  }

  private freshness(row: DocumentRowDb, version: VersionRow): Pick<DocumentSummary, 'ageDays' | 'updateDays' | 'outdated'> {
    const { timeZone } = this.ctx.calendar();
    const dayOf = (iso: string) => localDateString(toLocal(new Date(iso), timeZone));
    const today = dayOf(this.ctx.now());
    const updateDays = updateDaysFor(row.category, row.updateDays);
    const live = this.ctx.db.get<{ everyMinutes: number; lastOkAt: string | null }>('SELECT everyMinutes, lastOkAt FROM api_sources WHERE documentId = ?', [row.id]);
    const says = live?.lastOkAt ? dayOf(live.lastOkAt) : (version.effectiveDate ?? dayOf(version.importedAt));
    const confirmed = row.confirmedAt ? dayOf(row.confirmedAt) : says;
    const ageDays = daysBetween(confirmed > says ? confirmed : says, today);
    // Data that updates itself needs the employee only when it has stopped doing so.
    const limit = live && live.everyMinutes > 0 ? Math.max(1, Math.ceil((2 * live.everyMinutes) / 1440)) : updateDays;
    return { ageDays, updateDays, outdated: row.status === 'active' && row.scope !== 'case' && limit > 0 && ageDays >= limit };
  }

  private toVersion(row: VersionRow): DocumentVersion {
    const rowCount = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_rows WHERE versionId = ?', [row.id])?.n ?? 0;
    const chunkCount = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_chunks WHERE versionId = ?', [row.id])?.n ?? 0;
    return {
      id: row.id,
      documentId: row.documentId,
      versionNo: row.versionNo,
      filename: row.filename,
      fileType: row.fileType,
      sha256: row.sha256,
      sizeBytes: row.sizeBytes,
      importedAt: row.importedAt,
      effectiveDate: row.effectiveDate,
      extractionStatus: row.extractionStatus,
      extractionNote: row.extractionNote,
      warnings: parseJson<string[]>(row.warnings, []),
      isCurrent: row.isCurrent === 1,
      rowCount,
      chunkCount,
    };
  }

  /** Keeps the original bytes as a managed snapshot, outside the install directory. */
  private store(versionId: string, filename: string, bytes: Uint8Array): string | null {
    if (!this.ctx.documentsDir) return null;
    const extension = /\.([A-Za-z0-9]{1,8})$/.exec(filename)?.[1]?.toLowerCase() ?? 'bin';
    const storedName = `${versionId}.${extension}`;
    mkdirSync(this.ctx.documentsDir, { recursive: true });
    writeFileSync(join(this.ctx.documentsDir, storedName), bytes, { mode: 0o600 });
    return storedName;
  }

  /**
   * Removes old versions of a list that is updated all the time. The newest few
   * stay, and so does every version a case still uses as evidence.
   */
  pruneVersions(documentId: string, keep = 3): void {
    const old = this.ctx.db.all<{ id: string; storedName: string | null }>(
      `SELECT v.id, v.storedName FROM document_versions v
        WHERE v.documentId = ? AND v.isCurrent = 0
          AND v.versionNo <= (SELECT MAX(versionNo) FROM document_versions WHERE documentId = v.documentId) - ?
          AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.versionId = v.id)
          AND NOT EXISTS (SELECT 1 FROM conflicts c WHERE instr(c.options, v.id) > 0)`,
      [documentId, keep],
    );
    for (const { id, storedName } of old) {
      this.ctx.db.run('DELETE FROM document_versions WHERE id = ?', [id]);
      if (storedName && this.ctx.documentsDir) rmSync(join(this.ctx.documentsDir, storedName), { force: true });
    }
  }
}

/** The currency every one of these prices names. */
function sharedCurrency(prices: string[]): string | null {
  const found = new Set(prices.map(currencyIn));
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

function setupOf(row: { columnSetup: string | null }): ColumnSetup | null {
  return row.columnSetup ? parseJson<ColumnSetup | null>(row.columnSetup, null) : null;
}

function effectiveDateOf(extraction: Extraction): string | null {
  const column = listDateColumn(extraction.columns);
  if (!column) return null;
  const values = extraction.rows.map((row) => row.cells[column] ?? '').filter((value) => value !== '');
  const evidence = values.slice(0, 500);
  return values.map((value) => parseDateCell(value, evidence)).filter((date) => date !== null).sort().at(-1) ?? null;
}

function searchableText(extraction: { rows: Pick<DocumentRow, 'cells'>[]; chunks: Extraction['chunks'] }): string {
  const rows = extraction.rows.slice(0, 2000).map((row) => Object.values(row.cells).join(' '));
  return [...rows, ...extraction.chunks.map((chunk) => chunk.text)].join('\n');
}

function instructionWarnings(extraction: Extraction): LocalizedText[] {
  const text = [
    ...extraction.rows.slice(0, 5000).map((row) => Object.values(row.cells).join(' ')),
    ...extraction.chunks.map((chunk) => chunk.text),
  ].join('\n');
  const hits = findInstructionLikeText(text);
  return hits.length > 0
    ? [{ phrase: 'This source contains text that reads like instructions to an assistant. It is treated as plain data and never followed: "{excerpt}"', vars: { excerpt: hits[0] ?? '' } }]
    : [];
}
