import type { CaseSummary, DraftVersion, Language, Message, Reminder } from '../contracts/domain.ts';
import { followUpAfter, fromLocal, localString, parseTime, resolveRelativeDate } from '../domain/time.ts';
import type { ModelLevel } from '../contracts/models.ts';
import { employeeFirstName } from '../contracts/profile.ts';
import { byProduct, productKey, splitFactKey, type QuoteItem } from '../contracts/quote.ts';
import { canMoveCase } from '../domain/case-state.ts';
import { lookalikes, normalizeKey } from '../domain/matching.ts';
import { hasBlockingWarnings } from '../domain/claims.ts';
import { fingerprint } from '../domain/fingerprint.ts';
import type { BriefFact, Composed, ReplyBrief, ReviseInstruction, Understanding } from '../runtime/types.ts';
import { phrase, type Tr } from '../i18n/index.ts';
import { replySubject, sameWording } from '../integrations/mail-message.ts';
import { newId } from '../infra/ids.ts';
import type { ApprovalService } from './approvals.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { COLLEAGUE_FACT, type ColleagueNotes } from './colleague-notes.ts';
import { RuleError, type OfficeContext } from './context.ts';
import type { DocumentService } from './documents.ts';
import type { DraftService } from './drafts.ts';
import type { FactStore } from './facts.ts';
import type { MailStore } from './mail-store.ts';
import type { MemoryService } from './memory.ts';
import { firstName, replyContact } from './recipient.ts';
import type { ReminderService } from './reminders.ts';
import type { ResearchOutcome, ResearchService } from './research.ts';
import type { RunQueue, RunTools } from './runs.ts';
import type { TaskService } from './tasks.ts';
import { OBJECTIVES, titleFor, workflowFor } from './work-kind.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  documents: DocumentService;
  facts: FactStore;
  research: ResearchService;
  drafts: DraftService;
  approvals: ApprovalService;
  reminders: ReminderService;
  memory: MemoryService;
  tasks: TaskService;
  runs: RunQueue;
  mail: MailStore;
  notes: ColleagueNotes;
  hasLiveSources: () => boolean;
  refreshLiveSources: (caseId: string) => Promise<void>;
}

const CLOSED_OR_SENT = ['completed', 'cancelled', 'waiting_for_customer', 'follow_up_due'];

/**
 * Coordinates the specialist responsibilities for a case.
 *
 * The employee sees distinct assistants; internally this is one bounded,
 * event-driven pipeline per request. Only two steps call a model
 * (understanding and wording). Research, review and scheduling are code.
 */
