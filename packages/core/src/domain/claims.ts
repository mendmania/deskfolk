import type { DraftWarning } from '../contracts/domain.ts';
import { english, phrase, type Tr, type Vars } from '../i18n/index.ts';
import { extractIdentifiers, normalizeKey } from './matching.ts';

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
}

// Currency codes are matched case-sensitively: "ALL 50" is fifty lek, "all 50 units" is not money.
// "1,250.00", "1.250,00", "1 250,00" and "1250.00" are the same amount; people and models write all of them.
const AMOUNT = String.raw`\d{1,3}(?:[.,'\u00a0]\d{3})+(?:[.,]\d{2})?|\d{1,3}(?: \d{3})+[.,]\d{2}|\d{1,9}(?:[.,]\d{2})?`;
const CODES = 'EUR|USD|GBP|CHF|ALL|MKD|RSD|€|\\$|£';
const MONEY = new RegExp(`(?:(?:${CODES})\\s?(${AMOUNT})(?![\\d.,]\\d))|(?:(?<![\\d.,])(${AMOUNT})\\s?(?:${CODES}|[Ee]uros?|[Ll]ek[ëe]?)(?![A-Za-zë]))`, 'g');
const VAT_EXCLUDED = /\b(?:excluding|excl\.?|exclusive of|without|before|plus|ex\.?)\s+vat\b|\bpa\s+tvsh\b|\bplus\s+tvsh\b/i;
const VAT_INCLUDED = /\b(?:including|incl\.?|inclusive of|with)\s+vat\b|\bvat\s+(?:is\s+)?included\b|\bme\s+tvsh\b|\btvsh\s+(?:e\s+)?përfshirë\b/i;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
const NUMERIC_DATE = /\b\d{1,2}[./]\d{1,2}[./](?:\d{2,4})?(?!\d)|\b\d{1,2}\/\d{1,2}\b/g;
const MONTHS =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|janar|shkurt|mars|prill|maj|qershor|korrik|gusht|shtator|tetor|nëntor|dhjetor';
const WORD_DATE = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\b|\\b(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi');

const NEGATION = /\b(?:cannot|can't|can not|not|unable|no confirmation|unconfirmed|unknown|nuk|ende nuk|s'kemi|pa konfirmim|nuk kemi)\b/i;
const DELIVERY_PROMISE =
  /\b(?:will (?:arrive|be delivered|be dispatched|ship|be shipped)|can (?:deliver|ship) (?:all|by|on|the)|we (?:can )?confirm (?:the )?(?:delivery|dispatch)|delivery (?:is |has been )?confirmed|guarantee[ds]?|arrives? (?:by|on)|has (?:been )?(?:shipped|dispatched)|do të (?:arrijë|arrijnë|dorëzohet|dorëzohen|niset|nisen)|konfirmojmë (?:dorëzimin|nisjen)|(?:është|janë) nisur|u nis(?:ën)?\b|dorëzimi (?:është )?(?:i )?konfirmuar)/i;
const FULL_AVAILABILITY =
  /\b(?:all\s+(?:\d+\s+)?(?:\w+\s+){0,3}(?:are\s+)?(?:available|in stock)|fully in stock|(?:we )?have (?:all|enough)\b.{0,30}\b(?:in stock|available)|të gjitha\b.{0,40}\b(?:në dispozicion|në stok|në gjendje))/i;
const GREETING = /^(?:hi|hello|dear|good (?:morning|afternoon)|përshëndetje|i nderuar|e nderuar|tungjatjeta)[ ,]+([\p{L}'-]+)/iu;

/**
 * `tr` writes the explanations in the employee's language. Each warning also
 * gets a language-independent `key`, which is what the employee's "I checked
 * this" ticks refer to.
 */
export function checkDraft(draft: { subject: string; body: string }, context: ClaimContext, tr: Tr = english): DraftWarning[] {
  const warnings: DraftWarning[] = [];
  const text = `${draft.subject}\n${draft.body}`;
  const add = (code: DraftWarning['code'], severity: DraftWarning['severity'], subject: string, phrase: string, vars: Vars | undefined, excerpt: string | null) =>
    warnings.push({ key: `${code}:${subject}`, code, severity, message: tr(phrase, vars), excerpt });

  for (const label of context.openConflictLabels) {
    add('unresolved-conflict', 'block', label, phrase('Sources disagree on {what}. Choose which value applies before approving.'), { what: label }, null);
  }

  const requested = new Set(context.requestedIdentifiers.map(normalizeKey));
  const foreign = new Set(context.foreignIdentifiers.map(normalizeKey));
  for (const identifier of extractIdentifiers(text)) {
    const key = normalizeKey(identifier);
    if (requested.has(key)) continue;
    if (foreign.has(key)) add('foreign-identifier', 'block', key, phrase('{id} is a different record from the one this case is about.'), { id: identifier }, sentenceAround(text, identifier));
    else add('foreign-identifier', 'warn', key, phrase("{id} is not part of this case's evidence."), { id: identifier }, sentenceAround(text, identifier));
  }

  // Identifiers and money are removed before scanning for bare numbers and dates,
  // so "ST-14" or "18.40" are never misread as a quantity or a date.
  let remaining = text;
  for (const identifier of extractIdentifiers(text)) {
    remaining = remaining.replace(new RegExp(identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
  }

  const allowedAmounts = new Set(context.allowedAmounts);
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
      const excerpt = sentences(draft.body).find((sentence) => VAT_EXCLUDED.test(sentence) || VAT_INCLUDED.test(sentence)) ?? null;
      if (context.taxBasis === 'unknown') add('unsupported-vat', 'block', 'unknown', phrase('This says whether VAT is included, but the price list does not.'), undefined, excerpt);
      else add('unsupported-vat', 'block', context.taxBasis, context.taxBasis === 'incl' ? phrase('The price list says these prices include VAT.') : phrase('The price list says these prices do not include VAT.'), undefined, excerpt);
    }
  }

  const allowedDates = new Set(context.allowedDates.map((d) => d.toUpperCase()));
  const dateHits = [
    ...(remaining.match(ISO_DATE) ?? []),
    ...(remaining.match(NUMERIC_DATE) ?? []),
    ...(remaining.match(WORD_DATE) ?? []),
  ];
  for (const hit of dateHits) {
    if (allowedDates.has(hit.toUpperCase().replace(/\s+/g, ' '))) continue;
    add('unsupported-date', 'block', hit.toLowerCase(), phrase('The date "{date}" does not come from any source.'), { date: hit.toLowerCase() }, sentenceAround(text, hit));
  }
  remaining = remaining.replace(ISO_DATE, ' ').replace(NUMERIC_DATE, ' ').replace(WORD_DATE, ' ');

  const allowedNumbers = new Set(context.allowedNumbers);
  for (const match of remaining.matchAll(/(?<![\d.,])\d{1,9}(?![\d.,]\d)/g)) {
    const value = Number(match[0]);
    if (allowedNumbers.has(value)) continue;
    add('unsupported-number', 'warn', String(value), phrase('The number {n} does not appear in the evidence.'), { n: value }, sentenceAround(text, match[0]));
  }

  for (const sentence of sentences(draft.body)) {
    if (!context.deliveryConfirmed && DELIVERY_PROMISE.test(sentence) && !NEGATION.test(sentence)) {
      add('unsupported-promise', 'block', `delivery:${sentence}`, phrase('This promises delivery or dispatch, but no source confirms it.'), undefined, sentence);
    }
    if (!context.fullyAvailable && FULL_AVAILABILITY.test(sentence) && !NEGATION.test(sentence)) {
      add('unsupported-promise', 'block', `availability:${sentence}`, phrase('This says the full quantity is available, but the stock source shows a shortage.'), undefined, sentence);
    }
  }

  const lowered = text.toLowerCase();
  for (const name of context.otherClientNames) {
    if (name.trim().length >= 3 && lowered.includes(name.trim().toLowerCase())) {
      add('other-client', 'block', name.trim().toLowerCase(), phrase('The draft mentions another client ({client}).'), { client: name }, sentenceAround(text, name));
    }
  }

  const greeting = GREETING.exec(draft.body.trim());
  if (greeting && context.recipientFirstName) {
    const greeted = greeting[1] ?? '';
    if (greeted.toLowerCase() !== context.recipientFirstName.toLowerCase()) {
      add('wrong-recipient', 'warn', greeted.toLowerCase(), phrase('The greeting says "{greeted}" but the contact on this case is {contact}.'), { greeted, contact: context.recipientFirstName }, greeting[0]);
    }
  }

  return dedupe(warnings);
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
