import type { DocumentCategory } from '../contracts/domain.ts';
import { COLUMN_FIELDS, type ColumnField } from '../contracts/columns.ts';
import { currencyIn, foldText, taxBasisIn, type TaxBasis } from './cells.ts';

/**
 * Works out what a spreadsheet's columns mean.
 *
 * Only an exact, unmistakable name is used without asking. Anything less
 * certain is a suggestion the employee confirms once; the answer is kept with
 * the source and reused for later files with the same columns.
 */

/** Which fields matter for each kind of file, most important first. */
export const FIELDS_FOR: Partial<Record<DocumentCategory, { required: ColumnField[]; optional: ColumnField[] }>> = {
  'price-list': { required: ['product-code', 'unit-price'], optional: ['currency', 'tax-basis', 'available-units', 'delivery-date'] },
  'stock-list': { required: ['product-code', 'available-units'], optional: ['delivery-date', 'unit-price', 'currency', 'tax-basis'] },
  'order-list': { required: ['order-id', 'status'], optional: ['customer', 'quantity', 'tracking', 'delivery-date'] },
  // Any other table. One of the two names a row; the employee always confirms, because only they know what clients may see.
  'data-table': { required: [], optional: ['record-id', 'record-name', 'customer'] },
};

interface Vocabulary {
  /** Names used without asking. The first group that matches wins; two matches inside a group are a question. */
  sure: string[][];
  /** Names worth suggesting. */
  maybe?: RegExp;
  /** Names that look related but mean something else, such as a purchase price. Never suggested. */
  never?: RegExp;
  /** For money: any second candidate, however weak, turns certainty into a question. */
  strict?: boolean;
}

