import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { checkDraft, type ClaimContext } from '../src/domain/claims.ts';
import { currencyIn, parseCountCell, parseDateCell, parsePriceCell, taxBasisIn } from '../src/domain/cells.ts';
import { detectCategory, isDispatched, orderStatus, readColumns, recognise } from '../src/domain/columns.ts';
import { extractDocument } from '../src/documents/extract.ts';
import type { CaseDetail, ColumnChoice, Office } from '../src/index.ts';
import { DREN, createTestOffice, fixture, fixtureBytes, run, settle } from './helpers.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('numbers as people type them', () => {
  it('reads prices in either style, with the currency in the cell or given for the file', () => {
    for (const [text, minor] of [['18,40', 1840], ['18.40', 1840], ['18.4', 1840], ['1.250,00', 125000], ['1,250.00', 125000], ['1 250,00', 125000], ['1\u00a0250,00 €', 125000], ['€1250', 125000], ['1.234.567', 123456700], ['EUR 18.40', 1840], ['18,400000', 1840]] as const) {
      expect(parsePriceCell(text, 'EUR'), text).toEqual({ minor, currency: 'EUR' });
    }
    expect(parsePriceCell('2.500,00 lekë', null)).toEqual({ minor: 250000, currency: 'ALL' });
  });

  it('refuses what could mean two things, instead of guessing', () => {
    for (const text of ['1.200', '1,200', '18,405', '12.34.56', '1.25.000', '18,40 / 21,71', '-5', 'sipas marrëveshjes', '', '=A1']) {
      expect(parsePriceCell(text, 'EUR'), text).toBeNull();
    }
    expect(parsePriceCell('18,40', null)).toBeNull();
    expect(parsePriceCell('$18.40', 'EUR')).toBeNull();
    expect(currencyIn('EUR or USD')).toBeNull();
    expect(currencyIn('all prices')).toBeNull();
  });

  it('counts whole things only', () => {
    for (const [text, count] of [['32', 32], ['32 copë', 32], ['32,00', 32], ['32.0', 32], ['1 200', 1200], ['1.250,00', 1250]] as const) expect(parseCountCell(text), text).toBe(count);
    for (const text of ['1.200', '3,5', '10-20', '', 'shumë']) expect(parseCountCell(text), text).toBeNull();
  });

  it('reads dates, and lets the rest of the column settle day and month', () => {
    expect(parseDateCell('23.12.2026')).toBe('2026-12-23');
    expect(parseDateCell('3.1.27')).toBe('2027-01-03');
    expect(parseDateCell('2026-12-23 00:00:00')).toBe('2026-12-23');
    expect(parseDateCell('23/12/2026')).toBe('2026-12-23');
    expect(parseDateCell('05/12/2026')).toBeNull();
    expect(parseDateCell('05/12/2026', ['23/12/2026'])).toBe('2026-12-05');
    expect(parseDateCell('05/12/2026', ['12/23/2026'])).toBe('2026-05-12');
    expect(parseDateCell('31.02.2026')).toBeNull();
    expect(parseDateCell('javën tjetër')).toBeNull();
  });
});

