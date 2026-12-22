import type { LocalIntent, Recurrence, Reminder, ReminderKind } from '../contracts/domain.ts';
import { fromLocal, localString, nextOccurrence, parseLocalString, toLocal } from '../domain/time.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';

type ReminderRow = Omit<Reminder, 'localIntent' | 'recurrence' | 'caseTitle' | 'clientName'> & {
  localIntent: string;
  recurrence: string | null;
  caseTitle: string | null;
  clientName: string | null;
  dedupeKey: string;
};

const SELECT = `SELECT r.*, c.title AS caseTitle, cl.name AS clientName
                  FROM reminders r LEFT JOIN cases c ON c.id = r.caseId LEFT JOIN clients cl ON cl.id = r.clientId`;

export interface NewReminder {
  caseId?: string | null;
  clientId?: string | null;
  kind: ReminderKind;
  title: string;
  /** Wall-clock time in the employee's zone, YYYY-MM-DDTHH:mm. */
  local: string;
  rule?: string | null;
  recurrence?: Recurrence | null;
  /** Identical keys collapse to one reminder, which is what prevents duplicates. */
  dedupeKey: string;
}

/**
 * Deterministic reminder engine. Instants are stored in UTC next to the local
 * intent they came from. Due reminders are claimed in one transaction, so a
 * reminder fires exactly once even if the app was closed or asleep when it
 * became due.
 */
export class ReminderService {
  constructor(private readonly ctx: OfficeContext) {}

  schedule(input: NewReminder): { reminder: Reminder; created: boolean } {
    this.ctx.policy.enforce('create-local-reminder', { actor: 'employee' });
    const local = parseLocalString(input.local);
    if (!local) throw new RuleError('That is not a valid date and time.');
    const timeZone = this.ctx.calendar().timeZone;
    const dueAt = fromLocal(local, timeZone).toISOString();
    const intent: LocalIntent = { local: input.local, timeZone, rule: input.rule ?? null };
    const id = newId('rem');
    const result = this.ctx.db.run(
      `INSERT OR IGNORE INTO reminders (id, caseId, clientId, kind, title, dueAt, localIntent, recurrence, status, dedupeKey, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)`,
      [
        id,
        input.caseId ?? null,
        input.clientId ?? null,
        input.kind,
        input.title.trim().slice(0, 240) || 'Reminder',
        dueAt,
        JSON.stringify(intent),
        input.recurrence ? JSON.stringify(input.recurrence) : null,
        input.dedupeKey,
        this.ctx.now(),
      ],
    );
    const created = result.changes === 1;
    const reminder = created ? this.get(id) : this.byDedupeKey(input.dedupeKey);
    if (created) {
      this.ctx.log({
        caseId: input.caseId ?? null,
        clientId: input.clientId ?? null,
        actor: 'scheduling',
        kind: 'reminder.scheduled',
        summary: this.ctx.tr('Scheduled "{title}" for {when}', { title: reminder.title, when: input.local.replace('T', ' ') }),
      });
      this.ctx.emit('reminders', 'activity');
    }
    return { reminder, created };
  }

  get(id: string): Reminder {
    const row = this.ctx.db.get<ReminderRow>(`${SELECT} WHERE r.id = ?`, [id]);
    if (!row) throw new NotFoundError('The reminder was not found.');
    return toReminder(row);
  }

  private byDedupeKey(key: string): Reminder {
    const row = this.ctx.db.get<ReminderRow>(`${SELECT} WHERE r.dedupeKey = ?`, [key]);
    if (!row) throw new NotFoundError('The reminder was not found.');
    return toReminder(row);
  }

  list(filter: { caseId?: string; status?: Reminder['status'][]; from?: string; to?: string } = {}): Reminder[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.caseId) {
      conditions.push('r.caseId = ?');
      params.push(filter.caseId);
    }
    if (filter.status && filter.status.length > 0) {
      conditions.push(`r.status IN (${filter.status.map(() => '?').join(',')})`);
      params.push(...filter.status);
    }
    if (filter.from) {
      conditions.push('r.dueAt >= ?');
      params.push(filter.from);
    }
    if (filter.to) {
      conditions.push('r.dueAt < ?');
      params.push(filter.to);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.ctx.db.all<ReminderRow>(`${SELECT} ${where} ORDER BY r.dueAt LIMIT 500`, params).map(toReminder);
  }

