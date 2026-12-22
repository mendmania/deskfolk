import { DocumentRejectedError, LIMITS, clipCell, looksLikeFormula, type ExtractedRow, type Extraction, type LocalizedText } from './types.ts';

/** JSON with every number kept exactly as written, so "18.40" and a 19-digit id survive. */
export type JsonValue = string | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

const MAX_DEPTH = 5;
/** These names would change the object itself instead of adding a value to it. */
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

export function parseExactJson(text: string): JsonValue {
  const keepNumbers = (_key: string, value: unknown, context?: { source?: string }) => (typeof value === 'number' ? (context?.source ?? String(value)) : value);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''), keepNumbers as Parameters<typeof JSON.parse>[1]) as JsonValue;
  } catch {
    throw new DocumentRejectedError('This is not valid JSON.');
  }
}

export function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface JsonList {
  /** Where the list is, such as "data.products". Empty when the whole response is the list. */
  path: string;
  records: JsonObject[];
}

/** Every list of records in a response, the longest first. */
export function listsIn(value: JsonValue): JsonList[] {
  const found: JsonList[] = [];
  const visit = (node: JsonValue, path: string[]) => {
    if (Array.isArray(node)) {
      const records = node.filter(isObject);
      if (records.length > 0 && records.length === node.length) found.push({ path: path.join('.'), records });
      return;
    }
    if (!isObject(node) || path.length >= MAX_DEPTH) return;
    for (const [key, child] of Object.entries(node)) visit(child, [...path, key]);
  };
  visit(value, []);
  return found.sort((a, b) => b.records.length - a.records.length);
}

export function valueAt(value: JsonValue, path: string): JsonValue | undefined {
  return path === '' ? value : path.split('.').reduce<JsonValue | undefined>((node, key) => (isObject(node) && Object.hasOwn(node, key) ? node[key] : undefined), value);
}

/** One record as a table row: nested values become "price.amount", short lists are joined, lists of records are left out. */
function flatten(record: JsonObject, skipped: Set<string>): Record<string, string> {
  const cells: Record<string, string> = {};
  const add = (name: string, value: JsonValue, depth: number) => {
    if (Array.isArray(value)) {
      if (value.every((entry) => entry === null || typeof entry !== 'object')) cells[name] = clipCell(value.filter((entry) => entry !== null).join(', '));
      else skipped.add(name);
    } else if (isObject(value)) {
      if (depth >= MAX_DEPTH) skipped.add(name);
      else for (const [key, child] of Object.entries(value)) if (!UNSAFE.has(key)) add(name ? `${name}.${key}` : key, child, depth + 1);
    } else {
      cells[name] = value === null ? '' : clipCell(String(value).trim());
    }
  };
  add('', record, 0);
  return cells;
}

export function tableFrom(records: JsonObject[]): { columns: string[]; rows: ExtractedRow[]; warnings: LocalizedText[] } {
  if (records.length > LIMITS.maxRows) throw new DocumentRejectedError('The file has more than {n} rows.', { n: LIMITS.maxRows });
  const skipped = new Set<string>();
  const flat = records.map((record) => flatten(record, skipped));
  // The first record may lack a field that later ones have.
  const columns = [...new Set(flat.flatMap((cells) => Object.keys(cells)))];
  if (columns.length > LIMITS.maxColumns) throw new DocumentRejectedError('The file has more than {n} columns.', { n: LIMITS.maxColumns });
  let formulas = 0;
  const rows = flat.map((cells, index) => {
    for (const value of Object.values(cells)) if (looksLikeFormula(value)) formulas += 1;
    return { sheet: null, rowNo: index + 1, cells: Object.fromEntries(columns.map((column) => [column, cells[column] ?? ''])) };
  });
  const warnings: LocalizedText[] = [];
  if (skipped.size > 0) warnings.push({ phrase: 'Lists inside a record were left out: {names}.', vars: { names: [...skipped].slice(0, 5).join(', ') } });
  if (formulas > 0) warnings.push({ phrase: '{n} cell(s) look like formulas. They are kept as text and never calculated.', vars: { n: formulas } });
  return { columns, rows, warnings };
}

export function extractJson(text: string): Extraction {
  const [list, ...others] = listsIn(parseExactJson(text));
  if (!list) throw new DocumentRejectedError('No list of records was found in this file.');
  const { columns, rows, warnings } = tableFrom(list.records);
  if (others.length > 0) warnings.push({ phrase: 'The file holds several lists. The longest one, "{name}", was used.', vars: { name: list.path || '…' } });
  return { fileType: 'json', columns, rows, chunks: [], warnings, status: 'ok', note: null };
}
