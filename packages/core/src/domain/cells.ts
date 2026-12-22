import type { Money } from './money.ts';

/**
 * Reads numbers and dates the way people type them into spreadsheets:
 * "1.250,00 €", "EUR 18.40", "32 copë", "21.12.2026".
 *
 * A value that could mean two things ("1.200", "05/12/2026") is refused, not
 * guessed. A missing fact is said to be missing; a wrong one reaches a client.
 */

const CURRENCIES: { code: string; pattern: RegExp }[] = [
  { code: 'EUR', pattern: /€|\beuro?\b/i },
  { code: 'USD', pattern: /\$|\busd\b/i },
  { code: 'GBP', pattern: /£|\bgbp\b/i },
  { code: 'CHF', pattern: /\bchf\b/i },
  // "ALL" is also an English word, so in free text only the currency's name counts.
  { code: 'ALL', pattern: /\blek[eë]?(?![a-zë])/i },
  { code: 'MKD', pattern: /\bmkd\b|\bdenar[eë]?(?![a-zë])/i },
  { code: 'RSD', pattern: /\brsd\b/i },
];

/** The one currency a text names, or null when it names none or several. */
export function currencyIn(text: string): string | null {
  const found = CURRENCIES.filter((currency) => currency.pattern.test(text));
  return found.length === 1 ? (found[0]?.code ?? null) : null;
}

function withoutCurrency(text: string): string {
  return CURRENCIES.reduce((rest, currency) => rest.replace(currency.pattern, ' '), text).trim();
}

/** Digits before and after the decimal mark, or null when the grouping is broken or ambiguous. */
function splitNumber(text: string): { whole: string; fraction: string } | null {
  const compact = text.replace(/[\u00a0\u202f\u2009]/g, ' ').trim();
  const match = /^\d+(?:[ '’.,]\d+)*$/.exec(compact);
  if (!match) return null;
  const separators = compact.replace(/\d/g, '');
  const last = separators.at(-1) ?? '';
  if (!last) return { whole: compact, fraction: '' };

  const grouped = (digits: string, mark: string) => {
    const [first = '', ...groups] = digits.split(mark);
    return first.length >= 1 && first.length <= 3 && groups.every((group) => group.length === 3) ? first + groups.join('') : null;
  };
  const kinds = new Set(separators);
  if (kinds.size > 2) return null;
  if (kinds.size === 2) {
    // "1.250,00": the mark that comes last, and only once, is the decimal one.
    if (separators.indexOf(last) !== separators.length - 1 || (last !== '.' && last !== ',')) return null;
    const at = compact.lastIndexOf(last);
    const whole = grouped(compact.slice(0, at), separators[0] ?? '');
    return whole === null ? null : { whole, fraction: compact.slice(at + 1) };
  }
  if (separators.length > 1 || last === ' ' || last === "'" || last === '’') {
    const whole = grouped(compact, last);
    return whole === null ? null : { whole, fraction: '' };
  }
  const [whole = '', fraction = ''] = compact.split(last);
  // "1.200" may be one and a fifth or twelve hundred.
  if (fraction.length === 3 && whole.length <= 3 && whole !== '0') return null;
  return { whole, fraction };
}

/** A price cell in minor units. A currency written in the cell must agree with the one given for the file. */
export function parsePriceCell(text: string, currency: string | null): Money | null {
  const inCell = currencyIn(text);
  if (inCell && currency && inCell !== currency) return null;
  const code = inCell ?? currency;
  const parts = splitNumber(withoutCurrency(text));
  if (!code || !parts || !/^\d{0,2}0*$/.test(parts.fraction)) return null;
  const minor = Number(parts.whole) * 100 + Number(parts.fraction.slice(0, 2).padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? { minor, currency: code } : null;
}

const UNIT_WORDS = /\s*(?:cop[eë]|pcs?|pieces?|units?|nj[eë]si|boxes|box|kuti)\.?$/i;

/** A whole number of things. "32,00" and "32 copë" are 32; "3,5" is not a count. */
export function parseCountCell(text: string): number | null {
  const parts = splitNumber(text.trim().replace(UNIT_WORDS, ''));
  if (!parts || !/^0*$/.test(parts.fraction)) return null;
  const count = Number(parts.whole);
  return Number.isSafeInteger(count) ? count : null;
}

const pad = (value: number) => String(value).padStart(2, '0');

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? `${year}-${pad(month)}-${pad(day)}` : null;
}

/**
 * A date cell as "2026-12-21". Dots mean day first. With slashes or dashes the
 * rest of the column decides: one value above 12 shows which part is the day.
 */
export function parseDateCell(text: string, column: readonly string[] = []): string | null {
  const value = text.trim().replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?$/, '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\.?$/.exec(value);
  if (dotted) return isoDate(fullYear(dotted[3]), Number(dotted[2]), Number(dotted[1]));

  const pattern = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;
  const parts = pattern.exec(value);
  if (!parts) return null;
  const all = [value, ...column.map((entry) => entry.trim())].map((entry) => pattern.exec(entry)).filter((entry) => entry !== null);
  const dayFirst = all.some((entry) => Number(entry[1]) > 12);
  const monthFirst = all.some((entry) => Number(entry[2]) > 12);
  if (dayFirst === monthFirst) return null;
  const [first, second, year] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  return dayFirst ? isoDate(year, second, first) : isoDate(year, first, second);
}

function fullYear(text = ''): number {
  return text.length === 2 ? 2000 + Number(text) : Number(text);
}

export type TaxBasis = 'excl' | 'incl';

/** Whether a header or cell says VAT is in the price. */
export function taxBasisIn(text: string): TaxBasis | null {
  const folded = foldText(text);
  const excluded = /\bpa tvsh\b|\bexcl\w* (?:of )?vat\b|\bex vat\b|\bwithout vat\b|\bnet[o]?\b/.test(folded);
  const included = /\bme tvsh\b|\btvsh (?:e )?perfshire\b|\bincl?\w* (?:of )?vat\b|\bwith vat\b|\bbruto\b|\bgross\b/.test(folded);
  return excluded === included ? null : excluded ? 'excl' : 'incl';
}

/** Lower case, without accents or punctuation, so "Çmimi_Shitës" and "cmimi shites" compare equal. */
export function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}€$£%]+/gu, ' ')
    .trim();
}
