import type { Automation } from '../contracts/domain.ts';
import { localString, nextOccurrence } from '../domain/time.ts';
import { LocalizedError, phrase } from '../i18n/index.ts';
import type { BriefingService } from './briefing.ts';
import type { CaseService } from './cases.ts';
import { NotFoundError, type OfficeContext } from './context.ts';
import type { DraftService } from './drafts.ts';
import type { TaskService } from './tasks.ts';
import type { WorkflowService } from './workflows.ts';

type AutomationRow = Omit<Automation, 'enabled' | 'history'> & { enabled: number };

const DEFINITIONS: { kind: Automation['kind']; localTime: string; weekday: number | null }[] = [
  { kind: 'morning-briefing', localTime: '09:00', weekday: null },
  { kind: 'overdue-followups', localTime: '09:30', weekday: null },
  { kind: 'weekly-summary', localTime: '16:00', weekday: 5 },
  { kind: 'stale-sources', localTime: '10:00', weekday: 1 },
];

const STALE_AFTER_DAYS = 30;

const AUTOMATION_NAMES: Record<Automation['kind'], string> = {
  'morning-briefing': phrase('morning briefing'),
  'overdue-followups': phrase('overdue follow-ups'),
  'weekly-summary': phrase('weekly summary'),
  'stale-sources': phrase('out-of-date sources'),
};

interface Services {
  briefing: BriefingService;
  cases: CaseService;
  drafts: DraftService;
  tasks: TaskService;
  workflows: WorkflowService;
}

/**
 * A small, fixed set of recurring jobs the employee can switch on.
 * Each is explicit about what it does and runs at most once per time slot.
 * None of them sends anything or acts outside this computer.
 */
