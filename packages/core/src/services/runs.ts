import type { AssistantId, Run } from '../contracts/domain.ts';
import { assertRunMove } from '../domain/case-state.ts';
import { PolicyDeniedError } from '../domain/policy.ts';
import { LocalizedError, type Tr } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { CLAUDE_MODELS, NANO_USD, type ModelLevel } from '../contracts/models.ts';
import { chooseLevel, nextLevel } from '../domain/model-routing.ts';
import { RuntimeError, type AgentRuntime, type ExecuteOptions, type RuntimeRequest, type RuntimeResponse } from '../runtime/types.ts';
import { NotFoundError, type OfficeContext } from './context.ts';

type RunRow = Run & { input: string; idempotencyKey: string; timeoutMs: number; cancelRequested: number };

export interface RunTools {
  readonly runId: string;
  readonly caseId: string | null;
  readonly input: Record<string, unknown>;
  /** Records which assistant is doing what right now. This is what the office view shows. */
  step(assistantId: AssistantId, text: string): void;
  /** Throws if the run was cancelled. Call after every await, before committing anything. */
  guard(): void;
  /** Sends one bounded request to the AI runtime, with policy, limits and usage accounting applied. */
  ask<R extends RuntimeRequest>(request: R, options?: AskOptions<R>): Promise<OutputOf<R>>;
}

type OutputOf<R extends RuntimeRequest> = RuntimeResponse<R['purpose']>['output'];

export interface AskOptions<R extends RuntimeRequest> {
  /** The employee asked for this model level. Without it, the task decides. */
  level?: ModelLevel | null;
  /** Checks an answer in code and says what is wrong with it. Then one more capable model, or the same one in the Claude app, tries again. */
  problems?: (output: OutputOf<R>) => string[];
  /** Builds the request again when it is handed over much later than it was made. */
  latest?: () => R;
}

/** Failures a more capable model may well get right. Connection and account problems are not among them. */
const WORTH_A_STRONGER_MODEL: readonly string[] = ['malformed-output', 'refused'];

/** One run may read a message, write a reply and have a stronger model try again. */
const RUN_TIMEOUT_MS = 300_000;

/** Why a waiting run is stopped: what it was based on has changed, so it begins again. */
const START_OVER = Symbol('start over');

interface ActiveRun {
  caseId: string | null;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Waits for the employee to start the Claude app. It then takes no place in the queue, and no clock runs. */
  waiting: boolean;
  /** Settles once the run has written its last word. */
  ended: Promise<void>;
}

export type RunHandler = (tools: RunTools) => Promise<void>;

export class CancelledError extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'CancelledError';
  }
}

export interface EnqueueRequest {
  caseId: string | null;
  kind: string;
  assistantId: AssistantId;
  input?: Record<string, unknown>;
  /** Two requests with the same key are the same piece of work; the second is ignored. */
  idempotencyKey: string;
  timeoutMs?: number;
  maxAttempts?: number;
}

/**
 * Durable job queue for assistant work.
 *
 * Every run is a database row before it starts, so work survives restarts.
 * The queue is event-driven: nothing polls a model, and nothing runs unless
 * a run was explicitly enqueued.
 */
export class RunQueue {
  private readonly handlers = new Map<string, RunHandler>();
  private readonly active = new Map<string, ActiveRun>();
  private idleWaiters: (() => void)[] = [];
  private stopped = false;

  constructor(
    private readonly ctx: OfficeContext,
    private readonly concurrency = 2,
    private readonly isPaused: (assistantId: AssistantId) => boolean = () => false,
  ) {}

  register(kind: string, handler: RunHandler): void {
    this.handlers.set(kind, handler);
  }

  enqueue(request: EnqueueRequest): { run: Run; created: boolean } {
    const id = newId('run');
    const result = this.ctx.db.run(
      `INSERT OR IGNORE INTO runs (id, caseId, kind, assistantId, status, idempotencyKey, input, maxAttempts, timeoutMs, queuedAt)
       VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`,
      [
        id,
        request.caseId,
        request.kind,
        request.assistantId,
        request.idempotencyKey,
        JSON.stringify(request.input ?? {}),
        request.maxAttempts ?? 2,
        request.timeoutMs ?? RUN_TIMEOUT_MS,
        this.ctx.now(),
      ],
    );
    const created = result.changes === 1;
    const row = created
      ? this.row(id)
      : (this.ctx.db.get<RunRow>('SELECT * FROM runs WHERE idempotencyKey = ?', [request.idempotencyKey]) as RunRow);
    if (created) {
      this.ctx.emit('runs');
      queueMicrotask(() => this.pump());
    }
    return { run: toRun(row), created };
  }

