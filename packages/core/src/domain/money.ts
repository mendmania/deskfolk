/**
 * Exact money arithmetic in integer minor units.
 *
 * Totals, discounts and comparisons are computed here by application code.
 * A language model never calculates a business value.
 */

export interface Money {
  /** Integer number of minor units (cents). */
  minor: number;
  currency: string;
}

const DECIMAL = /^[+-]?\d{1,12}(?:[.,]\d{1,2})?$/;

/**
 * Parses a price cell such as "18.40", "18,40" or "18" into minor units.
 * Anything ambiguous (thousands separators, three decimals, symbols) is
 * rejected rather than guessed.
 */
export function parseMoney(text: string, currency: string): Money | null {
  const trimmed = text.trim();
  if (!DECIMAL.test(trimmed)) return null;
  const negative = trimmed.startsWith('-');
  const [whole = '0', fraction = ''] = trimmed.replace(/^[+-]/, '').split(/[.,]/);
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) return null;
  return { minor: negative ? -minor : minor, currency: currency.trim().toUpperCase() };
}

export function multiply(unit: Money, quantity: number): Money {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error(`Quantity must be a non-negative whole number, got ${quantity}`);
  }
  const minor = unit.minor * quantity;
  if (!Number.isSafeInteger(minor)) throw new Error('Monetary amount is out of range');
  return { minor, currency: unit.currency };
}

/** "920.00" — always two decimals, no grouping, locale-independent. */
export function formatAmount(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** "EUR 920.00" */
export function formatMoney(money: Money): string {
  return `${money.currency} ${formatAmount(money.minor)}`;
}

export function parseCount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  return Number(trimmed);
}