export class AutomationService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  /** Creates the built-in automations (all off) on first run. */
  seed(): void {
    const briefTime = this.ctx.profile().preferences.morningBriefLocal;
    for (const def of DEFINITIONS) {
      this.ctx.db.run('INSERT OR IGNORE INTO automations (id, kind, enabled, localTime, weekday) VALUES (?, ?, 0, ?, ?)', [
        `aut_${def.kind}`,
        def.kind,
        def.kind === 'morning-briefing' ? briefTime : def.localTime,
        def.weekday,
      ]);
    }
  }

  list(): Automation[] {
    return this.ctx.db.all<AutomationRow>('SELECT * FROM automations ORDER BY rowid').map((row) => ({
      ...row,
      enabled: row.enabled === 1,
      history: this.ctx.db.all<Automation['history'][number]>(
        'SELECT at, status, summary, error FROM automation_runs WHERE automationId = ? ORDER BY id DESC LIMIT 10',
        [row.id],
      ),
    }));
  }

  setEnabled(id: string, enabled: boolean): Automation {
    if (enabled) this.ctx.policy.enforce('enable-automation', { actor: 'employee' });
    const row = this.row(id);
    const next = enabled ? this.nextRun(row).toISOString() : null;
    this.ctx.db.run('UPDATE automations SET enabled = ?, nextRunAt = ? WHERE id = ?', [enabled, next, id]);
    this.ctx.log({ actor: 'employee', kind: 'automation.toggled', summary: this.ctx.tr(enabled ? 'Switched on automation: {name}' : 'Switched off automation: {name}', { name: this.ctx.tr(AUTOMATION_NAMES[row.kind]) }) });
    this.ctx.emit('automations', 'activity');
    return this.list().find((a) => a.id === id) as Automation;
  }

  setSchedule(id: string, localTime: string, weekday: number | null): Automation {
    const row = this.row(id);
    this.ctx.db.run('UPDATE automations SET localTime = ?, weekday = ? WHERE id = ?', [localTime, weekday, id]);
    if (row.enabled === 1) {
      this.ctx.db.run('UPDATE automations SET nextRunAt = ? WHERE id = ?', [this.nextRun({ ...row, localTime, weekday }).toISOString(), id]);
    }
    this.ctx.emit('automations');
    return this.list().find((a) => a.id === id) as Automation;
  }

  /** Runs every enabled automation whose time has come. Each slot runs once, however often this is called. */
  runDue(): number {
    if (this.ctx.settings().automationsPaused) return 0;
    const nowIso = this.ctx.now();
    const due = this.ctx.db.all<AutomationRow>('SELECT * FROM automations WHERE enabled = 1 AND nextRunAt IS NOT NULL AND nextRunAt <= ?', [nowIso]);
    let ran = 0;
    for (const row of due) {
      const slot = row.nextRunAt ?? nowIso;
      const claimed = this.ctx.db.run("INSERT OR IGNORE INTO automation_runs (automationId, slot, at, status) VALUES (?, ?, ?, 'ok')", [row.id, slot, nowIso]);
      const next = this.nextRun(row).toISOString();
      if (claimed.changes === 0) {
        this.ctx.db.run('UPDATE automations SET nextRunAt = ? WHERE id = ?', [next, row.id]);
        continue;
      }
      let status: 'ok' | 'failed' = 'ok';
      let summary: string | null = null;
      let error: string | null = null;
      try {
        this.ctx.policy.enforce('generate-local-briefing', { actor: 'automation', automationsPaused: this.ctx.settings().automationsPaused });
        summary = this.execute(row.kind);
      } catch (cause) {
        status = 'failed';
        error = cause instanceof LocalizedError ? cause.localized(this.ctx.tr) : cause instanceof Error ? cause.message : this.ctx.tr('Unknown error');
      }
      this.ctx.db.run('UPDATE automation_runs SET status = ?, summary = ?, error = ? WHERE automationId = ? AND slot = ?', [status, summary, error, row.id, slot]);
      this.ctx.db.run('UPDATE automations SET lastRunAt = ?, lastStatus = ?, lastSummary = ?, lastError = ?, nextRunAt = ? WHERE id = ?', [nowIso, status, summary, error, next, row.id]);
      this.ctx.log({ actor: 'scheduling', kind: 'automation.ran', summary: status === 'ok' ? this.ctx.tr('Automation: {result}', { result: summary ?? '' }) : this.ctx.tr('Automation failed: {reason}', { reason: error ?? '' }) });
      ran += 1;
    }
    if (ran > 0) this.ctx.emit('automations', 'activity');
    return ran;
  }

  /** Runs one automation immediately, at the employee's request. */
  runNow(id: string): Automation {
    const row = this.row(id);
    const nowIso = this.ctx.now();
    let summary: string | null = null;
    let error: string | null = null;
    try {
      summary = this.execute(row.kind);
    } catch (cause) {
      error = cause instanceof LocalizedError ? cause.localized(this.ctx.tr) : cause instanceof Error ? cause.message : this.ctx.tr('Unknown error');
    }
    const status = error ? 'failed' : 'ok';
    this.ctx.db.run('INSERT OR IGNORE INTO automation_runs (automationId, slot, at, status, summary, error) VALUES (?, ?, ?, ?, ?, ?)', [id, `manual:${nowIso}`, nowIso, status, summary, error]);
    this.ctx.db.run('UPDATE automations SET lastRunAt = ?, lastStatus = ?, lastSummary = ?, lastError = ? WHERE id = ?', [nowIso, status, summary, error, id]);
    this.ctx.emit('automations', 'activity');
    return this.list().find((a) => a.id === id) as Automation;
  }

  private execute(kind: Automation['kind']): string {
    switch (kind) {
      case 'morning-briefing': {
        const briefing = this.s.briefing.daily();
        const greeting = briefing.partOfDay === 'morning' ? phrase('Good morning, {name}') : briefing.partOfDay === 'afternoon' ? phrase('Good afternoon, {name}') : phrase('Good evening, {name}');
        this.ctx.notify({ title: this.ctx.tr(greeting, { name: briefing.greetingName }), body: briefing.headline.slice(0, 2).join(' '), caseId: null });
        return this.ctx.tr('Morning briefing ready: {n} item(s) need attention', { n: briefing.total });
      }
      case 'overdue-followups': {
        const due = this.s.cases.list({ status: ['follow_up_due'] });
        let prepared = 0;
        for (const c of due) {
          const draft = this.s.drafts.current(c.id);
          const sent = this.ctx.db.get<{ id: string }>("SELECT id FROM messages WHERE caseId = ? AND draftVersionId = ?", [c.id, draft?.id ?? '']);
          if (!draft || sent) {
            this.s.workflows.requestReply(c.id, 'nudge');
            prepared += 1;
          }
        }
        return this.ctx.tr('{due} follow-up(s) overdue; {prepared} reminder draft(s) being prepared for your review', { due: due.length, prepared });
      }
      case 'weekly-summary': {
        const since = new Date(this.ctx.clock.now().getTime() - 7 * 86_400_000).toISOString();
        const closed = this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cases WHERE status = 'completed' AND closedAt >= ?", [since])?.n ?? 0;
        const sent = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE sentConfirmedAt >= ?', [since])?.n ?? 0;
        const open = this.s.cases.list({ openOnly: true, limit: 500 }).length;
        return this.ctx.tr('This week: {closed} case(s) completed, {sent} message(s) confirmed sent, {open} still open', { closed, sent, open });
      }
      case 'stale-sources': {
        const cutoff = new Date(this.ctx.clock.now().getTime() - STALE_AFTER_DAYS * 86_400_000).toISOString();
        const stale = this.ctx.db.all<{ id: string; title: string }>(
          `SELECT d.id, d.title FROM documents d JOIN document_versions v ON v.documentId = d.id AND v.isCurrent = 1
            WHERE d.status = 'active' AND d.category IN ('price-list','stock-list','order-list','shipping-rates')
              AND COALESCE(v.effectiveDate || 'T00:00:00.000Z', v.importedAt) < ?`,
          [cutoff],
        );
        for (const doc of stale) {
          this.s.tasks.propose({ title: this.ctx.tr('Refresh {file}: it is more than {days} days old', { file: doc.title, days: STALE_AFTER_DAYS }), dedupeKey: `stale:${doc.id}:${cutoff.slice(0, 7)}` });
        }
        return stale.length === 0 ? this.ctx.tr('All business sources are recent') : this.ctx.tr('{n} source(s) look out of date; refresh suggested', { n: stale.length });
      }
    }
  }

  private nextRun(row: Pick<AutomationRow, 'localTime' | 'weekday' | 'kind'>): Date {
    const rule = row.weekday ? { every: 'week' as const, weekday: row.weekday, localTime: row.localTime } : { every: 'weekday' as const, localTime: row.localTime };
    return nextOccurrence(this.ctx.clock.now(), rule, this.ctx.calendar()).instant;
  }

  nextRunLocal(id: string): string | null {
    const row = this.row(id);
    return row.enabled === 1 ? localString(nextOccurrence(this.ctx.clock.now(), row.weekday ? { every: 'week', weekday: row.weekday, localTime: row.localTime } : { every: 'weekday', localTime: row.localTime }, this.ctx.calendar()).local) : null;
  }

  private row(id: string): AutomationRow {
    const row = this.ctx.db.get<AutomationRow>('SELECT * FROM automations WHERE id = ?', [id]);
    if (!row) throw new NotFoundError('The automation was not found.');
    return row;
  }
}
