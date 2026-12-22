import { sq } from './sq.ts';

export type Vars = Record<string, string | number>;
/** Translates an English phrase, filling `{name}` placeholders. */
export type Tr = (phrase: string, vars?: Vars) => string;
export type Language = 'en' | 'sq';

export function fill(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/**
 * Text the core writes for the employee (next steps, facts, history, warnings,
 * errors) is produced in their interface language at the moment it is
 * created, like any other record. Keys are the English phrases; a missing
 * Albanian entry falls back to English, and a test lists any that are missing.
 */
export function translator(language: Language): Tr {
  const dictionary = language === 'sq' ? sq : null;
  return (phrase, vars) => fill(dictionary?.[phrase] ?? phrase, vars);
}

/**
 * Marks text that is translated later, at the point of use (for example a
 * table of status words). Returns it unchanged; it exists so the phrase
 * catalogue can find every translatable string.
 */
export const phrase = (text: string): string => text;

export const english: Tr = (phrase, vars) => fill(phrase, vars);

/**
 * An error whose message is a translatable phrase. The English message is kept
 * for logs; `phrase` and `vars` let the presentation boundary show it in the
 * employee's language.
 */
export class LocalizedError extends Error {
  constructor(
    readonly phrase: string,
    readonly vars?: Vars,
  ) {
    super(fill(phrase, vars));
    this.name = 'LocalizedError';
  }

  localized(tr: Tr): string {
    return tr(this.phrase, this.vars);
  }
}