  /**
   * Called once at startup. Runs that were mid-flight when the app stopped
   * are marked interrupted and queued again while attempts remain.
   */
  recover(): number {
    // Work the Claude app had not answered is offered again. Nothing failed, so it costs no attempt.
    this.ctx.db.run("UPDATE runs SET status = 'queued', step = NULL, attempt = MAX(attempt - 1, 0) WHERE status = 'waiting_for_input' OR (status = 'running' AND runtimeName = 'claude-app')");
    const stuck = this.ctx.db.all<RunRow>("SELECT * FROM runs WHERE status = 'running'");
    for (const run of stuck) {
      const retry = run.attempt < run.maxAttempts;
      this.ctx.db.run('UPDATE runs SET status = ?, step = ?, error = ?, finishedAt = ? WHERE id = ?', [
        retry ? 'queued' : 'failed',
        retry ? this.ctx.tr('Resuming after the app was closed') : null,
        retry ? null : this.ctx.tr('The app closed while this was running.'),
        retry ? null : this.ctx.now(),
        run.id,
      ]);
      this.ctx.log({
        caseId: run.caseId,
        actor: 'system',
        kind: 'run.interrupted',
        summary: retry ? this.ctx.tr('Work was interrupted when the app closed; resuming.') : this.ctx.tr('Work was interrupted when the app closed and could not be resumed.'),
      });
    }
    if (stuck.length > 0) this.ctx.emit('runs', 'activity');
    return stuck.length;
  }

  /** Starts queued runs up to the concurrency limit. One run per case at a time. */
  pump(): void {
    if (this.stopped) return;
    const queued = this.ctx.db.all<RunRow>("SELECT * FROM runs WHERE status = 'queued' ORDER BY queuedAt, rowid");
    for (const run of queued) {
      if (this.busy() >= this.concurrency) break;
      if (this.active.has(run.id) || this.isPaused(run.assistantId)) continue;
      const busyCase = run.caseId !== null && [...this.active.values()].some((other) => other.caseId === run.caseId);
      if (busyCase) continue;
      const active: ActiveRun = { caseId: run.caseId, controller: new AbortController(), timer: undefined, waiting: false, ended: Promise.resolve() };
      this.active.set(run.id, active);
      active.ended = this.start(run, active);
    }
    if (this.busy() === 0) this.resolveIdle();
  }

  private busy(): number {
    return [...this.active.values()].filter((run) => !run.waiting).length;
  }

  private async start(run: RunRow, active: ActiveRun): Promise<void> {
    const handler = this.handlers.get(run.kind);
    const { controller } = active;
    assertRunMove(run.status, 'running');
    this.ctx.db.run("UPDATE runs SET status = 'running', attempt = attempt + 1, startedAt = ?, error = NULL, runtimeName = ? WHERE id = ?", [
      this.ctx.now(),
      this.ctx.runtime().name,
      run.id,
    ]);
    this.ctx.emit('runs');
    this.startClock(active, run.timeoutMs);

    try {
      if (!handler) throw new Error(`No handler is registered for "${run.kind}".`);
      await handler(this.toolsFor(run, controller.signal));
      this.finish(run.id, this.cancelRequested(run.id) ? 'cancelled' : 'succeeded', null);
    } catch (error) {
      // The office is closing: the row stays as it is, and the next start picks it up.
      if (!this.stopped) this.settleFailure(run.id, error, controller.signal);
    } finally {
      clearTimeout(active.timer);
      this.active.delete(run.id);
      if (!this.stopped) {
        this.ctx.emit('runs');
        queueMicrotask(() => this.pump());
      }
    }
  }

  private startClock(active: ActiveRun, timeoutMs: number): void {
    active.timer = setTimeout(() => active.controller.abort(new RuntimeError('timeout', 'This took too long and was stopped.', true)), timeoutMs);
  }

  /** The run waits for the Claude app, or the app is working on it. Either can take as long as the employee likes. */
  private hold(runId: string, status: 'waiting_for_input' | 'running'): void {
    const active = this.active.get(runId);
    if (!active) return;
    clearTimeout(active.timer);
    active.waiting = true;
    const current = this.row(runId).status;
    if (current === status) return;
    assertRunMove(current, status);
    this.ctx.db.run('UPDATE runs SET status = ? WHERE id = ?', [status, runId]);
    this.ctx.emit('runs');
    // Other work can go on in the meantime.
    queueMicrotask(() => this.pump());
  }