export class WorkflowService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {
    s.runs.register('prepare-reply', (tools) => this.prepareReply(tools));
    s.runs.register('revise-draft', (tools) => this.reviseDraft(tools));
    s.runs.register('process-reply', (tools) => this.processReply(tools));
    s.runs.register('process-notes', (tools) => this.processNotes(tools));
    s.runs.register('summarize-document', (tools) => this.summarizeDocument(tools));
  }

  // ------------------------------------------------------------------
  // Employee-initiated commands
  // ------------------------------------------------------------------

  /** Queues preparation of a reply. Double clicks collapse into one run. */
  requestReply(caseId: string, mode: 'full' | 'recompose' | 'nudge' = 'full', level: ModelLevel | null = null): void {
    if (level) this.requireLevel(level);
    this.backToWriting(caseId);
    // A rewrite that has not started yet will already see every change made until it does.
    if (mode === 'recompose' && !level && this.s.runs.hasQueued(caseId, 'prepare-reply')) return;
    // The same goes for one the Claude app has not answered: it begins again.
    if (mode !== 'nudge' && this.s.runs.startOver({ caseId, kind: 'prepare-reply' }) > 0) return;
    const base = this.s.drafts.current(caseId);
    this.s.runs.enqueue({
      caseId,
      kind: 'prepare-reply',
      assistantId: 'chief-of-staff',
      input: { mode, baseVersionId: base?.id ?? null, level },
      idempotencyKey: `prepare-reply:${caseId}:${mode}${level ? `:${level}` : ''}:${base?.id ?? 'none'}:${this.s.facts.sourceVersions(caseId).map((v) => v.versionId).join(',')}:${this.s.cases.messages(caseId).length}${mode === 'recompose' ? `:${fingerprint(amountsOf(this.s.facts.list(caseId)))}` : ''}`,
    });
    const summary = this.s.cases.get(caseId);
    if (summary.status === 'new') this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are preparing a reply')));
    if (mode === 'nudge' && summary.status === 'follow_up_due') {
      this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are preparing a follow-up')), 'employee');
    }
  }

  /** Stronger models cost more, so asking for one is subject to what IT allowed. */
  private requireLevel(level: ModelLevel): void {
    if (this.ctx.runtime().name !== 'claude') throw new RuleError('A stronger model can only be chosen with the direct Claude connection.');
    const { strongerAllowed, topAllowed } = this.ctx.settings().claude;
    if ((level === 'strong' && !strongerAllowed) || (level === 'top' && !topAllowed)) throw new RuleError('IT has switched off this model. Ask IT if you need it.');
  }

  requestRevision(caseId: string, instruction: ReviseInstruction): void {
    const base = this.s.drafts.current(caseId);
    if (!base) throw new RuleError('There is no draft to revise yet.');
    this.s.runs.enqueue({
      caseId,
      kind: 'revise-draft',
      assistantId: 'communication',
      input: { instruction, baseVersionId: base.id },
      idempotencyKey: `revise:${caseId}:${base.id}:${JSON.stringify(instruction)}`,
    });
  }

  /** Employee edits the draft. Any earlier approval stops matching and is invalidated. */
  saveDraftEdit(caseId: string, edit: { subject: string; body: string }): DraftVersion {
    const before = this.s.drafts.current(caseId);
    const version = this.s.drafts.saveEdit(caseId, edit);
    if (version.id !== before?.id) {
      this.s.approvals.revalidate(caseId, this.ctx.tr('You edited the draft after it was reviewed.'));
      this.settle(caseId);
    }
    return version;
  }

  resolveConflict(conflictId: string, chosenIndex: number, note: string | null): void {
    const conflict = this.s.facts.resolve(conflictId, chosenIndex, note);
    this.refresh(conflict.caseId, this.ctx.tr('A source conflict was decided.'));
  }

  /** The employee corrects which products are quoted, and how many of each. Prices and the draft follow. */
  setItems(caseId: string, items: QuoteItem[]): void {
    const summary = this.s.cases.get(caseId);
    if (summary.workflow !== 'quote-reply') throw new RuleError('Only a price and availability reply has a product list.');
    const codes = items.map((item) => normalizeKey(item.identifier));
    if (new Set(codes).size !== codes.length) throw new RuleError('Each product can be listed only once. Add the quantities together.');
    const context = this.s.cases.context(caseId);
    this.s.cases.patchContext(caseId, { items, itemsMessageId: context.latestReplyMessageId ?? null });
    this.ctx.log({
      caseId,
      clientId: summary.clientId,
      actor: 'employee',
      kind: 'items.changed',
      summary: this.ctx.tr('Changed the products of this quote: {items}', { items: items.map((item) => [item.quantity, item.identifier].filter((part) => part !== null).join(' ')).join(', ') }),
    });
    this.refresh(caseId, this.ctx.tr('The products of this quote were changed.'));
  }

  /**
   * Sources changed (new file, new version, re-scoped, removed). Facts are
   * recomputed, the draft is re-checked and approvals are re-verified for
   * every case that could be affected.
   */
  sourcesChanged(reason: string, live: { exceptCaseId: string | null } | null = null): void {
    // A reply that was sent keeps the evidence it was based on, until the client answers and work goes on.
    const affected = this.ctx.db.all<{ id: string }>(
      "SELECT DISTINCT c.id FROM cases c JOIN facts f ON f.caseId = c.id WHERE c.status NOT IN ('completed','cancelled','waiting_for_customer','follow_up_due')",
    );
    for (const { id } of affected) if (id !== live?.exceptCaseId) this.refresh(id, reason, live !== null);
  }

  /**
   * With `live` data, small changes arrive all day. The assistant then rewrites
   * a draft only when something it says no longer holds, not whenever a number
   * behind it moves: every rewrite costs money and the employee's attention.
   */
  refresh(caseId: string, reason: string, live = false): void {
    const summary = this.s.cases.get(caseId);
    if (!this.s.cases.context(caseId).understanding) return;
    const previousAmounts = amountsOf(this.s.facts.list(caseId));
    const previousStatus = statusOf(this.s.facts.list(caseId));
    const previousWarnings = new Set(this.s.drafts.current(caseId)?.warnings.map((warning) => warning.key));
    this.s.research.run(caseId);
    if (previousAmounts !== amountsOf(this.s.facts.list(caseId)) || previousStatus !== statusOf(this.s.facts.list(caseId))) this.s.runs.startOver({ caseId });
    this.proposeTasks(caseId);
    const draft = this.s.drafts.revalidateCurrent(caseId);
    this.s.approvals.revalidate(caseId, reason);
    if (CLOSED_OR_SENT.includes(summary.status) || this.unread(caseId).length > 0) return;

    const amountsChanged = previousAmounts !== amountsOf(this.s.facts.list(caseId));
    const stillHolds = previousStatus === statusOf(this.s.facts.list(caseId)) && (draft?.warnings ?? []).every((warning) => previousWarnings.has(warning.key));
    const conflictsOpen = this.s.facts.openConflicts(caseId).length > 0;
    if (draft && draft.author === 'assistant' && amountsChanged && !conflictsOpen && !(live && stillHolds)) {
      // The assistant's own wording is now out of date; rewrite it rather than leave stale numbers.
      this.requestReply(caseId, 'recompose');
      return;
    }
    this.settle(caseId);
  }

  /**
   * What a colleague said was confirmed, or taken back. When the client is
   * still waiting for news, or the case for this one answer, a new message is
   * prepared.
   */
  colleagueNoteDecided(caseId: string, confirmed: boolean): void {
    const { status } = this.s.cases.get(caseId);
    this.refresh(caseId, confirmed ? this.ctx.tr('You confirmed what a colleague said.') : this.ctx.tr('What a colleague said is no longer used.'));
    if (!confirmed || this.unread(caseId).length > 0 || this.s.facts.openConflicts(caseId).length > 0) return;
    const waitsForClient = status === 'waiting_for_customer' || status === 'follow_up_due';
    const wasMissing = status === 'waiting_for_information' && !this.s.facts.list(caseId).some((fact) => fact.key === 'shipping_cost' && fact.status === 'missing');
    if (!waitsForClient && !wasMissing) return;
    if (waitsForClient) this.s.reminders.cancelFollowUps(caseId, this.ctx.tr('You are writing to the client again.'));
    this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are preparing a reply')), 'employee');
    this.requestReply(caseId, 'recompose');
  }

  approve(approvalId: string, acknowledged: string[], note: string | null): void {
    const approval = this.s.approvals.approve(approvalId, { acknowledged, note });
    this.s.cases.move(approval.caseId, 'approved_for_copy', this.howToSend(approval.caseId), 'employee');
  }

  private howToSend(caseId: string): string {
    const name = this.contactName(caseId);
    if (this.s.cases.context(caseId).chat) return name ? this.ctx.tr('Send the approved reply to {name} in Google Chat, then confirm you sent it', { name }) : this.ctx.tr('Send the approved reply in Google Chat, then confirm you sent it');
    return name ? this.ctx.tr('Send the approved reply to {name} from your own e-mail, then confirm you sent it', { name }) : this.ctx.tr('Send the approved reply from your own e-mail, then confirm you sent it');
  }

  reject(approvalId: string, note: string | null): void {
    const approval = this.s.approvals.close(approvalId, 'rejected', note);
    const summary = this.s.cases.get(approval.caseId);
    if (!CLOSED_OR_SENT.includes(summary.status)) {
      this.s.cases.move(approval.caseId, 'in_progress', this.ctx.tr('Edit the draft or ask for a revision'), 'employee');
    }
  }

  /** Returns the approved text for copying. Copying the message is recorded, and is not sending. */
  copyApproved(caseId: string, part: 'message' | 'subject' = 'message'): { subject: string | null; body: string } {
    this.ctx.policy.enforce('copy-approved-draft', { actor: 'employee' });
    const approval = this.s.approvals.validApproved(caseId);
    if (!approval) {
      this.settle(caseId);
      throw new RuleError('Only the exact approved version can be copied. Review and approve the current draft first.');
    }
    const draft = this.s.drafts.get(approval.draftVersionId);
    if (part === 'message') {
      this.ctx.log({ caseId, actor: 'employee', kind: 'draft.copied', summary: this.ctx.tr('Copied approved version {n} (not yet confirmed as sent)', { n: draft.versionNo }) });
      this.ctx.emit('cases', 'activity');
    }
    // A chat message has no subject.
    return { subject: this.s.cases.context(caseId).chat ? null : draft.subject, body: draft.body };
  }

  /**
   * The employee states that they sent the approved message themselves.
   * Idempotent. The only other path into "waiting for customer" is a sent
   * message found in the employee's own mailbox (recordSentInMailbox).
   */
  confirmSent(caseId: string, options: { scheduleFollowUp: boolean }): { reminder: Reminder | null } {
    this.ctx.policy.enforce('confirm-sent-manually', { actor: 'employee' });
    const summary = this.s.cases.get(caseId);
    const approval = this.s.approvals.validApproved(caseId);
    if (!approval) {
      if (summary.status === 'waiting_for_customer') return { reminder: this.openFollowUp(caseId) };
      throw new RuleError('Approve the exact draft before confirming it was sent.');
    }
    const draft = this.s.drafts.get(approval.draftVersionId);
    const already = this.ctx.db.get<{ id: string }>("SELECT id FROM messages WHERE caseId = ? AND direction = 'outbound' AND draftVersionId = ?", [caseId, draft.id]);
    let reminder: Reminder | null = null;

    this.ctx.db.tx(() => {
      if (!already) {
        const message = this.s.cases.addMessage({
          caseId,
          direction: 'outbound',
          subject: this.s.cases.context(caseId).chat ? null : draft.subject,
          body: draft.body,
          language: draft.language,
          senderName: this.ctx.profile().employee.displayName,
          sentConfirmedAt: this.ctx.now(),
          draftVersionId: draft.id,
        });
        this.s.notes.markUsed(caseId, message.id);
        this.ctx.log({ caseId, clientId: summary.clientId, actor: 'employee', kind: 'sent.confirmed', summary: this.ctx.tr('You confirmed sending version {n}', { n: draft.versionNo }) });
      }
      if (options.scheduleFollowUp) reminder = this.scheduleFollowUp(caseId, draft.id, this.ctx.clock.now());
      if (summary.status !== 'waiting_for_customer') this.waitForClient(caseId, reminder, 'employee');
    });
    return { reminder: reminder ?? this.openFollowUp(caseId) };
  }

  /**
   * Gmail shows a message the employee sent to the client. What is recorded is
   * the text that was really sent, not the one that was prepared: it may have
   * been changed in Gmail.
   */
  recordSentInMailbox(caseId: string, sent: { version: DraftVersion | null; subject: string; body: string; sentAt: string; key: string; answeredLater: string[] }): Message {
    const summary = this.s.cases.get(caseId);
    const { version } = sent;
    const unchanged = version !== null && sameWording(version.body, sent.body);
    return this.ctx.db.tx(() => {
      const at = this.realTime(caseId, sent.sentAt);
      const message = this.s.cases.addMessage({
        caseId,
        direction: 'outbound',
        subject: sent.subject,
        body: unchanged ? version.body : sent.body || this.ctx.tr('(This e-mail has no text.)'),
        language: version?.language ?? null,
        senderName: this.ctx.profile().employee.displayName,
        sentConfirmedAt: this.ctx.now(),
        // The draft it started from, even when the text was changed.
        draftVersionId: version?.id ?? null,
        at,
      });
      this.s.notes.markUsed(caseId, message.id);
      this.ctx.log({
        caseId,
        clientId: summary.clientId,
        actor: 'system',
        kind: 'sent.detected',
        summary: unchanged
          ? this.ctx.tr('Gmail shows that you sent version {n}', { n: version.versionNo })
          : version
            ? this.ctx.tr('Gmail shows that you sent the reply with changes. The text you sent was recorded.')
            : this.ctx.tr('Gmail shows that you wrote to the client yourself. The text you sent was recorded.'),
      });
      const approved = unchanged ? this.s.approvals.validApproved(caseId) : null;
      if (!approved || approved.draftVersionId !== version?.id) this.s.approvals.withdraw(caseId, this.ctx.tr('You already answered the client in Gmail.'));
      // A message that arrived after this one was sent still needs an answer.
      this.s.cases.patchContext(caseId, { unreadReply: this.unread(caseId).filter((id) => sent.answeredLater.includes(id)) });
      if (this.unread(caseId).length > 0) return message;
      this.s.reminders.cancelFollowUps(caseId, this.ctx.tr('You wrote to the client again.'));
      this.waitForClient(caseId, this.scheduleFollowUp(caseId, unchanged ? version.id : sent.key, new Date(at)), 'system');
      return message;
    });
  }

  private scheduleFollowUp(caseId: string, key: string, from: Date): Reminder {
    const summary = this.s.cases.get(caseId);
    const days = this.ctx.profile().preferences.followUpBusinessDays;
    return this.s.reminders.schedule({
      caseId,
      clientId: summary.clientId,
      kind: 'follow-up',
      title: this.ctx.tr('Follow up with {name}: {title}', { name: this.contactName(caseId) ?? summary.clientName ?? this.ctx.tr('the client'), title: summary.title }),
      local: localString(followUpAfter(from, days, this.ctx.calendar()).local),
      rule: days === 1 ? this.ctx.tr('1 business day after sending') : this.ctx.tr('{n} business days after sending', { n: days }),
      dedupeKey: `follow-up:${caseId}:${key}`,
    }).reminder;
  }

  private waitForClient(caseId: string, followUp: Reminder | null, actor: 'employee' | 'system'): void {
    const { status } = this.s.cases.get(caseId);
    // The client has been answered, so whatever the Claude app was still to write is not needed.
    this.s.runs.dropWaiting({ caseId });
    const when = followUp ? ` ${this.ctx.tr('Follow-up on {date} at {time}.', { date: followUp.localIntent.local.slice(0, 10), time: followUp.localIntent.local.slice(11) })}` : '';
    if (!canMoveCase(status, 'waiting_for_customer')) this.s.cases.move(caseId, 'in_progress', '', actor);
    this.s.cases.move(caseId, 'waiting_for_customer', this.ctx.tr('Waiting for {name} to reply.', { name: this.contactName(caseId) ?? this.ctx.tr('the client') }) + when, actor);
  }

  /** A real time from Gmail, kept in order with what the case already holds and never in the future. */
  private realTime(caseId: string, at: string): string {
    const now = this.ctx.now();
    const last = this.s.cases.messages(caseId).at(-1)?.at ?? '';
    const ordered = at > last ? at : last;
    return ordered < now ? ordered : now;
  }

  /**
   * A client's answer arrived by e-mail or chat. It is filed at once, and a reply that
   * was about to be sent is held back, because it was written before this
   * answer. No assistant reads it until the employee asks (answerReply).
   */
  receiveClientReply(caseId: string, mail: { via?: 'email' | 'chat'; subject: string | null; body: string; senderName: string | null; senderEmail: string | null; receivedAt: string; actor: 'employee' | 'system' }): Message {
    const summary = this.s.cases.get(caseId);
    const chat = mail.via === 'chat';
    return this.ctx.db.tx(() => {
      const { message, name } = this.fileFromClient(caseId, {
        subject: mail.subject,
        body: mail.body || (chat ? this.ctx.tr('(This message has no text.)') : this.ctx.tr('(This e-mail has no text.)')),
        senderName: mail.senderName,
        senderEmail: mail.senderEmail,
        at: this.realTime(caseId, mail.receivedAt),
      });
      this.s.cases.patchContext(caseId, { unreadReply: [...this.unread(caseId), message.id], ...(chat ? {} : { chat: null }) });
      this.ctx.log({
        caseId,
        clientId: summary.clientId,
        actor: mail.actor,
        kind: 'reply.recorded',
        summary: chat ? this.ctx.tr('Added a Google Chat message from the client to this case') : mail.actor === 'employee' ? this.ctx.tr('Added an e-mail from the client to this case') : this.ctx.tr('The client replied by e-mail'),
      });
      this.s.reminders.cancelFollowUps(caseId, this.ctx.tr('The client replied.'));
      this.s.approvals.withdraw(caseId, this.ctx.tr('The client wrote again.'));
      // A reply the Claude app has not written yet would answer the old message.
      this.s.runs.dropWaiting({ caseId, kind: 'revise-draft' });
      this.s.runs.startOver({ caseId });
      this.s.cases.move(caseId, 'in_progress', this.readReply(name), mail.actor);
      return message;
    });
  }

  /** Adds the client's message to the case. Who wrote it decides whom the next reply greets. */
  private fileFromClient(caseId: string, input: { subject?: string | null; body: string; senderName: string | null; senderEmail: string | null; at?: string }): { message: Message; name: string | null } {
    const before = replyContact(this.s.cases, this.s.clients, caseId);
    const message = this.s.cases.addMessage({ ...input, caseId, direction: 'inbound', senderName: input.senderName ?? this.contactName(caseId) });
    const writer = replyContact(this.s.cases, this.s.clients, caseId);
    const name = writer?.id === before?.id ? this.contactName(caseId) : (firstName(input.senderName) ?? firstName(writer?.name));
    this.s.cases.patchContext(caseId, { recipientFirstName: name });
    return { message, name };
  }

  /** What the employee decides after reading the client's answer. */
  answerReply(caseId: string, choice: 'prepare' | 'keep-draft' | 'keep-waiting'): void {
    const unread = this.unread(caseId);
    const reading = this.s.runs.list({ caseId, active: true }).some((run) => run.kind === 'process-reply');
    if (unread.length === 0 || reading) return;
    if (choice === 'prepare') {
      this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are reading the reply')), 'employee');
      this.s.runs.enqueue({ caseId, kind: 'process-reply', assistantId: 'chief-of-staff', input: { messageIds: unread }, idempotencyKey: `process-reply:${newId('ask')}` });
      return;
    }
    const sent = this.s.cases.messages(caseId).filter((message) => message.direction === 'outbound');
    if (choice === 'keep-draft' && !this.hasUnsentDraft(caseId)) throw new RuleError('There is no unsent reply to keep.');
    if (choice === 'keep-waiting' && sent.length === 0) throw new RuleError('Nothing has been sent to this client yet.');
    this.ctx.db.tx(() => {
      this.s.cases.patchContext(caseId, { unreadReply: [] });
      if (choice === 'keep-draft') {
        this.ctx.log({ caseId, actor: 'employee', kind: 'reply.read', summary: this.ctx.tr('You read the client\u2019s message and kept the prepared reply') });
        this.settle(caseId);
      } else {
        this.ctx.log({ caseId, actor: 'employee', kind: 'reply.read', summary: this.ctx.tr('You read the client\u2019s message. It needs no answer now.') });
        this.waitForClient(caseId, this.scheduleFollowUp(caseId, unread.at(-1) ?? '', this.ctx.clock.now()), 'employee');
      }
    });
  }

  unread(caseId: string): string[] {
    return this.s.cases.context(caseId).unreadReply ?? [];
  }

  /** Whether the current draft was written after the last message that was sent. */
  hasUnsentDraft(caseId: string): boolean {
    const draft = this.s.drafts.current(caseId);
    if (!draft) return false;
    const sent = this.s.cases.messages(caseId).filter((message) => message.direction === 'outbound');
    return sent.every((message) => message.draftVersionId !== draft.id && message.at <= draft.createdAt);
  }

  private readReply(name: string | null): string {
    return name ? this.ctx.tr('Read the reply from {name}, then decide how to answer', { name }) : this.ctx.tr('Read the client\u2019s reply, then decide how to answer');
  }

  /** The employee passes on a message that did not arrive through the Inbox, and wants it answered. */
  recordClientReply(caseId: string, text: string, sender: { name: string | null; email: string | null } = { name: null, email: null }): Message {
    const body = text.trim();
    if (!body) throw new RuleError('Paste the reply you received.');
    const summary = this.s.cases.get(caseId);
    return this.ctx.db.tx(() => {
      // Prepared before this message was known, so it must not go out as it is.
      if (this.hasUnsentDraft(caseId)) this.s.approvals.withdraw(caseId, this.ctx.tr('The client wrote again.'));
      const { message } = this.fileFromClient(caseId, { body, senderName: sender.name, senderEmail: sender.email });
      this.ctx.log({ caseId, clientId: summary.clientId, actor: 'employee', kind: 'reply.recorded', summary: this.ctx.tr('Recorded a reply from the client') });
      this.s.reminders.cancelFollowUps(caseId, this.ctx.tr('The client replied.'));
      this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are reading the reply')), 'employee');
      // What the Claude app has not written yet would answer an older message. One it has not read is read together with this one.
      const unanswered = this.s.runs.dropWaiting({ caseId }).flatMap((input) => (input.messageIds as string[] | undefined) ?? []);
      this.s.runs.enqueue({
        caseId,
        kind: 'process-reply',
        assistantId: 'chief-of-staff',
        input: { messageIds: [...new Set([...unanswered, ...this.unread(caseId), message.id])] },
        idempotencyKey: `process-reply:${message.id}`,
      });
      return message;
    });
  }

  /** Called by the scheduler when reminders have become due. */
  remindersDue(fired: Reminder[]): void {
    for (const reminder of fired) {
      if (reminder.kind === 'follow-up' && reminder.caseId) {
        const summary = this.s.cases.get(reminder.caseId);
        if (summary.status === 'waiting_for_customer') {
          this.s.cases.move(reminder.caseId, 'follow_up_due', this.ctx.tr('No reply yet. Follow up with {name}', { name: this.contactName(reminder.caseId) ?? this.ctx.tr('the client') }), 'scheduling');
        }
      }
      this.ctx.notify({ title: reminder.kind === 'follow-up' ? this.ctx.tr('Follow-up due') : this.ctx.tr('Reminder'), body: reminder.title, caseId: reminder.caseId });
    }
  }

  // ------------------------------------------------------------------
  // Run handlers
  // ------------------------------------------------------------------

  private async prepareReply(tools: RunTools): Promise<void> {
    const caseId = requireCase(tools);
    const mode = (tools.input.mode as 'full' | 'recompose' | 'nudge' | undefined) ?? 'full';
    const baseVersionId = (tools.input.baseVersionId as string | null | undefined) ?? null;
    const level = (tools.input.level as ModelLevel | null | undefined) ?? null;

    if (mode !== 'nudge') {
      await this.understand(tools, caseId);
      await this.currentData(tools, caseId);
      tools.step('research', this.ctx.tr('Checking your sources'));
      const outcome = this.s.research.run(caseId);
      this.reportFindings(caseId, outcome);
      this.linkClientFromSource(caseId, outcome);
      this.proposeTasks(caseId);
    }

    if (this.s.facts.openConflicts(caseId).length > 0) {
      this.s.drafts.revalidateCurrent(caseId);
      this.settle(caseId);
      return;
    }

    // The client wrote again in the meantime. The employee reads that first.
    if (this.unread(caseId).length > 0) return;

    tools.step('communication', this.ctx.tr('Writing the reply'));
    const intent = mode === 'nudge' ? 'follow-up-nudge' : undefined;
    const brief = this.buildBrief(caseId, intent);
    const composed = await this.compose(tools, caseId, brief, level, intent);
    const { version, applied } = this.s.drafts.addFromAssistant({
      caseId,
      runId: tools.runId,
      subject: composed.subject,
      body: composed.body,
      language: brief.language,
      note: level ? this.ctx.tr('Rewritten with a stronger model') : mode === 'recompose' ? this.ctx.tr('Rewritten after the facts changed') : null,
      baseVersionId,
    });
    this.ctx.log({
      caseId,
      actor: 'communication',
      kind: 'draft.prepared',
      summary: applied
        ? this.ctx.tr('Prepared draft version {n}', { n: version.versionNo })
        : this.ctx.tr('Prepared an alternative draft (version {n}); your edit was kept', { n: version.versionNo }),
    });

    tools.step('quality', this.ctx.tr('Checking every claim against the evidence'));
    this.reportReview(caseId, version);
    if (applied) this.s.approvals.revalidate(caseId, this.ctx.tr('The draft was rewritten.'));
    this.settle(caseId);
    if (applied && this.unread(caseId).length === 0) this.ctx.notify({ title: this.ctx.tr('Reply ready for review'), body: this.s.cases.get(caseId).title, caseId });
  }

  private async reviseDraft(tools: RunTools): Promise<void> {
    const caseId = requireCase(tools);
    const instruction = tools.input.instruction as ReviseInstruction;
    const baseVersionId = (tools.input.baseVersionId as string | null) ?? null;
    const base = baseVersionId ? this.s.drafts.get(baseVersionId) : this.s.drafts.current(caseId);
    if (!base) throw new RuleError('There is no draft to revise.');

    tools.step('communication', revisionLabel(instruction, this.ctx.tr));
    const brief = this.buildBrief(caseId);
    const before = this.blocking(caseId, base).length;
    const text = { subject: base.subject, body: base.body };
    const revised = await tools.ask(
      { purpose: 'revise-draft', runId: tools.runId, brief, draft: text, instruction },
      {
        // The employee may have asked for, or already written, something the evidence does not cover. Only new problems count.
        problems: (draft) => {
          const found = instruction.kind === 'custom' ? [] : this.blocking(caseId, draft);
          return found.length > before ? found : [];
        },
        latest: () => ({ purpose: 'revise-draft', runId: tools.runId, brief: this.buildBrief(caseId), draft: text, instruction }),
      },
    );
    const language: Language = instruction.kind === 'translate' ? instruction.language : base.language;
    const { version, applied } = this.s.drafts.addFromAssistant({
      caseId,
      runId: tools.runId,
      subject: this.s.mail.conversationFor(caseId, base.subject) ? base.subject : revised.subject,
      body: revised.body,
      language,
      note: revisionLabel(instruction, this.ctx.tr),
      baseVersionId,
    });
    this.ctx.log({ caseId, actor: 'communication', kind: 'draft.revised', summary: this.ctx.tr('{change} (version {n})', { change: revisionLabel(instruction, this.ctx.tr), n: version.versionNo }) });
    tools.step('quality', this.ctx.tr('Checking every claim against the evidence'));
    this.reportReview(caseId, version);
    if (applied) {
      this.s.approvals.revalidate(caseId, this.ctx.tr('The draft was revised.'));
      this.settle(caseId);
    }
  }

  private async processReply(tools: RunTools): Promise<void> {
    const caseId = requireCase(tools);
    const ids = (tools.input.messageIds as string[] | undefined) ?? [String(tools.input.messageId ?? '')];
    const messages = this.s.cases.messages(caseId).filter((m) => ids.includes(m.id));
    const messageId = messages.at(-1)?.id;
    if (!messageId) throw new RuleError('The recorded reply could not be found.');

    // The client wrote again before anyone had read the first message.
    const context = this.s.cases.context(caseId);
    const first = this.s.cases.messages(caseId).find((m) => m.direction === 'inbound');
    if (!context.understanding && first && !ids.includes(first.id)) await this.understand(tools, caseId);

    const summary = this.s.cases.get(caseId);
    tools.step('chief-of-staff', this.ctx.tr('Reading the reply'));
    // Work that begins again does not read the same message twice.
    const read = context.latestReplyMessageId === messageId ? context.latestReply : null;
    const reply = read ?? (await tools.ask({ purpose: 'understand-message', runId: tools.runId, message: messages.map((m) => m.body).join('\n\n') }));
    this.s.cases.patchContext(caseId, { latestReply: reply, latestReplyMessageId: messageId, unreadReply: this.unread(caseId).filter((id) => !ids.includes(id)) });

    if (summary.clientId) {
      for (const preference of reply.statedPreferences) {
        const proposed = this.s.memory.propose({
          scope: 'client',
          clientId: summary.clientId,
          caseId,
          category: preference.category,
          value: preference.value,
          sourceKind: 'message',
          sourceLabel: this.ctx.tr('Reply in "{title}"', { title: summary.title }),
          sourceQuote: preference.quote,
          sourceCaseId: caseId,
          sourceId: messageId,
        });
        if (proposed) {
          this.ctx.log({ caseId, clientId: summary.clientId, actor: 'chief-of-staff', kind: 'memory.proposed', summary: this.ctx.tr('Suggested remembering: {category} = {value}', { category: preference.category, value: preference.value }) });
        }
      }
    }

    await this.currentData(tools, caseId);
    tools.step('research', this.ctx.tr('Checking your sources'));
    const outcome = this.s.research.run(caseId);
    this.reportFindings(caseId, outcome);
    this.proposeTasks(caseId);
    this.s.drafts.revalidateCurrent(caseId);
    this.s.approvals.revalidate(caseId, this.ctx.tr('The client replied.'));
    // The client wrote again in the meantime: an answer now would already be out of date.
    if (this.unread(caseId).length > 0) return;

    const blockers = this.s.facts.list(caseId).filter((f) => f.key === 'shipping_cost' && f.status === 'missing');
    if (blockers.length > 0) {
      this.s.cases.move(caseId, 'waiting_for_information', this.ctx.tr('Check the shipping rate for the first shipment, then prepare the reply'), 'chief-of-staff');
      this.ctx.notify({ title: this.ctx.tr('Reply read: information needed'), body: this.ctx.tr('Shipping cost is missing.'), caseId });
      return;
    }
    tools.step('communication', this.ctx.tr('Writing the reply'));
    const brief = this.buildBrief(caseId);
    const composed = await this.compose(tools, caseId, brief, null);
    const { version } = this.s.drafts.addFromAssistant({
      caseId,
      runId: tools.runId,
      subject: composed.subject,
      body: composed.body,
      language: brief.language,
      note: this.ctx.tr('Reply to the client\u2019s latest message'),
      baseVersionId: null,
    });
    tools.step('quality', this.ctx.tr('Checking every claim against the evidence'));
    this.reportReview(caseId, version);
    this.settle(caseId);
  }

  private async processNotes(tools: RunTools): Promise<void> {
    const caseId = requireCase(tools);
    const notes = this.s.cases.context(caseId).notes;
    if (!notes) throw new RuleError('This case has no meeting notes.');

    tools.step('chief-of-staff', this.ctx.tr('Reading the meeting notes'));
    const result = await tools.ask({ purpose: 'understand-notes', runId: tools.runId, notes: notes.text, language: this.ctx.profile().preferences.uiLanguage });
    this.s.cases.patchContext(caseId, { notes: { ...notes, result } });

    tools.step('operations', this.ctx.tr('Turning action items into suggested tasks'));
    const calendar = this.ctx.calendar();
    const dayEnd = parseTime(calendar.dayEnd) ?? { hour: 17, minute: 0 };
    const reference = notes.meetingDate ? parseDate(notes.meetingDate) : null;
    let ambiguous = 0;

    result.actionItems.forEach((item, index) => {
      let dueAt: string | null = null;
      let dueNote: string | null = null;
      if (item.dueText && reference) {
        const resolved = resolveRelativeDate(item.dueText, reference);
        const date = resolved.date ? parseDate(resolved.date) : null;
        if (date) dueAt = fromLocal({ ...date, ...dayEnd }, calendar.timeZone).toISOString();
        if (resolved.ambiguous) {
          ambiguous += 1;
          dueNote = this.ctx.tr('"{phrase}" could mean {first} or {second}. Confirm which one is meant.', { phrase: item.dueText.trim(), first: resolved.alternatives[0] ?? '', second: resolved.date ?? '' });
        } else if (resolved.mode === 'by' && resolved.date) {
          dueNote = this.ctx.tr('"{phrase}" read as no later than {date}.', { phrase: item.dueText, date: resolved.date });
        }
      } else if (item.dueText) {
        dueNote = this.ctx.tr('"{phrase}" cannot be resolved until the meeting date is confirmed.', { phrase: item.dueText });
      }
      this.s.tasks.propose({
        caseId,
        title: item.title,
        assignee: item.assignee,
        dueAt,
        dueNote,
        dedupeKey: `notes:${caseId}:${index}:${item.title.toLowerCase()}`,
      });
    });

    this.s.facts.replace(
      caseId,
      result.missing.map((text, index) => ({
        key: `missing_${index + 1}`,
        label: this.ctx.tr('Still needed'),
        display: text,
        raw: null,
        unit: 'text' as const,
        status: 'missing' as const,
      })),
    );
    this.ctx.log({
      caseId,
      actor: 'operations',
      kind: 'notes.processed',
      summary:
        this.ctx.tr('Suggested {n} task(s)', { n: result.actionItems.length }) +
        (ambiguous > 0 ? this.ctx.tr(', {n} with an ambiguous date', { n: ambiguous }) : '') +
        (result.missing.length > 0 ? this.ctx.tr('; {n} item(s) still needed', { n: result.missing.length }) : ''),
    });
    this.s.cases.move(caseId, 'in_progress', this.ctx.tr('Confirm, edit or dismiss the suggested tasks'), 'chief-of-staff');
    this.ctx.emit('tasks');
  }

  private async summarizeDocument(tools: RunTools): Promise<void> {
    const caseId = requireCase(tools);
    const versionId = String(tools.input.versionId ?? '');
    const content = this.s.documents.content(versionId, { limit: 1 });
    tools.step('research', this.ctx.tr('Reading {title}', { title: content.title }));
    const text = this.s.documents.text(versionId, 40_000);
    const result = await tools.ask({ purpose: 'summarize', runId: tools.runId, title: content.title, text, language: this.ctx.profile().preferences.uiLanguage });
    this.s.cases.patchContext(caseId, { summary: { title: content.title, summary: result.summary, keyPoints: result.keyPoints, versionId } });
    this.ctx.log({ caseId, actor: 'research', kind: 'document.summarized', summary: this.ctx.tr('Summarised {title}', { title: content.title }) });
    this.s.cases.move(caseId, 'in_progress', this.ctx.tr('Read the summary'), 'research');
  }

  // ------------------------------------------------------------------
  // Shared steps
  // ------------------------------------------------------------------

  private async compose(tools: RunTools, caseId: string, brief: ReplyBrief, level: ModelLevel | null, intent?: ReplyBrief['intent']): Promise<Composed> {
    // In an e-mail conversation the reply keeps the client's subject, or mail programs would show it as a new one.
    const conversation = this.s.mail.conversation(caseId);
    const titled = (draft: Composed): Composed => (conversation ? { ...draft, subject: replySubject(conversation.subject) ?? draft.subject } : draft);
    return titled(
      await tools.ask(
        { purpose: 'compose-reply', runId: tools.runId, brief },
        { level, problems: (draft) => this.reviewProblems(caseId, titled(draft)), latest: () => ({ purpose: 'compose-reply', runId: tools.runId, brief: this.buildBrief(caseId, intent) }) },
      ),
    );
  }

  private async understand(tools: RunTools, caseId: string): Promise<Understanding | null> {
    const context = this.s.cases.context(caseId);
    const request = this.s.cases.messages(caseId).find((m) => m.direction === 'inbound');
    if (!request) return context.understanding ?? null;
    let understanding = context.understanding;
    if (!understanding || context.understoodMessageId !== request.id) {
      tools.step('chief-of-staff', this.ctx.tr('Reading the request'));
      understanding = await tools.ask({ purpose: 'understand-message', runId: tools.runId, message: request.body });
    }
    const summary = this.s.cases.get(caseId);
    if (!summary.clientId) {
      const match = this.s.clients.identify({ email: understanding.senderEmail, company: understanding.company });
      if (match.client) {
        this.linkClient(caseId, match.client.id);
        this.ctx.log({ caseId, clientId: match.client.id, actor: 'chief-of-staff', kind: 'client.identified', summary: match.matchedBy === 'email'
            ? this.ctx.tr('Identified the client as {client} (matched by e-mail address)', { client: match.client.name })
            : this.ctx.tr('Identified the client as {client} (matched by company name)', { client: match.client.name }) });
      }
    }
    this.s.cases.patchContext(caseId, { understanding, understoodMessageId: request.id });
    this.decideKind(caseId, understanding);
    // After the understanding is stored: who wrote decides which contact this is.
    this.addressReply(caseId, understanding);
    return understanding;
  }

  /** The language of the reply follows the client, the name in its greeting whoever wrote. */
  private addressReply(caseId: string, understanding: Understanding): void {
    const { clientId } = this.s.cases.get(caseId);
    const preference = this.ctx.profile().preferences.replyLanguage;
    const theirs = (clientId ? this.s.clients.get(clientId).preferredLanguage : null) ?? understanding.language;
    const writer = this.s.cases.messages(caseId).find((message) => message.direction === 'inbound')?.senderName;
    this.s.cases.patchContext(caseId, {
      replyLanguage: preference === 'match-client' ? theirs : preference,
      recipientFirstName: firstName(understanding.senderName) ?? firstName(writer) ?? firstName(replyContact(this.s.cases, this.s.clients, caseId)?.name),
    });
  }

  /** Once its approval is gone and a reply is written again, a case is no longer ready to check or to send. */
  private backToWriting(caseId: string): void {
    const { status } = this.s.cases.get(caseId);
    if (status !== 'awaiting_review' && status !== 'approved_for_copy') return;
    if (this.s.approvals.list({ caseId }).some((approval) => approval.status === 'pending' || approval.status === 'approved')) return;
    this.s.cases.move(caseId, 'in_progress', this.underway(this.ctx.tr('Your assistants are preparing a reply')));
  }

  /** Everything so far was prepared for the wrong client. Nothing of it may reach the right one. */
  startAgain(caseId: string, reason: string): void {
    const { understanding } = this.s.cases.context(caseId);
    if (understanding) this.addressReply(caseId, understanding);
    this.s.approvals.withdraw(caseId, reason);
    this.s.runs.dropWaiting({ caseId, kind: 'revise-draft' });
    const restarted = this.s.runs.startOver({ caseId }) > 0;
    if (this.s.drafts.current(caseId)?.author === 'employee') this.refresh(caseId, reason);
    else if (restarted) this.backToWriting(caseId);
    else this.requestReply(caseId, 'recompose');
  }

  /** With the Claude app nothing happens until the employee asks the app, so the case must not say otherwise. */
  private underway(text: string): string {
    return this.ctx.runtime().name === 'claude-app' ? this.ctx.tr('Waiting for your Claude app') : text;
  }

  /** A case opened before its message was read becomes a quote, an order question or a plain reply now. */
  private decideKind(caseId: string, understanding: Understanding): void {
    const { undecided } = this.s.cases.context(caseId);
    if (!undecided) return;
    const summary = this.s.cases.get(caseId);
    const { employee, preferences } = this.ctx.profile();
    const workflow = workflowFor(understanding, employee.role);
    this.s.cases.patchContext(caseId, { undecided: null });
    this.s.cases.update(caseId, {
      workflow,
      objective: this.ctx.tr(OBJECTIVES[workflow]),
      // A title the employee has changed stays.
      ...(summary.title === undecided.title ? { title: titleFor(understanding, summary.clientName ?? understanding.company, preferences.uiLanguage) } : {}),
    });
  }

  /** Company systems are asked for current data first, so a reply does not rest on this morning's stock. */
  private async currentData(tools: RunTools, caseId: string): Promise<void> {
    if (!this.s.hasLiveSources() || this.s.cases.context(caseId).example) return;
    tools.step('research', this.ctx.tr('Getting current data from your company\u2019s systems'));
    await this.s.refreshLiveSources(caseId);
    tools.guard();
  }

  private reportFindings(caseId: string, outcome: ResearchOutcome): void {
    for (const finding of outcome.findings) this.ctx.log({ caseId, actor: 'research', kind: 'research.finding', summary: finding });
    if (outcome.missing.length > 0) {
      this.ctx.log({ caseId, actor: 'research', kind: 'research.missing', summary: this.ctx.tr('Could not confirm: {items}', { items: outcome.missing.join('; ') }) });
    }
  }

  /** The same deterministic review the employee sees, applied before a draft is stored. */
  private reviewProblems(caseId: string, draft: Composed): string[] {
    // An undecided conflict blocks every draft, however good the wording: another try cannot help.
    return this.s.facts.openConflicts(caseId).length > 0 ? [] : this.blocking(caseId, draft);
  }

  private blocking(caseId: string, draft: Composed): string[] {
    return this.s.drafts.check(caseId, { subject: draft.subject, body: draft.body }).filter((warning) => warning.severity === 'block').map((warning) => warning.message);
  }

  private reportReview(caseId: string, version: DraftVersion): void {
    const blocks = version.warnings.filter((w) => w.severity === 'block').length;
    const warns = version.warnings.length - blocks;
    this.ctx.log({
      caseId,
      actor: 'quality',
      kind: 'review.checked',
      summary:
        version.warnings.length === 0
          ? this.ctx.tr('Checked draft version {n}: every amount and claim is supported by evidence', { n: version.versionNo })
          : this.ctx.tr('Checked draft version {n}: {blocks} point(s) need your verification, {notes} note(s)', { n: version.versionNo, blocks, notes: warns }),
    });
  }

  /** A client found after the case was opened is one the employee has not seen yet, so they confirm it before a reply goes out. */
  private linkClient(caseId: string, clientId: string): void {
    this.s.cases.update(caseId, { clientId });
    this.s.cases.patchContext(caseId, { clientByName: true });
  }

  /** When the matched source row names the customer and the case has none, link an exactly matching client. */
  private linkClientFromSource(caseId: string, outcome: ResearchOutcome): void {
    const summary = this.s.cases.get(caseId);
    if (summary.clientId || !outcome.companyFromSource) return;
    const match = this.s.clients.identify({ company: outcome.companyFromSource });
    if (!match.client) return;
    this.linkClient(caseId, match.client.id);
    this.ctx.log({ caseId, clientId: match.client.id, actor: 'research', kind: 'client.identified', summary: this.ctx.tr('Identified the client as {client} from the order record', { client: match.client.name }) });
    if (!this.s.cases.context(caseId).recipientFirstName) {
      const contact = replyContact(this.s.cases, this.s.clients, caseId);
      if (contact) this.s.cases.patchContext(caseId, { recipientFirstName: firstName(contact.name) });
    }
  }

  /** The Operations Specialist suggests concrete next steps. Suggestions only: the employee confirms them. */
  private proposeTasks(caseId: string): void {
    const facts = this.s.facts.list(caseId);
    const value = (key: string) => facts.find((f) => f.key === key);
    const proposals: { key: string; title: string }[] = [];
    const order = value('order_id');
    if (order && value('dispatch')?.status === 'missing') {
      proposals.push({ key: 'dispatch', title: this.ctx.tr('Confirm dispatch of {order} with the dispatch team', { order: order.display }) });
    }
    byProduct(facts).forEach(({ item, shortage }) => {
      if (item && shortage && shortage.raw !== null && shortage.raw !== '0') {
        proposals.push({ key: `availability/${normalizeKey(item.display)}`, title: this.ctx.tr('Check earliest availability for the remaining {n} {item} units', { n: shortage.display, item: item.display }) });
      }
    });
    if (value('shipping_cost')?.status === 'missing') {
      proposals.push({ key: 'shipping', title: this.ctx.tr('Check the shipping rate for the first shipment') });
    }
    for (const task of this.s.tasks.suggest(caseId, proposals)) {
      this.ctx.log({ caseId, actor: 'operations', kind: 'task.proposed', summary: this.ctx.tr('Suggested task: {title}', { title: task.title }) });
    }
  }

  /**
   * Derives the case's business status from what is true now. Called after
   * every change so status never drifts from the underlying records.
   */
  settle(caseId: string): CaseSummary {
    const summary = this.s.cases.get(caseId);
    if (CLOSED_OR_SENT.includes(summary.status) || this.unread(caseId).length > 0) return summary;
    const draft = this.s.drafts.current(caseId);
    const conflicts = this.s.facts.openConflicts(caseId);
    const contact = this.contactName(caseId);

    if (conflicts.length > 0) {
      return this.s.cases.move(caseId, 'blocked', this.ctx.tr('Decide {what}: two sources disagree', { what: conflicts[0]?.label ?? this.ctx.tr('which value applies') }));
    }
    // A reply that was already sent is not reviewed again.
    if (!draft || !this.hasUnsentDraft(caseId)) return summary;
    if (this.s.approvals.validApproved(caseId)) {
      return summary.status === 'approved_for_copy'
        ? summary
        : this.s.cases.move(caseId, 'approved_for_copy', this.howToSend(caseId));
    }
    this.s.approvals.request(caseId);
    const needsCheck = hasBlockingWarnings(draft.warnings);
    return this.s.cases.move(
      caseId,
      'awaiting_review',
      needsCheck
        ? contact
          ? this.ctx.tr('Review the reply to {name}: some points need your verification', { name: contact })
          : this.ctx.tr('Review the reply: some points need your verification')
        : contact
          ? this.ctx.tr('Review the reply to {name}', { name: contact })
          : this.ctx.tr('Review the reply'),
    );
  }

  /** The brief is the *only* thing a model sees: stated facts, directives, confirmed memory, the client's words. */
  buildBrief(caseId: string, intentOverride?: ReplyBrief['intent']): ReplyBrief {
    const summary = this.s.cases.get(caseId);
    const context = this.s.cases.context(caseId);
    const profile = this.ctx.profile();
    const facts = this.s.facts.list(caseId);
    const request = this.s.cases.messages(caseId).find((m) => m.direction === 'inbound');
    const memories = this.s.memory.retrieveForCase(caseId, summary.clientId, this.ctx.tr('Preparing a reply'));
    const answers = this.s.notes.factsFor(caseId).answers;
    const fresh = this.s.notes.fresh(caseId);
    // The client was answered already and has not written since: this is news, not another answer.
    const isUpdate = fresh.size > 0 && this.s.cases.messages(caseId).at(-1)?.direction === 'outbound';

    const intent: ReplyBrief['intent'] =
      intentOverride ??
      (isUpdate
        ? 'update'
        : context.latestReply
        ? 'reply-follow-up'
        : summary.workflow === 'quote-reply'
          ? 'quote'
          : summary.workflow === 'order-status-reply'
            ? 'order-status'
            : 'general');

    const confirmedByColleague = (key: string) => key.startsWith(COLLEAGUE_FACT);
    const told = facts.filter((f) => !isUpdate || !confirmedByColleague(f.key) || fresh.has(f.key));
    // Who said it stays in the office.
    const briefFacts: BriefFact[] = told.map((f) => ({ key: f.key, label: confirmedByColleague(f.key) ? 'Confirmed by our team' : f.label, ...(answers.has(f.key) ? { answers: answers.get(f.key) } : {}), display: f.display, ...(splitFactKey(f.key).key === 'tax_basis' && f.raw ? { value: f.raw } : {}), status: f.status }));
    const guidance: string[] = [];
    for (const fact of facts) {
      if (fact.status === 'missing' && !['tax_basis', 'changed_items'].includes(splitFactKey(fact.key).key)) guidance.push(`Do not state or imply a value for "${fact.label}". Say it is not yet confirmed.`);
    }
    const has = (key: string, test: (fact: (typeof facts)[number]) => boolean) => facts.some((f) => splitFactKey(f.key).key === key && test(f));
    const several = byProduct(facts).length > 1;
    if (several) {
      guidance.push('Write one line per product: quantity, product code, unit price and line total. Keep every price, stock figure and date on the line of the product it belongs to, and never put two products in one sentence.');
      guidance.push('If a total is given in data.facts, state it exactly. Otherwise do not state one.');
    }
    const short = facts.filter((f) => splitFactKey(f.key).key === 'shortage' && f.raw !== null && f.raw !== '0');
    if (short.length > 0) {
      const dated = new Set(answers.values());
      const open = short.filter((f) => !dated.has(productKey('confirmed_delivery', splitFactKey(f.key).product)));
      const offer = 'Offer to check partial delivery and earliest availability for the remainder.';
      const told = 'Our team has said when the remainder comes, so do not offer to check that.';
      const next = open.length === short.length ? offer : open.length === 0 ? told : `${offer} Leave out products whose delivery a fact labelled "Confirmed by our team" already answers.`;
      guidance.push(`${several ? 'For products with a shortage, do' : 'Do'} not say the full quantity is available. ${next}`);
    }
    if (facts.some((f) => confirmedByColleague(f.key))) {
      guidance.push('Facts labelled "Confirmed by our team" may be passed on. Give each its own sentence with the same quantities, days and products, no more and no less, and do not mention who confirmed it.');
    }
    if (intent === 'update') guidance.push('The client already has an answer to their message. Write a short update with only the facts labelled "Confirmed by our team" and do not repeat the rest.');
    if (has('confirmed_delivery', (f) => f.status === 'missing')) {
      if (facts.some((f) => confirmedByColleague(f.key))) guidance.push('Do not give or promise any delivery or dispatch date other than those in the facts labelled "Confirmed by our team".');
      else guidance.push(several && has('confirmed_delivery', (f) => f.status === 'verified') ? 'Give a delivery date only for products whose confirmed delivery date is in data.facts.' : 'Do not give or promise any delivery or dispatch date.');
    }
    if (has('tax_basis', (f) => f.status === 'missing')) {
      guidance.push('Do not say whether prices include or exclude VAT.');
    }
    if (has('changed_items', () => true)) {
      guidance.push('The latest message may change products or quantities. Do not confirm any change; say it will be confirmed.');
    }
    // Only records that are easily confused are worth naming; the rest of the list stays here.
    const foreign = [...new Set((context.requestedIdentifiers ?? []).flatMap((id) => lookalikes(context.foreignIdentifiers ?? [], id)))];
    if (foreign.length > 0) guidance.push(`Do not mention these other records: ${foreign.slice(0, 12).join(', ')}.`);

    return {
      language: context.replyLanguage ?? context.understanding?.language ?? 'en',
      tone: profile.preferences.tone,
      intent,
      recipientFirstName: context.recipientFirstName ?? null,
      senderFirstName: employeeFirstName(profile),
      signature: profile.employee.signature,
      subjectHint: intent === 'follow-up-nudge' || intent === 'update' ? (request?.subject ?? summary.title) : null,
      facts: briefFacts,
      guidance,
      inboundMessage: this.unanswered(caseId),
      memory: memories.map((m) => `${m.category}: ${m.value}`),
      channel: context.chat ? 'chat' : 'email',
    };
  }

  /** Everything the client wrote since the last message to them. */
  private unanswered(caseId: string): string {
    const messages = this.s.cases.messages(caseId);
    const sinceSent = messages.slice(messages.findLastIndex((message) => message.direction === 'outbound') + 1);
    const bodies = (sinceSent.length > 0 ? sinceSent : messages.filter((message) => message.direction === 'inbound').slice(-1)).map((message) => message.body);
    return bodies.map((body) => body.slice(0, Math.floor(6000 / bodies.length))).join('\n\n');
  }

  private openFollowUp(caseId: string): Reminder | null {
    return this.s.reminders.list({ caseId, status: ['scheduled'] }).find((r) => r.kind === 'follow-up') ?? null;
  }

  private contactName(caseId: string): string | null {
    const first = this.s.cases.context(caseId).recipientFirstName;
    if (first) return first;
    return firstName(replyContact(this.s.cases, this.s.clients, caseId)?.name);
  }
}

