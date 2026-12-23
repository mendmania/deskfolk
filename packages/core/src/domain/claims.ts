import type { DraftWarning } from '../contracts/domain.ts';
import { english, phrase, type Tr, type Vars } from '../i18n/index.ts';
import { extractIdentifiers, normalizeKey } from './matching.ts';
import { buildIndex, keysIn } from './records.ts';
import { datesADelivery, datesIn, sameDay, supports } from './statements.ts';
import { words } from './words.ts';

/**
 * Deterministic quality review of a draft.
 *
 * Every amount, quantity, date and promise in the text is compared with the
 * facts established from evidence. A second model is never asked whether the
 * first model was right.
 */
export interface ClaimContext {
  /** Money amounts (minor units) that evidence or calculation supports. */
  allowedAmounts: number[];
  /** Whole numbers that evidence, calculation or the client's own message supports. */
  allowedNumbers: number[];
  /** Identifiers this case is about, e.g. ST-14 or PO-88. */
  requestedIdentifiers: string[];
  /** Identifiers that exist in the sources but are not part of this case. */
  foreignIdentifiers: string[];
  otherClientNames: string[];
  recipientFirstName: string | null;
  /** Whether the quoted prices include VAT; null when the case has no price. */
  taxBasis?: 'excl' | 'incl' | 'unknown' | null;
  /** True only when a source confirms a delivery or dispatch date. */
  deliveryConfirmed: boolean;
  /** True only when the full requested quantity is in stock. */
  fullyAvailable: boolean;
  /** Dates (YYYY-MM-DD) that evidence supports. */
  allowedDates: string[];
  openConflictLabels: string[];
  /** With several products, what the evidence says about each one. */
  products?: ProductClaims[];
  /** What colleagues said and the employee confirmed, word for word. */
  statements?: string[];
  /** The employee's own signature. A phone or street number in it is no claim about the case. */
  signature?: string;
}

export interface ProductClaims {
  identifier: string;
  amounts: number[];
  numbers: number[];
  dates: string[];
  deliveryConfirmed: boolean;
  fullyAvailable: boolean;
}