describe('recognising column names', () => {
  it('knows English and Albanian names, however they are written', () => {
    for (const name of ['Çmimi', 'cmimi', 'ÇMIMI', 'Çmimi (€)', 'Çmimi pa TVSH', 'cmimi_shites', 'Çmimi për njësi', 'Unit price', 'unit_price']) {
      expect(recognise(['Kodi', name], 'unit-price'), name).toEqual({ column: name, certain: true });
    }
    for (const name of ['Sasia', 'Gjendja', 'Stoku', 'Sasia në stok', 'available_units', 'Qty']) expect(recognise(['Kodi', name], 'available-units')?.certain, name).toBe(true);
    for (const name of ['Nr. i porosisë', 'Numri i porosisë', 'order_id', 'PO', 'Porosia']) expect(recognise([name, 'Statusi'], 'order-id')?.certain, name).toBe(true);
    expect(recognise(['Kodi i produktit', 'Artikulli'], 'product-code')).toEqual({ column: 'Kodi i produktit', certain: true });
  });

  it('asks when two columns could be the price, and never offers what the company pays', () => {
    expect(recognise(['Kodi', 'Çmimi pa TVSH', 'Çmimi me TVSH'], 'unit-price')?.certain).toBe(false);
    expect(recognise(['Kodi', 'Çmimi', 'Çmimi me shumicë'], 'unit-price')?.certain).toBe(false);
    expect(recognise(['Kodi', 'Çmimi blerës', 'Çmimi'], 'unit-price')).toEqual({ column: 'Çmimi', certain: true });
    expect(recognise(['Kodi', 'Çmimi blerës'], 'unit-price')).toBeNull();
    expect(recognise(['Kodi', 'Kosto', 'Çmimi total'], 'unit-price')).toBeNull();
  });

  it('does not take related columns for the real thing', () => {
    expect(recognise(['Kodi', 'Stoku minimal'], 'available-units')).toBeNull();
    expect(recognise(['Kodi', 'Sasia e rezervuar'], 'available-units')).toBeNull();
    expect(recognise(['Nr', 'Data e planifikuar e dorëzimit'], 'delivery-date')).toBeNull();
    expect(recognise(['Kodi postar', 'Klienti'], 'product-code')).toBeNull();
    // Next to a price, "Sasia" may be a pack size.
    expect(readColumns(['Kodi', 'Sasia', 'Çmimi'], null).fields['available-units']).toMatchObject({ use: null, state: 'suggested' });
    expect(readColumns(['Kodi', 'Gjendja', 'Çmimi'], null).fields['available-units'].use).toBe('Gjendja');
  });

  it('takes currency and VAT from the column name', () => {
    expect(readColumns(['Kodi', 'Çmimi pa TVSH (€)'], null)).toMatchObject({ currency: 'EUR', tax: 'excl' });
    expect(readColumns(['Kodi', 'Çmimi me TVSH, lekë'], null)).toMatchObject({ currency: 'ALL', tax: 'incl' });
    expect(readColumns(['Kodi', 'Çmimi'], null)).toMatchObject({ currency: null, tax: null });
    expect(taxBasisIn('excl_vat')).toBe('excl');
    expect(taxBasisIn('18%')).toBeNull();
  });

  it('works out what kind of file it is', () => {
    expect(detectCategory(['Kodi', 'Përshkrimi', 'Çmimi'], 'lista.csv')).toBe('price-list');
    expect(detectCategory(['Kodi', 'Gjendja'], 'x.csv')).toBe('stock-list');
    expect(detectCategory(['Nr. i porosisë', 'Klienti', 'Sasia', 'Çmimi', 'Statusi'], 'x.csv')).toBe('order-list');
    expect(detectCategory(['A', 'B'], 'Çmimorja 2026.xlsx')).toBe('price-list');
    expect(detectCategory(['Emri', 'Telefoni'], 'kontaktet.csv')).toBe('data-table');
    expect(detectCategory(['Shënime'], 'x.csv')).toBe('other');
  });

  it('understands order statuses in both languages, whole values only', () => {
    expect(orderStatus('E paketuar')).toBe('packed');
    expect(isDispatched('Në transport')).toBe(true);
    expect(isDispatched('Dorëzuar')).toBe(true);
    expect(isDispatched('Nuk është nisur')).toBe(false);
    expect(isDispatched('Pa u nisur')).toBe(false);
  });
});

