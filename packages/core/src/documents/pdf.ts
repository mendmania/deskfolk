import { DocumentRejectedError, LIMITS, type ExtractedChunk, type Extraction } from './types.ts';

const MAX_PAGES = 300;

interface TextItem {
  str?: string;
  hasEOL?: boolean;
}

/**
 * Reads the text layer of a PDF, page by page.
 *
 * Only text is extracted. Scripts, forms and embedded files in the PDF are
 * never executed or opened, and nothing is rendered. A scanned PDF with no
 * text layer is reported as such; OCR is not part of this release.
 */
export async function extractPdf(bytes: Uint8Array): Promise<Extraction> {
  // Loaded on demand: most sessions never open a PDF.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // pdf.js 6 no longer evaluates code from fonts, so there is no eval switch to turn off.
  const task = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      stopAtErrors: false,
      verbosity: 0,
    });
  let document: Awaited<typeof task.promise>;
  try {
    document = await task.promise;
  } catch {
    await task.destroy();
    throw new DocumentRejectedError('The PDF could not be read. It may be damaged or password-protected.');
  }

  try {
    if (document.numPages > MAX_PAGES) throw new DocumentRejectedError('The PDF has more than {n} pages.', { n: MAX_PAGES });
    const chunks: ExtractedChunk[] = [];
    let characters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = (content.items as TextItem[])
        .map((item) => `${item.str ?? ''}${item.hasEOL ? '\n' : ''}`)
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
      page.cleanup();
      if (!text) continue;
      characters += text.length;
      if (characters > LIMITS.maxTextChars) throw new DocumentRejectedError('The PDF contains too much text to import.');
      chunks.push({ ordinal: chunks.length, locator: `Page ${pageNumber}`, text });
    }
    const scanned = chunks.length === 0;
    return {
      fileType: 'pdf',
      columns: [],
      rows: [],
      chunks,
      warnings: scanned ? [{ phrase: 'This PDF has no readable text. It is probably a scan; scanned documents are not supported yet.' }] : [],
      status: scanned ? 'partial' : 'ok',
      note: `${document.numPages} page(s)`,
    };
  } finally {
    // The loading task owns the worker and the document; destroying it releases both.
    await task.destroy();
  }
}
