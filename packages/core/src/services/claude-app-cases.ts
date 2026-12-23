import { MAX_MESSAGE } from '../contracts/api.ts';
import type { CaseSummary, Client } from '../contracts/domain.ts';
import { senderOf, splitHeaders } from '../domain/message-headers.ts';
import type { CaseClients, Sender } from './case-clients.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import type { OfficeContext } from './context.ts';
import type { Conversations, Writer } from './conversations.ts';
import type { DraftService } from './drafts.ts';
import type { FactStore } from './facts.ts';
import type { IntakeService } from './intake.ts';
import type { RunQueue } from './runs.ts';
import type { WorkflowService } from './workflows.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  caseClients: CaseClients;
  conversations: Conversations;
  intake: IntakeService;
  workflows: WorkflowService;
  facts: FactStore;
  drafts: DraftService;
  runs: RunQueue;
}

export interface PassedOn {
  message: string;
  /** What Claude was told, or read in the message. The message itself counts before it. */
  sender: Sender;
  /** The employee said that the message belongs to this case. */
  caseId: string | null;
  /** The employee said that the message is about something new. */
  isNew: boolean;
}

export type Received =
  | { outcome: 'opened' | 'added' | 'already-here'; caseId: string }
  | { outcome: 'who'; similar: string[] }
  | { outcome: 'which-case'; client: string; cases: CaseSummary[] }
  | { outcome: 'refused'; problem: string };

/** Who wrote a message, and how sure that is. */
interface ChatWriter extends Writer {
  /** Found by an address in the message's own From line, not by a name or by what Claude was told. */
  byAddress: boolean;
  similar: Client[];
}

const MAX_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
const MAX_FACTS_SHOWN = 5;

/**
 * Cases that begin in the Claude app. People paste a client's message there out
 * of habit, and would otherwise get an answer whose prices, stock and dates
 * nobody checked.
 *
 * Claude only passes the message on. Who it is from is matched exactly, here,
 * and a match by name alone waits for the employee's yes. No client is ever
 * added, no message is taken twice, and a message joins an open case only when
 * the employee has said so.
 */
export class ClaudeAppCases {
  private taken: number[] = [];

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  receive(passed: PassedOn): Received {
    const text = passed.message.replace(/\r\n/g, '\n').trim();
    if (!text) return refused('The message is empty.');
    if (text.length > MAX_MESSAGE) return refused('The message is too long. Ask the person to paste it into Deskfolk themselves.');
    const allowed = this.ctx.policy.decide('open-case-from-claude-app', { actor: 'assistant' });
    if (allowed.effect !== 'allow') return refused(allowed.reason);

    const writer = this.writerOf(text, passed.sender);
    const here = this.s.conversations.waitingWith(text, writer);
    if (here) {
      // It arrived by e-mail and waited for the employee's decision. Passing it on is that decision.
      this.s.workflows.answerReply(here, 'prepare');
      return { outcome: 'already-here', caseId: here };
    }

    const open = this.s.conversations.with(writer);
    const chosen = open.find((entry) => entry.id === passed.caseId);
    if (!chosen && !passed.isNew) {
      if (open.length > 0) return { outcome: 'which-case', client: writer.client?.name ?? writer.company ?? writer.email ?? '', cases: open };
      const candidates = this.mayContinue(writer);
      if (candidates) return { outcome: 'who', similar: candidates };
      if (passed.caseId) return refused('That is not an open case with the client who wrote this message. Call add_client_message again without "case_id".');
    }
    if (this.tooMany()) return refused(`More than ${MAX_PER_HOUR} messages were added in the last hour. Stop here, and ask the person to look at Deskfolk.`);
    return chosen ? { outcome: 'added', caseId: this.add(chosen.id, text, writer) } : { outcome: 'opened', caseId: this.open(text, writer) };
  }

  private open(text: string, { client, company, name, email, byAddress }: ChatWriter): string {
    const { id } = this.s.intake.startUnread(text, { clientId: client?.id ?? null, company: client?.name ?? company, name, email });
    this.s.cases.patchContext(id, { statedCompany: company, clientByName: client !== null && !byAddress });
    this.mark(id, this.s.cases.latestInbound(id)?.id);
    return id;
  }

  private add(caseId: string, text: string, { name, email }: ChatWriter): string {
    this.mark(caseId, this.s.workflows.recordClientReply(caseId, text, { name, email }).id);
    return caseId;
  }

