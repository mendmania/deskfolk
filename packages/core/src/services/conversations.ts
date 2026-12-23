import { isReplyWorkflow, type CaseSummary, type Client } from '../contracts/domain.ts';
import { senderOf, splitHeaders } from '../domain/message-headers.ts';
import type { CaseClients, Sender } from './case-clients.ts';
import type { CaseService } from './cases.ts';
import type { OfficeContext } from './context.ts';

/** Who wrote a message, as far as that is known. */
export interface Writer extends Sender {
  client: Client | null;
}

/** Shorter texts ("Thank you!") say nothing about whether two messages are the same one. */
const SAME_TEXT_LENGTH = 20;

/**
 * Where a client's message may belong: the case in which it already waits, or
 * an open conversation with the same person. These are candidates. Whether a
 * message continues a conversation, only the employee knows.
 */
export class Conversations {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: { cases: CaseService; caseClients: CaseClients },
  ) {}

  /** The case in which this very message already waits for an answer. A client may well write the same words again after one. */
  waitingWith(text: string, { client, email }: Writer): string | null {
    const words = wordsOf(text);
    const unanswered = this.ctx.db.all<{ caseId: string; clientId: string | null; body: string; senderEmail: string | null }>(
      `SELECT m.caseId, c.clientId, m.body, m.senderEmail FROM messages m JOIN cases c ON c.id = m.caseId
        WHERE m.direction = 'inbound' AND c.status NOT IN ('completed','cancelled')
          AND NOT EXISTS (SELECT 1 FROM messages o WHERE o.caseId = m.caseId AND o.direction = 'outbound' AND (o.at > m.at OR (o.at = m.at AND o.rowid > m.rowid)))
        ORDER BY m.at DESC, m.rowid DESC LIMIT 300`,
    );
    const match = unanswered.find((message) => {
      if (wordsOf(message.body) !== words) return false;
      if (client && message.clientId) return client.id === message.clientId;
      const other = message.senderEmail ?? senderOf(splitHeaders(message.body).headers.from).email;
      return words.length >= SAME_TEXT_LENGTH && !(email && other && email.toLowerCase() !== other.toLowerCase());
    });
    return match?.caseId ?? null;
  }

  /** Open conversations with this client, or with somebody who is no client yet but has written before. */
  with({ client, email, company }: Writer): CaseSummary[] {
    if (client) return this.open(client.id);
    const same = (a: string | null, b: string | null) => a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
    return this.open().filter((entry) => {
      if (entry.clientId !== null) return false;
      const other = this.s.caseClients.sender(entry.id);
      return same(email, other.email) || same(company, other.company);
    });
  }

  /** Every open conversation, or those with one client. */
  open(clientId?: string): CaseSummary[] {
    return this.s.cases.list({ openOnly: true, limit: 500, ...(clientId ? { clientId } : {}) }).filter((entry) => isReplyWorkflow(entry.workflow));
  }
}

/** The words and numbers of a message, without its header lines. Quotes and spaces may change when a text is copied or passed on. */
function wordsOf(text: string): string {
  return (splitHeaders(text).body || text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
