import type {
  ActivityEvent,
  AssistantId,
  CaseStatus,
  CaseSummary,
  Language,
  Message,
  Priority,
  WorkflowKind,
} from '../contracts/domain.ts';
import { assertCaseMove } from '../domain/case-state.ts';
import { parseJson } from '../infra/db.ts';
import { phrase } from '../i18n/index.ts';
import { newId } from '../infra/ids.ts';
import type { NotesUnderstanding, Understanding } from '../runtime/types.ts';
import { NotFoundError, type OfficeContext } from './context.ts';
import type { SearchService } from './search.ts';

/** Working notes a case accumulates. Stored as JSON; never authoritative for money or dates. */
export interface CaseContext {
  /** What the original request asks for. */
  understanding?: Understanding;
  /** Id of the message the understanding was derived from. */
  understoodMessageId?: string;
  /** The case was opened before its message was read, under this title. What it is about is decided then. */
  undecided?: { title: string } | null;
  /** What the client's most recent reply asks for, when there is one. */
  latestReply?: Understanding;
  latestReplyMessageId?: string;
  /** Ids of e-mails from the client that arrived in this case and that nobody has dealt with yet. */
  unreadReply?: string[];
  /** Products and quantities as the employee corrected them, and the latest client message at that time. */
  items?: { identifier: string; quantity: number | null }[];
  itemsMessageId?: string | null;
  recipientFirstName?: string | null;
  foreignIdentifiers?: string[];
  requestedIdentifiers?: string[];
  refusedSources?: string[];
  notes?: { text: string; meetingDate: string | null; result?: NotesUnderstanding };
  summary?: { title: string; summary: string; keyPoints: string[]; versionId: string | null };
  replyLanguage?: Language;
  /** Ids of messages the employee gave to their Claude app, which passed them on. */
  viaClaudeApp?: string[];
  /** The company the employee named in that chat. */
  statedCompany?: string | null;
  /** The client was found by its name alone or only after the case was opened, and the employee has not confirmed it. */
  clientByName?: boolean;
  /** The Google Chat conversation the client wrote in last. An answer then belongs there. */
  chat?: { id: string; name: string | null; url: string | null } | null;
  /** Made-up data to try Deskfolk with, and the client that was added for it. */
  example?: { clientId: string; clientName: string };
}

type CaseRow = Omit<CaseSummary, 'clientName'> & { context: string; clientName: string | null; closedAt: string | null };

export interface NewCase {
  title: string;
  objective?: string;
  workflow: WorkflowKind;
  clientId?: string | null;
  priority?: Priority;
  dueAt?: string | null;
  assistantId?: AssistantId;
  nextAction?: string;
}

const SELECT = `SELECT c.*, cl.name AS clientName FROM cases c LEFT JOIN clients cl ON cl.id = c.clientId`;

