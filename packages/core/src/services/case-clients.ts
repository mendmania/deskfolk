import { isReplyWorkflow, type ClientQuestion } from '../contracts/domain.ts';
import { senderOf, splitHeaders } from '../domain/message-headers.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { RuleError, type OfficeContext } from './context.ts';
import type { MemoryService } from './memory.ts';
import { renamedFor } from './work-kind.ts';
import type { WorkflowService } from './workflows.ts';

export interface Sender {
  company: string | null;
  name: string | null;
  email: string | null;
}

interface Services {
  cases: CaseService;
  clients: ClientService;
  memory: MemoryService;
  workflows: WorkflowService;
}

/**
 * Whom a case is for, when nobody at this desk has said so: the first message
 * matched no client, or a chat in the Claude app gave only a name. Deskfolk
 * suggests; only the employee decides.
 */
export class CaseClients {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  /** Who wrote the first message, as far as it says. What stands in the message itself counts before what an AI read in it. */
  sender(caseId: string): Sender {
    const { understanding, statedCompany } = this.s.cases.context(caseId);
    const first = this.s.cases.messages(caseId).find((message) => message.direction === 'inbound');
    const { headers } = splitHeaders(first?.body ?? '');
    const from = senderOf(headers.from);
    return {
      company: headers.company || statedCompany || understanding?.company || null,
      name: first?.senderName ?? from.name ?? understanding?.senderName ?? null,
      email: first?.senderEmail ?? from.email ?? understanding?.senderEmail ?? null,
    };
  }

  /** The open question "Who is this message from?", or null when there is none. */
  question(caseId: string): ClientQuestion | null {
    const { clientId, workflow, status } = this.s.cases.get(caseId);
    const guess = clientId && this.s.cases.context(caseId).clientByName ? this.s.clients.get(clientId) : null;
    if ((clientId && !guess) || !isReplyWorkflow(workflow) || status === 'completed' || status === 'cancelled') return null;
    const sender = this.sender(caseId);
    const { client, similar } = this.s.clients.identify(sender);
    const others = [...(client ? [client] : []), ...similar].filter(({ id }) => id !== guess?.id);
    return { ...sender, guess: guess && { id: guess.id, name: guess.name }, similar: others.map(({ id, name }) => ({ id, name })) };
  }

  /** The employee says who it is: one of their clients, or a new one with this name. */
  choose(caseId: string, choice: { clientId?: string | null; newClientName?: string | null }): void {
    const question = this.question(caseId);
    if (!question) throw new RuleError('This case already has a client.');
    const { guess, company } = question;
    const client = this.ctx.db.tx(() => {
      const chosen = choice.clientId ? this.s.clients.get(choice.clientId) : this.s.clients.create({ name: choice.newClientName ?? '', contact: this.newContact(question) });
      if (choice.clientId) this.keepAddress(choice.clientId, question);
      const before = this.s.cases.get(caseId).title;
      const title = renamedFor(before, guess?.name ?? company, chosen.name);
      const { undecided } = this.s.cases.context(caseId);
      this.s.cases.update(caseId, { clientId: chosen.id, title });
      this.s.cases.patchContext(caseId, { clientByName: false, ...(undecided?.title === before ? { undecided: { title } } : {}) });
      this.ctx.log({ caseId, clientId: chosen.id, actor: 'employee', kind: 'client.chosen', summary: this.ctx.tr('You said that this message is from {client}', { client: chosen.name }) });
      return chosen;
    });
    const reason = this.ctx.tr('The client of this case was changed.');
    if (guess && guess.id !== client.id) {
      this.forgetProposals(caseId, guess.id);
      this.s.workflows.startAgain(caseId, reason);
    } else {
      this.s.workflows.refresh(caseId, reason);
    }
    this.ctx.emit('cases', 'activity');
  }

  /** An address that is new here is kept with the client the employee named, so the next message from it is recognised without asking. */
  keepAddress(clientId: string, sender: Omit<Sender, 'company'>): void {
    const contact = this.newContact(sender);
    if (contact.email) this.s.clients.addContact(clientId, { ...contact, isPrimary: this.s.clients.contacts(clientId).length === 0 });
  }

  private newContact({ name, email }: Omit<Sender, 'company'>): { name: string; email: string | null } {
    const address = email && !this.s.clients.identify({ email }).client ? email : null;
    return { name: name ?? address?.split('@')[0] ?? '', email: address };
  }

  /** What this case suggested to remember about the wrong client was never about them. */
  private forgetProposals(caseId: string, clientId: string): void {
    for (const proposal of this.s.memory.list({ state: ['proposed'], clientId })) {
      if (proposal.sourceCaseId === caseId) this.s.memory.dismiss(proposal.id);
    }
  }
}
