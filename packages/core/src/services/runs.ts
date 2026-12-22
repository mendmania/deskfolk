import type { AssistantId, Run } from '../contracts/domain.ts';
import { assertRunMove } from '../domain/case-state.ts';
import { PolicyDeniedError } from '../domain/policy.ts';
import { LocalizedError, type Tr } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { RuntimeError, type RuntimeRequest, type RuntimeResponse } from '../runtime/types.ts';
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
  ask<R extends RuntimeRequest>(request: R): Promise<RuntimeResponse<R['purpose']>['output']>;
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
  private readonly active = new Map<string, AbortController>();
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
        request.timeoutMs ?? 90_000,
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
      if (this.active.size >= this.concurrency) break;
      if (this.isPaused(run.assistantId)) continue;
      const busyCase = run.caseId !== null && [...this.active.keys()].some((id) => this.row(id).caseId === run.caseId);
      if (busyCase) continue;
      void this.start(run);
    }
    if (this.active.size === 0) this.resolveIdle();
  }

  private async start(run: RunRow): Promise<void> {
    const handler = this.handlers.get(run.kind);
    const controller = new AbortController();
    this.active.set(run.id, controller);
    assertRunMove(run.status, 'running');
    this.ctx.db.run("UPDATE runs SET status = 'running', attempt = attempt + 1, startedAt = ?, error = NULL, runtimeName = ? WHERE id = ?", [
      this.ctx.now(),
      this.ctx.runtime().name,
      run.id,
    ]);
    this.ctx.emit('runs');
    const timer = setTimeout(() => controller.abort(new RuntimeError('timeout', 'This took too long and was stopped.', true)), run.timeoutMs);

    try {
      if (!handler) throw new Error(`No handler is registered for "${run.kind}".`);
      await handler(this.toolsFor(run, controller.signal));
      this.finish(run.id, this.cancelRequested(run.id) ? 'cancelled' : 'succeeded', null);
    } catch (error) {
      this.settleFailure(run.id, error, controller.signal);
    } finally {
      clearTimeout(timer);
      this.active.delete(run.id);
      this.ctx.emit('runs');
      queueMicrotask(() => this.pump());
    }
  }

  private settleFailure(runId: string, error: unknown, signal: AbortSignal): void {
    const run = this.row(runId);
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
      ask: async (request) => {
        guard();
        const output = await this.ask(request, signal);
        guard();
        return output;
      },
    };
  }

  /** One bounded AI request, with policy, the daily limit and usage accounting applied. */
  async ask<R extends RuntimeRequest>(request: R, signal?: AbortSignal): Promise<RuntimeResponse<R['purpose']>['output']> {
    const runtime = this.ctx.runtime();
    const settings = this.ctx.settings().runtime;
    const remote = runtime.name === 'openclaw' && settings.declaredLocation !== 'this-computer';
    this.ctx.policy.enforce('send-to-ai-runtime', {
      actor: 'assistant',
      remoteInference: remote,
      localOnlyRequired: settings.localOnlyRequired,
    });
    if (runtime.name === 'openclaw') {
      const today = this.ctx.now().slice(0, 10);
      const used = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM model_usage WHERE runtime = 'openclaw' AND substr(at, 1, 10) = ?", [today])?.n ?? 0;
      if (used >= settings.dailyRequestLimit) {
        throw new RuntimeError('rate-limited', "Today's limit of {n} AI requests has been reached.", false, { n: settings.dailyRequestLimit });
      }
    }
    const started = Date.now();
    let ok = false;
    let response: RuntimeResponse<R['purpose']> | null = null;
    try {
      response = await runtime.execute(request, signal);
      ok = true;
      return response.output;
    } finally {
      this.ctx.db.run(
        'INSERT INTO model_usage (runId, at, runtime, model, purpose, ok, inputTokens, outputTokens, requestBytes, durationMs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          request.runId,
          this.ctx.now(),
          runtime.name,
          response?.model ?? settings.declaredModel,
          request.purpose,
          ok,
          response?.usage.inputTokens ?? null,
          response?.usage.outputTokens ?? null,
          response?.requestBytes ?? 0,
          Date.now() - started,
        ],
      );
    }
  }

  cancel(runId: string): Run {
    const run = this.row(runId);
    if (run.status === 'queued' || run.status === 'waiting_for_input' || run.status === 'interrupted') {
      this.finish(runId, 'cancelled', null);
    } else if (run.status === 'running') {
      this.ctx.db.run('UPDATE runs SET cancelRequested = 1 WHERE id = ?', [runId]);
      this.ctx.runtime().cancel(runId);
      this.active.get(runId)?.abort();
    }
    this.ctx.log({ caseId: run.caseId, actor: 'employee', kind: 'run.cancelled', summary: this.ctx.tr('Cancelled work in progress') });
    this.ctx.emit('runs', 'activity');
    return toRun(this.row(runId));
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

  /** Resolves when no run is executing and none can start. Used by tests and by shutdown. */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
      queueMicrotask(() => this.pump());
    });
  }

  stop(): void {
    this.stopped = true;
    for (const controller of this.active.values()) controller.abort();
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
