import { useCallback } from 'react';
import { sq } from '../locales/sq';
import { useUi } from './store';

type Vars = Record<string, string | number>;

function fill(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/**
 * Interface text is written in English at the call site and looked up in the
 * Albanian dictionary by that exact phrase. A missing entry falls back to
 * English, and a test lists every phrase that has no translation yet.
 */
export function translate(language: string, phrase: string, vars?: Vars): string {
  return fill(language === 'sq' ? (sq[phrase] ?? phrase) : phrase, vars);
}

export type Translate = (phrase: string, vars?: Vars) => string;

export function useT(): Translate {
  const language = useUi((state) => state.app?.profile.preferences.uiLanguage ?? 'en');
  return useCallback((phrase: string, vars?: Vars) => translate(language, phrase, vars), [language]);
}

export function useLocale(): { language: string; timeZone: string; now: string } {
  const language = useUi((state) => state.app?.profile.preferences.uiLanguage ?? 'en');
  const timeZone = useUi((state) => state.app?.timeZone ?? 'UTC');
  const now = useUi((state) => state.app?.now ?? new Date().toISOString());
  return { language, timeZone, now };
}
