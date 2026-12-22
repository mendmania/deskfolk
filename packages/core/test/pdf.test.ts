import { describe, expect, it } from 'vitest';
import { extractPdf } from '../src/documents/pdf.ts';
import { createTestOffice, run } from './helpers.ts';

/** Builds a tiny, valid, text-only PDF with one line per page. */
function makePdf(pages: string[]): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) - 1 + 1;
  add('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (const [i, text] of pages.entries()) {
    const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

describe('text PDF reading', () => {
  it('extracts text with page locators', async () => {
    const result = await extractPdf(makePdf(['Supplier agreement', 'Delivery Terms: goods ship within 5 working days.']));
    expect(result.status).toBe('ok');
    expect(result.chunks.map((c) => c.locator)).toEqual(['Page 1', 'Page 2']);
    expect(result.chunks[1]?.text).toContain('goods ship within 5 working days');
  });

  it('reports a PDF with no text layer instead of guessing', async () => {
    const result = await extractPdf(makePdf(['']));
    expect(result.status).toBe('partial');
    expect(result.warnings[0]?.phrase).toMatch(/probably a scan/);
  });

  it('rejects a damaged PDF', async () => {
    await expect(extractPdf(new TextEncoder().encode('%PDF-1.4\nthis is not really a pdf'))).rejects.toThrow(/could not be read/);
  });

  it('imports through the library and can be summarised', async () => {
    const { office } = createTestOffice();
    const document = await office.importDocument({ filename: 'supplier-agreement.pdf', bytes: makePdf(['Supplier agreement between Northline Supply and Demo Supplier.', 'Delivery Terms: goods ship within 5 working days of a confirmed order.']), scope: 'organization' });
    expect(document.current.fileType).toBe('pdf');
    expect(document.current.chunkCount).toBe(2);
    const content = await run(office, 'documents.content', { versionId: document.current.id });
    expect(content.chunks[1]).toMatchObject({ locator: 'Page 2' });
    expect(office.search.query('working days', { kinds: ['document'] })).toHaveLength(1);
  });
});