  /**
   * Claims every reminder that has become due. Safe to call at any time and
   * any number of times: each reminder moves from scheduled to due exactly once.
   */
  collectDue(): Reminder[] {
    const now = this.ctx.clock.now();
    const nowIso = now.toISOString();
    const fired: Reminder[] = [];
    this.ctx.db.tx(() => {
      const due = this.ctx.db.all<ReminderRow>(`${SELECT} WHERE r.status = 'scheduled' AND r.dueAt <= ? ORDER BY r.dueAt`, [nowIso]);
      for (const row of due) {
        const recurrence = parseJson<Recurrence | null>(row.recurrence, null);
        if (recurrence) {
          // One occurrence per slot. Slots missed while the computer was off are not replayed.
          const occurrenceId = newId('rem');
          const inserted = this.ctx.db.run(
            `INSERT OR IGNORE INTO reminders (id, caseId, clientId, kind, title, dueAt, localIntent, recurrence, status, dedupeKey, firedAt, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'due', ?, ?, ?)`,
            [occurrenceId, row.caseId, row.clientId, row.kind, row.title, row.dueAt, row.localIntent, `${row.dedupeKey}@${row.dueAt}`, nowIso, nowIso],
          );
          const next = nextOccurrence(now, recurrence, this.ctx.calendar());
          const intent: LocalIntent = { local: localString(next.local), timeZone: this.ctx.calendar().timeZone, rule: parseJson<LocalIntent | null>(row.localIntent, null)?.rule ?? null };
          this.ctx.db.run('UPDATE reminders SET dueAt = ?, localIntent = ? WHERE id = ?', [next.instant.toISOString(), JSON.stringify(intent), row.id]);
          if (inserted.changes === 1) fired.push(this.get(occurrenceId));
          continue;
        }
        const claimed = this.ctx.db.run("UPDATE reminders SET status = 'due', firedAt = ? WHERE id = ? AND status = 'scheduled'", [nowIso, row.id]);
        if (claimed.changes === 1) fired.push(this.get(row.id));
      }
    });
    if (fired.length > 0) this.ctx.emit('reminders');
    return fired;
  }

  snooze(id: string, local: string): Reminder {
    const parsed = parseLocalString(local);
    if (!parsed) throw new RuleError('That is not a valid date and time.');
    const reminder = this.get(id);
    if (reminder.status === 'done' || reminder.status === 'cancelled') throw new RuleError('This reminder is already closed.');
    const timeZone = this.ctx.calendar().timeZone;
    const intent: LocalIntent = { local, timeZone, rule: this.ctx.tr('Snoozed') };
    this.ctx.db.run("UPDATE reminders SET status = 'scheduled', dueAt = ?, localIntent = ?, firedAt = NULL WHERE id = ?", [
      fromLocal(parsed, timeZone).toISOString(),
      JSON.stringify(intent),
      id,
    ]);
    this.ctx.log({ caseId: reminder.caseId, actor: 'employee', kind: 'reminder.snoozed', summary: this.ctx.tr('Snoozed "{title}" to {when}', { title: reminder.title, when: local.replace('T', ' ') }) });
    this.ctx.emit('reminders', 'activity');
    return this.get(id);
  }

  /** Convenience for "tomorrow morning"-style snoozes. */
  snoozeByMinutes(id: string, minutes: number): Reminder {
    const target = new Date(this.ctx.clock.now().getTime() + minutes * 60_000);
    return this.snooze(id, localString(toLocal(target, this.ctx.calendar().timeZone)));
  }

  complete(id: string): Reminder {
    const reminder = this.get(id);
    if (reminder.status === 'done') return reminder;
    this.ctx.db.run("UPDATE reminders SET status = 'done', completedAt = ? WHERE id = ?", [this.ctx.now(), id]);
    this.ctx.log({ caseId: reminder.caseId, actor: 'employee', kind: 'reminder.done', summary: this.ctx.tr('Completed "{title}"', { title: reminder.title }) });
    this.ctx.emit('reminders', 'activity');
    return this.get(id);
  }

  cancel(id: string, reason: string): Reminder {
    const reminder = this.get(id);
    if (reminder.status === 'cancelled' || reminder.status === 'done') return reminder;
    this.ctx.db.run("UPDATE reminders SET status = 'cancelled', cancelReason = ?, completedAt = ? WHERE id = ?", [reason, this.ctx.now(), id]);
    this.ctx.log({ caseId: reminder.caseId, actor: 'employee', kind: 'reminder.cancelled', summary: this.ctx.tr('Cancelled "{title}": {reason}', { title: reminder.title, reason }) });
    this.ctx.emit('reminders', 'activity');
    return this.get(id);
  }

  /** Cancels open follow-ups of a case, e.g. because the client replied. Returns how many were cancelled. */
  cancelFollowUps(caseId: string, reason: string): number {
    const result = this.ctx.db.run(
      "UPDATE reminders SET status = 'cancelled', cancelReason = ?, completedAt = ? WHERE caseId = ? AND kind = 'follow-up' AND status IN ('scheduled','due')",
      [reason, this.ctx.now(), caseId],
    );
    if (result.changes > 0) {
      this.ctx.log({ caseId, actor: 'scheduling', kind: 'reminder.cancelled', summary: this.ctx.tr('Cancelled {n} follow-up reminder(s): {reason}', { n: result.changes, reason }) });
      this.ctx.emit('reminders', 'activity');
    }
    return result.changes;
  }
}

function toReminder(row: ReminderRow): Reminder {
  const { dedupeKey: _key, ...rest } = row;
  return {
    ...rest,
    localIntent: parseJson<LocalIntent>(row.localIntent, { local: '', timeZone: 'UTC', rule: null }),
    recurrence: parseJson<Recurrence | null>(row.recurrence, null),
  };
}
