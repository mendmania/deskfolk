import { unzipSync, strFromU8 } from 'fflate';
import {
  DocumentRejectedError,
  LIMITS,
  clipCell,
  looksLikeFormula,
  uniqueColumns,
  type ExtractedRow,
  type Extraction,
  type LocalizedText,
} from './types.ts';

/**
 * A deliberately small XLSX reader.
 *
 * It reads stored cell values only. Formulas are never evaluated (the cached
 * value is used and the cell is reported), macros and external links are
 * ignored and reported, and archive sizes are checked before inflating so a
 * decompression bomb is rejected.
 */
export function extractXlsx(bytes: Uint8Array): Extraction {
  const warnings: LocalizedText[] = [];
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        total += file.originalSize;
        if (total > LIMITS.maxUncompressedBytes) {
          throw new DocumentRejectedError('The workbook expands to an unreasonable size and was rejected.');
        }
        if (file.size > 0 && file.originalSize / file.size > LIMITS.maxCompressionRatio && file.originalSize > 1_000_000) {
          throw new DocumentRejectedError('The workbook contains suspiciously compressed content and was rejected.');
        }
        if (/vbaProject\.bin$/i.test(file.name)) {
          warnings.push({ phrase: 'The workbook contains macros. They were ignored and never run.' });
          return false;
        }
        if (/^xl\/externalLinks\//i.test(file.name)) {
          if (!warnings.some((w) => w.phrase.includes('external'))) {
            warnings.push({ phrase: 'The workbook links to external files. Those links were ignored.' });
          }
          return false;
        }
        return /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(file.name);
      },
    });
  } catch (error) {
    if (error instanceof DocumentRejectedError) throw error;
    throw new DocumentRejectedError('The file is not a readable Excel workbook.');
  }

  const workbookXml = read(files, 'xl/workbook.xml');
  if (!workbookXml) throw new DocumentRejectedError('The file is not a readable Excel workbook.');

  const shared = parseSharedStrings(read(files, 'xl/sharedStrings.xml') ?? '');
  const targets = parseRelationships(read(files, 'xl/_rels/workbook.xml.rels') ?? '');
  const sheets = [...workbookXml.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({
    name: decode(attr(m[0], 'name') ?? 'Sheet'),
    rid: attr(m[0], 'r:id') ?? '',
  }));

  const rows: ExtractedRow[] = [];
  let columns: string[] = [];
  let formulas = 0;

  for (const [sheetIndex, sheet] of sheets.entries()) {
    const target = targets.get(sheet.rid) ?? `worksheets/sheet${sheetIndex + 1}.xml`;
    const xml = read(files, `xl/${target.replace(/^\/?xl\//, '')}`);
    if (!xml) continue;
    const grid = parseSheet(xml, shared, () => (formulas += 1));
    const headerRow = grid.find((row) => row.values.some((v) => v !== ''));
    if (!headerRow) continue;
    const sheetColumns = uniqueColumns(headerRow.values);
    if (sheetColumns.length > LIMITS.maxColumns) {
      throw new DocumentRejectedError('Sheet "{sheet}" has more than {n} columns.', { sheet: sheet.name, n: LIMITS.maxColumns });
    }
    if (sheetIndex === 0 || columns.length === 0) columns = sheetColumns;
    for (const row of grid) {
      if (row.rowNo <= headerRow.rowNo || row.values.every((v) => v === '')) continue;
      const cells: Record<string, string> = {};
      sheetColumns.forEach((column, c) => (cells[column] = clipCell(row.values[c] ?? '')));
      rows.push({ sheet: sheet.name, rowNo: row.rowNo, cells });
      if (rows.length > LIMITS.maxRows) throw new DocumentRejectedError('The workbook has more than {n} rows.', { n: LIMITS.maxRows });
    }
  }

  if (formulas > 0) {
    warnings.push({ phrase: '{n} cell(s) contain formulas. The last saved value is shown; nothing was recalculated.', vars: { n: formulas } });
  }
  if (rows.length === 0) warnings.push({ phrase: 'No data rows were found.' });

  return { fileType: 'xlsx', columns, rows, chunks: [], warnings, status: rows.length > 0 ? 'ok' : 'partial', note: null };
}

function read(files: Record<string, Uint8Array>, name: string): string | null {
  const key = Object.keys(files).find((k) => k.toLowerCase() === name.toLowerCase());
  return key && files[key] ? strFromU8(files[key]) : null;
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? (match[1] ?? null) : null;
}

function decode(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((si) =>
    [...(si[1] ?? '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1] ?? '')).join(''),
  );
}

function parseRelationships(xml: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(match[0], 'Id');
    const target = attr(match[0], 'Target');
    if (id && target) map.set(id, target);
  }
  return map;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function parseSheet(xml: string, shared: string[], onFormula: () => void): { rowNo: number; values: string[] }[] {
  const result: { rowNo: number; values: string[] }[] = [];
  let fallbackRow = 0;
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    fallbackRow += 1;
    const rowNo = Number(attr(`<row ${rowMatch[1] ?? ''}>`, 'r') ?? fallbackRow);
    const values: string[] = [];
    let fallbackColumn = 0;
    for (const cell of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c ${cell[1] ?? ''}>`;
      const ref = attr(tag, 'r');
      const index = ref ? columnIndex(ref) : fallbackColumn;
      fallbackColumn = index + 1;
      if (index >= LIMITS.maxColumns) continue;
      const inner = cell[2] ?? '';
      const type = attr(tag, 't');
      if (/<f\b/.test(inner)) onFormula();
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '';
      let value: string;
      if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') {
        value = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1] ?? '')).join('');
      } else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else value = decode(raw);
      if (looksLikeFormula(value)) onFormula();
      values[index] = value.trim();
    }
    for (let i = 0; i < values.length; i += 1) values[i] ??= '';
    result.push({ rowNo, values });
  }
  return result;
}
