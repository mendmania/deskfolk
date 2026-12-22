import { extractIdentifiers, normalizeKey } from './matching.ts';
import { words } from './words.ts';

/**
 * What a colleague said and the employee confirmed, compared with a sentence
 * of a draft. A confirmed "the 18 stands arrive on Monday" supports exactly
 * that: not all 50, not Friday, and not another product.
 */

const TIME = /\b\d{1,2}[:.]\d{2}\b(?!\d)/g;
const MONTH_NUMBERS: Record<string, number> = Object.fromEntries(
  [
    ['january', 'jan', 'janar'],
    ['february', 'feb', 'shkurt'],
    ['march', 'mar', 'mars'],
    ['april', 'apr', 'prill'],
    ['may', 'maj'],
    ['june', 'jun', 'qershor'],
    ['july', 'jul', 'korrik'],
    ['august', 'aug', 'gusht'],
    ['september', 'sep', 'sept', 'shtator'],
    ['october', 'oct', 'tetor'],
    ['november', 'nov', 'nëntor'],
    ['december', 'dec', 'dhjetor'],
  ].flatMap((names, i) => names.map((name) => [name, i + 1])),
);
const DAYS: [string, RegExp][] = [
  ['mon', words(/\b(?:monday|mon|(?:e )?hën(?:ë|a|ën)|(?:e )?hen(?:e|a|en))\b/i)],
  ['tue', words(/\b(?:tuesday|tue|(?:e )?mart(?:ë|a|ën|e|en))\b/i)],
  ['wed', words(/\b(?:wednesday|wed|(?:e )?mërkur(?:ë|a|ën)|(?:e )?merkur(?:e|a|en))\b/i)],
  ['thu', words(/\b(?:thursday|thu|(?:e )?enjt(?:e|ja|en))\b/i)],
  ['fri', words(/\b(?:friday|fri|(?:e )?premt(?:e|ja|en))\b/i)],
  ['sat', words(/\b(?:saturday|(?:e )?shtun(?:ë|a|ën|e|en))\b/i)],
  ['sun', words(/\b(?:sunday|(?:e )?diel(?:ë|a|ën|e|en)?)\b/i)],
];
const RELATIVE: [string, RegExp][] = [
  ['today', words(/\b(?:today|tonight|this (?:morning|afternoon|evening)|sot|sonte)\b/i)],
  ['tomorrow', words(/\b(?:tomorrow|nesër|neser)\b/i)],
  ['yesterday', words(/\b(?:yesterday|dje)\b/i)],
  ['next-week', words(/\b(?:next week|javën (?:e ardhshme|tjetër)|javen (?:e ardhshme|tjeter))\b/i)],
  ['this-week', words(/\b(?:this week|këtë javë|kete jave)\b/i)],
  ['next-month', words(/\b(?:next month|muajin (?:e ardhshëm|tjetër))\b/i)],
];
/** A tracking number is not a quantity. */
const REFERENCE = /(?:tracking|number|numri|numër|code|kodi|nr\.?|no\.)[^\d\n]{0,12}\d+/gi;
const THINGS = String.raw`(?:it|them|(?:the|your|all|these)(?: \d+)?(?: \p{L}+)? ?(?:order|goods|items?|units?|products?|stands?|box(?:es)?|parcels?|shipment|delivery))`;
const DELIVERY = words(
  new RegExp(
    String.raw`\b(?:deliver\w*|arriv\w*|dispatch\w*|ship(?:s|ped|ping|ment)?|(?:has|have|it|they|order|truck) left|on (?:the|its|their) way|reach(?:es)? you|get(?:s)? (?:there|to you)|(?:be|is|are) with you|` +
      String.raw`(?:receive|have|get|expect) ${THINGS}|dorëz\p{L}*|dorez\w*|mbërri\p{L}*|mberri\w*|arri(?:n|j\p{L}*|t\p{L}*)|vij(?:ë|në|ne|e)|vjen|nis(?:et|en|im|ur|ën|emi|ja|jen|je)?|` +
      String.raw`(?:e|i|ta|t['’]i|ju) (?:keni|merrni|pranoni|sjellim|dërgoj(?:më|në)?|dergoj(?:me|ne)?)|dërges\p{L}*|derges\w*)\b`,
    'iu',
  ),
);
/** Says what somebody will find out, was asked or would like, not when something arrives. */
const INDIRECT = words(
  /\b(?:whether|(?:will|'ll|let me|going to|am) (?:(?:also|then) )?(?:confirm\w*|check\w*|verify\w*|ask\w*|find out|let you know|come back|write)|you (?:asked|wanted|requested|mentioned|need\w*|want|would like)(?! ?,)|(?:do t(?:ë|a|['’]i|['’]ju|['’]ju a|jua)|po (?:e|i|ju)) (?:verifikoj\p{L}*|kontrolloj\p{L}*|konfirmoj\p{L}*|pyes\p{L}*|njoftoj\p{L}*|them|shkruaj)|keni kërkuar|kërkuat|ju duhe\p{L}*|dëshironi|pyetët)\b/iu,
);
const PAPERWORK = words(/\b(?:answer|reply|quote|quotation|offer|invoice|information|details|confirmation|list|përgjigj\p{L}*|ofert\p{L}*|fatur\p{L}*|informa\p{L}*|konfirmim\p{L}*|list\p{L}*)\b/iu);
const GOODS = words(/\b(?:order|goods|items?|units?|products?|stands?|box(?:es)?|parcels?|shipment|porosi\p{L}*|mall\p{L}*|copë\p{L}*|njësi\p{L}*|kuti\p{L}*|stend\p{L}*|produkt\p{L}*|dërges\p{L}*)\b/iu);
const NOT_FIRM = words(
  /\b(?:not|no|cannot|can't|won't|isn't|aren't|hasn't|haven't|didn't|don't|unless|if|maybe|perhaps|probably|possibly|should|might|could|may (?:arrive|be|ship|come|leave)|hopefully|(?:i|we) (?:think|hope|guess|believe)|expect\w*|nuk|s'|jo|nëse|ndoshta|mbase|besoj|shpresoj|mendoj|duhet|mund|pritet)\b/i,
);

export function saysRelativeDay(text: string): boolean {
  return RELATIVE.some(([, pattern]) => pattern.test(text));
}

/** "4 January", "January 4th", "4 janar", "4.1.2027" and "2027-01-04" are the same day. The year counts only when both give one. */
export function dayAndMonth(written: string): { key: string; year: number | null } | null {
  const text = written.trim().toLowerCase();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return { key: `${Number(iso[3])}.${Number(iso[2])}`, year: Number(iso[1]) };
  const numeric = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4})?)?$/.exec(text);
  if (numeric) return { key: `${Number(numeric[1])}.${Number(numeric[2])}`, year: numeric[3] ? Number(numeric[3].padStart(4, '20')) : null };
  const day = /\d{1,2}/.exec(text)?.[0];
  const month = MONTH_NUMBERS[/[\p{L}]{3,}/gu.exec(text.replace(/\d+(?:st|nd|rd|th)?/g, ' '))?.[0] ?? ''];
  return day && month ? { key: `${Number(day)}.${month}`, year: null } : null;
}

