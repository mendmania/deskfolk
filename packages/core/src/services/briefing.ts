import type { Briefing, BriefingItem, ClientBriefing } from '../contracts/domain.ts';
import { addDays, fromLocal, toLocal } from '../domain/time.ts';
import { phrase } from '../i18n/index.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import type { ApprovalService } from './approvals.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import type { OfficeContext } from './context.ts';
import type { FactStore } from './facts.ts';
import { DEFAULT_PROFILE } from '../contracts/profile.ts';
import type { ChatService } from './chats.ts';
import type { DocumentService } from './documents.ts';
import type { InboxService } from './inbox.ts';
import type { MemoryService } from './memory.ts';
import type { ReminderService } from './reminders.ts';
import type { TaskService } from './tasks.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  approvals: ApprovalService;
  reminders: ReminderService;
  tasks: TaskService;
  facts: FactStore;
  memory: MemoryService;
  inbox: InboxService;
  chats: ChatService;
  documents: DocumentService;
}

/**
 * Briefings are assembled from persisted records by plain code, so they work
 * offline and can never contain a task or deadline that does not exist.
 */
export class BriefingService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  daily(): Briefing {
    const now = this.ctx.clock.now();
    const nowIso = now.toISOString();
    const timeZone = this.ctx.calendar().timeZone;
    const local = toLocal(now, timeZone);
    const dayStart = fromLocal({ ...local, hour: 0, minute: 0 }, timeZone).toISOString();
    const dayEnd = fromLocal({ ...addDays(local, 1), hour: 0, minute: 0 }, timeZone).toISOString();
    const yesterdayStart = fromLocal({ ...addDays(local, -1), hour: 0, minute: 0 }, timeZone).toISOString();

    const open = this.s.cases.list({ openOnly: true, limit: 500 });
    const high: BriefingItem[] = [];
    const mail: BriefingItem[] = [];
    const review: BriefingItem[] = [];
    const followups: BriefingItem[] = [];
    const tasks: BriefingItem[] = [];
    const waiting: BriefingItem[] = [];
    const item = (partial: Partial<BriefingItem> & Pick<BriefingItem, 'kind' | 'title'>): BriefingItem => ({
      priority: 'normal',
      detail: null,
      caseId: null,
      reminderId: null,
      taskId: null,
      ...partial,
    });

    for (const waitingMail of this.s.inbox.items()) {
      const from = waitingMail.client?.name ?? waitingMail.senderName ?? waitingMail.senderEmail;
      mail.push(item({ kind: 'mail', title: waitingMail.subject, detail: this.ctx.tr('New e-mail from {name}', { name: from }), mailId: waitingMail.id }));
    }
    for (const { chat, answered } of this.s.chats.items()) {
      if (chat.client && !answered) mail.push(item({ kind: 'mail', title: chat.name ?? chat.client.name, detail: this.ctx.tr('New chat message from {name}', { name: chat.client.name }), chatId: chat.id }));
    }
    for (const c of open) {
      if (this.s.cases.context(c.id).unreadReply?.length) mail.push(item({ kind: 'reply', title: c.title, detail: this.ctx.tr('{name} replied', { name: c.clientName ?? this.ctx.tr('Client') }), caseId: c.id }));
      else if (c.status === 'blocked') {
        high.push(item({ kind: 'conflict', priority: 'high', title: c.title, detail: c.nextAction, caseId: c.id }));
      } else if (c.dueAt && c.dueAt < nowIso) {
        high.push(item({ kind: 'overdue', priority: 'high', title: c.title, detail: this.ctx.tr('Past its due date'), caseId: c.id }));
      } else if (c.dueAt && c.dueAt < dayEnd) {
        high.push(item({ kind: 'due-today', priority: 'high', title: c.title, detail: c.nextAction || this.ctx.tr('Due today'), caseId: c.id }));
      } else if (c.status === 'waiting_for_information') {
        tasks.push(item({ kind: 'blocked', title: c.title, detail: c.nextAction, caseId: c.id }));
      } else if (c.status === 'waiting_for_customer') {
        const days = Math.floor((now.getTime() - Date.parse(c.updatedAt)) / 86_400_000);
        waiting.push(item({ kind: 'waiting', title: c.title, detail: `${c.clientName ?? this.ctx.tr('Client')} \u00b7 ${days === 0 ? this.ctx.tr('waiting since today') : days === 1 ? this.ctx.tr('waiting 1 day') : this.ctx.tr('waiting {n} days', { n: days })}`, caseId: c.id }));
      } else if (c.status === 'approved_for_copy') {
        review.push(item({ kind: 'send', title: c.title, detail: this.ctx.tr('Approved. Copy it and confirm you sent it'), caseId: c.id }));
      } else if ((c.status === 'in_progress' || c.status === 'new') && c.updatedAt >= yesterdayStart && c.updatedAt < dayStart) {
        tasks.push(item({ kind: 'unfinished', title: c.title, detail: c.nextAction || this.ctx.tr('Unfinished from yesterday'), caseId: c.id }));
      }
    }

