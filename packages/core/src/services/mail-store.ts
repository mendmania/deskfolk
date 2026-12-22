import type { CaseMail, InboxMail } from '../contracts/domain.ts';
import { baseSubject, sameSubject, type MailContent, type MailHeaders } from '../integrations/mail-message.ts';
import { newId } from '../infra/ids.ts';
import { parseJson } from '../infra/db.ts';
import type { OfficeContext } from './context.ts';

export interface MailRow {
  id: string;
  account: string;
  gmailId: string;
  threadId: string;
  direction: 'in' | 'out';
  status: 'new' | 'in-case' | 'answered' | 'hidden';
  caseId: string | null;
  caseMessageId: string | null;
  senderName: string | null;
  senderEmail: string | null;
  subject: string | null;
  body: string | null;
  truncated: number;
  quotedLeftOut: number;
  attachments: string;
  messageId: string | null;
  refs: string | null;
  receivedAt: string;
}

/** The conversation a case's reply belongs in. */
export interface Conversation {
  threadId: string;
  subject: string;
  messageId: string | null;
  references: string | null;
}

/**
 * Which e-mails Deskfolk knows, and which case each belongs to. Only the
 * connected account's e-mails count: a conversation id means nothing in
 * another mailbox.
 */
export class MailStore {
  constructor(private readonly ctx: OfficeContext) {}

  account(): string {
    return this.ctx.settings().mailbox.account ?? '';
  }

  isKnown(gmailId: string): boolean {
    return this.ctx.db.get('SELECT 1 AS found FROM mail_messages WHERE account = ? AND gmailId = ?', [this.account(), gmailId]) !== undefined;
  }

  waiting(): MailRow[] {
    return this.ctx.db.all<MailRow>("SELECT * FROM mail_messages WHERE account = ? AND status = 'new' ORDER BY receivedAt, rowid", [this.account()]);
  }

  hiddenCount(): number {
    return this.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM mail_messages WHERE account = ? AND status = 'hidden'", [this.account()])?.n ?? 0;
  }

  get(id: string): MailRow | undefined {
    return this.ctx.db.get<MailRow>('SELECT * FROM mail_messages WHERE id = ? AND account = ?', [id, this.account()]);
  }

