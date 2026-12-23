import type { CaptureGlance, Client, MessageStart } from '../contracts/domain.ts';
import { companyKey, samePerson } from '../domain/matching.ts';
import { senderOf, splitHeaders } from '../domain/message-headers.ts';
import { splitQuoted } from '../integrations/mail-message.ts';
import type { CaseClients } from './case-clients.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { RuleError, type OfficeContext } from './context.ts';
import type { Conversations, Writer } from './conversations.ts';
import type { IntakeService } from './intake.ts';
import { firstName } from './recipient.ts';
import type { WorkflowService } from './workflows.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  caseClients: CaseClients;
  conversations: Conversations;
  intake: IntakeService;
  workflows: WorkflowService;
}

export interface ReplyRequest {
  text: string;
  /** Missing: the employee has not seen whom Deskfolk recognised. Null: they will say it later. */
  clientId?: string | null;
  /** The open case it belongs to, once the employee has said so. */
  caseId?: string;
  /** The employee said that it is about something new. */
  isNew?: boolean;
  /** The employee said that a client wrote this. */
  asMessage?: boolean;
}

const SIGNATURE_LINES = 8;
const ADDRESS = /[^\s<>()"',;:|]+@[^\s<>()"',;:|]+\.[\p{L}]{2,}/gu;

/**
 * One click from a client's message to a case.
 *
 * The case opens at once, unread, and shows its own progress, so nobody waits
 * for an AI in front of a form. Deskfolk stops only for what it cannot know:
 * whether the message continues an open case, and what to do with a text that
 * no client wrote.
 */
export class PastedMessages {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  /** What can be said while the text is still in the box: on this computer, and without an AI. */
  glance(text: string): CaptureGlance {
    const other = this.s.intake.notAMessage(text);
    return other ? { kind: other.kind, client: null } : { kind: 'message', client: this.recognise(text) };
  }

  /** The employee wants an answer to this message. */
  reply(request: ReplyRequest): MessageStart {
    const text = request.text.replace(/\r\n/g, '\n').trim();
    const isMessage = request.asMessage || request.isNew || request.caseId !== undefined;
    const other = isMessage ? null : this.s.intake.notAMessage(text);
    if (other) return { outcome: 'ask', analysis: other };

    const { headers } = splitHeaders(text);
    const from = senderOf(headers.from);
    const found = request.clientId === undefined ? this.recognise(text) : null;
    const clientId = request.clientId ?? found?.id ?? null;
    const writer: Writer = { client: clientId ? this.s.clients.get(clientId) : null, company: headers.company || null, ...from };

    const here = this.s.conversations.waitingWith(text, writer);
    if (here) {
      // It may have arrived by e-mail and wait for a decision. Asking for an answer is that decision.
      this.s.workflows.answerReply(here, 'prepare');
      return { outcome: 'already-here', summary: this.s.cases.get(here) };
    }

    const open = this.s.conversations.with(writer);
    const chosen = open.find(({ id }) => id === request.caseId);
    if (request.caseId !== undefined && !chosen) throw new RuleError('This case can no longer take the message. Choose again.');
    if (!chosen && !request.isNew && open.length > 0) {
      return { outcome: 'which-case', client: writer.client?.name ?? writer.company ?? writer.email ?? '', cases: open };
    }

    // The employee chose this client, so its next message is recognised without asking.
    if (request.clientId) this.s.caseClients.keepAddress(request.clientId, writer);
    if (chosen) {
      this.s.workflows.recordClientReply(chosen.id, text, from);
      return { outcome: 'added', summary: this.s.cases.get(chosen.id) };
    }
    const { id } = this.s.intake.startUnread(text, { clientId, company: writer.client?.name ?? writer.company, ...from });
    if (found && !(from.email && found.matchedBy === 'email')) this.s.cases.patchContext(id, { clientByName: true });
    return { outcome: 'opened', summary: this.s.cases.get(id) };
  }

  /**
   * Who wrote a message, as far as the text says: in its first lines, or where
   * people sign. Only whole names count, and two candidates are none. It is a
   * suggestion the employee sees before anything starts.
   */
  private recognise(text: string): CaptureGlance['client'] {
    const { headers, body } = splitHeaders(text);
    const from = senderOf(headers.from);
    const stated = this.s.clients.identify({ email: from.email, company: headers.company });
    if (stated.client) return suggestion(stated.client, stated.matchedBy ?? 'company-name');
    // It says who wrote it, and that is nobody known here.
    if (from.email || headers.company) return null;

    const signed = signatureOf(body);
    const addresses = signed.flatMap((line) => line.match(ADDRESS) ?? []);
    const byAddress = only(addresses.map((email) => this.s.clients.identify({ email }).client));
    if (byAddress) return suggestion(byAddress, 'email');

    const names = [...(from.name ? [from.name] : []), ...signed.flatMap((line) => line.split(/\s*[|,;/\u2022\u00B7]\s*|\s+[-\u2013\u2014]\s+/))].filter(Boolean);
    const companies = this.s.clients.list().filter((client) => names.some((name) => companyKey(name) === companyKey(client.name)));
    const people = [...companies, this.s.clients.withContactNamed(names)].filter((client) => client !== null);
    const byName = people.length > 0 ? only(people) : this.expected(names);
    return byName && suggestion(byName, 'company-name');
  }

  /** "Thanks, Mira" says enough while a conversation with exactly one Mira is open. */
  private expected(names: string[]): Client | null {
    const clientIds = new Set(this.s.conversations.open().flatMap(({ clientId }) => clientId ?? []));
    const writes = (id: string) => this.s.clients.contacts(id).some((contact) => names.some((name) => samePerson(name, firstName(contact.name) ?? '')));
    return only([...clientIds].filter(writes).map((id) => this.s.clients.get(id)));
  }
}

function suggestion(client: Client, matchedBy: 'email' | 'company-name'): NonNullable<CaptureGlance['client']> {
  return { id: client.id, name: client.name, matchedBy };
}

/** The one client in a list, or none when there are several. */
function only(found: (Client | null)[]): Client | null {
  const clients = found.filter((client) => client !== null);
  return new Set(clients.map(({ id }) => id)).size === 1 ? (clients[0] ?? null) : null;
}

/** The last lines of what was just written. The first line greets the employee, and older messages below are left out. */
function signatureOf(body: string): string[] {
  const lines = splitQuoted(body).text.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(1).slice(-SIGNATURE_LINES);
}