    for (const approval of this.s.approvals.list({ pendingOnly: true })) {
      if (approval.snoozedUntil && approval.snoozedUntil > nowIso) continue;
      review.push(item({ kind: 'review', title: approval.caseTitle, detail: approval.clientName ? this.ctx.tr('Reply to {client} is ready for review', { client: approval.clientName }) : this.ctx.tr('Ready for review'), caseId: approval.caseId }));
    }

    for (const reminder of this.s.reminders.list({ status: ['due', 'scheduled'], to: dayEnd })) {
      const overdue = reminder.status === 'due' && reminder.dueAt < dayStart;
      followups.push(
        item({
          kind: overdue ? 'overdue' : 'follow-up',
          priority: overdue ? 'high' : 'normal',
          title: reminder.title,
          detail: reminder.status === 'due' ? (overdue ? this.ctx.tr('Overdue') : this.ctx.tr('Due now')) : this.ctx.tr('Today at {time}', { time: reminder.localIntent.local.slice(11) }),
          caseId: reminder.caseId,
          reminderId: reminder.id,
        }),
      );
    }

    for (const task of this.s.tasks.list({ status: ['open', 'proposed'] })) {
      if (task.status === 'proposed') {
        tasks.push(item({ kind: 'task', title: task.title, detail: this.ctx.tr('Suggested. Confirm or dismiss'), caseId: task.caseId, taskId: task.id }));
      } else if (task.dueAt && task.dueAt < dayEnd) {
        const overdue = task.dueAt < nowIso;
        tasks.push(item({ kind: overdue ? 'overdue' : 'task', priority: overdue ? 'high' : 'normal', title: task.title, detail: overdue ? this.ctx.tr('Overdue') : this.ctx.tr('Due today'), caseId: task.caseId, taskId: task.id }));
      }
    }

    const data = this.s.documents.outdated().map((document) =>
      item({ kind: 'data', title: document.title, detail: document.ageDays === 1 ? this.ctx.tr('1 day old. Add a newer copy') : this.ctx.tr('{n} days old. Add a newer copy', { n: document.ageDays }), documentId: document.id }),
    );

    const sections: Briefing['sections'] = [
      { id: 'high', items: high },
      { id: 'inbox', items: mail },
      { id: 'review', items: review },
      { id: 'followups', items: followups },
      { id: 'tasks', items: tasks },
      { id: 'data', items: data },
      { id: 'waiting', items: waiting },
    ];
    const total = high.length + mail.length + review.length + followups.length + tasks.length + data.length;
    const tr = this.ctx.tr;
    const count = (n: number, one: string, many: string) => (n === 1 ? tr(one) : tr(many, { n }));
    const headline: string[] = [];
    if (mail.length > 0) headline.push(count(mail.length, phrase('1 client message needs an answer.'), phrase('{n} client messages need an answer.')));
    const toCheck = review.filter((i) => i.kind === 'review').length;
    if (toCheck > 0) headline.push(count(toCheck, phrase('You have 1 reply ready for review.'), phrase('You have {n} replies ready for review.')));
    const toSend = review.length - toCheck;
    if (toSend > 0) headline.push(count(toSend, phrase('1 approved reply is waiting for you to send it.'), phrase('{n} approved replies are waiting for you to send them.')));
    if (followups.length > 0) headline.push(count(followups.length, phrase('1 follow-up is due today.'), phrase('{n} follow-ups are due today.')));
    const conflicts = high.filter((h) => h.kind === 'conflict').length;
    if (conflicts > 0) headline.push(count(conflicts, phrase('1 case needs a decision from you.'), phrase('{n} cases need a decision from you.')));
    const overdue = high.filter((h) => h.kind === 'overdue').length;
    if (overdue > 0) headline.push(count(overdue, phrase('1 item is overdue.'), phrase('{n} items are overdue.')));
    const clarify = tasks.filter((t) => t.kind === 'blocked').length;
    if (clarify > 0) headline.push(count(clarify, phrase('1 case is waiting for information.'), phrase('{n} cases are waiting for information.')));
    if (data.length > 0) headline.push(count(data.length, phrase('1 list needs a newer copy.'), phrase('{n} lists need a newer copy.')));
    if (waiting.length > 0) headline.push(count(waiting.length, phrase('1 client is yet to reply.'), phrase('{n} clients are yet to reply.')));
    if (headline.length === 0) headline.push(tr('Nothing needs your attention right now.'));

