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
import { sha256 } from '../domain/fingerprint.ts';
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
  /** Import as a new version of this document instead of a new source. */
  replaceDocumentId?: string;
}

export interface ScopedSource {
  documentId: string;
  versionId: string;
  filename: string;
  category: DocumentCategory;
  sha256: string;
  effectiveDate: string | null;
  columns: string[];
}

type VersionRow = Omit<DocumentVersion, 'warnings' | 'isCurrent' | 'rowCount' | 'chunkCount'> & {
  warnings: string;
  columns: string;
  isCurrent: number;
  storedName: string | null;
};

type DocumentRowDb = Omit<DocumentSummary, 'current' | 'versionCount' | 'clientName'> & { clientName: string | null };

const KEY_COLUMNS = ['sku', 'product_code', 'product code', 'code', 'article', 'item'];
const ORDER_COLUMNS = ['order_id', 'order id', 'order', 'order_number', 'po'];

export function findColumn(columns: readonly string[], candidates: readonly string[]): string | null {
  const lowered = columns.map((c) => c.trim().toLowerCase());
  for (const candidate of candidates) {
    const index = lowered.indexOf(candidate);
    if (index >= 0) return columns[index] ?? null;
  }
  return null;
}

/** Guesses what a spreadsheet is from its header. The employee can always change it. */
export function detectCategory(columns: readonly string[], filename: string): DocumentCategory {
  const has = (candidates: string[]) => findColumn(columns, candidates) !== null;
  if (has(ORDER_COLUMNS)) return 'order-list';
  if (has(KEY_COLUMNS) && has(['unit_price', 'price', 'unit price'])) return 'price-list';
  if (has(KEY_COLUMNS) && has(['available_units', 'available', 'stock', 'in_stock', 'quantity', 'qty'])) return 'stock-list';
  if (has(['shipping_rate', 'rate', 'shipping_cost']) || /shipping|freight|transport/i.test(filename)) return 'shipping-rates';
  if (/polic|procedure|sop/i.test(filename)) return 'policy';
  if (/template/i.test(filename)) return 'template';
  return 'other';
}

