import type { FileType } from '../contracts/domain.ts';
import { extractCsv } from './csv.ts';
import { extractJson } from './json.ts';
import { extractText } from './text.ts';
import { DocumentRejectedError, LIMITS, type Extraction } from './types.ts';
import { extractXlsx } from './xlsx.ts';

const EXTENSIONS: Record<string, FileType> = {
  csv: 'csv',
  xlsx: 'xlsx',
  json: 'json',
  pdf: 'pdf',
  txt: 'txt',
  text: 'txt',
  md: 'md',
  markdown: 'md',
};

export type PdfExtractor = (bytes: Uint8Array) => Promise<Extraction>;

export function fileTypeOf(filename: string): FileType | null {
  const extension = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? '';
  return EXTENSIONS[extension] ?? null;
}

/** Older Excel versions save CSV in the Windows encoding, where a UTF-8 reader would turn "ç" and "ë" into rubbish. */
function decodeText(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  if (!utf16 && bytes.includes(0)) throw new DocumentRejectedError('The file looks like binary data, not text.');
  const text = utf16 ? new TextDecoder('utf-16le').decode(bytes) : isUtf8(bytes) ? new TextDecoder('utf-8').decode(bytes) : new TextDecoder('windows-1252').decode(bytes);
  return text;
}

/** Tables have their own limits on rows and columns; running text needs one on length. */
function prose(text: string): string {
  if (text.length > LIMITS.maxTextChars) throw new DocumentRejectedError('The file is too long to import.');
  return text;
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns an untrusted file into rows or text chunks. Content is only ever
 * parsed as data: nothing in it is executed, fetched or followed.
 */
export async function extractDocument(filename: string, bytes: Uint8Array, pdf?: PdfExtractor): Promise<Extraction> {
  if (bytes.byteLength === 0) throw new DocumentRejectedError('The file is empty.');
  if (bytes.byteLength > LIMITS.maxFileBytes) {
    throw new DocumentRejectedError('The file is larger than {n} MB.', { n: LIMITS.maxFileBytes / 1024 / 1024 });
  }
  const fileType = fileTypeOf(filename);
  if (!fileType) {
    throw new DocumentRejectedError('This file type is not supported yet. Use CSV, XLSX, JSON, PDF, TXT or Markdown.');
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

  switch (fileType) {
    case 'csv':
      if (isZip || isPdf) throw new DocumentRejectedError('The file extension does not match its content.');
      return extractCsv(decodeText(bytes));
    case 'json':
      if (isZip || isPdf) throw new DocumentRejectedError('The file extension does not match its content.');
      return extractJson(decodeText(bytes));
    case 'xlsx':
      if (!isZip) throw new DocumentRejectedError('The file is not a readable Excel workbook.');
      return extractXlsx(bytes);
    case 'pdf':
      if (!isPdf) throw new DocumentRejectedError('The file is not a readable PDF.');
      if (!pdf) throw new DocumentRejectedError('PDF reading is not available in this build.');
      return pdf(bytes);
    case 'txt':
    case 'md':
      if (isZip || isPdf) throw new DocumentRejectedError('The file extension does not match its content.');
      return extractText(prose(decodeText(bytes)), fileType);
  }
}