const WORDS: Record<ColumnField, Vocabulary> = {
  'product-code': {
    sure: [
      ['sku', 'product code', 'item code', 'item no', 'item number', 'article code', 'article no', 'article number', 'product id', 'code', 'kodi', 'kod', 'kodi i produktit', 'kodi produktit', 'kodi i artikullit', 'kodi artikullit', 'kodi i mallit', 'shifra', 'shifra e artikullit', 'shifra artikullit', 'nr i artikullit', 'nr artikullit'],
      ['article', 'item', 'artikulli', 'artikull'],
    ],
    maybe: /\b(?:code|kodi?|shifra|sku|ean|barcode|barkodi?|produkti?|product|mall[i]?)\b/,
    never: /\b(?:postar|postal|zip|tatimor|fiskal|klient\w*|customer|porosis?e|order|gjurmimit|tracking)\b/,
  },
  'unit-price': {
    sure: [
      ['unit price', 'price per unit', 'selling price', 'sales price', 'list price', 'cmimi per njesi', 'cmimi njesi', 'cmimi i njesise', 'cmimi njesise', 'cmimi per cope', 'cmimi i shitjes', 'cmimi shitjes', 'cmimi shites', 'price', 'price amount', 'price value', 'unit price amount', 'cmimi', 'cmim'],
    ],
    maybe: /\b(?:price|cmimi?|cmimet)\b/,
    never: /\b(?:bler\w*|furniz\w*|purchase|buying|cost|kosto\w*|total\w*|shuma|vjeter|old|zbritj\w*|discount|transport\w*|shipping|currency|monedh\w*|valut\w*|id|updated|vat|tax)\b/,
    strict: true,
  },
  currency: { sure: [['currency', 'monedha', 'moneda', 'valuta', 'price currency', 'currency code']] },
  'tax-basis': { sure: [['tax basis', 'vat basis', 'baza e tvsh', 'baza e tvsh se']] },
  'available-units': {
    sure: [
      ['available units', 'available', 'in stock', 'stock', 'units in stock', 'stock quantity', 'available quantity', 'quantity available', 'qty available', 'on hand', 'stock qty', 'stock available', 'inventory', 'stoku', 'stok', 'ne stok', 'gjendja', 'gjendje', 'gjendja e stokut', 'gjendja ne stok', 'sasia ne stok', 'sasia e disponueshme', 'ne dispozicion', 'e disponueshme'],
      ['quantity', 'qty', 'sasia', 'sasi'],
    ],
    maybe: /\b(?:stock|stoku?|gjendj[ae]|available|disponuesh\w*|dispozicion|quantity|qty|sasia?)\b/,
    never: /\b(?:min\w*|maks\w*|max\w*|rezerv\w*|reserved|reorder|porosi\w*|order\w*|pako\w*|pack\w*)\b/,
  },
  'delivery-date': {
    sure: [['confirmed delivery', 'confirmed delivery date', 'delivery date', 'delivery', 'data e dorezimit', 'data dorezimit', 'dorezimi', 'dorezimi i konfirmuar', 'data e konfirmuar e dorezimit', 'data e konfirmuar']],
    maybe: /\b(?:delivery|dorezim\w*)\b/,
    never: /\b(?:plan\w*|prit\w*|expected|estimated|eta|vleresuar|adres\w*|address|kosto\w*|cost|cmimi?|menyra|method|status\w*|note\w*|shenim\w*)\b/,
  },
  'order-id': {
    sure: [
      ['order id', 'order number', 'order no', 'order nr', 'po', 'po number', 'po no', 'nr i porosise', 'nr porosise', 'nr porosia', 'numri i porosise', 'numri porosise', 'kodi i porosise', 'kodi porosise', 'id e porosise', 'id porosise', 'porosia nr'],
      ['order', 'porosia', 'porosi'],
    ],
    maybe: /\b(?:order|porosi\w*)\b/,
    never: /\b(?:date|data|status\w*|gjendja|vler\w*|value|total\w*|shuma|min\w*|klient\w*|customer|quantity|sasia?)\b/,
  },
  customer: {
    sure: [['company', 'customer', 'client', 'customer name', 'client name', 'company name', 'klienti', 'klient', 'kompania', 'emri i klientit', 'emri klientit', 'emri i kompanise', 'bleresi', 'firma', 'partneri']],
    maybe: /\b(?:customer|client|klient\w*|kompani\w*|company|bleres\w*)\b/,
    never: /\b(?:email|mail|telefon\w*|phone|adres\w*|address|kodi?|code|id|nr|numri|number)\b/,
  },
  quantity: {
    sure: [['boxes', 'units', 'quantity', 'qty', 'sasia', 'sasi', 'kuti', 'kutite', 'numri i kutive', 'cope', 'copet', 'pako', 'pakot']],
    maybe: /\b(?:boxes|units|quantity|qty|sasia?|kuti\w*|cope\w*|pako\w*)\b/,
  },
  status: {
    sure: [['status', 'order status', 'statusi', 'statusi i porosise', 'statusi porosise', 'gjendja', 'gjendja e porosise']],
    maybe: /\b(?:status\w*|gjendja|faza|state)\b/,
    never: /\b(?:pages\w*|payment|fatur\w*|invoice)\b/,
  },
  tracking: {
    sure: [['tracking id', 'tracking', 'tracking number', 'tracking no', 'nr i gjurmimit', 'nr gjurmimit', 'numri i gjurmimit', 'kodi i gjurmimit', 'kodi gjurmimit', 'gjurmimi']],
    maybe: /\b(?:tracking|gjurmim\w*)\b/,
  },
  'record-id': {
    sure: [
      ['id', 'code', 'kodi', 'kod', 'sku', 'reference', 'referenca', 'number', 'numri', 'invoice number', 'invoice no', 'nr i fatures', 'nr fatures', 'numri i fatures', 'contract number', 'contract no', 'nr i kontrates', 'numri i kontrates', 'ticket', 'ticket id', 'nr i tiketes', 'product code', 'kodi i produktit', 'serial number', 'numri serik'],
    ],
    maybe: /\b(?:id|code|kodi?|reference|referenca|numri|number|nr|ticket|tiketa?)\b/,
    never: /\b(?:postar|postal|telefon\w*|phone|personal|fiskal|tatimor)\b/,
  },
  'record-name': {
    sure: [['name', 'emri', 'emertimi', 'title', 'titulli', 'product', 'produkti', 'product name', 'emri i produktit', 'service', 'sherbimi', 'seller', 'shitesi', 'shop', 'dyqani', 'description', 'pershkrimi']],
    maybe: /\b(?:name|emri|emertimi|title|titulli|produkti|product|sherbimi|service|shitesi|seller|dyqani|shop)\b/,
    never: /\b(?:klient\w*|customer|client|kontakt\w*|contact|mbiemri|surname)\b/,
  },
};

