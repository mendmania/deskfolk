import type { DocumentCategory } from '../contracts/domain.ts';
import { foldText } from './cells.ts';

/**
 * How old company data is, and when to ask for a newer copy.
 *
 * A price or stock list is right only for a while, and only the employee knows
 * for how long. These are starting points they can change per list.
 */
const USUALLY_EVERY: Partial<Record<DocumentCategory, number>> = {
  'stock-list': 7,
  'order-list': 7,
  'price-list': 30,
  'shipping-rates': 90,
};

/** Days between updates; 0 means Deskfolk never asks. */
export function updateDaysFor(category: DocumentCategory, chosen: number | null): number {
  return chosen ?? USUALLY_EVERY[category] ?? 0;
}

/** Whole calendar days between two "YYYY-MM-DD" dates; a date in the future counts as today. */
export function daysBetween(from: string, to: string): number {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(days) ? Math.max(0, days) : 0;
}

const COPY_WORDS = /\b(?:copy|kopje|kopja|final|new|newest|latest|ri|re|fundit|version|versioni|v|jan\w*|feb\w*|shkurt|mar\w*|apr\w*|prill|may|maj|jun\w*|qershor|jul\w*|korrik|aug\w*|gusht|sep\w*|shtator|oct\w*|tetor|nov\w*|nentor|dec\w*|dhjetor)\b/g;

/** What a file is called without dates, numbers and "copy": "Stoku 2026-12 (1).xlsx" and "stoku.csv" are both "stoku". */
function plainFileName(filename: string): string {
  return foldText(filename.replace(/\.[A-Za-z0-9]{1,8}$/, '').replace(/[_\-.()]+/g, ' '))
    .replace(/\d+/g, ' ')
    .replace(COPY_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Listed {
  title: string;
  category: DocumentCategory;
  columns: readonly string[];
}

/**
 * Whether one table looks like a later copy of another: the same columns, or
 * the same name and kind. Good enough to ask the employee, never to decide.
 */
export function looksLikeSameList(a: Listed, b: Listed): boolean {
  if (a.columns.length < 2 || b.columns.length < 2) return false;
  const key = (columns: readonly string[]) => [...columns].map(foldText).sort().join('\u0000');
  if (key(a.columns) === key(b.columns)) return true;
  const name = plainFileName(a.title);
  return name.length >= 3 && a.category === b.category && name === plainFileName(b.title);
}