  private resume(runId: string): void {
    const active = this.active.get(runId);
    if (!active?.waiting || active.controller.signal.aborted) return;
    active.waiting = false;
    this.startClock(active, this.row(runId).timeoutMs);
    this.ctx.db.run("UPDATE runs SET status = 'running' WHERE id = ?", [runId]);
    this.ctx.emit('runs');
  }

  /**
   * What waiting work was based on has changed: it begins again, so the Claude
   * app is never given yesterday's facts. An answer to the old request is refused.
   */
  startOver(filter: { caseId?: string; kind?: string } = {}): number {
    const waiting = this.waitingRuns(filter);
    for (const { row, active } of waiting) {
      active.waiting = false;
      this.ctx.db.run("UPDATE runs SET status = 'queued', step = NULL, attempt = MAX(attempt - 1, 0) WHERE id = ?", [row.id]);
      active.controller.abort(START_OVER);
    }
    if (waiting.length > 0) this.ctx.emit('runs');
    return waiting.length;
  }

  /** Waiting work that is no longer needed, for example because the client was answered another way. Returns what it was given to do. */
  dropWaiting(filter: { caseId: string; kind?: string }): Record<string, unknown>[] {
    return this.waitingRuns(filter).map(({ row, active }) => {
      this.finish(row.id, 'cancelled', null);
      this.ctx.db.run('UPDATE runs SET cancelRequested = 1 WHERE id = ?', [row.id]);
      active.controller.abort();
      this.ctx.emit('runs');
      return parseJson<Record<string, unknown>>(row.input, {});
    });
  }

  private waitingRuns(filter: { caseId?: string; kind?: string }): { row: RunRow; active: ActiveRun }[] {
    return [...this.active.entries()]
      .filter(([, active]) => active.waiting && !active.controller.signal.aborted)
      .map(([id, active]) => ({ row: this.row(id), active }))
      .filter(({ row }) => (!filter.caseId || row.caseId === filter.caseId) && (!filter.kind || row.kind === filter.kind));
  }

  private settleFailure(runId: string, error: unknown, signal: AbortSignal): void {
    const run = this.row(runId);
    if (signal.reason === START_OVER) {
      // Written again in case the change that caused this was rolled back.
      this.ctx.db.run("UPDATE runs SET status = 'queued', step = NULL WHERE id = ? AND status != 'cancelled'", [runId]);
      return;
    }
    if (error instanceof CancelledError || this.cancelRequested(runId) || (error instanceof RuntimeError && error.code === 'cancelled')) {
      this.finish(runId, 'cancelled', null);
      return;
    }
    const timedOut = signal.aborted && signal.reason instanceof RuntimeError ? signal.reason : null;
    const failure = timedOut ?? error;
    const retryable = failure instanceof RuntimeError && failure.retryable && run.attempt < run.maxAttempts;
    const message = describe(failure, this.ctx.tr);
    if (retryable) {
      this.ctx.db.run("UPDATE runs SET status = 'queued', step = ?, error = ? WHERE id = ?", [this.ctx.tr('Trying again'), message, runId]);
      return;
    }
    this.finish(runId, 'failed', message);
    this.ctx.log({ caseId: run.caseId, actor: run.assistantId, kind: 'run.failed', summary: this.ctx.tr('Could not finish: {reason}', { reason: message }) });
    this.ctx.emit('activity', 'cases');
  }

  private finish(runId: string, status: 'succeeded' | 'failed' | 'cancelled', error: string | null): void {
    this.ctx.db.run('UPDATE runs SET status = ?, error = ?, finishedAt = ?, step = CASE WHEN ? = \'succeeded\' THEN step ELSE NULL END WHERE id = ?', [
      status,
      error,
      this.ctx.now(),
      status,
      runId,
    ]);
  }

  private toolsFor(run: RunRow, signal: AbortSignal): RunTools {
    const guard = () => {
      if (signal.aborted || this.cancelRequested(run.id)) throw new CancelledError();
    };
    return {
      runId: run.id,
      caseId: run.caseId,
      input: parseJson<Record<string, unknown>>(run.input, {}),
      guard,
      step: (assistantId, text) => {
        guard();
        this.ctx.db.run('UPDATE runs SET assistantId = ?, step = ? WHERE id = ?', [assistantId, text, run.id]);
        this.ctx.emit('runs');
      },
      ask: async (request, options) => {
        guard();
        const output = await this.ask(request, signal, options);
        guard();
        return output;
      },
    };
  }