/** Names that usually hold something clients should not read. A hint in the dialog, never a rule. */
const INTERNAL = /\b(?:bler\w*|furniz\w*|purchase|buying|cost|kosto\w*|marzh\w*|margin|fitim\w*|profit|provizion\w*|commission|shenim\w*|koment\w*|notes?|comments?|internal|brendshem\w*|telefon\w*|phone|mobile|email|mail|adres\w*|address|iban|llogari\w*|account|paga|salary|personal\w*|password|fjalekalim\w*|pin)\b/;

export function looksInternal(column: string): boolean {
  return INTERNAL.test(foldText(column));
}

const DATE_NAMES = ['as of', 'updated at', 'last updated', 'effective date', 'valid from', 'date', 'data', 'e vlefshme nga', 'vlen nga', 'data e vlefshmerise', 'data e cmimeve', 'data e listes', 'perditesuar', 'perditesuar me'];

/** The header without what it says about currency, VAT or units: "Çmimi pa TVSH (€)" → "cmimi". */
/** Programs write "unitPrice" and "price.amount" where people write "Unit price". */
function foldHeader(header: string): string {
  return foldText(header.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2'));
}

function coreName(header: string): string {
  return foldHeader(header)
    .replace(/[€$£]/g, ' ')
    .replace(/\b(?:eur|euro|usd|gbp|chf|lek|leke|mkd|denar|rsd)\b/g, ' ')
    .replace(/\b(?:pa|me) tvsh(?: \d+)?\b|\btvsh (?:e )?perfshire\b|\b(?:excl\w*|incl?\w*|ex|with|without) (?:of )?vat\b/g, ' ')
    .replace(/\bne (?=\s|$)|\bin (?=\s|$)|%/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ (?:ne|in)$/, '')
    .trim();
}

export type ColumnGuess = { column: string; certain: boolean } | null;

/** What a column name alone tells about where a field is. */
export function recognise(columns: readonly string[], field: ColumnField): ColumnGuess {
  const words = WORDS[field];
  const named = columns.map((column) => ({ column, name: coreName(column), plain: foldHeader(column) }));
  const allowed = named.filter((entry) => !words.never?.test(entry.name));
  const possible = allowed.filter((entry) => words.maybe?.test(entry.name));
  for (const group of words.sure) {
    const hits = named.filter((entry) => group.includes(entry.name) || group.includes(entry.plain));
    const [first] = hits;
    if (!first) continue;
    const rivals = words.strict ? possible.some((entry) => entry.column !== first.column) : hits.length > 1;
    return { column: first.column, certain: !rivals };
  }
  const [suggestion] = possible;
  return suggestion ? { column: suggestion.column, certain: false } : null;
}

/** The column that dates the whole list. Used for freshness only, so it is never asked about. */
export function listDateColumn(columns: readonly string[]): string | null {
  for (const name of DATE_NAMES) {
    const hit = columns.find((column) => foldHeader(column) === name);
    if (hit) return hit;
  }
  return null;
}

/** Guesses what a spreadsheet is from its columns, then its name. The employee can always change it. */
export function detectCategory(columns: readonly string[], filename: string): DocumentCategory {
  const file = foldText(filename);
  if (columns.length > 0) {
    if (recognise(columns, 'order-id')?.certain) return 'order-list';
    const code = recognise(columns, 'product-code');
    if (code && recognise(columns, 'unit-price')) return 'price-list';
    if (code && recognise(columns, 'available-units')) return 'stock-list';
    if (/\bcmim\w*|\bprices?\b|\bpricelist\b/.test(file)) return 'price-list';
    if (/\bstok\w*|\bstock\b|\bmagazin\w*|\binventar\w*|\binventory\b/.test(file)) return 'stock-list';
    if (/\bporosi\w*|\borders?\b/.test(file)) return 'order-list';
    if (columns.some((column) => ['shipping rate', 'rate', 'shipping cost'].includes(foldText(column)))) return 'shipping-rates';
  }
  if (/shipping|freight|transport/.test(file)) return 'shipping-rates';
  if (/polic|procedure|sop/.test(file)) return 'policy';
  if (/template/.test(file)) return 'template';
  // Any other table can still answer questions, once the employee says what may be used from it.
  return columns.length > 1 ? 'data-table' : 'other';
}

/** What the employee confirmed about one source. Kept across new versions of it. */
export interface ColumnSetup {
  /** Null: the employee looked, and the file has no such column. */
  columns: Partial<Record<ColumnField, string | null>>;
  /** For files where every price is in one currency that no column states. */
  currency: string | null;
  tax: TaxBasis | null;
  /** Columns allowed in replies besides the ones above. Absent in setups saved before this existed. */
  share?: string[];
  /** The columns the file had then, so a column added later is noticed. */
  known: string[];
}

export type FieldState = 'confirmed' | 'recognised' | 'suggested' | 'gone' | 'none';

export interface FieldReading {
  /** Set only when the column may be used: confirmed or recognised. */
  use: string | null;
  /** What to show: the used, suggested or vanished column. */
  column: string | null;
  state: FieldState;
}

export interface SourceReading {
  fields: Record<ColumnField, FieldReading>;
  /** Currency and VAT for the whole file, from the employee or the price column's name. */
  currency: string | null;
  tax: TaxBasis | null;
  /** Columns the employee allows in replies. Only those still in the file. */
  share: string[];
}

export function readColumns(columns: readonly string[], setup: ColumnSetup | null): SourceReading {
  const fields = Object.fromEntries(COLUMN_FIELDS.map((field) => [field, readField(columns, field, setup)])) as Record<ColumnField, FieldReading>;
  // A combined file: "sasia" next to a price may be a pack size, so only an unmistakable stock column counts there.
  const units = fields['available-units'];
  if (units.state === 'recognised' && fields['unit-price'].column && WORDS['available-units'].sure[1]?.includes(coreName(units.column ?? ''))) {
    fields['available-units'] = { ...units, use: null, state: 'suggested' };
  }
  const priceHeader = fields['unit-price'].use ?? '';
  return {
    fields,
    currency: setup?.currency ?? currencyIn(priceHeader),
    tax: setup?.tax ?? taxBasisIn(priceHeader),
    share: (setup?.share ?? []).filter((column) => columns.includes(column)),
  };
}

function readField(columns: readonly string[], field: ColumnField, setup: ColumnSetup | null): FieldReading {
  const chosen = setup?.columns[field];
  if (typeof chosen === 'string') {
    return columns.includes(chosen) ? { use: chosen, column: chosen, state: 'confirmed' } : { use: null, column: chosen, state: 'gone' };
  }
  const candidates = setup && chosen === null ? columns.filter((column) => !setup.known.includes(column)) : columns;
  const guess = recognise(candidates, field);
  if (!guess) return { use: null, column: null, state: chosen === null ? 'confirmed' : 'none' };
  return guess.certain ? { use: guess.column, column: guess.column, state: 'recognised' } : { use: null, column: guess.column, state: 'suggested' };
}

const STATUSES: Record<string, string[]> = {
  packed: ['packed', 'paketuar', 'e paketuar', 'i paketuar'],
  shipped: ['shipped', 'dispatched', 'in transit', 'out for delivery', 'nisur', 'e nisur', 'i nisur', 'derguar', 'e derguar', 'i derguar', 'ne transport', 'ne rruge', 'ne dorezim'],
  delivered: ['delivered', 'dorezuar', 'e dorezuar', 'i dorezuar'],
  processing: ['processing', 'in progress', 'ne perpunim', 'ne proces', 'ne pergatitje'],
  pending: ['pending', 'ne pritje'],
  cancelled: ['cancelled', 'canceled', 'anuluar', 'e anuluar', 'i anuluar'],
};

/** The common name of an order status in either language, or null for a word Deskfolk does not know. Whole values only. */
export function orderStatus(value: string): string | null {
  const folded = foldText(value);
  return Object.entries(STATUSES).find(([, names]) => names.includes(folded))?.[0] ?? null;
}

export function isDispatched(value: string): boolean {
  return ['shipped', 'delivered'].includes(orderStatus(value) ?? '');
}
