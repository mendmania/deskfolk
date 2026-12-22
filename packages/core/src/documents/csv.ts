import { DocumentRejectedError, LIMITS, clipCell, looksLikeFormula, uniqueColumns, type Extraction, type LocalizedText } from './types.ts';

/** RFC 4180 parser with hard limits. Returns raw records including the header. */
export function parseCsvRecords(text: string, delimiter = ','): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
    if (records.length > LIMITS.maxRows + 1) {
      throw new DocumentRejectedError('The file has more than {n} rows.', { n: LIMITS.maxRows });
    }
  };

  while (i < source.length) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else {
        field += char;
      }
      i += 1;
      continue;
    }
    if (char === '"' && field === '') quoted = true;
    else if (char === delimiter) endField();
    else if (char === '\n') endRecord();
    else if (char === '\r') {
      if (source[i + 1] === '\n') i += 1;
      endRecord();
    } else field += char;
    i += 1;
  }
  if (quoted) throw new DocumentRejectedError('The file has an unterminated quoted value.');
  if (field !== '' || record.length > 0) endRecord();
  return records;
}

function detectDelimiter(firstLine: string): string {
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length - 1] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0] && counts[0][1] > 0 ? counts[0][0] : ',';
}

export function extractCsv(text: string): Extraction {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const records = parseCsvRecords(text, detectDelimiter(firstLine));
  const [header, ...body] = records;
  if (!header) throw new DocumentRejectedError('The file is empty.');
  if (header.length > LIMITS.maxColumns) {
    throw new DocumentRejectedError('The file has more than {n} columns.', { n: LIMITS.maxColumns });
  }
  const columns = uniqueColumns(header);
  const warnings: LocalizedText[] = [];
  let ragged = 0;
  let formulas = 0;

  const rows = body.map((values, index) => {
    if (values.length !== columns.length) ragged += 1;
    const cells: Record<string, string> = {};
    columns.forEach((column, c) => {
      const value = clipCell((values[c] ?? '').trim());
      if (looksLikeFormula(value)) formulas += 1;
      cells[column] = value;
    });
    return { sheet: null, rowNo: index + 2, cells };
  });

  if (ragged > 0) warnings.push({ phrase: '{n} row(s) have a different number of values than the header.', vars: { n: ragged } });
  if (formulas > 0) warnings.push({ phrase: '{n} cell(s) look like formulas. They are kept as text and never calculated.', vars: { n: formulas } });

  return { fileType: 'csv', columns, rows, chunks: [], warnings, status: ragged > 0 ? 'partial' : 'ok', note: null };
}
