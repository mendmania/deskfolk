import { LocalizedError, type Vars } from '../i18n/index.ts';

export interface LocalizedText {
  phrase: string;
  vars?: Vars;
}
import type { FileType } from '../contracts/domain.ts';

export interface ExtractedRow {
  sheet: string | null;
  /** Row number as a person sees it in the file: the header is row 1. */
  rowNo: number;
  cells: Record<string, string>;
}

export interface ExtractedChunk {
  ordinal: number;
  locator: string;
  text: string;
}

export interface Extraction {
  fileType: FileType;
  columns: string[];
  rows: ExtractedRow[];
  chunks: ExtractedChunk[];
  /** Phrases, translated when the document is stored for the employee. */
  warnings: LocalizedText[];
  status: 'ok' | 'partial';
  note: string | null;
}

export const LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxRows: 50_000,
  maxColumns: 200,
  maxCellChars: 10_000,
  maxUncompressedBytes: 80 * 1024 * 1024,
  maxCompressionRatio: 200,
  maxChunkChars: 1_800,
  maxTextChars: 2_000_000,
} as const;

export class DocumentRejectedError extends LocalizedError {
  constructor(phrase: string, vars?: Vars) {
    super(phrase, vars);
    this.name = 'DocumentRejectedError';
  }
}

const FORMULA_START = /^[=+\-@]/;

/**
 * Spreadsheet cells are data, never formulas. A cell that looks like a formula
 * is kept as literal text and reported, and is never evaluated.
 */
export function looksLikeFormula(value: string): boolean {
  if (!FORMULA_START.test(value)) return false;
  // Plain negative or signed numbers are ordinary values.
  return !/^[+-]?\d+(?:[.,]\d+)?$/.test(value);
}

export function clipCell(value: string): string {
  return value.length > LIMITS.maxCellChars ? value.slice(0, LIMITS.maxCellChars) : value;
}

/**
 * Company files often start with a title, a date or an empty line. The header
 * is the first row that is about as wide as the table itself.
 */
export function headerIndex(rows: readonly (readonly string[])[]): number {
  const filled = rows.slice(0, 30).map((row) => row.filter((value) => value.trim() !== '').length);
  const widest = Math.max(0, ...filled);
  const index = filled.findIndex((count) => count > 0 && count >= Math.max(widest * 0.6, Math.min(widest, 2)));
  return index;
}

export function uniqueColumns(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((raw, index) => {
    const base = raw.trim() || `column_${index + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}
