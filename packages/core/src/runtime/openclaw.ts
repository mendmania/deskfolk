import type { RuntimeHealthCheck, RuntimeStatus } from '../contracts/domain.ts';
import { LocalizedError, english, phrase, type Tr } from '../i18n/index.ts';
import { buildPrompt } from './prompts.ts';
import {
  InFlight,
  OUTPUT_SCHEMAS,
  RuntimeError,
  type AgentRuntime,
  type RuntimeCapabilities,
  type RuntimeRequest,
  type RuntimeResponse,
} from './types.ts';

/** The OpenClaw release this adapter was written against (documentation and source reading; see STATUS.md). */
export const OPENCLAW_TESTED_VERSION = '2026.12.17';

export interface OpenClawConfig {
  /** Must be a loopback origin such as http://127.0.0.1:19789. */
  baseUrl: string;
  /** Agent id in the dedicated gateway (`agents.entries.<id>`). */
  agentId: string;
  /** Model the administrator says the gateway uses. Not readable over HTTP, so it is a declaration. */
  declaredModel: string | null;
  /** Where the administrator says inference happens. */
  declaredLocation: 'this-computer' | 'remote-provider' | 'unknown';
  timeoutMs: number;
  maxRequestBytes: number;
  maxRetries: number;
}

export const DEFAULT_OPENCLAW_CONFIG: OpenClawConfig = {
  baseUrl: 'http://127.0.0.1:19789',
  agentId: 'deskfolk',
  declaredModel: null,
  declaredLocation: 'unknown',
  timeoutMs: 60_000,
  maxRequestBytes: 256 * 1024,
  maxRetries: 1,
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OpenClawDependencies {
  /** Reads the gateway token from OS-protected storage. Called per request; never cached here. */
  getToken: () => Promise<string | null>;
  fetch?: FetchLike;
  /** Writes the diagnostic in the employee's language. */
  tr?: Tr;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const EMPTY_REPLY = 'No response from OpenClaw.';

export function assertLoopback(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new RuntimeError('misconfigured', 'The gateway address is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RuntimeError('misconfigured', 'The gateway address must be an http(s) URL.');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new RuntimeError('misconfigured', 'The gateway address must be on this computer (loopback). "{host}" is not allowed.', false, { host: url.hostname });
  }
  if (url.username || url.password) throw new RuntimeError('misconfigured', 'The gateway address must not contain credentials.');
  return url;
}

/**
 * Talks to the employee's dedicated OpenClaw gateway over its
 * OpenResponses-compatible HTTP endpoint (POST /v1/responses).
 *
 * Deliberate choices, each traceable to docs/research/openclaw-gateway-notes.md:
 *  - no `tools`, so the model cannot be handed a capability from here;
 *  - no `user`, session key or previous_response_id, so requests do not share a session;
 *  - no `x-openclaw-model`, so this client can never redirect inference to another model;
 *  - redirects are refused; only loopback addresses are accepted.
 */
export class OpenClawRuntime implements AgentRuntime {
  readonly name = 'openclaw' as const;
  private readonly inFlight = new InFlight();
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly config: OpenClawConfig,
    private readonly deps: OpenClawDependencies,
  ) {
    this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
    this.tr = deps.tr ?? english;
  }

  private readonly tr: Tr;

  getCapabilities(): RuntimeCapabilities {
    return {
      name: 'openclaw',
      freeFormInstructions: true,
      streaming: false,
      structuredOutput: 'validated-json',
      maxRequestBytes: this.config.maxRequestBytes,
      testedAgainst: OPENCLAW_TESTED_VERSION,
    };
  }

  cancel(runId: string): void {
    this.inFlight.cancel(runId);
  }

  getStatus(runId: string): 'running' | 'idle' {
    return this.inFlight.has(runId) ? 'running' : 'idle';
  }

  async execute<R extends RuntimeRequest>(request: R, signal?: AbortSignal): Promise<RuntimeResponse<R['purpose']>> {
    const base = assertLoopback(this.config.baseUrl);
    const prompt = buildPrompt(request);
    const body = JSON.stringify({
      model: `openclaw/${this.config.agentId}`,
      instructions: prompt.instructions,
      input: prompt.input,
      max_output_tokens: prompt.maxOutputTokens,
    });
    const requestBytes = Buffer.byteLength(body);
    if (requestBytes > this.config.maxRequestBytes) {
      throw new RuntimeError('too-large', 'This request is larger than the configured limit. Use fewer or smaller sources.');
    }
    const token = await this.deps.getToken();
    if (!token) throw new RuntimeError('unauthorized', 'No gateway token is enrolled on this computer.');

    const inner = this.inFlight.begin(request.runId, signal);
    try {
      let lastError: RuntimeError | null = null;
      for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
        try {
          const payload = await this.post(new URL('/v1/responses', base).toString(), token, body, inner);
          const text = outputText(payload);
          const output = OUTPUT_SCHEMAS[request.purpose].safeParse(parseJsonObject(text));
          if (!output.success) {
            throw new RuntimeError('malformed-output', 'The AI returned an answer in an unexpected shape. Nothing was changed.');
          }
          return {
            output: output.data as RuntimeResponse<R['purpose']>['output'],
            model: this.config.declaredModel,
            usage: usageOf(payload),
            costNanoUsd: null,
            requestBytes,
          };
        } catch (error) {
          const runtimeError = toRuntimeError(error, inner);
          if (!runtimeError.retryable || attempt === this.config.maxRetries) throw runtimeError;
          lastError = runtimeError;
          await delay(400 * (attempt + 1), inner);
        }
      }
      throw lastError ?? new RuntimeError('failed', 'The AI request failed.');
    } finally {
      this.inFlight.end(request.runId);
    }
  }

  private async post(url: string, token: string, body: string, signal: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.any([signal, timeout]),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new RuntimeError('misconfigured', 'The gateway tried to redirect the request. This is not allowed.');
    }
    if (!response.ok) throw await errorFromResponse(response);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new RuntimeError('malformed-output', 'The gateway returned a response that is not JSON.');
    }
  }

  async checkHealth(): Promise<RuntimeStatus> {
    const tr = this.tr;
    const checks: RuntimeHealthCheck[] = [];
    const checkedAt = new Date().toISOString();
    const done = (ready: boolean, summary: string): RuntimeStatus => ({
      runtime: 'openclaw',
      ready,
      model: this.config.declaredModel,
      inferenceLocation: this.config.declaredLocation,
      summary,
      checks: [...checks, ...this.policyChecks()],
      checkedAt,
    });

    let base: URL;
    try {
      base = assertLoopback(this.config.baseUrl);
      checks.push({
        id: 'loopback',
        label: tr('Gateway address is on this computer'),
        status: 'pass',
        detail: tr('{origin} is a loopback address.', { origin: base.origin }),
        basis: 'verified',
        action: null,
      });
    } catch (error) {
      checks.push({
        id: 'loopback',
        label: tr('Gateway address is on this computer'),
        status: 'fail',
        detail: error instanceof LocalizedError ? error.localized(tr) : tr('Invalid address.'),
        basis: 'verified',
        action: tr('Ask IT to set the gateway address to http://127.0.0.1:<port>.'),
      });
      return done(false, tr('The gateway address is not allowed.'));
    }

    const live = await this.probe(new URL('/health', base).toString());
    checks.push({
      id: 'running',
      label: tr('Dedicated gateway is running'),
      status: live.ok ? 'pass' : 'fail',
      detail: live.ok ? tr('Answered on {origin}.', { origin: base.origin }) : tr('Nothing answered on {origin} ({reason}).', { origin: base.origin, reason: tr(live.detail) }),
      basis: 'verified',
      action: live.ok ? null : tr('Ask IT to start the Deskfolk gateway service, then check again.'),
    });
    if (!live.ok) return done(false, tr('The AI gateway is not running. Your work is saved; AI steps will wait.'));

    const ready = await this.probe(new URL('/readyz', base).toString());
    checks.push({
      id: 'ready',
      label: tr('Gateway reports ready'),
      status: ready.ok ? 'pass' : 'unknown',
      detail: ready.ok ? tr('Readiness check passed.') : tr('Readiness check did not pass ({reason}). It may still be starting.', { reason: tr(ready.detail) }),
      basis: 'verified',
      action: ready.ok ? null : tr('Wait a moment and check again.'),
    });

    const token = await this.deps.getToken();
    if (!token) {
      checks.push({
        id: 'auth',
        label: tr('Gateway token is enrolled'),
        status: 'fail',
        detail: tr('No gateway token is stored in this computer\u2019s secure storage.'),
        basis: 'verified',
        action: tr('Ask IT to enrol the gateway token in Settings \u2192 AI connection.'),
      });
      return done(false, tr('The AI gateway is running but this app has not been enrolled.'));
    }

    const models = await this.probe(new URL('/v1/models', base).toString(), token);
    if (models.status === 401 || models.status === 403) {
      checks.push({
        id: 'auth',
        label: tr('Authentication works'),
        status: 'fail',
        detail: tr('The gateway rejected the enrolled token.'),
        basis: 'verified',
        action: tr('Ask IT to re-enrol the gateway token.'),
      });
      return done(false, tr('The AI gateway rejected this app\u2019s token.'));
    }
    if (!models.ok) {
      checks.push({
        id: 'endpoint',
        label: tr('Responses endpoint is enabled'),
        status: 'fail',
        detail: tr('The gateway did not serve its model list ({reason}). The HTTP endpoint is probably not enabled.', { reason: tr(models.detail) }),
        basis: 'verified',
        action: tr('Ask IT to enable gateway.http.endpoints.responses.enabled and restart the gateway.'),
      });
      return done(false, tr('The AI gateway is running but its HTTP endpoint is not enabled.'));
    }
    checks.push({
      id: 'auth',
      label: tr('Authentication works'),
      status: 'pass',
      detail: tr('The gateway accepted the enrolled token.'),
      basis: 'verified',
      action: null,
    });

    const target = `openclaw/${this.config.agentId}`;
    const hasAgent = models.body.includes(`"${target}"`);
    checks.push({
      id: 'agent',
      label: tr('Agent "{agent}" exists', { agent: this.config.agentId }),
      status: hasAgent ? 'pass' : 'fail',
      detail: hasAgent ? tr('The gateway lists {target}.', { target }) : tr('The gateway does not list {target}.', { target }),
      basis: 'verified',
      action: hasAgent ? null : tr('Ask IT to apply the Deskfolk gateway configuration.'),
    });

    return done(
      hasAgent,
      hasAgent
        ? tr('Connected to your dedicated AI gateway.')
        : tr('Connected, but the Deskfolk agent is missing from the gateway configuration.'),
    );
  }

  /** Properties this app cannot observe over HTTP. They are stated, never claimed as verified. */
  private policyChecks(): RuntimeHealthCheck[] {
    const tr = this.tr;
    const location = this.config.declaredLocation;
    return [
      {
        id: 'model',
        label: tr('Configured model'),
        status: this.config.declaredModel ? 'info' : 'unknown',
        detail: this.config.declaredModel
          ? tr('IT declared "{model}". The gateway does not expose its model over HTTP, so this is not verified by the app.', { model: this.config.declaredModel })
          : tr('Not declared. The gateway does not expose its model over HTTP.'),
        basis: 'needs-it-confirmation',
        action: this.config.declaredModel ? null : tr('Ask IT which model the gateway uses.'),
      },
      {
        id: 'location',
        label: tr('Where inference happens'),
        status: location === 'unknown' ? 'unknown' : 'info',
        detail:
          location === 'this-computer'
            ? tr('IT declared a model running on this computer.')
            : location === 'remote-provider'
              ? tr('IT declared a remote AI provider. Text sent for a task leaves this computer.')
              : tr('Not declared. Assume text sent for a task may leave this computer.'),
        basis: 'needs-it-confirmation',
        action: null,
      },
      {
        id: 'tool-policy',
        label: tr('Tools, skills and channels are disabled'),
        status: 'unknown',
        detail: tr('Set in the gateway configuration. This app sends no tools and rejects any tool request, but cannot inspect the gateway\u2019s own policy.'),
        basis: 'needs-it-confirmation',
        action: null,
      },
      {
        id: 'retention',
        label: tr('Gateway keeps a transcript of each request'),
        status: 'info',
        detail: tr('OpenClaw stores a session transcript on this computer even for one-off requests. Retention is set by IT.'),
        basis: 'needs-it-confirmation',
        action: null,
      },
    ];
  }

  private async probe(url: string, token?: string): Promise<{ ok: boolean; status: number; detail: string; body: string }> {
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: token ? { authorization: `Bearer ${token}` } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      const body = (await response.text()).slice(0, 20_000);
      return { ok: response.ok, status: response.status, detail: `HTTP ${response.status}`, body };
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return { ok: false, status: 0, detail: name === 'TimeoutError' ? phrase('timed out') : phrase('connection refused'), body: '' };
    }
  }
}