    const { displayName } = this.ctx.profile().employee;
    return {
      forDate: `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`,
      generatedAt: nowIso,
      greetingName: displayName === DEFAULT_PROFILE.employee.displayName ? '' : (displayName.trim().split(/\s+/)[0] ?? ''),
      partOfDay: local.hour < 12 ? 'morning' : local.hour < 18 ? 'afternoon' : 'evening',
      headline,
      sections,
      suggestedNext: high[0] ?? mail[0] ?? review[0] ?? followups[0] ?? tasks[0] ?? data[0] ?? null,
      total,
    };
  }

  /** Clients waiting longer than `days` for a reply from us or us for them. */
  waitingLongerThan(days: number): BriefingItem[] {
    const cutoff = new Date(this.ctx.clock.now().getTime() - days * 86_400_000).toISOString();
    return this.s.cases
      .list({ status: ['waiting_for_customer', 'follow_up_due', 'awaiting_review', 'waiting_for_information'], limit: 500 })
      .filter((c) => c.updatedAt <= cutoff)
      .map((c) => ({ kind: 'waiting' as const, priority: 'normal' as const, title: c.title, detail: `${c.clientName ?? this.ctx.tr('No client')} \u00b7 ${this.ctx.tr(c.status.replace(/_/g, ' '))}`, caseId: c.id, reminderId: null, taskId: null }));
  }

  /** What the employee has told clients they would do: confirmed sends awaiting follow-up, reminders and open tasks. */
  commitments(clientId?: string): BriefingItem[] {
    const items: BriefingItem[] = [];
    for (const reminder of this.s.reminders.list({ status: ['scheduled', 'due'] })) {
      if (clientId && reminder.clientId !== clientId) continue;
      items.push({ kind: 'follow-up', priority: reminder.status === 'due' ? 'high' : 'normal', title: reminder.title, detail: reminder.localIntent.local.replace('T', ' '), caseId: reminder.caseId, reminderId: reminder.id, taskId: null });
    }
    for (const task of this.s.tasks.list({ status: ['open'] })) {
      if (clientId && (!task.caseId || this.s.cases.get(task.caseId).clientId !== clientId)) continue;
      items.push({ kind: 'task', priority: 'normal', title: task.title, detail: task.caseTitle, caseId: task.caseId, reminderId: null, taskId: task.id });
    }
    return items;
  }

  /** A deterministic relationship summary built only from this client's own records. */
  clientBriefing(clientId: string): ClientBriefing {
    const client = this.s.clients.get(clientId);
    const cases = this.s.cases.list({ clientId, limit: 200 });
    const open = cases.filter((c) => c.status !== 'completed' && c.status !== 'cancelled');
    const memories = this.s.memory.list({ state: ['confirmed'], clientId });
    const last = this.ctx.db.get<{ at: string; direction: 'inbound' | 'outbound'; body: string }>(
      `SELECT m.at, m.direction, m.body FROM messages m JOIN cases c ON c.id = m.caseId
        WHERE c.clientId = ? AND (m.direction = 'inbound' OR m.sentConfirmedAt IS NOT NULL) ORDER BY m.at DESC LIMIT 1`,
      [clientId],
    );
    const decisions = this.ctx.db
      .all<{ summary: string }>(
        "SELECT e.summary FROM events e JOIN cases c ON c.id = e.caseId WHERE c.clientId = ? AND e.kind = 'decision' ORDER BY e.id DESC LIMIT 8",
        [clientId],
      )
      .map((row) => row.summary);
    const outstanding = open.flatMap((c) => this.s.facts.list(c.id).filter((f) => f.status === 'missing').map((f) => `${f.label} (${c.title})`));
    const commitments = this.commitments(clientId).map((i) => ({ title: i.title, dueAt: i.detail }));

    const briefing: ClientBriefing = {
      clientId,
      clientName: client.name,
      generatedAt: this.ctx.now(),
      stale: false,
      headline:
        open.length === 0
          ? this.ctx.tr('No open work with {client}.', { client: client.name })
          : this.ctx.tr('Open cases with {client}: {n}. Next: {next}.', { client: client.name, n: open.length, next: open[0]?.nextAction || open[0]?.title || '' }),
      openCases: open.map((c) => ({ id: c.id, title: c.title, status: c.status, nextAction: c.nextAction })),
      lastContact: last ? { at: last.at, direction: last.direction, excerpt: last.body.replace(/\s+/g, ' ').slice(0, 220) } : null,
      commitments,
      decisions,
      outstanding: [...new Set(outstanding)].slice(0, 12),
      memory: memories.map((m) => ({ category: m.category, value: m.value })),
    };
    this.ctx.db.run("DELETE FROM summaries WHERE kind = 'client-briefing' AND clientId = ?", [clientId]);
    this.ctx.db.run("INSERT INTO summaries (id, kind, clientId, content, memoryIds, stale, createdAt) VALUES (?, 'client-briefing', ?, ?, ?, 0, ?)", [
      newId('sum'),
      clientId,
      JSON.stringify(briefing),
      JSON.stringify(memories.map((m) => m.id)),
      briefing.generatedAt,
    ]);
    this.ctx.log({ clientId, actor: 'chief-of-staff', kind: 'briefing.client', summary: this.ctx.tr('Prepared a briefing on {client}', { client: client.name }) });
    this.ctx.emit('clients', 'activity');
    return briefing;
  }

  storedClientBriefing(clientId: string): ClientBriefing | null {
    const row = this.ctx.db.get<{ content: string; stale: number }>(
      "SELECT content, stale FROM summaries WHERE kind = 'client-briefing' AND clientId = ? ORDER BY createdAt DESC LIMIT 1",
      [clientId],
    );
    if (!row) return null;
    const briefing = parseJson<ClientBriefing | null>(row.content, null);
    return briefing ? { ...briefing, stale: row.stale === 1 } : null;
  }
}