export class CaseService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
  ) {}

  create(input: NewCase): CaseSummary {
    const id = newId('cas');
    const now = this.ctx.now();
    this.ctx.db.run(
      `INSERT INTO cases (id, clientId, title, objective, workflow, status, priority, dueAt, assistantId, nextAction, context, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, '{}', ?, ?)`,
      [
        id,
        input.clientId ?? null,
        input.title.trim().slice(0, 200) || 'Untitled case',
        input.objective?.trim() ?? '',
        input.workflow,
        input.priority ?? 'normal',
        input.dueAt ?? null,
        input.assistantId ?? 'chief-of-staff',
        input.nextAction ?? '',
        now,
        now,
      ],
    );
    this.ctx.log({ caseId: id, clientId: input.clientId ?? null, actor: 'employee', kind: 'case.created', summary: this.ctx.tr('Opened case: {title}', { title: input.title }) });
    this.reindex(id);
    this.ctx.emit('cases', 'activity');
    return this.get(id);
  }

  get(id: string): CaseSummary {
    return toSummary(this.row(id));
  }

  context(id: string): CaseContext {
    return parseJson<CaseContext>(this.row(id).context, {});
  }

  patchContext(id: string, patch: Partial<CaseContext>): CaseContext {
    const next = { ...this.context(id), ...patch };
    this.ctx.db.run('UPDATE cases SET context = ?, updatedAt = ? WHERE id = ?', [JSON.stringify(next), this.ctx.now(), id]);
    return next;
  }

  list(filter: { status?: CaseStatus[]; clientId?: string; openOnly?: boolean; limit?: number; offset?: number } = {}): CaseSummary[] {
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    if (filter.status && filter.status.length > 0) {
      conditions.push(`c.status IN (${filter.status.map(() => '?').join(',')})`);
      params.push(...filter.status);
    }
    if (filter.openOnly) conditions.push("c.status NOT IN ('completed','cancelled')");
    if (filter.clientId) {
      conditions.push('c.clientId = ?');
      params.push(filter.clientId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(Math.min(filter.limit ?? 200, 500), filter.offset ?? 0);
    return this.ctx.db
      .all<CaseRow>(`${SELECT} ${where} ORDER BY c.updatedAt DESC LIMIT ? OFFSET ?`, params)
      .map(toSummary);
  }

  /** Moves a case along its state machine. Invalid moves throw; same-state moves only update the next action. */
  move(id: string, to: CaseStatus, nextAction: string, actor: 'employee' | 'system' | AssistantId = 'system'): CaseSummary {
    const current = this.row(id);
    assertCaseMove(current.status, to);
    const now = this.ctx.now();
    const closed = to === 'completed' || to === 'cancelled';
    this.ctx.db.run('UPDATE cases SET status = ?, nextAction = ?, updatedAt = ?, closedAt = ? WHERE id = ?', [
      to,
      nextAction,
      now,
      closed ? now : null,
      id,
    ]);
    if (current.status !== to) {
      this.ctx.log({
        caseId: id,
        clientId: current.clientId,
        actor,
        kind: 'case.status',
        summary: this.ctx.tr('Status: {from} \u2192 {to}', { from: this.ctx.tr(STATUS_WORDS[current.status]), to: this.ctx.tr(STATUS_WORDS[to]) }),
        data: { from: current.status, to },
      });
    }
    this.ctx.emit('cases', 'activity');
    return this.get(id);
  }

  update(id: string, patch: { title?: string; objective?: string; priority?: Priority; dueAt?: string | null; clientId?: string | null; assistantId?: AssistantId; workflow?: WorkflowKind }): CaseSummary {
    const current = this.row(id);
    this.ctx.db.run(
      'UPDATE cases SET title = ?, objective = ?, priority = ?, dueAt = ?, clientId = ?, assistantId = ?, workflow = ?, updatedAt = ? WHERE id = ?',
      [
        patch.title?.trim() || current.title,
        patch.objective ?? current.objective,
        patch.priority ?? current.priority,
        patch.dueAt === undefined ? current.dueAt : patch.dueAt,
        patch.clientId === undefined ? current.clientId : patch.clientId,
        patch.assistantId ?? current.assistantId,
        patch.workflow ?? current.workflow,
        this.ctx.now(),
        id,
      ],
    );
    this.reindex(id);
    this.ctx.emit('cases');
    return this.get(id);
  }

  addMessage(input: {
    caseId: string;
    direction: 'inbound' | 'outbound';
    body: string;
    senderName?: string | null;
    senderEmail?: string | null;
    subject?: string | null;
    language?: Language | null;
    sentConfirmedAt?: string | null;
    draftVersionId?: string | null;
    /** When it was really received or sent, if that is known. */
    at?: string;
  }): Message {
    const id = newId('msg');
    const at = input.at ?? this.ctx.now();
    this.ctx.db.run(
      `INSERT INTO messages (id, caseId, direction, senderName, senderEmail, subject, body, language, at, sentConfirmedAt, draftVersionId)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.caseId,
        input.direction,
        input.senderName ?? null,
        input.senderEmail ?? null,
        input.subject ?? null,
        input.body,
        input.language ?? null,
        at,
        input.sentConfirmedAt ?? null,
        input.draftVersionId ?? null,
      ],
    );
    const owner = this.row(input.caseId);
    this.search.index('message', id, {
      title: input.subject ?? owner.title,
      body: input.body,
      clientId: owner.clientId,
      caseId: input.caseId,
    });
    this.ctx.emit('cases');
    return this.messages(input.caseId).find((m) => m.id === id) as Message;
  }

  messages(caseId: string): Message[] {
    return this.ctx.db.all<Message>('SELECT * FROM messages WHERE caseId = ? ORDER BY at, rowid', [caseId]);
  }

  latestInbound(caseId: string): Message | null {
    return (
      this.ctx.db.get<Message>("SELECT * FROM messages WHERE caseId = ? AND direction = 'inbound' ORDER BY at DESC, rowid DESC LIMIT 1", [caseId]) ?? null
    );
  }

  timeline(caseId: string, limit = 100, beforeId?: number): ActivityEvent[] {
    return this.ctx.db.all<ActivityEvent>(
      `SELECT e.id, e.at, e.caseId, c.title AS caseTitle, e.clientId, e.actor, e.kind, e.summary
         FROM events e LEFT JOIN cases c ON c.id = e.caseId
        WHERE e.caseId = ? AND (? IS NULL OR e.id < ?)
        ORDER BY e.id DESC LIMIT ?`,
      [caseId, beforeId ?? null, beforeId ?? null, Math.min(limit, 300)],
    );
  }

  copiedSinceApproval(caseId: string): boolean {
    const last = this.ctx.db.get<{ kind: string }>("SELECT kind FROM events WHERE caseId = ? AND kind IN ('approval.approved', 'draft.copied') ORDER BY id DESC LIMIT 1", [caseId]);
    return last?.kind === 'draft.copied';
  }

  activity(options: { limit?: number; beforeId?: number; clientId?: string } = {}): ActivityEvent[] {
    return this.ctx.db.all<ActivityEvent>(
      `SELECT e.id, e.at, e.caseId, c.title AS caseTitle, e.clientId, e.actor, e.kind, e.summary
         FROM events e LEFT JOIN cases c ON c.id = e.caseId
        WHERE (? IS NULL OR e.id < ?) AND (? IS NULL OR e.clientId = ?)
        ORDER BY e.id DESC LIMIT ?`,
      [options.beforeId ?? null, options.beforeId ?? null, options.clientId ?? null, options.clientId ?? null, Math.min(options.limit ?? 80, 300)],
    );
  }

  /** The case with the made-up example, while there is one. */
  example(): { caseId: string; clientId: string; clientName: string } | null {
    const row = this.ctx.db.get<{ id: string; context: string }>("SELECT id, context FROM cases WHERE json_extract(context, '$.example') IS NOT NULL LIMIT 1");
    const example = row ? parseJson<CaseContext>(row.context, {}).example : undefined;
    return row && example ? { caseId: row.id, ...example } : null;
  }

  /** Deletes a case and all that belongs to it. Real work is closed instead, so its history stays. */
  erase(id: string): void {
    this.search.removeCase(id);
    this.ctx.db.run('DELETE FROM cases WHERE id = ?', [id]);
  }

  private row(id: string): CaseRow {
    const row = this.ctx.db.get<CaseRow>(`${SELECT} WHERE c.id = ?`, [id]);
    if (!row) throw new NotFoundError('The case was not found.');
    return row;
  }

  private reindex(id: string): void {
    const row = this.row(id);
    this.search.index('case', id, { title: row.title, body: row.objective, clientId: row.clientId, caseId: id });
  }
}

function toSummary(row: CaseRow): CaseSummary {
  const { context: _context, closedAt: _closedAt, ...summary } = row;
  return summary;
}

const STATUS_WORDS: Record<CaseStatus, string> = {
  new: phrase('new'),
  in_progress: phrase('in progress'),
  waiting_for_information: phrase('waiting for information'),
  blocked: phrase('blocked'),
  awaiting_review: phrase('awaiting review'),
  approved_for_copy: phrase('approved for copy'),
  waiting_for_customer: phrase('waiting for customer'),
  follow_up_due: phrase('follow-up due'),
  completed: phrase('completed'),
  cancelled: phrase('cancelled'),
};
