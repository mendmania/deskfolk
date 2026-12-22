import type { Task, TaskStatus } from '../contracts/domain.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, type OfficeContext } from './context.ts';
import type { SearchService } from './search.ts';

type TaskRow = Task & { dedupeKey: string | null };

const SELECT = 'SELECT t.*, c.title AS caseTitle FROM tasks t LEFT JOIN cases c ON c.id = t.caseId';

export interface NewTask {
  caseId?: string | null;
  title: string;
  detail?: string | null;
  dueAt?: string | null;
  dueNote?: string | null;
  assignee?: string | null;
  dedupeKey?: string | null;
}

/**
 * Local tasks. An assistant can only *propose* a task; it becomes a real task
 * when the employee confirms it. Nothing here contacts anyone.
 */
export class TaskService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
  ) {}

  propose(input: NewTask): Task | null {
    return this.insert(input, 'proposed', 'assistant');
  }

  /**
   * Keeps an assistant's suggestions for a case in step with the facts: new ones
   * appear, wording follows the numbers, and ones that no longer apply go away.
   * What the employee accepted or dismissed is left alone. Returns the new ones.
   */
  suggest(caseId: string, wanted: { key: string; title: string }[]): Task[] {
    const current = this.ctx.db.all<TaskRow>(`${SELECT} WHERE t.caseId = ? AND t.status = 'proposed' AND t.dedupeKey LIKE 'suggested/%'`, [caseId]);
    const keyOf = (key: string) => `suggested/${key}:${caseId}`;
    const keep = new Map(wanted.map((task) => [keyOf(task.key), task.title.slice(0, 240)]));
    for (const task of current) {
      const title = keep.get(task.dedupeKey ?? '');
      if (title === undefined) this.ctx.db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
      else if (title !== task.title) this.ctx.db.run('UPDATE tasks SET title = ? WHERE id = ?', [title, task.id]);
      if (title !== task.title) this.ctx.emit('tasks');
    }
    return wanted.map((task) => this.propose({ caseId, title: task.title, dedupeKey: keyOf(task.key) })).filter((task) => task !== null);
  }

  add(input: NewTask): Task {
    this.ctx.policy.enforce('create-local-task', { actor: 'employee' });
    const task = this.insert(input, 'open', 'employee');
    if (!task) throw new Error('Task could not be created.');
    this.ctx.log({ caseId: task.caseId, actor: 'employee', kind: 'task.added', summary: this.ctx.tr('Added task: {title}', { title: task.title }) });
    return task;
  }

  private insert(input: NewTask, status: TaskStatus, origin: 'assistant' | 'employee'): Task | null {
    const id = newId('tsk');
    const result = this.ctx.db.run(
      `INSERT OR IGNORE INTO tasks (id, caseId, title, detail, status, dueAt, dueNote, assignee, origin, dedupeKey, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.caseId ?? null,
        input.title.trim().slice(0, 240),
        input.detail ?? null,
        status,
        input.dueAt ?? null,
        input.dueNote ?? null,
        input.assignee ?? null,
        origin,
        input.dedupeKey ?? null,
        this.ctx.now(),
      ],
    );
    if (result.changes === 0) return null;
    this.ctx.emit('tasks');
    return this.get(id);
  }

  get(id: string): Task {
    const row = this.ctx.db.get<TaskRow>(`${SELECT} WHERE t.id = ?`, [id]);
    if (!row) throw new NotFoundError('The task was not found.');
    return toTask(row);
  }

  list(filter: { caseId?: string; status?: TaskStatus[] } = {}): Task[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.caseId) {
      conditions.push('t.caseId = ?');
      params.push(filter.caseId);
    }
    if (filter.status && filter.status.length > 0) {
      conditions.push(`t.status IN (${filter.status.map(() => '?').join(',')})`);
      params.push(...filter.status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.ctx.db
      .all<TaskRow>(`${SELECT} ${where} ORDER BY (t.dueAt IS NULL), t.dueAt, t.createdAt LIMIT 500`, params)
      .map(toTask);
  }

  /** The employee accepts a proposal, optionally adjusting it first. */
  confirm(id: string, patch: { title?: string; dueAt?: string | null; assignee?: string | null } = {}): Task {
    this.ctx.policy.enforce('create-local-task', { actor: 'employee' });
    const task = this.get(id);
    if (task.status !== 'proposed') return task;
    this.ctx.db.run("UPDATE tasks SET status = 'open', title = ?, dueAt = ?, assignee = ? WHERE id = ?", [
      patch.title?.trim() || task.title,
      patch.dueAt === undefined ? task.dueAt : patch.dueAt,
      patch.assignee === undefined ? task.assignee : patch.assignee,
      id,
    ]);
    const confirmed = this.get(id);
    this.search.index('task', id, { title: confirmed.title, body: confirmed.detail ?? '', caseId: confirmed.caseId });
    this.ctx.log({ caseId: task.caseId, actor: 'employee', kind: 'task.confirmed', summary: this.ctx.tr('Confirmed task: {title}', { title: confirmed.title }) });
    this.ctx.emit('tasks', 'activity');
    return confirmed;
  }

  setStatus(id: string, status: 'open' | 'done' | 'cancelled'): Task {
    const task = this.get(id);
    this.ctx.db.run('UPDATE tasks SET status = ?, completedAt = ? WHERE id = ?', [status, status === 'done' ? this.ctx.now() : null, id]);
    if (status !== 'open') this.search.remove('task', id);
    this.ctx.log({
      caseId: task.caseId,
      actor: 'employee',
      kind: `task.${status}`,
      summary: this.ctx.tr(status === 'done' ? 'Completed task: {title}' : status === 'cancelled' ? 'Dismissed task: {title}' : 'Reopened task: {title}', { title: task.title }),
    });
    this.ctx.emit('tasks', 'activity');
    return this.get(id);
  }
}

function toTask(row: TaskRow): Task {
  const { dedupeKey: _key, ...task } = row;
  return task;
}