  /** Keeps the text only while it is needed: for a waiting e-mail. Everything else is remembered by id alone. */
  add(mail: MailHeaders | MailContent, status: MailRow['status'], link?: { caseId: string; caseMessageId: string | null }): string {
    const id = newId('eml');
    const content = 'body' in mail ? mail : null;
    const waiting = status === 'new';
    const linked = status === 'in-case';
    this.ctx.db.run(
      `INSERT INTO mail_messages (id, account, gmailId, threadId, direction, status, caseId, caseMessageId, senderName, senderEmail, subject, body, truncated, quotedLeftOut, attachments, messageId, refs, receivedAt, storedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        this.account(),
        mail.id,
        mail.threadId,
        mail.labelIds.includes('SENT') ? 'out' : 'in',
        status,
        link?.caseId ?? null,
        link?.caseMessageId ?? null,
        waiting || linked ? (mail.from?.name ?? null) : null,
        waiting || linked ? (mail.from?.email ?? null) : null,
        waiting || linked ? mail.subject : null,
        waiting ? (content?.body ?? '') : null,
        content?.truncated ?? false,
        content?.quotedLeftOut ?? false,
        JSON.stringify(waiting || linked ? (content?.attachments ?? []) : []),
        waiting || linked ? mail.messageId : null,
        waiting || linked ? mail.references : null,
        mail.receivedAt,
        this.ctx.now(),
      ],
    );
    return id;
  }

  /** The case now holds the text, so the Inbox copy is dropped. */
  link(id: string, caseId: string, caseMessageId: string | null): void {
    this.ctx.db.run("UPDATE mail_messages SET status = 'in-case', caseId = ?, caseMessageId = ?, body = NULL WHERE id = ?", [caseId, caseMessageId, id]);
  }

  /** Forgets everything but the id, which only prevents the e-mail from appearing again. */
  retire(id: string, status: 'answered' | 'hidden'): void {
    this.ctx.db.run(
      "UPDATE mail_messages SET status = ?, senderName = NULL, senderEmail = NULL, subject = NULL, body = NULL, attachments = '[]', messageId = NULL, refs = NULL WHERE id = ? AND status = 'new'",
      [status, id],
    );
  }

  remove(id: string): void {
    this.ctx.db.run("DELETE FROM mail_messages WHERE id = ? AND status != 'in-case'", [id]);
  }

  forgetHidden(): void {
    this.ctx.db.run("DELETE FROM mail_messages WHERE account = ? AND status = 'hidden'", [this.account()]);
  }

  /** Reading was switched off or the account changed: only what employees put into cases stays. */
  clear(): void {
    this.ctx.db.run("DELETE FROM mail_messages WHERE status != 'in-case'");
  }

  /** Open cases that follow a conversation: started from it, or with a draft Deskfolk placed in it. */
  casesFollowing(threadId: string): { id: string; clientId: string | null; title: string }[] {
    return this.ctx.db.all(
      `SELECT c.id, c.clientId, c.title FROM cases c
        WHERE c.status NOT IN ('completed','cancelled')
          AND (EXISTS (SELECT 1 FROM mail_messages m WHERE m.caseId = c.id AND m.threadId = ? AND m.account = ?)
            OR EXISTS (SELECT 1 FROM mailbox_drafts d WHERE d.caseId = c.id AND d.threadId = ? AND d.account = ?))
        ORDER BY c.updatedAt DESC`,
      [threadId, this.account(), threadId, this.account()],
    );
  }

  /** When the newest message of a conversation that the case already holds was received or sent. */
  lastRecordedAt(caseId: string, threadId: string): string | null {
    return (
      this.ctx.db.get<{ at: string | null }>("SELECT MAX(receivedAt) AS at FROM mail_messages WHERE caseId = ? AND threadId = ? AND account = ? AND status = 'in-case'", [caseId, threadId, this.account()])?.at ?? null
    );
  }

  /** Where a reply to this case belongs: the client's newest e-mail in it. */
  conversation(caseId: string): Conversation | null {
    const row = this.ctx.db.get<MailRow>("SELECT * FROM mail_messages WHERE caseId = ? AND account = ? AND direction = 'in' ORDER BY receivedAt DESC, rowid DESC LIMIT 1", [caseId, this.account()]);
    if (!row || baseSubject(row.subject ?? '') === '') return null;
    return { threadId: row.threadId, subject: row.subject ?? '', messageId: row.messageId, references: row.refs };
  }

  /** The conversation, when a reply with this subject would stay in it. */
  conversationFor(caseId: string, subject: string): Conversation | null {
    const conversation = this.conversation(caseId);
    return conversation?.messageId && sameSubject(conversation.subject, subject) ? conversation : null;
  }

  hasMail(caseMessageId: string): boolean {
    return this.ctx.db.get('SELECT 1 AS found FROM mail_messages WHERE caseMessageId = ?', [caseMessageId]) !== undefined;
  }

  mailsOf(caseId: string): CaseMail[] {
    return this.ctx.db
      .all<MailRow>("SELECT * FROM mail_messages WHERE caseId = ? AND caseMessageId IS NOT NULL ORDER BY receivedAt, rowid", [caseId])
      .map((row) => ({
        caseMessageId: row.caseMessageId as string,
        receivedAt: row.receivedAt,
        truncated: row.truncated === 1,
        quotedLeftOut: row.quotedLeftOut === 1,
        attachments: parseJson<string[]>(row.attachments, []),
        messageId: row.messageId,
      }));
  }
}

export function toInboxMail(row: MailRow): InboxMail {
  return {
    id: row.id,
    senderName: row.senderName,
    senderEmail: row.senderEmail ?? '',
    receivedAt: row.receivedAt,
    body: row.body ?? '',
    truncated: row.truncated === 1,
    quotedLeftOut: row.quotedLeftOut === 1,
    attachments: parseJson<string[]>(row.attachments, []),
    messageId: row.messageId,
  };
}