function outputText(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null) {
    throw new RuntimeError('malformed-output', 'The gateway returned an unexpected response.');
  }
  const response = payload as { status?: unknown; output?: unknown; error?: { message?: unknown }; incomplete_details?: unknown };
  if (response.status === 'failed' || response.status === 'cancelled') {
    throw new RuntimeError('failed', response.status === 'failed' ? 'The AI run failed.' : 'The AI run was cancelled.', response.status === 'failed');
  }
  if (response.status === 'incomplete') {
    throw new RuntimeError('malformed-output', 'The AI answer was cut off before it finished.');
  }
  if (!Array.isArray(response.output)) {
    throw new RuntimeError('malformed-output', 'The gateway returned an unexpected response.');
  }
  const parts: string[] = [];
  for (const item of response.output as { type?: unknown; content?: unknown }[]) {
    if (item.type === 'function_call') {
      throw new RuntimeError('tool-requested', 'The AI tried to use a tool. Tools are not available; nothing was done.');
    }
    if (item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content as { type?: unknown; text?: unknown }[]) {
      if (part.type === 'output_text' && typeof part.text === 'string') parts.push(part.text);
    }
  }
  const text = parts.join('').trim();
  if (!text || text === EMPTY_REPLY) throw new RuntimeError('malformed-output', 'The AI returned an empty answer.', true);
  return text;
}