describe('files as companies export them', () => {
  it('finds the header under a title, and counts rows as a spreadsheet program does', async () => {
    const file = await extractDocument('cmimorja.csv', fixtureBytes('sales/cmimorja.csv'));
    expect(file.columns).toEqual(['Kodi', 'Përshkrimi', 'Çmimi blerës', 'Çmimi pa TVSH (€)', 'Çmimi me TVSH (€)']);
    expect(file.rows[0]).toMatchObject({ rowNo: 5, cells: { Kodi: 'ST-14', 'Çmimi pa TVSH (€)': '18,40' } });
    expect(file.status).toBe('ok');
  });

  it('reads the Windows encoding older Excel versions use', async () => {
    const latin = Uint8Array.from([...'Kodi;Çmimi;Përshkrimi\nST-14;18,40;Mbajtëse'].map((char) => char.charCodeAt(0)));
    const file = await extractDocument('x.csv', latin);
    expect(file.columns).toEqual(['Kodi', 'Çmimi', 'Përshkrimi']);
    expect(file.rows[0]?.cells['Përshkrimi']).toBe('Mbajtëse');
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Kodi\tÇmimi\nST-14\t18,40', 'utf16le')]);
    expect((await extractDocument('x.csv', utf16)).columns).toEqual(['Kodi', 'Çmimi']);
  });

  it('reads a large table, up to the row limit', { timeout: 20_000 }, async () => {
    const table = (rows: number) => bytes(`Kodi;Klienti;Gjendja;Shënime\n${Array.from({ length: rows }, (_, i) => `K-${100000 + i};Klienti ${i % 900};Gjendja ${i};Shënim ${i}`).join('\n')}`);
    expect((await extractDocument('x.csv', table(49_000))).rows).toHaveLength(49_000);
    await expect(extractDocument('x.csv', table(50_100))).rejects.toThrow(/more than 50000 rows/);
    await expect(extractDocument('x.txt', bytes('a'.repeat(2_000_001)))).rejects.toThrow(/too long/);
  });

  it('is not fooled by decimal commas or a one-column file', async () => {
    expect((await extractDocument('x.csv', bytes('Kodi;Çmimi\nA-1;1,5\nA-2;2,5'))).columns).toEqual(['Kodi', 'Çmimi']);
    expect((await extractDocument('x.csv', bytes('Shënime\nnjë\ndy'))).rows).toHaveLength(2);
  });

  it('shows Excel dates and prices the way Excel does', async () => {
    const workbook = (date1904: boolean) =>
      zipSync({
        'xl/workbook.xml': strToU8(`<workbook>${date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="Stoku" r:id="rId1"/></sheets></workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
        'xl/styles.xml': strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;denar md&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>'),
        'xl/worksheets/sheet1.xml': strToU8(
          `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Kodi</t></is></c><c r="B1" t="inlineStr"><is><t>Data e dorëzimit</t></is></c><c r="C1" t="inlineStr"><is><t>Vlen nga</t></is></c><c r="D1" t="inlineStr"><is><t>Çmimi</t></is></c><c r="E1" t="inlineStr"><is><t>Barkodi</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>ST-14</t></is></c><c r="B2" s="1"><v>${date1904 ? 44917 : 46379}</v></c><c r="C2" s="2"><v>${date1904 ? 44917.5 : 46379.5}</v></c><c r="D2" s="3"><v>18.399999999999999</v></c><c r="E2"><v>8606012345678</v></c></row></sheetData></worksheet>`,
        ),
      });
    for (const old of [false, true]) {
      const file = await extractDocument('stoku.xlsx', workbook(old));
      expect(file.rows[0]?.cells, old ? '1904' : '1900').toEqual({ Kodi: 'ST-14', 'Data e dorëzimit': '2026-12-23', 'Vlen nga': '2026-12-23', Çmimi: '18.4', Barkodi: '8606012345678' });
    }
  });
});

describe('what a draft says about VAT', () => {
  const context: ClaimContext = {
    allowedAmounts: [125000], allowedNumbers: [], requestedIdentifiers: [], foreignIdentifiers: [], otherClientNames: [], recipientFirstName: null,
    taxBasis: 'incl', deliveryConfirmed: false, fullyAvailable: true, allowedDates: [], openConflictLabels: [],
  };
  const codes = (body: string, override: Partial<ClaimContext> = {}) => checkDraft({ subject: 'x', body }, { ...context, ...override }).map((warning) => warning.code);

  it('blocks a statement the price list contradicts or does not make', () => {
    expect(codes('It costs EUR 1250.00 excluding VAT.')).toEqual(['unsupported-vat']);
    expect(codes('Kushton EUR 1250.00 pa TVSH.')).toEqual(['unsupported-vat']);
    expect(codes('It costs EUR 1250.00 including VAT.')).toEqual([]);
    expect(codes('Kushton EUR 1250.00, TVSH e përfshirë.', { taxBasis: 'excl' })).toEqual(['unsupported-vat']);
    expect(codes('It costs EUR 1250.00 including VAT.', { taxBasis: 'unknown' })).toEqual(['unsupported-vat']);
    expect(codes('It costs EUR 1250.00.', { taxBasis: 'unknown' })).toEqual([]);
    expect(codes('We will send the VAT invoice.', { taxBasis: 'unknown' })).toEqual([]);
  });

  it('recognises an amount in any common notation, right or wrong', () => {
    for (const good of ['EUR 1,250.00', 'EUR 1.250,00', '1 250,00 €', '1250 euro', '€1,250']) expect(codes(`It costs ${good}.`), good).toEqual([]);
    for (const bad of ['EUR 1,350.00', '1.350,00 €', '1350 lekë', 'EUR 12,500.00']) expect(codes(`It costs ${bad}.`), bad).toContain('unsupported-amount');
  });
});

const fact = (detail: CaseDetail, key: string) => detail.facts.find((entry) => entry.key === key);
const add = (office: Office, path: string, name = path.split('/').at(-1) ?? path) => office.importDocument({ filename: name, bytes: fixtureBytes(path), scope: 'organization' });
async function start(office: Office, text: string, workflow: 'quote-reply' | 'order-status-reply') {
  const { id } = await run(office, 'capture.start', { text, workflow });
  await settle(office);
  return id;
}
const PRICE_CHOICE: ColumnChoice = { columns: { 'product-code': 'Kodi', 'unit-price': 'Çmimi pa TVSH (€)' }, currency: null, tax: null };

describe('Albanian files in the sales workflow', () => {
  it('asks once which price applies, then quotes from it with the right VAT wording', async () => {
    const { office } = createTestOffice();
    const prices = await add(office, 'sales/cmimorja.csv');
    const stock = await add(office, 'sales/stoku.csv');
    expect(prices).toMatchObject({ category: 'price-list', columnStatus: 'check', current: { effectiveDate: null } });
    expect(stock).toMatchObject({ category: 'stock-list', columnStatus: 'recognised' });

    const id = await start(office, fixture('sales/inquiry.txt'), 'quote-reply');
    const before = await run(office, 'cases.get', { id });
    expect(fact(before, 'unit_price')).toMatchObject({ status: 'missing', detail: expect.stringMatching(/not sure what the columns of cmimorja\.csv mean/) });
    expect(fact(before, 'available_units')).toMatchObject({ raw: '32', status: 'verified' });
    expect(before.drafts.find((draft) => draft.isCurrent)?.body).not.toMatch(/EUR/);

    const overview = await run(office, 'documents.columns', { id: prices.id });
    expect(overview.fields.find((field) => field.field === 'unit-price')).toMatchObject({ state: 'suggested', required: true });
    expect(overview.columns.find((column) => column.name === 'Çmimi pa TVSH (€)')).toMatchObject({ samples: ['18,40', '31,00', '1.250,00'], currency: 'EUR', tax: 'excl' });

    // The open case follows the answer without anyone reopening it.
    expect((await run(office, 'documents.setColumns', { id: prices.id, choice: PRICE_CHOICE })).status).toBe('confirmed');
    await settle(office);
    const after = await run(office, 'cases.get', { id });
    expect(fact(after, 'unit_price')).toMatchObject({ display: 'EUR 18.40', status: 'verified', evidence: [expect.objectContaining({ rowNo: 5, columnName: 'Çmimi pa TVSH (€)' })] });
    expect(fact(after, 'subtotal')).toMatchObject({ display: 'EUR 920.00', label: 'Subtotal (excluding VAT)' });
    expect(after.drafts.find((draft) => draft.isCurrent)).toMatchObject({ body: expect.stringContaining('EUR 920.00 excluding VAT'), warnings: [] });
  });

  it('says "including VAT" when that is the column in use, and an earlier approval stops counting', async () => {
    const { office } = createTestOffice();
    const prices = await add(office, 'sales/cmimorja.csv');
    await add(office, 'sales/stoku.csv');
    await run(office, 'documents.setColumns', { id: prices.id, choice: PRICE_CHOICE });
    const id = await start(office, fixture('sales/inquiry.txt'), 'quote-reply');
    const first = await run(office, 'cases.get', { id });
    await run(office, 'approvals.approve', { id: first.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
    expect((await run(office, 'cases.get', { id })).canCopy).toBe(true);

    await run(office, 'documents.setColumns', { id: prices.id, choice: { ...PRICE_CHOICE, columns: { ...PRICE_CHOICE.columns, 'unit-price': 'Çmimi me TVSH (€)' } } });
    await settle(office);
    const second = await run(office, 'cases.get', { id });
    expect(second.canCopy).toBe(false);
    expect(second.drafts.find((draft) => draft.isCurrent)).toMatchObject({ body: expect.stringContaining('EUR 1085.50 including VAT'), warnings: [] });
  });

  it('keeps an approval honest when the employee wrote the draft themselves', async () => {
    const { office } = createTestOffice();
    const prices = await add(office, 'sales/cmimorja.csv');
    await add(office, 'sales/stoku.csv');
    await run(office, 'documents.setColumns', { id: prices.id, choice: PRICE_CHOICE });
    const id = await start(office, fixture('sales/inquiry.txt'), 'quote-reply');
    await run(office, 'cases.saveDraft', { id, subject: 'Ofertë', body: 'Hi Mira,\n\n50 ST-14 cost EUR 920.00 excluding VAT.\n\nArta' });
    const mine = await run(office, 'cases.get', { id });
    await run(office, 'approvals.approve', { id: mine.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });

    await run(office, 'documents.setColumns', { id: prices.id, choice: { ...PRICE_CHOICE, tax: 'incl' } });
    await settle(office);
    const after = await run(office, 'cases.get', { id });
    expect(after.canCopy).toBe(false);
    expect(after.drafts.find((draft) => draft.isCurrent)).toMatchObject({ author: 'employee', warnings: [expect.objectContaining({ code: 'unsupported-vat', severity: 'block' })] });
  });

  it('does not guess a currency, a VAT basis or an ambiguous count', async () => {
    const { office } = createTestOffice();
    const prices = await office.importDocument({ filename: 'cmimet.csv', bytes: bytes('Kodi;Çmimi\nST-14;18,40\nDK-200;1.250,00'), scope: 'organization' });
    await add(office, 'sales/stoku.csv');
    expect(prices.columnStatus).toBe('check');
    const id = await start(office, fixture('sales/inquiry.txt').replaceAll('ST-14', 'DK-200'), 'quote-reply');
    const before = await run(office, 'cases.get', { id });
    expect(fact(before, 'unit_price')?.detail).toMatch(/cmimet\.csv, row 3 has no currency/);
    expect(fact(before, 'available_units')).toMatchObject({ status: 'missing', detail: expect.stringMatching(/"1\.200 copë"/) });

    await run(office, 'documents.setColumns', { id: prices.id, choice: { columns: { 'product-code': 'Kodi', 'unit-price': 'Çmimi' }, currency: 'EUR', tax: null } });
    await settle(office);
    const after = await run(office, 'cases.get', { id });
    expect(fact(after, 'subtotal')).toMatchObject({ display: 'EUR 62500.00', label: 'Subtotal' });
    expect(fact(after, 'tax_basis')).toMatchObject({ status: 'missing' });
    expect(after.drafts.find((draft) => draft.isCurrent)?.body).not.toMatch(/VAT/);
  });

  it('finds price and stock in one combined file', async () => {
    const { office } = createTestOffice();
    const file = await office.importDocument({ filename: 'lista.csv', bytes: bytes('Kodi;Çmimi pa TVSH (€);Gjendja\nST-14;18,40;32'), scope: 'organization' });
    expect(file).toMatchObject({ category: 'price-list', columnStatus: 'recognised' });
    const detail = await run(office, 'cases.get', { id: await start(office, fixture('sales/inquiry.txt'), 'quote-reply') });
    expect(fact(detail, 'shortage')?.raw).toBe('18');

    const second = createTestOffice().office;
    await second.importDocument({ filename: 'lista.csv', bytes: bytes('Kodi;Çmimi pa TVSH (€);Sasia\nST-14;18,40;32'), scope: 'organization' });
    const unsure = await run(second, 'cases.get', { id: await start(second, fixture('sales/inquiry.txt'), 'quote-reply') });
    expect(fact(unsure, 'available_units')?.detail).toMatch(/lista\.csv may contain this/);
  });
});

describe('remembering what the employee confirmed', () => {
  it('applies to new versions and to other files with the same columns, and notices a missing column', async () => {
    const { office } = createTestOffice();
    const prices = await add(office, 'sales/cmimorja.csv');
    await run(office, 'documents.setColumns', { id: prices.id, choice: PRICE_CHOICE });

    const again = await add(office, 'sales/cmimorja.csv', 'Çmimorja janar.csv');
    expect(again.columnStatus).toBe('confirmed');
    expect((await run(office, 'documents.columns', { id: again.id })).copiedFrom).toBe('cmimorja.csv');

    const newer = await office.importDocument({ filename: 'cmimorja.csv', bytes: bytes(fixture('sales/cmimorja.csv').replace('18,40', '18,90')), scope: 'organization', replaceDocumentId: prices.id });
    expect(newer.columnStatus).toBe('confirmed');

    // A renamed column is not quietly swapped for one that merely looks right.
    const renamed = await office.importDocument({ filename: 'cmimorja.csv', bytes: bytes('Kodi;Çmimi\nST-14;25,00 €'), scope: 'organization', replaceDocumentId: prices.id });
    expect(renamed.columnStatus).toBe('check');
    expect((await run(office, 'documents.columns', { id: prices.id })).fields.find((field) => field.field === 'unit-price')).toMatchObject({ state: 'gone', column: 'Çmimi pa TVSH (€)' });
  });

  it('refuses a column that is not in the file, or one column for two meanings', async () => {
    const { office } = createTestOffice();
    const { id } = await add(office, 'sales/cmimorja.csv');
    const attempt = (columns: ColumnChoice['columns']) => office.execute('documents.setColumns', { id, choice: { columns, currency: null, tax: null } });
    expect(await attempt({ 'unit-price': 'Price' })).toMatchObject({ ok: false, error: { message: 'This column is not in the file.' } });
    expect(await attempt({ 'unit-price': 'Kodi', 'product-code': 'Kodi' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/two things/) } });
    expect((await office.execute('documents.setColumns', { id, choice: { columns: { 'not-a-field': 'Kodi' }, currency: null, tax: null } })).ok).toBe(false);
  });
});

describe('Albanian files in the operations workflow', () => {
  it('answers from Albanian columns and does not take a planned date for a confirmed one', async () => {
    const { office } = createTestOffice({ profile: DREN });
    const orders = await add(office, 'operations/porosite.csv');
    expect(orders).toMatchObject({ category: 'order-list', columnStatus: 'recognised' });
    const detail = await run(office, 'cases.get', { id: await start(office, fixture('operations/request.txt'), 'order-status-reply') });
    expect(detail.client?.name).toBe('Drini Office');
    expect(fact(detail, 'order_status')).toMatchObject({ display: 'E paketuar', raw: 'packed' });
    expect(fact(detail, 'dispatch')?.status).toBe('missing');
    expect(fact(detail, 'confirmed_delivery')?.status).toBe('missing');
    const draft = detail.drafts.find((entry) => entry.isCurrent);
    expect(draft?.body).toContain('porosisë PO-88 janë paketuar');
    expect(draft?.warnings).toEqual([]);
  });
});
