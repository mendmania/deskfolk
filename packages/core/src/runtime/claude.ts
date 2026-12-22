import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { RuntimeHealthCheck, RuntimeStatus } from '../contracts/domain.ts';
import { CLAUDE_MODELS, type ModelLevel } from '../contracts/models.ts';
import { costNanoUsd } from '../domain/model-routing.ts';
import { english, type Tr } from '../i18n/index.ts';
import { parseJsonObject, type FetchLike } from './openclaw.ts';
import { buildPrompt } from './prompts.ts';
import {
  InFlight,
  OUTPUT_SCHEMAS,
  RuntimeError,
  type AgentRuntime,
  type Billed,
  type ExecuteOptions,
  type Purpose,
  type RuntimeCapabilities,
  type RuntimeRequest,
  type RuntimeResponse,
} from './types.ts';

export const CLAUDE_API_URL = 'https://api.anthropic.com';

/** Thinking counts towards the output limit, so this leaves room for it well beyond the longest answer. */
const MAX_OUTPUT_TOKENS = 16_000;

type Effort = 'low' | 'medium' | 'high';

export interface ClaudeConfig {
  baseUrl: string;
  timeoutMs: number;
  maxRequestBytes: number;
  maxRetries: number;
  monthlyBudgetUsd: number;
  /** Levels this office may use; the connection check confirms the key can reach their models. */
  levels: ModelLevel[];
}

export interface ClaudeDependencies {
  /** Reads the API key from OS-protected storage. Called per request; never cached here. */
  getApiKey: () => Promise<string | null>;
  fetch?: FetchLike;
  tr?: Tr;
}

/**
 * Talks to Claude directly with the company's API key.
 *
 *  - no tools, no conversation: every request stands alone and holds one task's brief;
 *  - the answer is held to a JSON schema by the API and validated again here;
 *  - the address and key are always passed explicitly, so settings in the
 *    computer's environment cannot redirect a request or swap the account;
 *  - the SDK's own logging and tracing are off: they could write business text.
 */
export class ClaudeRuntime implements AgentRuntime {
  readonly name = 'claude' as const;
  private readonly inFlight = new InFlight();
  private readonly tr: Tr;

  constructor(
    private readonly config: ClaudeConfig,
    private readonly deps: ClaudeDependencies,
  ) {
    this.tr = deps.tr ?? english;
  }

  getCapabilities(): RuntimeCapabilities {
    return {
      name: 'claude',
      freeFormInstructions: true,
      streaming: false,
      structuredOutput: 'validated-json',
      maxRequestBytes: this.config.maxRequestBytes,
      testedAgainst: null,
    };
  }

  cancel(runId: string): void {
    this.inFlight.cancel(runId);
  }

  getStatus(runId: string): 'running' | 'idle' {
    return this.inFlight.has(runId) ? 'running' : 'idle';
  }

