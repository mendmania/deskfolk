import { ASSISTANT_IDS, type AssistantId, type AssistantView, type RoomSignal, type Run, type UsageSummary } from '../contracts/domain.ts';
import { CLAUDE_MODELS } from '../contracts/models.ts';
import { ASSISTANTS } from '../contracts/roles.ts';
import type { OfficeContext } from './context.ts';
import type { RunQueue } from './runs.ts';

/**
 * Read model for the assistants. Everything here is derived from persisted
 * runs, approvals and reminders: the office view animates this, and nothing else.
 */
export class AssistantService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly runs: RunQueue,
  ) {}

  isPaused(id: AssistantId): boolean {
    return this.ctx.db.get<{ paused: number }>('SELECT paused FROM assistant_state WHERE assistantId = ?', [id])?.paused === 1;
  }

  setPaused(id: AssistantId, paused: boolean): void {
    this.ctx.db.run(
      'INSERT INTO assistant_state (assistantId, paused, updatedAt) VALUES (?, ?, ?) ON CONFLICT(assistantId) DO UPDATE SET paused = excluded.paused, updatedAt = excluded.updatedAt',
      [id, paused, this.ctx.now()],
    );
    this.ctx.log({ actor: 'employee', kind: 'assistant.paused', summary: this.ctx.tr(paused ? 'Paused {name}' : 'Resumed {name}', { name: ASSISTANTS[id].name }) });
    this.ctx.emit('runs', 'activity');
    if (!paused) queueMicrotask(() => this.runs.pump());
  }

  views(): AssistantView[] {
    const active = this.runs.list({ active: true, limit: 50 });
    const dayStart = this.ctx.now().slice(0, 10);
    return ASSISTANT_IDS.map((id) => {
      const paused = this.isPaused(id);
      const running = active.find((r) => r.assistantId === id && r.status === 'running') ?? null;
      const queued = active.find((r) => r.assistantId === id && r.status === 'queued') ?? null;
      const forClaude = active.find((r) => r.assistantId === id && r.status === 'waiting_for_input') ?? null;
      const recent = this.ctx.db
        .all<Run & { input: string }>(
          `SELECT id, caseId, kind, assistantId, status, step, attempt, maxAttempts, queuedAt, startedAt, finishedAt, error, runtimeName
             FROM runs WHERE assistantId = ? ORDER BY queuedAt DESC, rowid DESC LIMIT 6`,
          [id],
        );
      const last = recent[0];
      const failedRecently = last?.status === 'failed' && last.finishedAt !== null && this.ageMs(last.finishedAt) < 10 * 60_000;
      const activity: AssistantView['activity'] = paused ? 'paused' : running ? 'working' : failedRecently ? 'error' : queued || forClaude ? 'waiting' : 'idle';
      const current = running ?? queued ?? forClaude;
      return {
        id,
        room: ASSISTANTS[id].room,
        paused,
        activity,
        step: running?.step ?? (queued ? this.ctx.tr('Waiting to start') : forClaude ? this.ctx.tr('Waiting for your Claude app') : failedRecently ? (last?.error ?? null) : null),
        activeRun: current,
        activeCaseTitle: current?.caseId ? (this.ctx.db.get<{ title: string }>('SELECT title FROM cases WHERE id = ?', [current.caseId])?.title ?? null) : null,
        recentRuns: recent,
        completedToday: this.ctx.db.get<{ n: number }>(
          "SELECT COUNT(*) AS n FROM events WHERE actor = ? AND substr(at, 1, 10) = ?",
          [id, dayStart],
        )?.n ?? 0,
      };
    });
  }

  private ageMs(iso: string): number {
    return this.ctx.clock.now().getTime() - Date.parse(iso);
  }

  /** What needs the employee in each room, counted from real records. */
  roomSignals(outdated: number): RoomSignal[] {
    const count = (sql: string, params: string[] = []) => this.ctx.db.get<{ n: number }>(sql, params)?.n ?? 0;
    const nowIso = this.ctx.now();
    const pending = count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending' AND (snoozedUntil IS NULL OR snoozedUntil <= ?)", [nowIso]);
    const toCopy = count("SELECT COUNT(*) AS n FROM cases WHERE status = 'approved_for_copy'");
    const due = count("SELECT COUNT(*) AS n FROM reminders WHERE status = 'due'");
    const blocked = count("SELECT COUNT(*) AS n FROM cases WHERE status = 'blocked'");
    const fresh =
      count("SELECT COUNT(*) AS n FROM cases WHERE status = 'new' OR json_array_length(context, '$.unreadReply') > 0") +
      count("SELECT COUNT(DISTINCT threadId) AS n FROM mail_messages WHERE status = 'new'");
    const proposals = count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'proposed'");
    const info = count("SELECT COUNT(*) AS n FROM cases WHERE status = 'waiting_for_information'");
    return [
      { room: 'intake', attention: fresh, label: fresh > 0 ? this.ctx.tr('{n} new', { n: fresh }) : null },
      { room: 'research', attention: blocked + outdated, label: blocked > 0 ? this.ctx.tr('{n} to decide', { n: blocked }) : outdated > 0 ? this.ctx.tr('{n} to update', { n: outdated }) : null },
      { room: 'writing', attention: 0, label: null },
      { room: 'review', attention: pending + toCopy, label: pending > 0 ? this.ctx.tr('{n} to review', { n: pending }) : toCopy > 0 ? this.ctx.tr('{n} to send', { n: toCopy }) : null },
      { room: 'followup', attention: due, label: due > 0 ? this.ctx.tr('{n} due', { n: due }) : null },
      { room: 'operations', attention: proposals + info, label: proposals + info > 0 ? this.ctx.tr('{n} to confirm', { n: proposals + info }) : null },
    ];
  }

  usage(): UsageSummary {
    const today = this.ctx.now().slice(0, 10);
    const month = today.slice(0, 7);
    const sum = (prefix: string, length: number) =>
      this.ctx.db.get<{ requests: number; inputTokens: number | null; outputTokens: number | null }>(
        "SELECT COUNT(*) AS requests, SUM(inputTokens) AS inputTokens, SUM(outputTokens) AS outputTokens FROM model_usage WHERE runtime != 'demo' AND substr(at, 1, ?) = ?",
        [length, prefix],
      ) ?? { requests: 0, inputTokens: 0, outputTokens: 0 };
    const t = sum(today, 10);
    const m = sum(month, 7);
    const labels = new Map<string, string>([...Object.values(CLAUDE_MODELS).map((model) => [model.id, model.label] as const), ['claude-app', this.ctx.tr('Your Claude app')]]);
    const byModel = this.ctx.db
      .all<{ model: string | null; requests: number; costNanoUsd: number | null }>(
        "SELECT model, COUNT(*) AS requests, SUM(costNanoUsd) AS costNanoUsd FROM model_usage WHERE runtime != 'demo' AND substr(at, 1, 7) = ? GROUP BY model ORDER BY requests DESC",
        [month],
      )
      .map((row) => ({ model: row.model ?? '', label: labels.get(row.model ?? '') ?? row.model ?? '', requests: row.requests, costNanoUsd: row.costNanoUsd }));
    const priced = byModel.filter((row) => row.costNanoUsd !== null);
    return {
      today: { requests: t.requests, inputTokens: t.inputTokens ?? 0, outputTokens: t.outputTokens ?? 0 },
      month: { requests: m.requests, inputTokens: m.inputTokens ?? 0, outputTokens: m.outputTokens ?? 0 },
      dailyLimit: this.ctx.settings().runtime.dailyRequestLimit,
      failedToday: this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM model_usage WHERE ok = 0 AND substr(at, 1, 10) = ?', [today])?.n ?? 0,
      monthCostNanoUsd: priced.length > 0 ? priced.reduce((total, row) => total + (row.costNanoUsd ?? 0), 0) : null,
      byModel,
    };
  }
}
