const LETTER = String.raw`[\p{L}\p{N}_]`;
const BOUNDARY = `(?:(?<=${LETTER})(?!${LETTER})|(?<!${LETTER})(?=${LETTER}))`;

/**
 * JavaScript's `\b` knows only the letters a to z, so `\bështë` and `përfshirë\b`
 * never match in a sentence. This makes `\b` respect every letter. Use it for
 * any pattern in which a word can start or end with "ë" or "ç".
 */
export function words(pattern: RegExp): RegExp {
  return new RegExp(pattern.source.replaceAll(String.raw`\b`, BOUNDARY), pattern.flags.includes('u') ? pattern.flags : `${pattern.flags}u`);
}