  /**
   * One bounded AI request, with policy, limits and usage accounting applied.
   *
   * With a runtime that can choose a model, the task decides the level. An
   * unusable answer, or one that fails the caller's check, gets exactly one
   * more try on the next level up.
   */
  async ask<R extends RuntimeRequest>(request: R, signal?: AbortSignal, options: AskOptions<R> = {}): Promise<OutputOf<R>> {
    const runtime = this.ctx.runtime();
    if (runtime.name === 'claude-app') return this.handOver(runtime, request, signal, options);
    if (runtime.name !== 'claude') return this.attempt(runtime, request, signal);

    const settings = this.ctx.settings().claude;
    const level = options.level ?? chooseLevel(request, settings);
    const higher = options.level ? null : nextLevel(level, settings);
    let first: OutputOf<R>;
    try {
      first = await this.attempt(runtime, request, signal, { level });
    } catch (error) {
      if (!higher || !(error instanceof RuntimeError) || !WORTH_A_STRONGER_MODEL.includes(error.code)) throw error;
      this.noteStrongerTry(request.runId);
      return this.attempt(runtime, request, signal, { level: higher });
    }
    if (!higher || !options.problems || options.problems(first).length === 0) return first;
    this.noteStrongerTry(request.runId);
    try {
      return await this.attempt(runtime, request, signal, { level: higher });
    } catch (error) {
      if (error instanceof RuntimeError && error.code === 'cancelled') throw error;
      // The first answer is still usable: its problems are shown to the employee.
      return first;
    }
  }

  /** The employee's own Claude app does the work, when the employee asks it to. Until then the run waits. */
  private async handOver<R extends RuntimeRequest>(runtime: AgentRuntime, request: R, signal: AbortSignal | undefined, { problems, latest }: AskOptions<R>): Promise<OutputOf<R>> {
    if (!this.active.has(request.runId)) throw new RuntimeError('unsupported', 'The Claude app can only be given work that belongs to a case.');
    try {
      return await this.attempt(runtime, request, signal, {
        handover: {
          onState: (state) => (state === 'answered' ? this.resume(request.runId) : this.hold(request.runId, state === 'working' ? 'running' : 'waiting_for_input')),
          problems: problems as ((output: unknown) => string[]) | undefined,
          latest,
        },
      });
    } finally {
      if (!this.stopped) this.resume(request.runId);
    }
  }

  private noteStrongerTry(runId: string): void {
    this.ctx.db.run('UPDATE runs SET step = ? WHERE id = ?', [this.ctx.tr('Checking failed; trying a stronger model'), runId]);
    this.ctx.emit('runs');
  }

