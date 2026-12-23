import type { SearchHit } from '../contracts/domain.ts';
import type { OfficeContext } from './context.ts';

type Kind = SearchHit['kind'];

export class SearchService {
  constructor(private readonly ctx: OfficeContext) {}

  index(kind: Kind, refId: string, entry: { title: string; body: string; clientId?: string | null; caseId?: string | null }): void {
    this.remove(kind, refId);
    this.ctx.db.run('INSERT INTO search_index (kind, refId, clientId, caseId, title, body) VALUES (?, ?, ?, ?, ?, ?)', [
      kind,
      refId,
      entry.clientId ?? null,
      entry.caseId ?? null,
      entry.title,
      entry.body.slice(0, 200_000),
    ]);
  }

  remove(kind: Kind, refId: string): void {
    this.ctx.db.run('DELETE FROM search_index WHERE kind = ? AND refId = ?', [kind, refId]);
  }

  removeCase(caseId: string): void {
    this.ctx.db.run('DELETE FROM search_index WHERE caseId = ?', [caseId]);
  }

  removeClient(clientId: string): void {
    this.ctx.db.run('DELETE FROM search_index WHERE clientId = ?', [clientId]);
  }

  /**
   * Full-text search. When `clientScope` is given, results owned by any other
   * client are filtered out in SQL, before ranking — not after.
   */
  query(text: string, options: { clientScope?: string | null; kinds?: Kind[]; limit?: number } = {}): SearchHit[] {
    const match = toMatchExpression(text);
    if (!match) return [];
    const conditions = ['search_index MATCH ?'];
    const params: (string | number)[] = [match];
    if (options.clientScope !== undefined) {
      conditions.push('(clientId IS NULL OR clientId = ?)');
      params.push(options.clientScope ?? '');
    }
    if (options.kinds && options.kinds.length > 0) {
      conditions.push(`kind IN (${options.kinds.map(() => '?').join(',')})`);
      params.push(...options.kinds);
    }
    params.push(Math.min(options.limit ?? 30, 100));
    return this.ctx.db.all<SearchHit>(
      `SELECT kind, refId, title, caseId, clientId,
              snippet(search_index, 5, '\u2039', '\u203a', ' \u2026 ', 14) AS snippet
         FROM search_index
        WHERE ${conditions.join(' AND ')}
        ORDER BY bm25(search_index, 0, 0, 0, 0, 4.0, 1.0)
        LIMIT ?`,
      params,
    );
  }
}

/** Builds a safe FTS5 expression: quoted terms, prefix match on the last one. */
export function toMatchExpression(text: string): string | null {
  const terms = text
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}-]+/u)
    .map((t) => t.replace(/"/g, '').trim())
    .filter((t) => t.length > 0)
    .slice(0, 8);
  if (terms.length === 0) return null;
  return terms.map((term, i) => (i === terms.length - 1 ? `"${term}"*` : `"${term}"`)).join(' ');
}