export class DocumentService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
    private readonly pdf?: PdfExtractor,
  ) {}

  async import(request: ImportRequest): Promise<{ document: DocumentSummary; unchanged: boolean }> {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    if (request.scope === 'client' && !request.clientId) throw new RuleError('Choose which client this source belongs to.');
    const filename = request.filename.replace(/[\\/]/g, '_').slice(0, 200);
    const extraction = await extractDocument(filename, request.bytes, this.pdf);
    const hash = sha256(request.bytes);

    if (request.replaceDocumentId) {
      const current = this.currentVersion(request.replaceDocumentId);
      if (current.sha256 === hash) return { document: this.get(request.replaceDocumentId), unchanged: true };
    }

    const now = this.ctx.now();
    const versionId = newId('ver');
    const documentId = request.replaceDocumentId ?? newId('doc');
    const warnings = [...extraction.warnings, ...instructionWarnings(extraction)].map((w) => this.ctx.tr(w.phrase, w.vars));
    const storedName = this.store(versionId, filename, request.bytes);

    this.ctx.db.tx(() => {
      let versionNo = 1;
      if (request.replaceDocumentId) {
        const doc = this.rawDocument(documentId);
        versionNo = (this.ctx.db.get<{ n: number }>('SELECT MAX(versionNo) AS n FROM document_versions WHERE documentId = ?', [documentId])?.n ?? 0) + 1;
        this.ctx.db.run('UPDATE document_versions SET isCurrent = 0 WHERE documentId = ?', [documentId]);
        this.ctx.db.run('UPDATE documents SET updatedAt = ?, title = ? WHERE id = ?', [now, filename, doc.id]);
      } else {
        this.ctx.db.run(
          'INSERT INTO documents (id, title, category, scope, clientId, caseId, status, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            documentId,
            filename,
            request.category ?? detectCategory(extraction.columns, filename),
            request.scope,
            request.scope === 'organization' ? null : (request.clientId ?? null),
            request.scope === 'case' ? (request.caseId ?? null) : null,
            'active',
            now,
            now,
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
          effectiveDateOf(extraction),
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
    return { document: this.get(documentId), unchanged: false };
  }

  list(filter: { caseId?: string; clientId?: string; includeArchived?: boolean } = {}): DocumentSummary[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (!filter.includeArchived) conditions.push("d.status = 'active'");
    if (filter.caseId) {
      conditions.push('d.id IN (SELECT documentId FROM case_documents WHERE caseId = ?)');
      params.push(filter.caseId);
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

  update(documentId: string, patch: { category?: DocumentCategory; scope?: DocumentScope; clientId?: string | null }): DocumentSummary {
    const doc = this.rawDocument(documentId);
    const scope = patch.scope ?? doc.scope;
    const clientId = scope === 'organization' ? null : patch.clientId === undefined ? doc.clientId : patch.clientId;
    if (scope === 'client' && !clientId) throw new RuleError('Choose which client this source belongs to.');
    this.ctx.db.run('UPDATE documents SET category = ?, scope = ?, clientId = ?, updatedAt = ? WHERE id = ?', [
      patch.category ?? doc.category,
      scope,
      clientId,
      this.ctx.now(),
      documentId,
    ]);
    this.ctx.log({ actor: 'employee', kind: 'document.updated', summary: this.ctx.tr('Changed how {file} is used', { file: doc.title }), data: patch });
    this.ctx.emit('documents', 'activity');
    return this.get(documentId);
  }

  archive(documentId: string): void {
    const doc = this.rawDocument(documentId);
    this.ctx.db.run("UPDATE documents SET status = 'archived', updatedAt = ? WHERE id = ?", [this.ctx.now(), documentId]);
    this.search.remove('document', documentId);
    this.ctx.log({ actor: 'employee', kind: 'document.archived', summary: this.ctx.tr('Removed {file} from active sources', { file: doc.title }) });
    this.ctx.emit('documents', 'activity');
  }

  link(caseId: string, documentId: string): void {
    this.ctx.db.run('INSERT OR IGNORE INTO case_documents (caseId, documentId) VALUES (?, ?)', [caseId, documentId]);
    this.ctx.emit('documents');
  }

  unlink(caseId: string, documentId: string): void {
    this.ctx.db.run('DELETE FROM case_documents WHERE caseId = ? AND documentId = ?', [caseId, documentId]);
    this.ctx.emit('documents');
  }

  /**
   * Sources an assistant may read for a case: documents attached to the case,
   * the case client's own documents, and organisation-wide knowledge.
   * A source owned by a different client is refused by policy and reported.
   */
  sourcesForCase(caseId: string, clientId: string | null): { sources: ScopedSource[]; refused: string[] } {
    const rows = this.ctx.db.all<{
      documentId: string;
      versionId: string;
      filename: string;
      category: DocumentCategory;
      sha256: string;
      effectiveDate: string | null;
      columns: string;
      ownerClientId: string | null;
    }>(
      `SELECT d.id AS documentId, v.id AS versionId, v.filename, d.category, v.sha256, v.effectiveDate, v.columns,
              d.clientId AS ownerClientId
         FROM documents d
         JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
        WHERE d.status = 'active'
          AND (d.scope = 'organization'
               OR d.id IN (SELECT documentId FROM case_documents WHERE caseId = ?)
               OR (d.scope = 'client' AND d.clientId = ?))
        ORDER BY d.createdAt, d.rowid`,
      [caseId, clientId ?? ''],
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
      sources.push({
        documentId: row.documentId,
        versionId: row.versionId,
        filename: row.filename,
        category: row.category,
        sha256: row.sha256,
        effectiveDate: row.effectiveDate,
        columns: parseJson<string[]>(row.columns, []),
      });
    }
    return { sources, refused };
  }

  currentVersion(documentId: string): DocumentVersion {
    const row = this.ctx.db.get<VersionRow>('SELECT * FROM document_versions WHERE documentId = ? AND isCurrent = 1', [documentId]);
    if (!row) throw new NotFoundError('The document was not found.');
    return this.toVersion(row);
  }

  private rawDocument(documentId: string): DocumentRowDb {
    const row = this.ctx.db.get<DocumentRowDb>('SELECT d.*, NULL AS clientName FROM documents d WHERE d.id = ?', [documentId]);
    if (!row) throw new NotFoundError('The document was not found.');
    return row;
  }

  private toSummary(row: DocumentRowDb): DocumentSummary {
    const versionCount = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM document_versions WHERE documentId = ?', [row.id])?.n ?? 1;
    return { ...row, current: this.currentVersion(row.id), versionCount };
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

  /** Deletes stored snapshots that no version refers to any more. */
  removeOrphanedSnapshot(storedName: string): void {
    if (this.ctx.documentsDir) rmSync(join(this.ctx.documentsDir, storedName), { force: true });
  }
}

function effectiveDateOf(extraction: Extraction): string | null {
  const column = findColumn(extraction.columns, ['as_of', 'as of', 'effective_date', 'valid_from', 'date']);
  if (!column) return null;
  const dates = extraction.rows.map((row) => row.cells[column] ?? '').filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
  return dates.sort().at(-1) ?? null;
}

function searchableText(extraction: Extraction): string {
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
