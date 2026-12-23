import type { RuntimeHealthCheck, RuntimeStatus } from '../contracts/domain.ts';
import { english, type Tr } from '../i18n/index.ts';
import { newId } from '../infra/ids.ts';
import { HANDOVER_RULES, buildPrompt } from './prompts.ts';
import { OUTPUT_SCHEMAS, RuntimeError, type AgentRuntime, type ExecuteOptions, type Purpose, type RuntimeCapabilities, type RuntimeRequest, type RuntimeResponse } from './types.ts';

/** The Claude app may have been closed halfway: after this, the work is shown as waiting again. */
const WORKING_FOR_MS = 10 * 60_000;
/** After this many answers that fail the checks, the next one is kept and its problems are shown to the employee. */
const CORRECTIONS = 2;

interface Piece {
  id: string;
  request: RuntimeRequest;
  options: ExecuteOptions;
  takenAt: number | null;
  corrections: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  finish: (response: RuntimeResponse) => void;
  fail: (error: unknown) => void;
}

export interface OfferedWork {
  id: string;
  runId: string;
  purpose: Purpose;
  state: 'waiting' | 'working';
}

export interface TakenWork extends OfferedWork {
  instructions: string;
  /** JSON with one `data` field. */
  input: string;
}

/** `gone`: answered already, cancelled, or out of date. `refused`: the answer can be corrected and handed in again. */
export type HandIn = { outcome: 'saved' } | { outcome: 'gone' } | { outcome: 'refused'; problems: string[] };

export interface ClaudeAppDeps {
  tr?: Tr;
  /** When the Claude app last talked to this office; null when it never did. */
  lastSeen: () => string | null;
  /** The Claude app still has an add-on from before the last change to it. */
  outdated?: () => boolean;
  workingForMs?: number;
}

/**
 * The employee's own Claude app does the work, on their own plan.
 *
 * The direction is reversed: Deskfolk never contacts Claude and never sees a
 * Claude sign-in. A request waits here until the employee asks their Claude app
 * to prepare the replies and the app collects it through the add-on.
 */
export class ClaudeAppRuntime implements AgentRuntime {
  readonly name = 'claude-app' as const;
  private readonly pieces = new Map<string, Piece>();
  private readonly tr: Tr;

  constructor(private readonly deps: ClaudeAppDeps) {
    this.tr = deps.tr ?? english;
  }

  execute<R extends RuntimeRequest>(request: R, signal?: AbortSignal, options: ExecuteOptions = {}): Promise<RuntimeResponse<R['purpose']>> {
    const id = newId('wrk');
    const work = new Promise<RuntimeResponse>((resolve, reject) => {
      const stop = () => reject(new RuntimeError('cancelled', 'Cancelled.'));
      if (signal?.aborted) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      this.pieces.set(id, { id, request, options, takenAt: null, corrections: 0, timer: undefined, finish: resolve, fail: reject });
      options.handover?.onState('waiting');
    });
    return work.finally(() => {
      clearTimeout(this.pieces.get(id)?.timer);
      this.pieces.delete(id);
    }) as Promise<RuntimeResponse<R['purpose']>>;
  }

  /** Oldest first. */
  offered(): OfferedWork[] {
    return [...this.pieces.values()].map(describe);
  }

  /**
   * Hands out one piece, with the facts as they are now. Without an id it is the
   * oldest one nobody has. When all are taken it is the oldest of those, because
   * the chat that took it may have been closed.
   */
  take(id?: string): TakenWork | null {
    const all = [...this.pieces.values()];
    const piece = id ? this.pieces.get(id) : (all.find((entry) => entry.takenAt === null) ?? all[0]);
    if (!piece) return null;
    try {
      piece.request = piece.options.handover?.latest?.() ?? piece.request;
    } catch (error) {
      this.pieces.delete(piece.id);
      piece.fail(error);
      return id ? null : this.take();
    }
    piece.takenAt = Date.now();
    clearTimeout(piece.timer);
    piece.timer = setTimeout(() => {
      piece.takenAt = null;
      piece.options.handover?.onState('waiting');
    }, this.deps.workingForMs ?? WORKING_FOR_MS);
    piece.options.handover?.onState('working');
    const { instructions, input } = buildPrompt(piece.request, HANDOVER_RULES);
    return { ...describe(piece), instructions, input };
  }