/** Accepts a bare JSON object, optionally wrapped in a markdown fence. Anything else is rejected. */
export function parseJsonObject(text: string): unknown {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  const candidate = (fenced?.[1] ?? text).trim();
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    return null;
  }
}

function usageOf(payload: unknown): { inputTokens: number | null; outputTokens: number | null } {
  const usage = (payload as { usage?: { input_tokens?: unknown; output_tokens?: unknown } }).usage;
  return {
    inputTokens: typeof usage?.input_tokens === 'number' ? usage.input_tokens : null,
    outputTokens: typeof usage?.output_tokens === 'number' ? usage.output_tokens : null,
  };
}

async function errorFromResponse(response: Response): Promise<RuntimeError> {
  await response.text().catch(() => '');
  switch (response.status) {
    case 401:
    case 403:
      return new RuntimeError('unauthorized', 'The AI gateway rejected this app\u2019s token.');
    case 404:
    case 405:
      return new RuntimeError('misconfigured', 'The AI gateway does not have its responses endpoint enabled.');
    case 408:
      return new RuntimeError('timeout', 'The AI gateway timed out reading the request.', true);
    case 413:
      return new RuntimeError('too-large', 'The request was too large for the AI gateway.');
    case 429:
      return new RuntimeError('rate-limited', 'The AI gateway is refusing requests for the moment.');
    case 503:
      return new RuntimeError('unavailable', 'The AI gateway is still starting.', true);
    default:
      return new RuntimeError('failed', 'The AI gateway reported an error (HTTP {status}).', response.status >= 500, { status: response.status });
  }
}

function toRuntimeError(error: unknown, signal: AbortSignal): RuntimeError {
  if (error instanceof RuntimeError) return error;
  if (signal.aborted) return new RuntimeError('cancelled', 'Cancelled.');
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError') return new RuntimeError('timeout', 'The AI took too long to answer.', true);
  const cause = error instanceof Error ? String((error as { cause?: unknown }).cause ?? error.message) : '';
  if (/redirect/i.test(cause)) {
    return new RuntimeError('misconfigured', 'The gateway tried to redirect the request. This is not allowed.');
  }
  return new RuntimeError('unavailable', 'The AI gateway is not reachable. Your work is saved.', true);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new RuntimeError('cancelled', 'Cancelled.'));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new RuntimeError('cancelled', 'Cancelled.'));
    }, { once: true });
  });
}