  /**
   * "From: Mira Demo <mira@lisi.example>" in the message is better evidence than
   * a name. What Claude was told counts only where the message says nothing, or
   * where it answers the question whether this is a client with a similar name.
   */
  private writerOf(text: string, told: Sender): ChatWriter {
    const { headers } = splitHeaders(text);
    const from = senderOf(headers.from);
    const email = from.email ?? /^[^\s<>@]+@[^\s<>@]+$/.exec(told.email ?? '')?.[0] ?? null;
    const known = this.s.clients.identify({ email: from.email }).client;
    const inMessage = this.s.clients.identify({ company: headers.company });
    const inChat = this.s.clients.identify({ email: from.email ? null : email, company: told.company });
    const fromChat = !headers.company || inMessage.similar.some(({ id }) => id === inChat.client?.id);
    return {
      company: headers.company || told.company,
      name: from.name ?? told.name,
      email,
      client: known ?? inMessage.client ?? (fromChat ? inChat.client : null),
      byAddress: known !== null,
      similar: headers.company ? inMessage.similar : inChat.similar,
    };
  }

  /**
   * Whether it has to be asked who wrote this, because the message may belong to
   * a conversation that is still open: the similar clients to ask about, or none
   * when nothing at all is known. In any other case Deskfolk asks later.
   */
  private mayContinue({ client, email, company, similar }: ChatWriter): string[] | null {
    if (client) return null;
    if (!email && !company) return this.s.conversations.open().length > 0 ? [] : null;
    const names = similar.filter(({ id }) => this.s.conversations.open(id).length > 0).map(({ name }) => name);
    return names.length > 0 ? names : null;
  }

  /** A chat that runs out of control must not fill the office with cases. */
  private tooMany(): boolean {
    const now = Date.now();
    this.taken = this.taken.filter((at) => now - at < HOUR_MS);
    if (this.taken.length >= MAX_PER_HOUR) return true;
    this.taken.push(now);
    return false;
  }

  /** The employee sees which text did not come from their mailbox or their own hands. */
  private mark(caseId: string, messageId: string | undefined): void {
    if (!messageId) return;
    this.s.cases.patchContext(caseId, { viaClaudeApp: [...(this.s.cases.context(caseId).viaClaudeApp ?? []), messageId] });
    this.ctx.log({ caseId, actor: 'employee', kind: 'message.passed-on', summary: this.ctx.tr('You gave this message to your Claude app, which passed it on') });
    this.ctx.emit('cases', 'activity');
  }

  /** What became of a case, for Claude to tell the employee. */
  report(caseId: string): string {
    const lines = [this.stateOf(this.s.cases.get(caseId))];
    const who = this.s.caseClients.question(caseId);
    if (who?.guess) lines.push(`Deskfolk knows only by name that this is ${JSON.stringify(who.guess.name)}. The person confirms it in the case, with one click.`);
    else if (who) lines.push('Deskfolk does not know this client yet. The case asks the person who it is.');
    lines.push('Tell the person this in their language, in one or two sentences. Do not write the reply here: only the one in Deskfolk is checked, and the person approves and sends it there themselves.');
    return lines.join('\n');
  }

  private stateOf({ id, title, status, nextAction }: CaseSummary): string {
    const named = `the case ${JSON.stringify(title)}`;
    const [run] = this.s.runs.list({ caseId: id, limit: 1 });
    if (run?.status === 'failed') return `Deskfolk could not continue with ${named}: ${run.error ?? 'unknown reason'} The person can try again there.`;
    if (run && this.s.runs.isHeld(run)) return `Deskfolk has saved the message in ${named}, but this assistant is paused. The person can switch it on again in Deskfolk > Assistants, and then ask you again.`;
    if (run?.status === 'queued' || run?.status === 'running') return `Deskfolk is still collecting the facts for ${named}. Call get_work in a moment.`;
    if (this.s.workflows.unread(id).length > 0) return `The client has written again in ${named}. The person reads that in Deskfolk first.`;
    const conflicts = this.s.facts.openConflicts(id);
    if (conflicts.length > 0) return `No reply can be written yet in ${named}: the person's files disagree about ${conflicts.map((conflict) => conflict.label).join(', ')}. The person chooses the right value in Deskfolk and then asks you again. Do not choose for them.`;
    if (status === 'waiting_for_information') return `Something is missing before the reply can be written in ${named}. ${nextAction}.`;
    if (status === 'awaiting_review') return [`The reply is ready to check in Deskfolk, in ${named}.`, ...this.toCheck(id)].join('\n');
    if (status === 'approved_for_copy') return `The person has already approved the reply in ${named}. They send it themselves.`;
    return `Nothing waits for you in ${named}.`;
  }

  /** What the reply could not say, or says without evidence. */
  private toCheck(caseId: string): string[] {
    const marked = this.s.drafts.current(caseId)?.warnings.filter((warning) => warning.severity === 'block').length ?? 0;
    const missing = this.s.facts.list(caseId).filter((fact) => fact.status === 'missing').slice(0, MAX_FACTS_SHOWN);
    return [
      ...(marked > 0 ? [`${marked} point(s) in it are marked, for the person to look up before approving.`] : []),
      ...(missing.length > 0 ? ["Not found in the person's files, so the reply does not state it:", ...missing.map((fact) => `- ${fact.label}: ${fact.detail ?? fact.display}`)] : []),
    ];
  }
}

function refused(problem: string): Received {
  return { outcome: 'refused', problem };
}