  handIn(id: string, answer: unknown): HandIn {
    const piece = this.pieces.get(id);
    if (!piece) return { outcome: 'gone' };
    const parsed = OUTPUT_SCHEMAS[piece.request.purpose].safeParse(answer);
    if (!parsed.success) return { outcome: 'refused', problems: parsed.error.issues.slice(0, 8).map((issue) => `${issue.path.join('.') || 'answer'}: ${issue.message}`) };
    const problems = piece.corrections < CORRECTIONS ? (piece.options.handover?.problems?.(parsed.data) ?? []) : [];
    if (problems.length > 0) {
      piece.corrections += 1;
      return { outcome: 'refused', problems };
    }
    // Removed at once: a second answer to the same work must find nothing.
    this.pieces.delete(id);
    clearTimeout(piece.timer);
    piece.options.handover?.onState('answered');
    piece.finish({
      output: parsed.data,
      model: this.name,
      usage: { inputTokens: null, outputTokens: null },
      costNanoUsd: null,
      requestBytes: Buffer.byteLength(buildPrompt(piece.request, HANDOVER_RULES).input),
      durationMs: piece.takenAt === null ? 0 : Date.now() - piece.takenAt,
    });
    return { outcome: 'saved' };
  }

  cancel(runId: string): void {
    for (const piece of this.pieces.values()) if (piece.request.runId === runId) piece.fail(new RuntimeError('cancelled', 'Cancelled.'));
  }

  getStatus(runId: string): 'running' | 'idle' {
    return [...this.pieces.values()].some((piece) => piece.request.runId === runId) ? 'running' : 'idle';
  }

  getCapabilities(): RuntimeCapabilities {
    return { name: this.name, freeFormInstructions: true, streaming: false, structuredOutput: 'validated-json', maxRequestBytes: 256 * 1024, testedAgainst: null };
  }

  async checkHealth(): Promise<RuntimeStatus> {
    const { tr } = this;
    const seen = this.deps.lastSeen() !== null;
    const addOnOutdated = seen && (this.deps.outdated?.() ?? false);
    const checks: RuntimeHealthCheck[] = [
      {
        id: 'add-on',
        label: tr('Your Claude app knows Deskfolk'),
        status: seen ? (addOnOutdated ? 'info' : 'pass') : 'fail',
        detail: seen
          ? addOnOutdated
            ? tr('The add-on in your Claude app works, but there is a newer one.')
            : tr('The add-on in your Claude app has connected to this office.')
          : tr('The add-on in your Claude app has not connected to this office yet.'),
        basis: 'verified',
        action: seen ? null : tr('Follow the steps below. If you have added it already, quit the Claude app and open it again.'),
      },
      {
        id: 'account',
        label: tr('Your own Claude account'),
        status: 'info',
        detail: tr('Client messages and the facts for each reply go to Anthropic through your account. On a personal plan, switch off the use of your chats for training in the Claude app\u2019s privacy settings first.'),
        basis: 'needs-it-confirmation',
        action: tr('Ask IT whether you may use your own Claude account for client messages.'),
      },
      {
        id: 'other-tools',
        label: tr('Other connections in your Claude app'),
        status: 'info',
        detail: tr('A client\u2019s message could try to misuse them. Prepare replies in a chat of their own, with other connections switched off.'),
        basis: 'needs-it-confirmation',
        action: null,
      },
    ];
    return {
      runtime: this.name,
      ready: seen,
      model: null,
      inferenceLocation: 'remote-provider',
      summary: seen ? tr('Connected to your Claude app.') : tr('Your Claude app is not connected yet.'),
      checks,
      addOnOutdated,
      checkedAt: new Date().toISOString(),
    };
  }
}

function describe(piece: Piece): OfferedWork {
  return { id: piece.id, runId: piece.request.runId, purpose: piece.request.purpose, state: piece.takenAt === null ? 'waiting' : 'working' };
}