export interface Patterns {
  money: RegExp;
  dates: readonly RegExp[];
}

/** Every date in a text, in the order of the given patterns. */
export function datesIn(text: string, dates: readonly RegExp[]): string[] {
  return dates.flatMap((pattern) => text.match(pattern) ?? []);
}

export function sameDay(a: string, b: string): boolean {
  const [first, second] = [dayAndMonth(a), dayAndMonth(b)];
  if (!first || !second) return a.trim().toLowerCase() === b.trim().toLowerCase();
  return first.key === second.key && (first.year === null || second.year === null || first.year === second.year);
}

interface Content {
  identifiers: Set<string>;
  dates: string[];
  /** Weekdays, "tomorrow" and times of day. */
  when: Set<string>;
  quantities: Set<number>;
}

function contentOf(text: string, patterns: Patterns): Content {
  const identifiers = extractIdentifiers(text);
  let rest = text;
  for (const identifier of identifiers) rest = rest.replaceAll(identifier, ' ');
  rest = rest.replace(patterns.money, ' ');
  const dates = datesIn(rest, patterns.dates);
  for (const pattern of patterns.dates) rest = rest.replace(pattern, ' ');
  const when = new Set([...DAYS, ...RELATIVE].filter(([, pattern]) => pattern.test(rest)).map(([name]) => name));
  for (const time of rest.match(TIME) ?? []) when.add(time.replace('.', ':').padStart(5, '0'));
  rest = rest.replace(TIME, ' ').replace(REFERENCE, ' ');
  return { identifiers: new Set(identifiers.map(normalizeKey)), dates, when, quantities: new Set((rest.match(/\d+/g) ?? []).map(Number)) };
}

/** Whether a sentence says that something arrives or leaves on a certain day, in whatever words. */
export function datesADelivery(sentence: string, patterns: Patterns): boolean {
  if (sentence.includes('?') || !DELIVERY.test(sentence) || INDIRECT.test(sentence)) return false;
  // "You will have the invoice tomorrow" is about paper, not goods.
  if (PAPERWORK.test(sentence) && !GOODS.test(sentence)) return false;
  const { dates, when } = contentOf(sentence, patterns);
  return dates.length > 0 || when.size > 0;
}

export interface Subject {
  /** The product or order the sentence is about, when it is known. */
  identifier: string | null;
  /** With several products a statement has to say which one it means. */
  several: boolean;
}

/** Whether something a colleague firmly said covers all this sentence says about delivery, or about stock. */
export function supports(statements: readonly string[], sentence: string, subject: Subject, patterns: Patterns, topic: RegExp = DELIVERY): boolean {
  const claim = contentOf(sentence, patterns);
  return statements.flatMap(parts).some((part) => {
    if (part.includes('?') || NOT_FIRM.test(part) || !topic.test(part)) return false;
    const said = contentOf(part, patterns);
    const about = new Set([...claim.identifiers, ...(subject.identifier ? [normalizeKey(subject.identifier)] : [])]);
    if ([...said.identifiers].some((identifier) => !about.has(identifier))) return false;
    if (subject.several && subject.identifier && !said.identifiers.has(normalizeKey(subject.identifier))) return false;
    return (
      claim.dates.every((date) => said.dates.some((other) => sameDay(date, other))) &&
      [...claim.when].every((word) => said.when.has(word)) &&
      // "Your stands arrive Monday" says more than "18 stands arrive Monday".
      claim.quantities.size === said.quantities.size &&
      [...claim.quantities].every((quantity) => said.quantities.has(quantity))
    );
  });
}

function parts(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}
