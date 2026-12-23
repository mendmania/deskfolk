import type { DraftVersion, MailboxDraft, MailboxDraftStatus } from '../contracts/domain.ts';
import { UncertainOutcomeError, type MailboxDraftRef, type MailboxProvider } from '../integrations/gmail.ts';
import type { PlainMessage } from '../integrations/mime.ts';
import { RuntimeError } from '../runtime/types.ts';
import { newId } from '../infra/ids.ts';
import { LocalizedError } from '../i18n/index.ts';
import type { ApprovalService } from './approvals.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { RuleError, type OfficeContext } from './context.ts';
import type { DraftService } from './drafts.ts';
import type { Conversation, MailStore } from './mail-store.ts';
import { replyContact } from './recipient.ts';

type Row = Omit<MailboxDraft, 'matchesApproval' | 'inConversation'> & { fingerprint: string; providerDraftId: string | null; providerMessageId: string | null; threadId: string | null; inConversation: number };

const ACTIVE: MailboxDraftStatus[] = ['creating', 'in-mailbox', 'uncertain'];

interface Services {
  cases: CaseService;
  clients: ClientService;
  drafts: DraftService;
  approvals: ApprovalService;
  mail: MailStore;
}

/**
 * Places an approved reply in the employee's own mailbox as a draft. The
 * employee checks and sends it there. Deskfolk never sends.
 *
 * Every draft is tied to one approval: the exact text, recipient and account
 * the employee approved. A request whose outcome is unknown is never retried
 * blindly; the employee is asked to look in their mailbox instead.
 */
