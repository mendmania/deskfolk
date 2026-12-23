import type { DocumentCategory } from '../contracts/domain.ts';
import { SETUP_STEPS, type SetupState, type SetupStep, type SetupStepId } from '../contracts/setup.ts';
import { ROLE_TEMPLATES } from '../contracts/roles.ts';
import { employeeFirstName } from '../contracts/profile.ts';
import type { AgentRuntime } from '../runtime/types.ts';
import type { CaseService } from './cases.ts';
import type { ChatService } from './chats.ts';
import type { OfficeContext } from './context.ts';
import type { DocumentService } from './documents.ts';
import type { InboxService } from './inbox.ts';

interface Services {
  cases: CaseService;
  documents: DocumentService;
  inbox: InboxService;
  chats: ChatService;
}

const READY_FOR_MS = 60 * 60_000;
const NOT_READY_FOR_MS = 60_000;

/**
 * What a person still has to do before Deskfolk is useful to them.
 *
 * Every step is read from what is really there: a connection counts only when
 * it works, a list only when something can be looked up in it.
 */
export class SetupService {
  private ai: { runtime: AgentRuntime; ready: boolean; at: number } | null = null;

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  /** Keeps the outcome of a check made elsewhere, so the AI service is not asked again on every screen. */
  remember(runtime: AgentRuntime, ready: boolean): void {
    const changed = this.ai !== null && this.ai.ready !== ready;
    this.ai = { runtime, ready, at: Date.now() };
    // Storing a key happens outside the core, so this is where a new connection is first noticed.
    if (changed) this.ctx.emit('workspace');
  }

  async state(): Promise<SetupState> {
    const { skipped, hidden } = this.ctx.settings().setup;
    // Trying the made-up example is not a step towards one's own office.
    const example = this.s.cases.example();
    const clients = this.ctx.db.get<{ total: number; reachable: number }>(
      'SELECT COUNT(*) AS total, SUM(EXISTS (SELECT 1 FROM contacts WHERE clientId = clients.id AND email IS NOT NULL)) AS reachable FROM clients WHERE id IS NOT ?',
      [example?.clientId ?? null],
    );
    const lists = this.lists();
    const chats = this.s.chats.view();
    const states: Record<SetupStepId, SetupStep['state']> = {
      profile: employeeFirstName(this.ctx.profile()) ? 'done' : 'todo',
      ai: (await this.aiReady()) ? 'done' : 'todo',
      clients: (clients?.total ?? 0) > 0 ? 'done' : 'todo',
      data: lists.unclear > 0 ? 'problem' : lists.missing.length > 0 || lists.count === 0 ? 'todo' : 'done',
      gmail: this.google(this.ctx.settings().mailbox.readInbox, this.ctx.settings().mailbox.canRead, this.s.inbox.view().error),
      chat: this.google(this.ctx.settings().mailbox.readChat, this.ctx.settings().mailbox.canReadChat, chats.error),
      'first-reply': this.ctx.db.get("SELECT 1 FROM approvals WHERE status = 'approved' AND caseId IS NOT ? LIMIT 1", [example?.caseId ?? null]) ? 'done' : 'todo',
    };
    const chooseChats = states.chat === 'done' && chats.chosen.length === 0;
    if (chooseChats) states.chat = 'todo';
    const steps = SETUP_STEPS.map((id) => ({ id, state: states[id], skipped: states[id] !== 'done' && skipped.includes(id) }));
    const open = steps.filter((step) => step.state !== 'done' && !step.skipped);
    return {
      steps,
      next: open.find((step) => step.state !== 'waiting')?.id ?? null,
      left: open.length,
      hidden,
      clients: { total: clients?.total ?? 0, withEmail: clients?.reachable ?? 0 },
      lists,
      chosenChats: chats.chosen.length,
      chooseChats,
      example: example?.caseId ?? null,
    };
  }

  private async aiReady(): Promise<boolean> {
    const runtime = this.ctx.runtime();
    const known = this.ai;
    if (known?.runtime === runtime && Date.now() - known.at < (known.ready ? READY_FOR_MS : NOT_READY_FOR_MS)) return known.ready;
    const { ready } = await runtime.checkHealth();
    this.remember(runtime, ready);
    return ready;
  }

  /** Reading is a choice: a mailbox connected for drafts only is not reported as unfinished. */
  private google(wanted: boolean, allowed: boolean, error: string | null): SetupStep['state'] {
    const { clientId, account, provider } = this.ctx.settings().mailbox;
    if (!clientId.trim() && !account) return 'waiting';
    if (provider === 'none' || !account || !wanted) return 'todo';
    return allowed && !error ? 'done' : 'problem';
  }

  /** The lists this role works with, judged by what can really be looked up, not by what a file is called. */
  private lists(): SetupState['lists'] {
    const documents = this.s.documents.list().filter((document) => document.scope !== 'case');
    const usable = this.s.documents.librarySources();
    const has: Partial<Record<DocumentCategory, boolean>> = {
      'price-list': usable.some((source) => ['price-list', 'stock-list'].includes(source.category) && source.reading.fields['unit-price'].use !== null),
      'stock-list': usable.some((source) => ['price-list', 'stock-list'].includes(source.category) && source.reading.fields['available-units'].use !== null),
      'order-list': usable.some((source) => source.category === 'order-list' && source.reading.fields.status.use !== null),
    };
    const wanted = ROLE_TEMPLATES[this.ctx.profile().employee.role].knowledgeCategories;
    return {
      count: documents.length,
      missing: wanted.filter((category) => has[category] === false),
      unclear: documents.filter((document) => document.columnStatus === 'check').length,
    };
  }
}
