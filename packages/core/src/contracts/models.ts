/**
 * The Claude models Deskfolk may use, from cheapest to most capable.
 *
 * Employees never choose from a list of model names: each task has a level,
 * and the level decides the model (see `domain/model-routing.ts`).
 */
export const MODEL_LEVELS = ['fast', 'standard', 'strong', 'top'] as const;
export type ModelLevel = (typeof MODEL_LEVELS)[number];

export interface ModelInfo {
  id: string;
  label: string;
  level: ModelLevel;
}

export const CLAUDE_MODELS: Record<ModelLevel, ModelInfo> = {
  fast: { id: 'claude-haiku-5-5', label: 'Haiku 5.5', level: 'fast' },
  standard: { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6', level: 'standard' },
  strong: { id: 'claude-opus-5-6', label: 'Opus 5.6', level: 'strong' },
  top: { id: 'claude-fable-5-2', label: 'Fable 5.2', level: 'top' },
};

/** The kinds of work whose level IT can fix instead of leaving it to Deskfolk. */
export const TASK_GROUPS = ['reading', 'writing', 'summaries'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];

/** When the prices used for cost estimates were last checked. Shown next to every estimate. */
export const PRICES_CHECKED_ON = '2026-12-10';

export const NANO_USD = 1_000_000_000;
