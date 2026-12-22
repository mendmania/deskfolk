import { DocumentRejectedError, LIMITS, clipCell, headerIndex, looksLikeFormula, uniqueColumns, type Extraction, type LocalizedText } from './types.ts';

/** RFC 4180 parser with hard limits. Returns raw records including the header. */
export function parseCsvRecords(text: string, delimiter = ','): string[][] {
  return numberedRecords(text, delimiter).map((record) => record.values);
}

/** Records with the row number a person sees in a spreadsheet program: empty lines count, line breaks inside quotes do not. */
function numberedRecords(text: string, delimiter: string): { rowNo: number; values: string[] }[] {
  const records: { rowNo: number; values: string[] }[] = [];
  let rowNo = 0;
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
    rowNo += 1;
    if (record.length > 1 || record[0] !== '') records.push({ rowNo, values: record });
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

/** The mark that splits most of the first lines into the same number of parts. Decimal commas vary, separators do not. */
function detectDelimiter(text: string): string {
  const lines = text.split(/\r?\n/, 20).filter((line) => line.trim() !== '');
  let best = { delimiter: ',', agreeing: 0, parts: 0 };
  for (const delimiter of [',', ';', '\t']) {
    const counts = lines.map((line) => line.split(delimiter).length - 1).filter((count) => count > 0);
    for (const parts of new Set(counts)) {
      const agreeing = counts.filter((count) => count === parts).length;
      if (agreeing > best.agreeing || (agreeing === best.agreeing && parts > best.parts)) best = { delimiter, agreeing, parts };
    }
  }
  return best.delimiter;
}

export function extractCsv(text: string): Extraction {
  const records = numberedRecords(text, detectDelimiter(text));
  const start = headerIndex(records.map((record) => record.values));
  const header = records[start]?.values;
  const body = records.slice(start + 1);
  if (!header) throw new DocumentRejectedError('The file is empty.');
  if (header.length > LIMITS.maxColumns) {
    throw new DocumentRejectedError('The file has more than {n} columns.', { n: LIMITS.maxColumns });
  }
  const columns = uniqueColumns(header);
  const warnings: LocalizedText[] = [];
  let ragged = 0;
  let formulas = 0;

  const rows = body.map(({ rowNo, values }) => {
    if (values.length !== columns.length) ragged += 1;
    const cells: Record<string, string> = {};
    columns.forEach((column, c) => {
      const value = clipCell((values[c] ?? '').trim());
      if (looksLikeFormula(value)) formulas += 1;
      cells[column] = value;
    });
    return { sheet: null, rowNo, cells };
  });

  if (ragged > 0) warnings.push({ phrase: '{n} row(s) have a different number of values than the header.', vars: { n: ragged } });
  if (formulas > 0) warnings.push({ phrase: '{n} cell(s) look like formulas. They are kept as text and never calculated.', vars: { n: formulas } });

  return { fileType: 'csv', columns, rows, chunks: [], warnings, status: ragged > 0 ? 'partial' : 'ok', note: null };
}
