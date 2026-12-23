/**
 * Exact identifier matching.
 *
 * Business keys (SKUs, order numbers) are compared as whole values after
 * trimming and case-folding. Prefix, substring and fuzzy matches are never
 * accepted: ST-14 must not match ST-140, PO-88 must not match PO-880.
 */

export function normalizeKey(value: string): string {
  return value.normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '');
}

export function sameKey(a: string, b: string): boolean {
  return normalizeKey(a) === normalizeKey(b);
}

export function findExact<T>(rows: readonly T[], keyOf: (row: T) => string | undefined, wanted: string): T[] {
  const target = normalizeKey(wanted);
  return rows.filter((row) => {
    const key = keyOf(row);
    return key !== undefined && normalizeKey(key) === target;
  });
}

/** Identifiers that look alike but are different records; surfaced so nobody confuses them. */
export function lookalikes(candidates: readonly string[], wanted: string): string[] {
  const target = normalizeKey(wanted);
  return candidates.filter((candidate) => {
    const key = normalizeKey(candidate);
    return key !== target && (key.startsWith(target) || target.startsWith(key));
  });
}

const IDENTIFIER = /\b[A-Z]{1,5}-\d{1,8}[A-Z0-9]*\b/g;

/** Finds SKU / order-number shaped tokens (e.g. ST-14, PO-88) in free text. */
export function extractIdentifiers(text: string): string[] {
  const found = text.toUpperCase().match(IDENTIFIER) ?? [];
  return [...new Set(found)];
}

/**
 * Finds the client whose name matches exactly. Similar names (e.g. "Lisi
 * Studio" vs "Lisi Studios") are returned separately as near-misses and are
 * never auto-selected.
 */
export function matchClientName<T extends { name: string }>(
  clients: readonly T[],
  wanted: string,
): { exact: T | null; similar: T[] } {
  const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const target = fold(wanted);
  const exact = clients.find((c) => fold(c.name) === target) ?? null;
  const similar = clients.filter((c) => {
    const name = fold(c.name);
    return name !== target && (name.includes(target) || target.includes(name));
  });
  return { exact, similar };
}

const LEGAL_FORM = / (?:sh ?p ?k|sh ?a|l ?l ?c|ltd|gmbh|d ?o ?o|inc)$/;

/** Words only: no case, accents or punctuation, and no legal form at the end. */
function plainWords(text: string): string {
  const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return words.replace(LEGAL_FORM, '');
}

/**
 * The client whose name appears in a text as whole words, such as in the name
 * of a chat ("Lisi Studio and Northline"). Good enough to ask the employee,
 * never to decide for them. The longest name wins.
 */
export function clientNamedIn<T extends { name: string }>(clients: readonly T[], text: string): T | null {
  const inside = ` ${plainWords(text)} `;
  return (
    clients
      .map((client) => ({ client, name: plainWords(client.name) }))
      .filter(({ name }) => name.length >= 3 && inside.includes(` ${name} `))
      .sort((a, b) => b.name.length - a.name.length)[0]?.client ?? null
  );
}

/** Equal for company names that differ only in accents, punctuation or legal form ("Lisi Studio" and "LISI STUDIO Sh.p.k."). */
export function companyKey(name: string): string {
  return plainWords(name) || name;
}

/** Whether two people's names are the same, whatever the accents and spacing. */
export function samePerson(a: string, b: string): boolean {
  return plainWords(a) !== '' && plainWords(a) === plainWords(b);
}