// Currency codes are matched case-sensitively: "ALL 50" is fifty lek, "all 50 units" is not money.
// "1,250.00", "1.250,00", "1 250,00" and "1250.00" are the same amount; people and models write all of them.
const AMOUNT = String.raw`\d{1,3}(?:[.,'\u00a0]\d{3})+(?:[.,]\d{2})?|\d{1,3}(?: \d{3})+[.,]\d{2}|\d{1,9}(?:[.,]\d{2})?`;
const CODES = 'EUR|USD|GBP|CHF|ALL|MKD|RSD|€|\\$|£';
const MONEY = new RegExp(`(?:(?:${CODES})\\s?(${AMOUNT})(?![\\d.,]\\d))|(?:(?<![\\d.,])(${AMOUNT})\\s?(?:${CODES}|[Ee]uros?|[Ll]ek[ëe]?)(?![A-Za-zë]))`, 'g');
const VAT_EXCLUDED = words(/\b(?:excluding|excl\.?|exclusive of|without|before|plus|ex\.?)\s+vat\b|\bpa\s+tvsh\b|\bplus\s+tvsh\b/i);
const VAT_INCLUDED = words(/\b(?:including|incl\.?|inclusive of|with)\s+vat\b|\bvat\s+(?:is\s+)?included\b|\bme\s+tvsh\b|\btvsh\s+(?:e\s+)?përfshirë\b/i);
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const NUMERIC_DATE = /\b\d{1,2}[./]\d{1,2}[./](?:\d{2,4})?(?!\d)|\b\d{1,2}\/\d{1,2}\b/g;
const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|janar|shkurt|mars|prill|maj|qershor|korrik|gusht|shtator|tetor|nëntor|dhjetor';
const WORD_DATE = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\b|\\b(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi');

/** A number of its own, also in "50pcs" or "x50", but not the 2 in "B2B". */
const BARE_NUMBER = /(?<![\d.,])(?!(?<=\p{L})\d+\p{L})\d{1,9}(?![\d.,]\d)/gu;

const DATES = [ISO_DATE, NUMERIC_DATE, WORD_DATE];
const PATTERNS = { money: MONEY, dates: DATES };

const NEGATION = words(/\b(?:cannot|can't|can not|not|unable|no confirmation|unconfirmed|unknown|nuk|ende nuk|s'kemi|pa konfirmim|nuk kemi)\b/i);
const DELIVERY_PROMISE = words(
  /\b(?:will (?:arrive|be delivered|be dispatched|ship|be shipped)|can (?:deliver|ship) (?:all|by|on|the)|we (?:can )?confirm (?:the )?(?:delivery|dispatch)|delivery (?:is |has been )?confirmed|guarantee[ds]?|arrives? (?:by|on)|has (?:been )?(?:shipped|dispatched)|do të (?:arrijë|arrijnë|mbërrijë|mbërrijnë|dorëzohet|dorëzohen|niset|nisen)|konfirmojmë (?:dorëzimin|nisjen)|(?:është|janë) nisur|u nis(?:ën)?\b|dorëzimi (?:është )?(?:i )?konfirmuar)/i,
);
const FULL_AVAILABILITY = words(
  /\b(?:all\s+(?:\d+\s+)?(?:\w+\s+){0,3}(?:are\s+)?(?:available|in stock)|fully in stock|(?:we )?have (?:all|enough)\b.{0,30}\b(?:in stock|available)|të gjitha\b.{0,40}\b(?:në dispozicion|në stok|në gjendje))/i,
);
const GREETING = /^(?:hi|hello|dear|good (?:morning|afternoon)|përshëndetje|i nderuar|e nderuar|tungjatjeta)[ ,]+([\p{L}'-]+)/iu;

/**
 * `tr` writes the explanations in the employee's language. Each warning also
 * gets a language-independent `key`, which is what the employee's "I checked
 * this" ticks refer to.
 */
export function checkDraft(draft: { subject: string; body: string }, context: ClaimContext, tr: Tr = english): DraftWarning[] {
  const warnings: DraftWarning[] = [];
  const body = withoutSignature(draft.body, context.signature ?? '');
  const text = `${draft.subject}\n${body}`;
  const add = (code: DraftWarning['code'], severity: DraftWarning['severity'], subject: string, phrase: string, vars: Vars | undefined, excerpt: string | null) =>
    warnings.push({ key: `${code}:${subject}`, code, severity, message: tr(phrase, vars), excerpt });

  for (const label of context.openConflictLabels) {
    add('unresolved-conflict', 'block', label, phrase('Sources disagree on {what}. Choose which value applies before approving.'), { what: label }, null);
  }

  const statements = context.statements ?? [];
  const said = statements.join('\n');
  const requested = new Set(context.requestedIdentifiers.map(normalizeKey));
  const mentioned = new Set(extractIdentifiers(said).map(normalizeKey));
  const foreign = new Set(context.foreignIdentifiers.map(normalizeKey));
  for (const identifier of extractIdentifiers(text)) {
    const key = normalizeKey(identifier);
    if (requested.has(key)) continue;
    if (foreign.has(key)) add('foreign-identifier', 'block', key, phrase('{id} is a different record from the one this case is about.'), { id: identifier }, sentenceAround(text, identifier));
    else if (!mentioned.has(key)) add('foreign-identifier', 'warn', key, phrase("{id} is not part of this case's evidence."), { id: identifier }, sentenceAround(text, identifier));
  }

  // Identifiers and money are removed before scanning for bare numbers and dates,
  // so "ST-14" or "18.40" are never misread as a quantity or a date.
  let remaining = text;
  for (const identifier of extractIdentifiers(text)) {
    remaining = remaining.replace(new RegExp(identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
  }

  const allowedAmounts = new Set([...context.allowedAmounts, ...amountsIn(said)]);
  remaining = remaining.replace(MONEY, (match, a?: string, b?: string) => {
    const minor = toMinor(a ?? b ?? '');
    // While sources disagree, the amounts are already flagged by the conflict itself.
    if (minor !== null && !allowedAmounts.has(minor) && context.openConflictLabels.length === 0) {
      add('unsupported-amount', 'block', String(minor), phrase('The amount "{amount}" is not supported by the evidence.'), { amount: match.trim() }, sentenceAround(text, match.trim()));
    }
    return ' ';
  });

  if (context.taxBasis) {
    const saysExcluded = VAT_EXCLUDED.test(text);
    const saysIncluded = VAT_INCLUDED.test(text);
    if ((saysExcluded && context.taxBasis !== 'excl') || (saysIncluded && context.taxBasis !== 'incl')) {
      const excerpt = sentences(body).find((sentence) => VAT_EXCLUDED.test(sentence) || VAT_INCLUDED.test(sentence)) ?? null;
      if (context.taxBasis === 'unknown') add('unsupported-vat', 'block', 'unknown', phrase('This says whether VAT is included, but the price list does not.'), undefined, excerpt);
      else add('unsupported-vat', 'block', context.taxBasis, context.taxBasis === 'incl' ? phrase('The price list says these prices include VAT.') : phrase('The price list says these prices do not include VAT.'), undefined, excerpt);
    }
  }

  const allowedDates = new Set(context.allowedDates.map((d) => d.toUpperCase()));
  const datesSaid = datesIn(said, DATES);
  for (const hit of datesIn(remaining, DATES)) {
    if (allowedDates.has(hit.toUpperCase().replace(/\s+/g, ' ')) || datesSaid.some((date) => sameDay(date, hit))) continue;
    add('unsupported-date', 'block', hit.toLowerCase(), phrase('The date "{date}" does not come from any source.'), { date: hit.toLowerCase() }, sentenceAround(text, hit));
  }
  remaining = remaining.replace(ISO_DATE, ' ').replace(NUMERIC_DATE, ' ').replace(WORD_DATE, ' ');

  const allowedNumbers = new Set([...context.allowedNumbers, ...(said.match(/\d+/g) ?? []).map(Number)]);
  for (const match of remaining.matchAll(BARE_NUMBER)) {
    const value = Number(match[0]);
    if (allowedNumbers.has(value)) continue;
    add('unsupported-number', 'warn', String(value), phrase('The number {n} does not appear in the evidence.'), { n: value }, sentenceAround(text, match[0]));
  }

  const attributed = attribute(body, context.products ?? []);
  for (const line of attributed) checkProductLine(line, context, add);

  for (const { sentence, product } of attributed) {
    // A sentence about one product is judged by that product; any other by the case as a whole.
    const { deliveryConfirmed, fullyAvailable } = product ?? context;
    const several = (context.products?.length ?? 0) > 1;
    const subject = { identifier: product?.identifier ?? (several || context.requestedIdentifiers.length !== 1 ? null : (context.requestedIdentifiers[0] ?? null)), several };
    if (!deliveryConfirmed && (DELIVERY_PROMISE.test(sentence) || datesADelivery(sentence, PATTERNS)) && !NEGATION.test(sentence) && !supports(statements, sentence, subject, PATTERNS)) {
      add('unsupported-promise', 'block', `delivery:${sentence}`, phrase('This promises delivery or dispatch, but no source confirms it.'), undefined, sentence);
    }
    if (!fullyAvailable && FULL_AVAILABILITY.test(sentence) && !NEGATION.test(sentence) && !supports(statements, sentence, subject, PATTERNS, FULL_AVAILABILITY)) {
      add('unsupported-promise', 'block', `availability:${sentence}`, phrase('This says the full quantity is available, but no stock list confirms it.'), undefined, sentence);
    }
  }

  const lowered = text.toLowerCase();
  for (const name of context.otherClientNames) {
    if (name.trim().length >= 3 && lowered.includes(name.trim().toLowerCase())) {
      add('other-client', 'block', name.trim().toLowerCase(), phrase('The draft mentions another client ({client}).'), { client: name }, sentenceAround(text, name));
    }
  }

  const greeting = GREETING.exec(body.trim());
  if (greeting && context.recipientFirstName) {
    const greeted = greeting[1] ?? '';
    if (greeted.toLowerCase() !== context.recipientFirstName.toLowerCase()) {
      add('wrong-recipient', 'warn', greeted.toLowerCase(), phrase('The greeting says "{greeted}" but the contact on this case is {contact}.'), { greeted, contact: context.recipientFirstName }, greeting[0]);
    }
  }

  return dedupe(warnings);
}

/** The text without the closing lines that are, word for word, lines of the employee's own signature. */
function withoutSignature(body: string, signature: string): string {
  const plain = (line: string) => line.replace(/\s+/g, ' ').trim();
  const own = new Set(['', ...signature.split('\n').map(plain)]);
  const lines = body.split('\n');
  return lines.slice(0, lines.findLastIndex((line) => !own.has(plain(line))) + 1).join('\n');
}

interface AttributedSentence {
  sentence: string;
  /** The one product this sentence is about, named in it or in the lines just above. */
  product: ProductClaims | null;
  named: boolean;
  /** Names several products at once, so a value cannot be tied to one of them. */
  mixed: boolean;
}

function attribute(body: string, products: readonly ProductClaims[]): AttributedSentence[] {
  const index = buildIndex(products.map((product, id) => ({ id, value: product.identifier })));
  const names = products.map((product) => product.identifier);
  return body.split(/\n\s*\n/).flatMap((paragraph) => {
    let current: ProductClaims | null = null;
    return sentences(paragraph).map((sentence) => {
      const found = products.length > 1 ? keysIn(sentence, index, 'code', names) : [];
      if (found.length > 0) current = found.length === 1 ? (products[found[0]?.ids[0] ?? -1] ?? null) : null;
      return { sentence, product: current, named: found.length === 1, mixed: found.length > 1 };
    });
  });
}

type AddWarning = (code: DraftWarning['code'], severity: DraftWarning['severity'], subject: string, phrase: string, vars: Vars | undefined, excerpt: string | null) => void;

/** A value can be right for the case and still stand beside the wrong product. */
function checkProductLine({ sentence, product, named, mixed }: AttributedSentence, context: ClaimContext, add: AddWarning): void {
  const products = context.products ?? [];
  const amounts = [...sentence.matchAll(MONEY)].map((match) => ({ text: match[0].trim(), minor: toMinor(match[1] ?? match[2] ?? '') }));
  if (mixed && amounts.length > 1) {
    add('wrong-product', 'warn', `mixed:${sentence}`, phrase('This sentence names several products and several amounts. Check that each amount goes with the right product.'), undefined, sentence);
    return;
  }
  if (!product) return;
  const others = products.filter((other) => other !== product);
  const elsewhere = <T>(value: T, pick: (claims: ProductClaims) => readonly T[]) => (pick(product).includes(value) ? undefined : others.find((other) => pick(other).includes(value)));

  for (const { text, minor } of amounts) {
    if (minor === null) continue;
    const other = elsewhere(minor, (claims) => claims.amounts);
    if (other) add('wrong-product', 'block', `${product.identifier}:${minor}`, phrase('"{value}" belongs to {other}, not to {product}.'), { value: text, other: other.identifier, product: product.identifier }, sentence);
    else if (named && !product.amounts.includes(minor) && context.allowedAmounts.includes(minor)) {
      add('wrong-product', 'block', `${product.identifier}:${minor}`, phrase('"{value}" is the total of several products, not the price of {product}.'), { value: text, product: product.identifier }, sentence);
    }
  }
  let rest = sentence.replace(MONEY, ' ');
  for (const { identifier } of products) rest = rest.replaceAll(identifier, ' ');
  const upper = rest.toUpperCase();
  for (const other of others) {
    const date = other.dates.find((entry) => upper.includes(entry.toUpperCase()) && !product.dates.includes(entry));
    if (date) add('wrong-product', 'block', `${product.identifier}:${date}`, phrase('"{value}" belongs to {other}, not to {product}.'), { value: date.toLowerCase(), other: other.identifier, product: product.identifier }, sentence);
  }
  rest = rest.replace(ISO_DATE, ' ').replace(NUMERIC_DATE, ' ').replace(WORD_DATE, ' ');
  for (const match of rest.matchAll(BARE_NUMBER)) {
    const other = elsewhere(Number(match[0]), (claims) => claims.numbers);
    if (other) add('wrong-product', 'warn', `${product.identifier}:n${match[0]}`, phrase('"{value}" belongs to {other}, not to {product}.'), { value: match[0], other: other.identifier, product: product.identifier }, sentence);
  }
}

function amountsIn(text: string): number[] {
  return [...text.matchAll(MONEY)].map((match) => toMinor(match[1] ?? match[2] ?? '')).filter((minor) => minor !== null);
}

function toMinor(amount: string): number | null {
  const decimals = /[.,](\d{2})$/.exec(amount)?.[1] ?? '';
  const whole = (decimals ? amount.slice(0, -3) : amount).replace(/[.,' \u00a0]/g, '');
  return /^\d{1,12}$/.test(whole) ? Number(whole) * 100 + Number(decimals || '0') : null;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function sentenceAround(text: string, needle: string): string | null {
  const lowerNeedle = needle.toLowerCase();
  return sentences(text).find((s) => s.toLowerCase().includes(lowerNeedle)) ?? null;
}

function dedupe(warnings: DraftWarning[]): DraftWarning[] {
  const seen = new Set<string>();
  return warnings.filter((warning) => {
    const key = `${warning.code}|${warning.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function hasBlockingWarnings(warnings: readonly DraftWarning[]): boolean {
  return warnings.some((warning) => warning.severity === 'block');
}