export class MailboxService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
    private readonly provider: () => MailboxProvider | null,
  ) {}

  latest(caseId: string): MailboxDraft | null {
    const row = this.ctx.db.get<Row>('SELECT * FROM mailbox_drafts WHERE caseId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1', [caseId]);
    if (!row) return null;
    const approval = this.s.approvals.validApproved(caseId);
    return toDraft(row, approval !== null && approval.id === row.approvalId);
  }

  /** Creates (or, after a fresh approval, replaces) the mailbox draft for the case's approved reply. */
  async placeDraft(caseId: string): Promise<MailboxDraft> {
    this.ctx.policy.enforce('create-external-draft', { actor: 'employee' });
    const mailbox = this.provider();
    const settings = this.ctx.settings().mailbox;
    if (!mailbox || settings.provider === 'none' || !settings.account) throw new RuleError('Connect your Google account in Settings → Email first.');
    if (this.s.cases.context(caseId).example) throw new RuleError('This is an example with a made-up client, so nothing goes into your Gmail.');
    const approval = this.s.approvals.validApproved(caseId);
    if (!approval) throw new RuleError('Only the exact approved version can be placed in your mailbox. Review and approve the current draft first.');
    const recipient = this.recipient(caseId);
    const draft = this.s.drafts.get(approval.draftVersionId);

    const existing = this.ctx.db.get<Row>('SELECT * FROM mailbox_drafts WHERE approvalId = ?', [approval.id]);
    if (existing && existing.status === 'in-mailbox') return toDraft(existing, true);
    if (existing && (existing.status === 'creating' || existing.status === 'uncertain')) {
      throw new RuleError('Check your Gmail drafts first: an earlier attempt may already have created this draft.');
    }
    if (existing && existing.status === 'gone') throw new RuleError('First tell Deskfolk whether the earlier Gmail draft was sent or deleted.');
    if (existing && existing.status === 'sent') throw new RuleError('You already confirmed sending this reply.');

    // A draft from an earlier approval of this case is replaced in place rather than duplicated.
    const previous = this.ctx.db.get<Row>(
      "SELECT * FROM mailbox_drafts WHERE caseId = ? AND account = ? AND status = 'in-mailbox' AND providerDraftId IS NOT NULL ORDER BY createdAt DESC LIMIT 1",
      [caseId, settings.account],
    );
    const now = this.ctx.now();
    // One record per approval: a draft the employee deleted is placed again under the same record.
    const id = existing?.id ?? newId('mbx');
    if (existing) {
      this.ctx.db.run("UPDATE mailbox_drafts SET status = 'creating', providerDraftId = NULL, providerMessageId = NULL, account = ?, recipient = ?, updatedAt = ? WHERE id = ?", [
        settings.account,
        recipient,
        now,
        id,
      ]);
    } else {
      this.ctx.db.run(
        `INSERT INTO mailbox_drafts (id, caseId, approvalId, draftVersionId, provider, account, recipient, fingerprint, status, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, 'gmail', ?, ?, ?, 'creating', ?, ?)`,
        [id, caseId, approval.id, draft.id, settings.account, recipient, approval.fingerprint, now, now],
      );
    }
    this.ctx.emit('cases');

    const message = { from: settings.account, to: recipient, subject: draft.subject, body: draft.body };
    try {
      const { ref, inConversation } = await this.place(mailbox, previous?.providerDraftId ?? null, message, this.s.mail.conversationFor(caseId, draft.subject));
      this.ctx.db.tx(() => {
        this.ctx.db.run("UPDATE mailbox_drafts SET status = 'in-mailbox', providerDraftId = ?, providerMessageId = ?, threadId = ?, inConversation = ?, updatedAt = ?, checkedAt = ? WHERE id = ?", [
          ref.draftId,
          ref.messageId,
          ref.threadId,
          inConversation,
          this.ctx.now(),
          this.ctx.now(),
          id,
        ]);
        if (previous) this.ctx.db.run("UPDATE mailbox_drafts SET status = 'replaced', updatedAt = ? WHERE id = ?", [this.ctx.now(), previous.id]);
        this.ctx.log({
          caseId,
          actor: 'employee',
          kind: 'mailbox.draft',
          summary: previous
            ? this.ctx.tr('Replaced the Gmail draft with approved version {n} (to {to})', { n: draft.versionNo, to: recipient })
            : this.ctx.tr('Placed approved version {n} in Gmail as a draft (to {to})', { n: draft.versionNo, to: recipient }),
        });
        this.s.cases.move(caseId, 'approved_for_copy', this.sendItThere(), 'employee');
      });
    } catch (error) {
      if (error instanceof UncertainOutcomeError) {
        this.ctx.db.run("UPDATE mailbox_drafts SET status = 'uncertain', updatedAt = ? WHERE id = ?", [this.ctx.now(), id]);
        this.ctx.log({ caseId, actor: 'system', kind: 'mailbox.uncertain', summary: this.ctx.tr('Gmail did not confirm the draft. It was not retried automatically.') });
        this.ctx.emit('cases', 'activity');
        throw new RuleError('Gmail did not confirm the draft. Look in your Gmail drafts, then tell Deskfolk whether it is there.');
      }
      // A clear refusal from Gmail: nothing was created, so the attempt can simply be made again.
      if (existing) this.ctx.db.run("UPDATE mailbox_drafts SET status = 'deleted', updatedAt = ? WHERE id = ?", [this.ctx.now(), id]);
      else this.ctx.db.run('DELETE FROM mailbox_drafts WHERE id = ?', [id]);
      this.ctx.emit('cases');
      throw error instanceof LocalizedError ? error : new RuleError('Gmail could not create the draft. Nothing was changed.');
    }
    this.ctx.emit('cases', 'activity');
    return this.latest(caseId) as MailboxDraft;
  }

  /** The next step. Only without the Inbox does the employee have to say that the draft was sent. */
  private sendItThere(): string {
    const { readInbox, canRead } = this.ctx.settings().mailbox;
    return readInbox && canRead ? this.ctx.tr('Open Gmail, check the draft and send it there.') : this.ctx.tr('Open Gmail, check the draft and send it there. Then confirm here that you sent it.');
  }

  /** As a reply in the client's conversation when there is one, otherwise as a new e-mail. */
  private async place(mailbox: MailboxProvider, draftId: string | null, message: PlainMessage, conversation: Conversation | null): Promise<{ ref: MailboxDraftRef; inConversation: boolean }> {
    if (conversation?.messageId) {
      const reply = { ...message, answers: { messageId: conversation.messageId, references: conversation.references } };
      try {
        const ref = draftId ? await mailbox.replaceDraft(draftId, reply, conversation.threadId) : await mailbox.createDraft(reply, conversation.threadId);
        return { ref, inConversation: true };
      } catch (error) {
        // The conversation was deleted in Gmail. That is a clear refusal, so nothing was created and a new e-mail is safe.
        const refused = !draftId && error instanceof RuntimeError && error.code === 'failed' && (error.vars?.status === 404 || error.vars?.status === 400);
        if (!refused) throw error;
      }
    }
    return { ref: draftId ? await mailbox.replaceDraft(draftId, message) : await mailbox.createDraft(message), inConversation: false };
  }

  /**
   * Looks whether the draft is still in the mailbox. If it is gone it was
   * either sent or deleted; Gmail's draft permission cannot tell which, so
   * the employee is asked rather than Deskfolk guessing. With the Inbox on,
   * the sent message itself is looked for first (InboxService.lookForSent).
   */
  async check(caseId: string): Promise<MailboxDraft | null> {
    const row = this.ctx.db.get<Row>("SELECT * FROM mailbox_drafts WHERE caseId = ? AND status = 'in-mailbox' ORDER BY createdAt DESC LIMIT 1", [caseId]);
    const mailbox = this.provider();
    if (!row?.providerDraftId || !mailbox) return this.latest(caseId);
    const status = await mailbox.draftStatus(row.providerDraftId);
    this.ctx.db.run('UPDATE mailbox_drafts SET checkedAt = ? WHERE id = ?', [this.ctx.now(), row.id]);
    if (status === 'gone') {
      this.ctx.db.run("UPDATE mailbox_drafts SET status = 'gone', updatedAt = ? WHERE id = ?", [this.ctx.now(), row.id]);
      const summary = this.s.cases.get(caseId);
      if (summary.status === 'approved_for_copy') {
        this.s.cases.move(caseId, 'approved_for_copy', this.ctx.tr('The Gmail draft is gone: it was sent or deleted. Tell Deskfolk which.'), 'system');
      }
      this.ctx.log({ caseId, actor: 'system', kind: 'mailbox.gone', summary: this.ctx.tr('The Gmail draft is no longer in the mailbox') });
      this.ctx.emit('cases', 'activity');
    }
    return this.latest(caseId);
  }

  /** The employee looked in Gmail after an unconfirmed attempt, or after the draft disappeared. */
  resolve(caseId: string, outcome: 'found' | 'not-found' | 'deleted'): MailboxDraft | null {
    const row = this.ctx.db.get<Row>(
      "SELECT * FROM mailbox_drafts WHERE caseId = ? AND status IN ('uncertain','gone') ORDER BY createdAt DESC LIMIT 1",
      [caseId],
    );
    if (!row) throw new RuleError('There is nothing to confirm about the Gmail draft.');
    const status: MailboxDraftStatus = outcome === 'found' ? 'in-mailbox' : 'deleted';
    this.ctx.db.run('UPDATE mailbox_drafts SET status = ?, updatedAt = ? WHERE id = ?', [status, this.ctx.now(), row.id]);
    this.ctx.log({
      caseId,
      actor: 'employee',
      kind: 'mailbox.resolved',
      summary:
        outcome === 'found'
          ? this.ctx.tr('You confirmed the draft is in Gmail')
          : this.ctx.tr('You confirmed the Gmail draft is not there; it can be placed again'),
    });
    if (this.s.cases.get(caseId).status === 'approved_for_copy') {
      this.s.cases.move(
        caseId,
        'approved_for_copy',
        outcome === 'found'
          ? this.sendItThere()
          : this.ctx.tr('Place the approved reply in Gmail again, or copy it'),
        'employee',
      );
    }
    this.ctx.emit('cases', 'activity');
    return this.latest(caseId);
  }

  /** After "I sent it", the mailbox draft's job is done. */
  markSent(caseId: string): void {
    this.ctx.db.run(
      `UPDATE mailbox_drafts SET status = 'sent', updatedAt = ? WHERE caseId = ? AND status IN (${ACTIVE.map(() => '?').join(',')}, 'gone')`,
      [this.ctx.now(), caseId, ...ACTIVE],
    );
  }

  /** The conversation of the draft that has just disappeared, if Gmail told us which one it was in. */
  vanishedFrom(caseId: string): string | null {
    return this.ctx.db.get<{ threadId: string | null }>("SELECT threadId FROM mailbox_drafts WHERE caseId = ? AND status = 'gone' ORDER BY createdAt DESC LIMIT 1", [caseId])?.threadId ?? null;
  }

  /** The newest draft Deskfolk placed in a conversation that has not been accounted for yet. */
  placedIn(caseId: string, threadId: string): { version: DraftVersion; recipient: string } | null {
    const row = this.ctx.db.get<Row>("SELECT * FROM mailbox_drafts WHERE caseId = ? AND threadId = ? AND status IN ('in-mailbox','gone') ORDER BY createdAt DESC, rowid DESC LIMIT 1", [caseId, threadId]);
    return row ? { version: this.s.drafts.get(row.draftVersionId), recipient: row.recipient } : null;
  }

  /** The address the approved reply goes to: exactly one. */
  private recipient(caseId: string): string {
    const contact = replyContact(this.s.cases, this.s.clients, caseId);
    if (!contact?.email) throw new RuleError("Add the client's e-mail address first. The draft needs exactly one recipient.");
    return contact.email;
  }
}

function toDraft(row: Row, matchesApproval: boolean): MailboxDraft {
  return {
    id: row.id,
    caseId: row.caseId,
    approvalId: row.approvalId,
    draftVersionId: row.draftVersionId,
    provider: 'gmail',
    account: row.account,
    recipient: row.recipient,
    status: row.status,
    inConversation: row.inConversation === 1,
    matchesApproval,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    checkedAt: row.checkedAt,
  };
}
