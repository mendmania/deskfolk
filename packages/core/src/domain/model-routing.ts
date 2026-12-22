import { CLAUDE_MODELS, type ModelLevel, type TaskGroup } from '../contracts/models.ts';
import type { AppSettings } from '../contracts/settings.ts';
import { detectLanguage } from '../runtime/language.ts';
import type { Purpose, RuntimeRequest } from '../runtime/types.ts';

type ClaudeSettings = AppSettings['claude'];

/** Above these lengths (characters) reading work moves up one level. */
const LONG_MESSAGE = 6_000;
const LONG_TEXT = 12_000;

const GROUP_OF: Record<Purpose, TaskGroup> = {
  'understand-message': 'reading',
  'compose-reply': 'writing',
  'revise-draft': 'writing',
  'understand-notes': 'summaries',
  summarize: 'summaries',
};

/**
 * Picks the cheapest level that suits a task. Fixed rules, no model involved:
 * short English reading is cheap work; anything a client will read, anything
 * in Albanian and anything long gets a more capable model.
 *
 * It never picks "strong" or "top" by itself. "strong" is used when the
 * employee asks for it or when a cheaper answer failed its checks; "top"
 * only when the employee asks and IT allowed it.
 */
export function chooseLevel(request: RuntimeRequest, settings: ClaudeSettings): ModelLevel {
  const fixed = settings[GROUP_OF[request.purpose]];
  if (fixed !== 'auto') return fixed;
  switch (request.purpose) {
    case 'understand-message':
      return request.message.length > LONG_MESSAGE || detectLanguage(request.message) === 'sq' ? 'standard' : 'fast';
    case 'understand-notes':
      return needsStandard(request.notes, request.language) ? 'standard' : 'fast';
    case 'summarize':
      return needsStandard(request.text, request.language) ? 'standard' : 'fast';
    case 'compose-reply':
    case 'revise-draft':
      return 'standard';
  }
}

function needsStandard(text: string, writeIn: 'en' | 'sq'): boolean {
  return writeIn === 'sq' || text.length > LONG_TEXT || detectLanguage(text) === 'sq';
}

/** Where one automatic second try goes after an answer failed its checks. Never reaches "top". */
export function nextLevel(level: ModelLevel, settings: ClaudeSettings): ModelLevel | null {
  if (level === 'fast') return 'standard';
  if (level === 'standard' && settings.strongerAllowed) return 'strong';
  return null;
}

interface Price {
  /** Nano-dollars per token: one dollar per million tokens is 1000. Integers, so sums stay exact. */
  input: number;
  output: number;
  /** A second rate card for long prompts, where the provider has one. */
  longPrompt?: { above: number; input: number; output: number };
}

/** Anthropic's list prices, checked on PRICES_CHECKED_ON. The last two only serve when Anthropic's own fallback steps in. */
const PRICES: Record<string, Price> = {
  [CLAUDE_MODELS.fast.id]: { input: 100, output: 500, longPrompt: { above: 100_000, input: 500, output: 2_500 } },
  [CLAUDE_MODELS.standard.id]: { input: 2_000, output: 10_000 },
  [CLAUDE_MODELS.strong.id]: { input: 4_000, output: 20_000 },
  [CLAUDE_MODELS.top.id]: { input: 8_000, output: 40_000 },
  'claude-sonnet-5-5': { input: 2_000, output: 10_000 },
  'claude-sonnet-5': { input: 2_000, output: 10_000 },
  'claude-opus-5-5': { input: 4_000, output: 20_000 },
  'claude-opus-5': { input: 5_000, output: 25_000 },
  'claude-opus-4-8': { input: 5_000, output: 25_000 },
};

/** Estimated cost in nano-dollars, or null for a model with no known price. */
export function costNanoUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const price = PRICES[model];
  if (!price) return null;
  const rate = price.longPrompt && inputTokens > price.longPrompt.above ? price.longPrompt : price;
  return inputTokens * rate.input + outputTokens * rate.output;
}
