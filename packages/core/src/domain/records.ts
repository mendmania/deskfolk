import { foldText } from './cells.ts';

/**
 * Finds which rows of a table a message talks about.
 *
 * Whole codes and whole names only, compared word by word: "ST-14" never finds
 * "ST-140", and "Drini" does not find "Drini Office". Words that merely happen
 * to look like a key ("12", "po", a year) are not taken for one.
 */

/** Words that announce a number as a reference: "fatura 2041", "order no. 88". */
const ANNOUNCES = /^(?:nr|numri|numrin|numer|no|number|kodi|kodin|code|id|order|porosia|porosine|porosise|fatura|faturen|fatures|invoice|ticket|tiketa|tiketen|kontrata|kontraten|contract|case|rasti|rastin|sku|artikulli|artikullin|item)$/;

const MAX_KEY_WORDS = 8;

export interface KeyIndex {
  /** Folded key → the rows that carry it, and the key as the file writes it. */
  rows: ReadonlyMap<string, { written: string; ids: readonly number[] }>;
}

export function buildIndex(entries: Iterable<{ id: number; value: string }>): KeyIndex {
  const rows = new Map<string, { written: string; ids: number[] }>();
  for (const { id, value } of entries) {
    const key = foldText(value);
    if (!key || key.split(' ').length > MAX_KEY_WORDS) continue;
    const found = rows.get(key);
    if (found) found.ids.push(id);
    else rows.set(key, { written: value.trim(), ids: [id] });
  }
  return { rows };
}

export interface KeyMatch {
  written: string;
  ids: readonly number[];
}

/**
 * Keys named in the text, in the order they appear. `named` holds references
 * already recognised as such, for example by the reading of the message.
 */
export function keysIn(text: string, index: KeyIndex, kind: 'code' | 'name', named: readonly string[] = []): KeyMatch[] {
  const words = foldText(text).split(' ').filter(Boolean);
  const certain = new Set(named.map(foldText));
  const spans: { from: number; to: number; match: KeyMatch }[] = [];
  for (let from = 0; from < words.length; from += 1) {
    // Longest first, so "Drini Office" is not also read as "Drini".
    for (let length = Math.min(MAX_KEY_WORDS, words.length - from); length > 0; length -= 1) {
      const key = words.slice(from, from + length).join(' ');
      const match = index.rows.get(key);
      if (!match) continue;
      const announced = from > 0 && ANNOUNCES.test(words[from - 1] ?? '');
      if (!certain.has(key) && !(kind === 'code' ? isCode(key, match.written, text, announced) : isName(key))) continue;
      spans.push({ from, to: from + length, match });
      break;
    }
  }
  const outer = spans.filter((span) => !spans.some((other) => other !== span && other.from <= span.from && other.to >= span.to && other.to - other.from > span.to - span.from));
  return [...new Set(outer.map((span) => span.match))];
}

function isCode(key: string, written: string, text: string, announced: boolean): boolean {
  if (announced) return true;
  if (/^[\d ]+$/.test(key)) return key.replace(/ /g, '').length >= 5;
  if (/\d/.test(key)) return key.length >= 3;
  // Letters only: "PO" is a code in one place and the Albanian for "yes" in another. Same capitals, and not tiny.
  return written.length >= 3 && written === written.toUpperCase() && new RegExp(`(?<![\\p{L}\\p{N}])${escape(written)}(?![\\p{L}\\p{N}])`, 'u').test(text);
}

function isName(key: string): boolean {
  return key.length >= 4 && !/^[\d ]+$/.test(key);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LEGAL_FORM = /\b(?:sh ?p ?k|sh ?a|n ?t ?p|n ?t ?sh|o ?p|b ?i|l ?l ?c|ltd|limited|gmbh|d ?o ?o(?: ?e ?l)?|a ?d|inc|s ?r ?l|s ?a)\b\s*$/;

/** A company name without its legal form, so "Drini Office Sh.p.k." and "Drini Office" are one company. */
export function companyKey(name: string): string {
  const folded = foldText(name);
  return folded.replace(LEGAL_FORM, '').trim() || folded;
}

export function sameCompany(a: string, b: string): boolean {
  return companyKey(a) === companyKey(b);
}