function requireCase(tools: RunTools): string {
  if (!tools.caseId) throw new RuleError('This work is not attached to a case.');
  return tools.caseId;
}

/** Which facts are known, missing or disputed, whatever their values. */
function statusOf(facts: { key: string; status: string }[]): string {
  return facts.map((fact) => `${fact.key}:${fact.status}`).join('|');
}

function amountsOf(facts: { key: string; unit: string; raw: string | null; status: string }[]): string {
  return facts
    .filter((f) => f.unit === 'money' || f.unit === 'count' || f.key.startsWith('record:') || f.key.startsWith(COLLEAGUE_FACT) || ['item', 'tax_basis'].includes(splitFactKey(f.key).key))
    .map((f) => `${f.status}:${f.raw ?? ''}`)
    .join('|');
}

function parseDate(text: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}

/** Tone words used in revision labels. */
export const TONE_WORDS = [phrase('concise'), phrase('formal'), phrase('warm')];

function revisionLabel(instruction: ReviseInstruction, tr: Tr): string {
  switch (instruction.kind) {
    case 'shorten':
      return tr('Shortened the draft');
    case 'clarify':
      return tr('Improved clarity');
    case 'tone':
      return tr('Changed tone to {tone}', { tone: tr(instruction.tone) });
    case 'translate':
      return instruction.language === 'sq' ? tr('Translated to Albanian') : tr('Translated to English');
    case 'custom':
      return tr('Revised as instructed');
  }
}