  async execute<R extends RuntimeRequest>(request: R, signal?: AbortSignal, options: ExecuteOptions = {}): Promise<RuntimeResponse<R['purpose']>> {
    const level = options.level ?? 'standard';
    const model = CLAUDE_MODELS[level];
    const prompt = buildPrompt(request);
    const requestBytes = Buffer.byteLength(prompt.instructions) + Buffer.byteLength(prompt.input);
    if (requestBytes > this.config.maxRequestBytes) {
      throw new RuntimeError('too-large', 'This request is larger than the configured limit. Use fewer or smaller sources.');
    }
    const client = await this.client();
    const inner = this.inFlight.begin(request.runId, signal);
    try {
      const message = await client.beta.messages.create(
        {
          model: model.id,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: prompt.instructions,
          messages: [{ role: 'user', content: prompt.input }],
          output_config: { effort: effortFor(level, request.purpose), format: zodOutputFormat(OUTPUT_SCHEMAS[request.purpose]) },
          // If a safety filter declines ordinary business text, Anthropic answers with another Claude model. Haiku has no such option.
          ...(level === 'fast' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
        },
        // The stronger models think longer before they answer.
        { signal: inner, timeout: level === 'strong' || level === 'top' ? this.config.timeoutMs * 3 : this.config.timeoutMs },
      );
      const billed = billedFor(message);
      const output = OUTPUT_SCHEMAS[request.purpose].safeParse(parseJsonObject(answerText(message, billed)));
      if (!output.success) {
        throw new RuntimeError('malformed-output', 'The AI returned an answer in an unexpected shape. Nothing was changed.', false, undefined, billed);
      }
      return {
        output: output.data as RuntimeResponse<R['purpose']>['output'],
        model: message.model,
        usage: { inputTokens: billed.inputTokens, outputTokens: billed.outputTokens },
        costNanoUsd: billed.costNanoUsd,
        requestBytes,
      };
    } catch (error) {
      throw toRuntimeError(error, inner, model.label);
    } finally {
      this.inFlight.end(request.runId);
    }
  }

  async checkHealth(): Promise<RuntimeStatus> {
    const tr = this.tr;
    const checks: RuntimeHealthCheck[] = [];
    const done = (ready: boolean, summary: string): RuntimeStatus => ({
      runtime: 'claude',
      ready,
      model: null,
      inferenceLocation: 'remote-provider',
      summary,
      checks: [...checks, ...this.facts()],
      checkedAt: new Date().toISOString(),
    });

    if (!(await this.deps.getApiKey())) {
      checks.push({
        id: 'key',
        label: tr('Claude API key is stored'),
        status: 'fail',
        detail: tr('No Claude API key is stored in this computer\u2019s secure storage.'),
        basis: 'verified',
        action: tr('Enter the key from IT in Settings \u2192 AI connection.'),
      });
      return done(false, tr('Claude is not connected yet.'));
    }

    let available: Set<string>;
    try {
      const page = await (await this.client()).models.list({ limit: 100 }, { timeout: 8_000, maxRetries: 0 });
      available = new Set(page.data.map((entry) => entry.id));
    } catch (error) {
      const failure = toRuntimeError(error, new AbortController().signal, 'Claude');
      const rejected = failure.code === 'unauthorized';
      checks.push({
        id: rejected ? 'key' : 'reachable',
        label: rejected ? tr('Claude accepts the key') : tr('Claude can be reached'),
        status: 'fail',
        detail: failure.localized(tr),
        basis: 'verified',
        action: rejected ? tr('Ask IT for a new Claude API key.') : tr('Check the internet connection, then check again.'),
      });
      return done(false, rejected ? tr('Claude rejected the stored key.') : tr('Claude cannot be reached right now. Your work is saved.'));
    }
    checks.push({ id: 'key', label: tr('Claude accepts the key'), status: 'pass', detail: tr('The stored key works.'), basis: 'verified', action: null });

    const missing = this.config.levels.map((level) => CLAUDE_MODELS[level]).filter((model) => !available.has(model.id));
    const names = (models: { label: string }[]) => models.map((model) => model.label).join(', ');
    checks.push({
      id: 'models',
      label: tr('The models Deskfolk uses are available'),
      status: missing.length === 0 ? 'pass' : 'fail',
      detail:
        missing.length === 0
          ? tr('This key can use {models}.', { models: names(this.config.levels.map((level) => CLAUDE_MODELS[level])) })
          : tr('This key cannot use {models}.', { models: names(missing) }),
      basis: 'verified',
      action: missing.length === 0 ? null : tr('Ask IT to allow these models for the key in the Claude Console.'),
    });
    return done(missing.length === 0, missing.length === 0 ? tr('Connected to Claude.') : tr('Connected to Claude, but some models are not available to this key.'));
  }

  /** What stays true whether or not the connection works. */
  private facts(): RuntimeHealthCheck[] {
    const tr = this.tr;
    return [
      {
        id: 'location',
        label: tr('Where inference happens'),
        status: 'info',
        detail: tr('At Anthropic, the company behind Claude. Each request holds only what one task needs: a message, the facts for a reply, or the text you asked to have summarised.'),
        basis: 'verified',
        action: null,
      },
      {
        id: 'budget',
        label: tr('Monthly budget'),
        status: 'info',
        detail: tr('Deskfolk stops at an estimated ${amount} a month. The estimate uses list prices, so set the real limit in the Claude Console too.', { amount: this.config.monthlyBudgetUsd }),
        basis: 'verified',
        action: null,
      },
      {
        id: 'retention',
        label: tr('How long Anthropic keeps requests'),
        status: 'info',
        detail: tr('Set by your company\u2019s agreement with Anthropic. Some models, including Opus 5.6, need 30-day retention.'),
        basis: 'needs-it-confirmation',
        action: null,
      },
    ];
  }

  private async client(): Promise<Anthropic> {
    const apiKey = await this.deps.getApiKey();
    if (!apiKey) throw new RuntimeError('unauthorized', 'Claude is not connected yet. Enter the API key in Settings \u2192 AI connection.');
    return new Anthropic({
      apiKey,
      authToken: null,
      baseURL: this.config.baseUrl,
      timeout: this.config.timeoutMs,
      maxRetries: this.config.maxRetries,
      logLevel: 'off',
      openTelemetry: false,
      fetchOptions: { redirect: 'error' },
      ...(this.deps.fetch ? { fetch: this.deps.fetch as NonNullable<ConstructorParameters<typeof Anthropic>[0]>['fetch'] } : {}),
    });
  }
}

function effortFor(level: ModelLevel, purpose: Purpose): Effort {
  if (level === 'strong' || level === 'top') return 'high';
  return level === 'fast' && purpose === 'understand-message' ? 'low' : 'medium';
}

type BetaMessage = Anthropic.Beta.BetaMessage;

/** Adds up what was billed. When Anthropic's fallback stepped in, each model's share has its own price. */
function billedFor(message: BetaMessage): Billed {
  const parts = (message.usage.iterations ?? []).flatMap((entry) =>
    entry.type === 'message' || entry.type === 'fallback_message'
      ? [{ model: entry.model ?? message.model, input: entry.input_tokens, output: entry.output_tokens }]
      : [],
  );
  if (parts.length === 0) parts.push({ model: message.model, input: message.usage.input_tokens, output: message.usage.output_tokens });
  let cost: number | null = 0;
  for (const part of parts) {
    const share = costNanoUsd(part.model, part.input, part.output);
    cost = cost === null || share === null ? null : cost + share;
  }
  return {
    model: message.model,
    inputTokens: parts.reduce((sum, part) => sum + part.input, 0),
    outputTokens: parts.reduce((sum, part) => sum + part.output, 0),
    costNanoUsd: cost,
  };
}

function answerText(message: BetaMessage, billed: Billed): string {
  const fail = (code: 'malformed-output' | 'refused' | 'tool-requested', phrase: string) => new RuntimeError(code, phrase, false, undefined, billed);
  switch (message.stop_reason) {
    case 'end_turn':
      break;
    case 'refusal':
      throw fail('refused', 'Claude declined to answer this. Nothing was changed; you can write it yourself.');
    case 'max_tokens':
    case 'model_context_window_exceeded':
      throw fail('malformed-output', 'The AI answer was cut off before it finished.');
    case 'tool_use':
      throw fail('tool-requested', 'The AI tried to use a tool. Tools are not available; nothing was done.');
    default:
      throw fail('malformed-output', 'The AI returned an answer in an unexpected shape. Nothing was changed.');
  }
  const text = message.content.findLast((block) => block.type === 'text')?.text.trim();
  if (!text) throw fail('malformed-output', 'The AI returned an empty answer.');
  return text;
}

/** Most specific first. The SDK has already retried what is worth retrying. */
function toRuntimeError(error: unknown, signal: AbortSignal, model: string): RuntimeError {
  if (error instanceof RuntimeError) return error;
  if (signal.aborted || error instanceof Anthropic.APIUserAbortError) return new RuntimeError('cancelled', 'Cancelled.');
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new RuntimeError('timeout', 'The AI took too long to answer.', true);
  if (error instanceof Anthropic.APIConnectionError) return new RuntimeError('unavailable', 'Claude cannot be reached. Check the internet connection. Your work is saved.', true);
  if (error instanceof Anthropic.AuthenticationError) return new RuntimeError('unauthorized', 'Claude rejected the API key. Ask IT for a new one.');
  if (error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) {
    return new RuntimeError('misconfigured', 'Your company\u2019s Claude account cannot use {model}. Ask IT to allow it.', false, { model });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new RuntimeError('rate-limited', 'Claude is refusing requests: too many at once, or the company\u2019s spending limit is reached.');
  }
  if (error instanceof Anthropic.ContentTooLargeError) return new RuntimeError('too-large', 'The request was too large for Claude.');
  if (error instanceof Anthropic.APIError && error.status === 402) {
    return new RuntimeError('misconfigured', 'Claude reports a billing problem on the company\u2019s account. Ask IT to check it.');
  }
  if (error instanceof Anthropic.InternalServerError) return new RuntimeError('unavailable', 'Claude is having problems right now. Your work is saved.', true);
  if (error instanceof Anthropic.APIError) return new RuntimeError('failed', 'Claude did not accept the request (HTTP {status}).', false, { status: error.status ?? 0 });
  return new RuntimeError('failed', 'The AI request failed.');
}