  private async attempt<R extends RuntimeRequest>(runtime: AgentRuntime, request: R, signal?: AbortSignal, options: ExecuteOptions = {}): Promise<OutputOf<R>> {
    const { level } = options;
    const settings = this.ctx.settings().runtime;
    this.ctx.policy.enforce('send-to-ai-runtime', {
      actor: 'assistant',
      remoteInference: runtime.name === 'claude' || runtime.name === 'claude-app' || (runtime.name === 'openclaw' && settings.declaredLocation !== 'this-computer'),
      localOnlyRequired: settings.localOnlyRequired,
    });
    if (runtime.name !== 'demo') this.enforceLimits(runtime);
    const started = Date.now();
    let response: RuntimeResponse<R['purpose']> | null = null;
    let failure: unknown = null;
    try {
      response = await runtime.execute(request, signal, options);
      return response.output;
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      // Unusable answers are billed too, so they count towards the budget. Work the Claude app never answered is not a request.
      const billed = failure instanceof RuntimeError ? failure.billed : null;
      if (response !== null || runtime.name !== 'claude-app') this.ctx.db.run(
        'INSERT INTO model_usage (runId, at, runtime, model, purpose, ok, inputTokens, outputTokens, requestBytes, durationMs, level, costNanoUsd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          request.runId,
          this.ctx.now(),
          runtime.name,
          response?.model ?? billed?.model ?? (level ? CLAUDE_MODELS[level].id : settings.declaredModel),
          request.purpose,
          response !== null,
          response?.usage.inputTokens ?? billed?.inputTokens ?? null,
          response?.usage.outputTokens ?? billed?.outputTokens ?? null,
          response?.requestBytes ?? 0,
          response?.durationMs ?? Date.now() - started,
          level ?? null,
          response?.costNanoUsd ?? billed?.costNanoUsd ?? null,
        ],
      );
    }
  }

  private enforceLimits(runtime: AgentRuntime): void {
    const { runtime: limits, claude } = this.ctx.settings();
    const today = this.ctx.now().slice(0, 10);
    const used = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM model_usage WHERE runtime != 'demo' AND substr(at, 1, 10) = ?", [today])?.n ?? 0;
    if (used >= limits.dailyRequestLimit) {
      throw new RuntimeError('rate-limited', "Today's limit of {n} AI requests has been reached.", false, { n: limits.dailyRequestLimit });
    }
    if (runtime.name !== 'claude') return;
    const spent = this.ctx.db.get<{ n: number | null }>("SELECT SUM(costNanoUsd) AS n FROM model_usage WHERE runtime = 'claude' AND substr(at, 1, 7) = ?", [today.slice(0, 7)])?.n ?? 0;
    if (spent >= claude.monthlyBudgetUsd * NANO_USD) {
      throw new RuntimeError('budget', "This month's AI budget of ${amount} is used up. IT can raise it in Settings \u2192 AI connection.", false, { amount: claude.monthlyBudgetUsd });
    }
  }

  /** Queued, but its assistant is paused, so it does not start by itself. */
  isHeld(run: Run): boolean {
    return run.status === 'queued' && this.isPaused(run.assistantId);
  }

  hasQueued(caseId: string, kind: string): boolean {
    return this.ctx.db.get("SELECT 1 AS found FROM runs WHERE caseId = ? AND kind = ? AND status = 'queued'", [caseId, kind]) !== undefined;
  }

  cancel(runId: string): Run {
    const run = this.row(runId);
    if (run.status === 'queued' || run.status === 'waiting_for_input' || run.status === 'interrupted') this.finish(runId, 'cancelled', null);
    if (run.status === 'running' || run.status === 'waiting_for_input') {
      this.ctx.db.run('UPDATE runs SET cancelRequested = 1 WHERE id = ?', [runId]);
      this.ctx.runtime().cancel(runId);
      this.active.get(runId)?.controller.abort();
    }
    this.ctx.log({ caseId: run.caseId, actor: 'employee', kind: 'run.cancelled', summary: this.ctx.tr('Cancelled work in progress') });
    this.ctx.emit('runs', 'activity');
    return toRun(this.row(runId));
  }

  /** Ends all work on a case, and resolves when nothing will write to it any more. */
  async stopAll(caseId: string): Promise<void> {
    const working = () => [...this.active.values()].filter((run) => run.caseId === caseId);
    do {
      for (const run of this.list({ caseId, active: true })) this.cancel(run.id);
      await Promise.allSettled(working().map((run) => run.ended));
    } while (working().length > 0);
  }

  retry(runId: string): Run {
    const run = this.row(runId);
    if (run.status !== 'failed') return toRun(run);
    this.ctx.db.run("UPDATE runs SET status = 'queued', attempt = 0, error = NULL, finishedAt = NULL, cancelRequested = 0, step = ? WHERE id = ?", [this.ctx.tr('Queued to try again'), runId]);
    this.ctx.emit('runs');
    queueMicrotask(() => this.pump());
    return toRun(this.row(runId));
  }

  get(runId: string): Run {
    return toRun(this.row(runId));
  }

  list(filter: { caseId?: string; active?: boolean; limit?: number } = {}): Run[] {
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (filter.caseId) {
      conditions.push('caseId = ?');
      params.push(filter.caseId);
    }
    if (filter.active) conditions.push("status IN ('queued','running','waiting_for_input')");
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(Math.min(filter.limit ?? 100, 300));
    return this.ctx.db.all<RunRow>(`SELECT * FROM runs ${where} ORDER BY queuedAt DESC, rowid DESC LIMIT ?`, params).map(toRun);
  }

  /** Resolves when no run is executing and none can start. A run that waits for the Claude app is not executing. */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
      queueMicrotask(() => this.pump());
    });
  }

  stop(): void {
    this.stopped = true;
    for (const { controller, timer } of this.active.values()) {
      clearTimeout(timer);
      controller.abort();
    }
  }

  private resolveIdle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  private cancelRequested(runId: string): boolean {
    return this.ctx.db.get<{ c: number }>('SELECT cancelRequested AS c FROM runs WHERE id = ?', [runId])?.c === 1;
  }

  private row(runId: string): RunRow {
    const row = this.ctx.db.get<RunRow>('SELECT * FROM runs WHERE id = ?', [runId]);
    if (!row) throw new NotFoundError('The run was not found.');
    return row;
  }
}

function describe(error: unknown, tr: Tr): string {
  if (error instanceof LocalizedError) return error.localized(tr);
  if (error instanceof PolicyDeniedError) return tr(error.decision.reason);
  if (error instanceof Error) return error.message;
  return tr('Something unexpected went wrong.');
}

function toRun(row: RunRow): Run {
  const { input: _input, idempotencyKey: _key, timeoutMs: _timeout, cancelRequested: _cancel, ...run } = row;
  return run;
}
