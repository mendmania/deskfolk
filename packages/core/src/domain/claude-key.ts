import { LocalizedError } from '../i18n/index.ts';

/**
 * Accepts only an ordinary Claude API key. Subscription sign-in tokens are
 * refused because Anthropic does not allow other apps to run on them, and
 * admin keys because they can manage the whole organisation.
 */
export function normalizeClaudeKey(input: string): string {
  const key = input.trim();
  if (key.startsWith('sk-ant-admin')) {
    throw new LocalizedError('This is an admin key, which can manage your whole Claude account. Use an ordinary API key instead.');
  }
  if (key.startsWith('sk-ant-oat') || key.startsWith('sk-ant-ort')) {
    throw new LocalizedError('This is a sign-in token from a personal Claude plan. Deskfolk needs an API key from the Claude Console.');
  }
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) {
    throw new LocalizedError('This does not look like a Claude API key. It starts with "sk-ant-".');
  }
  return key;
}
