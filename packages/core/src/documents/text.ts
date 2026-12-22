import { LIMITS, type ExtractedChunk, type Extraction } from './types.ts';

/** Splits prose into paragraph-sized chunks that remember where they came from. */
export function extractText(text: string, fileType: 'txt' | 'md'): Extraction {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const chunks: ExtractedChunk[] = [];
  let buffer: string[] = [];
  let startLine = 1;
  let section: string | null = null;

  const flush = (endLine: number) => {
    const body = buffer.join('\n').trim();
    if (body) {
      const range = startLine === endLine ? `Line ${startLine}` : `Lines ${startLine}\u2013${endLine}`;
      chunks.push({
        ordinal: chunks.length,
        locator: section ? `${section} \u00b7 ${range}` : range,
        text: body.slice(0, LIMITS.maxChunkChars * 3),
      });
    }
    buffer = [];
  };

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    const heading = fileType === 'md' ? /^#{1,6}\s+(.*)$/.exec(line) : null;
    if (heading) {
      flush(lineNo - 1);
      section = `Section "${(heading[1] ?? '').trim().slice(0, 80)}"`;
      startLine = lineNo + 1;
      return;
    }
    const size = buffer.reduce((sum, l) => sum + l.length + 1, 0);
    if (line.trim() === '' || size > LIMITS.maxChunkChars) {
      flush(line.trim() === '' ? lineNo - 1 : lineNo);
      if (line.trim() !== '' ) return;
      startLine = lineNo + 1;
      return;
    }
    if (buffer.length === 0) startLine = lineNo;
    buffer.push(line);
  });
  flush(lines.length);

  return { fileType, columns: [], rows: [], chunks, warnings: [], status: 'ok', note: null };
}
