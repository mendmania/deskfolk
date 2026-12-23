import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import {
  API,
  type ApiName,
  type ApiOutput,
  type AppState,
  type ClientDetail,
  type ClientListItem,
  type CommandResult,
} from '../contracts/api.ts';
import { MAX_CLIENT_ROWS, type ClientListFile } from '../contracts/client-list.ts';
import type { CaseDetail, CaseSummary, DocumentCategory } from '../contracts/domain.ts';
import { guessClientColumns } from '../domain/client-list.ts';
import { DEFAULT_PROFILE, employeeProfileSchema, parseProfileJson, type EmployeeProfile } from '../contracts/profile.ts';
import { ROLE_TEMPLATES } from '../contracts/roles.ts';
import { DEFAULT_SETTINGS, appSettingsSchema, type AppSettings } from '../contracts/settings.ts';
import type { Topic } from '../contracts/topics.ts';
import { PolicyDeniedError, PolicyEngine } from '../domain/policy.ts';
import { DEFAULT_CALENDAR, fromLocal, parseLocalString, type WorkCalendar } from '../domain/time.ts';
import { extractDocument, type PdfExtractor } from '../documents/extract.ts';
import { extractPdf } from '../documents/pdf.ts';
import { DEMO_CLOCK_START, ManualClock, systemClock, type Clock } from '../infra/clock.ts';
import { Db, parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import { currentSchemaVersion, migrate } from '../infra/migrations.ts';
import { DemoRuntime } from '../runtime/demo.ts';
import { MODEL_LEVELS } from '../contracts/models.ts';
import { CLAUDE_API_URL, ClaudeRuntime } from '../runtime/claude.ts';
import { ClaudeAppRuntime } from '../runtime/claude-app.ts';
import { OPENCLAW_TESTED_VERSION, OpenClawRuntime, type FetchLike } from '../runtime/openclaw.ts';
import type { AgentRuntime } from '../runtime/types.ts';
import { LocalizedError, translator, type Tr, type Vars } from '../i18n/index.ts';
import { ApiSourceService } from './api-sources.ts';
import { ApprovalService } from './approvals.ts';
import { AssistantService } from './assistants.ts';
import { ClaudeAppDesk } from './claude-app.ts';
import { ClaudeAppCases } from './claude-app-cases.ts';
import { CaseClients } from './case-clients.ts';
import { AutomationService } from './automations.ts';
import { BackupService } from './backup.ts';
import { BriefingService } from './briefing.ts';
import { CaseService } from './cases.ts';
import { ClientService } from './clients.ts';
import { Conversations } from './conversations.ts';
import { NotFoundError, RuleError, type LogEntry, type NotificationRequest, type OfficeContext } from './context.ts';
import { DocumentService, missingLists, type ImportOutcome, type ImportRequest } from './documents.ts';
import { DraftService } from './drafts.ts';
import { FactStore } from './facts.ts';
import { ChatService } from './chats.ts';
import { ColleagueNotes } from './colleague-notes.ts';
import { InboxService } from './inbox.ts';
import { IntakeService, NEEDED_SOURCES } from './intake.ts';
import { MailStore } from './mail-store.ts';
import { MailboxService } from './mailbox.ts';
import { MemoryService } from './memory.ts';
import { PastedMessages } from './pasted-messages.ts';
import { GmailMailbox } from '../integrations/gmail.ts';
import { GoogleChat } from '../integrations/google-chat.ts';
import { replyContact } from './recipient.ts';
import { ReminderService } from './reminders.ts';
import { ResearchService } from './research.ts';
import { RunQueue } from './runs.ts';
import { ExampleService } from './example.ts';
import { SearchService } from './search.ts';
import { SetupService } from './setup.ts';
import { TaskService } from './tasks.ts';
import { WorkflowService } from './workflows.ts';

export interface OfficeOptions {
  dbPath: string;
  /** Folder for managed document snapshots. Null keeps extracted content in the database only. */
  documentsDir: string | null;
  mode: 'demo' | 'live';
  clock?: Clock;
  /** Folder holding the bundled fictional sample files. */
  fixturesDir?: string | null;
  /** Reads the gateway token from OS-protected storage. */
  getGatewayToken?: () => Promise<string | null>;
  /** Reads the Claude API key from OS-protected storage. */
  getClaudeKey?: () => Promise<string | null>;
  /** Another address for the Claude API. For tests against a local fake. */
  claudeBaseUrl?: string;
  /** Reads the key of one data connection from OS-protected storage. */
  getSourceKey?: (id: string) => Promise<string | null>;
  /** Replaces the runtime entirely. For tests. */
  runtimeOverride?: AgentRuntime;
  fetch?: FetchLike;
  pdf?: PdfExtractor;
  /** Access to the employee's Gmail and Google Chat. Provided by the host, which holds the Google sign-in. */
  mailbox?: { getAccessToken: () => Promise<string>; fetch?: FetchLike; baseUrl?: string; chatBaseUrl?: string };
  initialProfile?: EmployeeProfile;
  onChange?: (topics: Topic[]) => void;
  onNotify?: (request: NotificationRequest) => void;
}

type Handlers = { [K in ApiName]: (input: z.output<(typeof API)[K]>) => ApiOutput<K> | Promise<ApiOutput<K>> };

const SAMPLE_FILES: Record<string, string> = {
  'prices.csv': 'sales/prices.csv',
  'stock.csv': 'sales/stock.csv',
  'prices-conflict.csv': 'sales/prices-conflict.csv',
  'orders.csv': 'operations/orders.csv',
};
const SAMPLE_TEXTS: { name: string; kind: 'message' | 'reply' | 'notes'; path: string }[] = [
  { name: 'Sales inquiry (Lisi Studio)', kind: 'message', path: 'sales/inquiry.txt' },
  { name: 'Client reply (Lisi Studio)', kind: 'reply', path: 'sales/reply.txt' },
  { name: 'Order question (Drini Office)', kind: 'message', path: 'operations/request.txt' },
  { name: 'Supplier meeting notes', kind: 'notes', path: 'general/meeting-notes.txt' },
];

/**
 * The composition root: one employee's office.
 *
 * Hosts (the desktop app today, a private server later) create an Office and
 * talk to it only through `execute`. Nothing in here knows about Electron.
 */
export class Office {
  readonly db: Db;
  readonly clock: Clock;
  readonly policy = new PolicyEngine();
  readonly mode: 'demo' | 'live';

  readonly search: SearchService;
  readonly clients: ClientService;
  readonly cases: CaseService;
  readonly documents: DocumentService;
  readonly facts: FactStore;
  readonly research: ResearchService;
  readonly drafts: DraftService;
  readonly approvals: ApprovalService;
  readonly reminders: ReminderService;
  readonly memory: MemoryService;
  readonly tasks: TaskService;
  readonly runs: RunQueue;
  readonly workflows: WorkflowService;
  readonly briefing: BriefingService;
  readonly automations: AutomationService;
  readonly assistants: AssistantService;
  readonly intake: IntakeService;
  readonly caseClients: CaseClients;
  readonly pasted: PastedMessages;
  readonly backup: BackupService;
  readonly mail: MailStore;
  readonly mailbox: MailboxService;
  readonly inbox: InboxService;
  readonly notes: ColleagueNotes;
  readonly chats: ChatService;
  readonly apiSources: ApiSourceService;
  readonly setup: SetupService;
  readonly example: ExampleService;
  /** What the add-on in the employee's Claude app talks to. */
  readonly claudeApp: ClaudeAppDesk;

  private profileCache!: EmployeeProfile;
  private settingsCache!: AppSettings;
  private runtimeCache: AgentRuntime | null = null;
  /** One for the whole session: work that waits in it must survive a change of settings. */
  private readonly claudeAppRuntime = new ClaudeAppRuntime({ tr: (phrase, vars) => this.tr(phrase, vars), lastSeen: () => this.claudeApp.lastSeen(), outdated: () => this.claudeApp.isOutdated() });
  private pendingTopics = new Set<Topic>();
  private flushScheduled = false;
  private readonly handlers: Handlers;
  private readonly ctx: OfficeContext;

  constructor(private readonly options: OfficeOptions) {
    this.mode = options.mode;
    this.db = Db.open(options.dbPath);
    const bootTime = (options.clock ?? systemClock).now().toISOString();
    migrate(this.db, bootTime);
    this.clock = options.clock ?? (options.mode === 'demo' ? this.restoreDemoClock() : systemClock);
    this.initialiseWorkspace(options.initialProfile);

    const ctx: OfficeContext = {
      db: this.db,
      clock: this.clock,
      policy: this.policy,
      documentsDir: options.documentsDir,
      runtime: () => this.runtime(),
      profile: () => this.profileCache,
      settings: () => this.settingsCache,
      calendar: () => this.calendar(),
      now: () => this.clock.now().toISOString(),
      tr: (phrase, vars) => this.tr(phrase, vars),
      emit: (...topics) => this.emit(topics),
      log: (entry) => this.log(entry),
      notify: (request) => options.onNotify?.(request),
    };
    this.ctx = ctx;

    this.search = new SearchService(ctx);
    this.clients = new ClientService(ctx, this.search);
    this.cases = new CaseService(ctx, this.search);
    this.documents = new DocumentService(ctx, this.search, options.pdf ?? extractPdf);
    this.facts = new FactStore(ctx);
    this.notes = new ColleagueNotes(ctx, this.facts);
    this.research = new ResearchService(ctx, this.cases, this.documents, this.facts, this.notes);
    this.mail = new MailStore(ctx);
    this.drafts = new DraftService(ctx, this.cases, this.clients, this.facts, this.mail);
    this.approvals = new ApprovalService(ctx, this.cases, this.clients, this.drafts, this.facts);
    this.reminders = new ReminderService(ctx);
    this.memory = new MemoryService(ctx, this.search);
    this.tasks = new TaskService(ctx, this.search);
    this.runs = new RunQueue(ctx, 2, (id) => this.assistants.isPaused(id));
    this.assistants = new AssistantService(ctx, this.runs);
    this.apiSources = new ApiSourceService(ctx, {
      documents: this.documents,
      getKey: options.getSourceKey ?? (async () => null),
      fetch: options.fetch,
      changed: (reason, exceptCaseId) => this.workflows.sourcesChanged(reason, { exceptCaseId }),
    });
    this.workflows = new WorkflowService(ctx, {
      cases: this.cases,
      clients: this.clients,
      documents: this.documents,
      facts: this.facts,
      research: this.research,
      drafts: this.drafts,
      approvals: this.approvals,
      reminders: this.reminders,
      memory: this.memory,
      tasks: this.tasks,
      runs: this.runs,
      mail: this.mail,
      notes: this.notes,
      hasLiveSources: () => this.apiSources.list().some((source) => source.everyMinutes > 0),
      refreshLiveSources: (caseId) => this.apiSources.refreshBeforeReply(caseId),
    });
    this.mailbox = new MailboxService(ctx, { cases: this.cases, clients: this.clients, drafts: this.drafts, approvals: this.approvals, mail: this.mail }, () => this.gmail());
    this.inbox = new InboxService(
      ctx,
      {
        clients: this.clients,
        cases: this.cases,
        drafts: this.drafts,
        workflows: this.workflows,
        mailbox: this.mailbox,
        store: this.mail,
        readMail: (text, clientName) => this.intake.readMail(text, clientName),
        startCase: (request, mail) => this.intake.start(request, mail),
      },
      () => (this.settingsCache.mailbox.readInbox && this.settingsCache.mailbox.canRead ? this.gmail() : null),
    );
    this.chats = new ChatService(
      ctx,
      {
        clients: this.clients,
        cases: this.cases,
        workflows: this.workflows,
        notes: this.notes,
        readMessage: (text, clientName) => this.intake.readMail(text, clientName),
        startCase: (request, message) => this.intake.start(request, message),
      },
      () => (this.settingsCache.mailbox.readChat && this.settingsCache.mailbox.canReadChat && this.settingsCache.mailbox.userId ? this.googleChat() : null),
    );
    this.briefing = new BriefingService(ctx, {
      cases: this.cases,
      clients: this.clients,
      approvals: this.approvals,
      reminders: this.reminders,
      tasks: this.tasks,
      facts: this.facts,
      memory: this.memory,
      inbox: this.inbox,
      chats: this.chats,
      documents: this.documents,
    });
    this.setup = new SetupService(ctx, { cases: this.cases, documents: this.documents, inbox: this.inbox, chats: this.chats });
    this.example = new ExampleService(
      ctx,
      { cases: this.cases, clients: this.clients, documents: this.documents, memory: this.memory, runs: this.runs, workflows: this.workflows },
      options.fixturesDir ?? null,
    );
    this.automations = new AutomationService(ctx, {
      briefing: this.briefing,
      cases: this.cases,
      drafts: this.drafts,
      documents: this.documents,
      workflows: this.workflows,
    });
    this.intake = new IntakeService(ctx, {
      cases: this.cases,
      clients: this.clients,
      documents: this.documents,
      research: this.research,
      reminders: this.reminders,
      briefing: this.briefing,
      runs: this.runs,
      workflows: this.workflows,
    });
    this.caseClients = new CaseClients(ctx, { cases: this.cases, clients: this.clients, memory: this.memory, workflows: this.workflows });
    const conversations = new Conversations(ctx, { cases: this.cases, caseClients: this.caseClients });
    this.pasted = new PastedMessages(ctx, {
      cases: this.cases,
      clients: this.clients,
      caseClients: this.caseClients,
      conversations,
      intake: this.intake,
      workflows: this.workflows,
    });
    const claudeAppCases = new ClaudeAppCases(ctx, {
      cases: this.cases,
      clients: this.clients,
      caseClients: this.caseClients,
      conversations,
      intake: this.intake,
      workflows: this.workflows,
      facts: this.facts,
      drafts: this.drafts,
      runs: this.runs,
    });
    this.claudeApp = new ClaudeAppDesk(ctx, { runs: this.runs, runtime: this.claudeAppRuntime, cases: claudeAppCases }, () => {
      this.setup.remember(this.claudeAppRuntime, true);
      this.emit(['workspace']);
    });
    this.backup = new BackupService(ctx);
    this.automations.seed();
    this.handlers = this.buildHandlers();
  }

  /** Recovers interrupted work and anything that became due while the app was closed. */
  start(): void {
    if (this.approvals.invalidateOtherPolicyVersions() > 0) this.emit(['approvals']);
    this.runs.recover();
    this.tick();
    this.runs.pump();
  }

  /**
   * One scheduler pass. Idempotent, so the host may call it on a timer, on
   * launch and on wake from sleep without risking duplicate reminders.
   */
  tick(): void {
    const behind = this.inbox.isBehind();
    const checked = this.inbox.refreshDue().catch((error: unknown) => console.error('[deskfolk] checking Gmail failed', error));
    // After a break the client may already have answered: look first, then remind the employee to ask again.
    if (behind) void checked.then(() => (this.db.closed ? undefined : this.runScheduled()));
    else this.runScheduled();
    this.runs.pump();
    this.chats.refreshDue().catch((error: unknown) => console.error('[deskfolk] checking Google Chat failed', error));
    this.apiSources.refreshDue().catch((error: unknown) => console.error('[deskfolk] updating company data failed', error));
  }

  private runScheduled(): void {
    this.workflows.remindersDue(this.reminders.collectDue());
    this.automations.runDue();
  }

  async close(): Promise<void> {
    this.runs.stop();
    this.db.close();
  }

  /** Translates into the employee's current interface language. */
  tr(phrase: string, vars?: Vars): string {
    return translator(this.profileCache.preferences.uiLanguage)(phrase, vars);
  }

  /** Turns any error into a message for the employee, in their language. Internal details never leave the core. */
  describeError(error: unknown): { kind: 'validation' | 'rule' | 'policy' | 'not-found' | 'internal'; message: string } {
    return toCommandError(error, (phrase, vars) => this.tr(phrase, vars));
  }

  /** The single entry point for presentation layers. Validates, executes, and never leaks internals. */
  async execute<K extends ApiName>(name: K, rawInput: unknown): Promise<CommandResult<ApiOutput<K>>> {
    const schema = API[name] as z.ZodType | undefined;
    if (!schema) return { ok: false, error: { kind: 'validation', message: this.tr('Unknown command.') } };
    const parsed = schema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, error: { kind: 'validation', message: this.tr('Invalid request: {detail}.', { detail: issue ? `${issue.path.join('.')} ${issue.message}` : '' }) } };
    }
    try {
      const handler = this.handlers[name] as (input: unknown) => ApiOutput<K> | Promise<ApiOutput<K>>;
      return { ok: true, value: await handler(parsed.data) };
    } catch (error) {
      return { ok: false, error: this.describeError(error) };
    }
  }

  state(): AppState {
    return {
      mode: this.mode,
      onboarded: this.db.get<{ onboardedAt: string | null }>('SELECT onboardedAt FROM workspace LIMIT 1')?.onboardedAt !== null,
      profile: this.profileCache,
      role: ROLE_TEMPLATES[this.profileCache.employee.role],
      settings: this.settingsCache,
      now: this.clock.now().toISOString(),
      clockIsSimulated: this.clock instanceof ManualClock,
      timeZone: this.profileCache.preferences.timeZone,
      policyVersion: this.policy.version,
      runtime: this.runtime().name,
      openclawTestedVersion: OPENCLAW_TESTED_VERSION,
      schemaVersion: currentSchemaVersion(this.db),
    };
  }

  runtime(): AgentRuntime {
    if (this.options.runtimeOverride) return this.options.runtimeOverride;
    if (this.runtimeCache) return this.runtimeCache;
    const settings = this.settingsCache.runtime;
    if (settings.kind === 'claude-app') return this.claudeAppRuntime;
    if (settings.kind === 'claude') {
      this.runtimeCache = this.claudeRuntime();
      return this.runtimeCache;
    }
    this.runtimeCache =
      settings.kind === 'demo'
        ? new DemoRuntime({ pacingMs: this.settingsCache.demoPacingMs, tr: (phrase, vars) => this.tr(phrase, vars) })
        : new OpenClawRuntime(
            {
              baseUrl: settings.baseUrl,
              agentId: settings.agentId,
              declaredModel: settings.declaredModel,
              declaredLocation: settings.declaredLocation,
              timeoutMs: settings.timeoutSeconds * 1000,
              maxRequestBytes: settings.maxRequestKb * 1024,
              maxRetries: settings.maxRetries,
            },
            { getToken: this.options.getGatewayToken ?? (async () => null), fetch: this.options.fetch, tr: (phrase, vars) => this.tr(phrase, vars) },
          );
    return this.runtimeCache;
  }

  private claudeRuntime(): ClaudeRuntime {
    const { runtime, claude } = this.settingsCache;
    return new ClaudeRuntime(
      {
        baseUrl: this.options.claudeBaseUrl ?? CLAUDE_API_URL,
        timeoutMs: runtime.timeoutSeconds * 1000,
        maxRequestBytes: runtime.maxRequestKb * 1024,
        maxRetries: runtime.maxRetries,
        monthlyBudgetUsd: claude.monthlyBudgetUsd,
        levels: MODEL_LEVELS.filter((level) => (level === 'strong' ? claude.strongerAllowed : level === 'top' ? claude.topAllowed : true)),
      },
      { getApiKey: this.options.getClaudeKey ?? (async () => null), fetch: this.options.fetch, tr: (phrase, vars) => this.tr(phrase, vars) },
    );
  }

  /** The mailbox connection, when IT configured one and the employee signed in. */
  private gmail(): GmailMailbox | null {
    const host = this.options.mailbox;
    const settings = this.settingsCache.mailbox;
    if (!host || settings.provider !== 'gmail' || !settings.account) return null;
    return new GmailMailbox({ getAccessToken: host.getAccessToken, fetch: host.fetch, baseUrl: host.baseUrl });
  }

  private googleChat(): GoogleChat | null {
    const host = this.options.mailbox;
    const settings = this.settingsCache.mailbox;
    if (!host || settings.provider !== 'gmail' || !settings.account) return null;
    return new GoogleChat({ getAccessToken: host.getAccessToken, fetch: host.fetch, baseUrl: host.chatBaseUrl });
  }

  /**
   * Set only by the host after a successful Google sign-in (or null after
   * disconnecting), with what Google really granted. Re-checks approvals bound
   * to the old account.
   */
  setMailboxAccount(account: string | null, granted: { canRead?: boolean; canReadChat?: boolean; userId?: string | null } = {}): void {
    const before = this.settingsCache.mailbox;
    const canRead = account !== null && granted.canRead === true;
    const canReadChat = account !== null && granted.canReadChat === true;
    this.updateSettings({ mailbox: { ...before, account, canRead, canReadChat, userId: account === null ? null : (granted.userId ?? null) } });
    if (account !== before.account || !canRead) this.inbox.clear();
    if (account !== before.account || !canReadChat) this.chats.clear();
    this.log({
      actor: 'employee',
      kind: account ? 'mailbox.connected' : 'mailbox.disconnected',
      summary: account ? this.tr('Connected Gmail account {account}', { account }) : this.tr('Disconnected Gmail'),
    });
    this.emit(['activity']);
    for (const { caseId } of this.db.all<{ caseId: string }>("SELECT DISTINCT caseId FROM approvals WHERE status IN ('pending','approved')")) {
      this.approvals.revalidate(caseId, this.tr('The e-mail account changed.'));
      this.workflows.settle(caseId);
    }
  }

  calendar(): WorkCalendar {
    const preferences = this.profileCache.preferences;
    return {
      timeZone: preferences.timeZone,
      workdays: preferences.workdays ?? DEFAULT_CALENDAR.workdays,
      holidays: this.settingsCache.holidays,
      dayStart: preferences.workdayStart ?? DEFAULT_CALENDAR.dayStart,
      dayEnd: preferences.workdayEnd ?? DEFAULT_CALENDAR.dayEnd,
    };
  }

  setProfile(profile: EmployeeProfile): void {
    const valid = employeeProfileSchema.parse(profile);
    this.db.run('UPDATE workspace SET profile = ?', [JSON.stringify(valid)]);
    this.profileCache = valid;
    this.emit(['workspace']);
  }

  updateSettings(patch: Partial<Omit<AppSettings, 'runtime' | 'claude' | 'notifications' | 'background' | 'mailbox'>> & { runtime?: Partial<AppSettings['runtime']>; claude?: Partial<AppSettings['claude']>; notifications?: Partial<AppSettings['notifications']>; background?: Partial<AppSettings['background']>; mailbox?: Partial<AppSettings['mailbox']> }): AppSettings {
    const merged = appSettingsSchema.parse({
      ...this.settingsCache,
      ...patch,
      runtime: { ...this.settingsCache.runtime, ...patch.runtime },
      claude: { ...this.settingsCache.claude, ...patch.claude },
      notifications: { ...this.settingsCache.notifications, ...patch.notifications },
      background: { ...this.settingsCache.background, ...patch.background },
      mailbox: { ...this.settingsCache.mailbox, ...patch.mailbox },
    });
    this.db.run(
      "INSERT INTO settings (key, value, updatedAt) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt",
      [JSON.stringify(merged), this.clock.now().toISOString()],
    );
    const { kind, localOnlyRequired } = this.settingsCache.runtime;
    this.settingsCache = merged;
    this.runtimeCache = null;
    // Work that waits for the Claude app goes on with the new connection, or is refused by the new rule.
    if (kind !== merged.runtime.kind || localOnlyRequired !== merged.runtime.localOnlyRequired) this.runs.startOver();
    this.emit(['workspace']);
    return merged;
  }

  caseDetail(id: string): CaseDetail {
    const summary = this.cases.get(id);
    const context = this.cases.context(id);
    const client = summary.clientId ? this.clients.get(summary.clientId) : null;
    const canCopy = this.ctx.db.get("SELECT 1 FROM approvals WHERE caseId = ? AND status = 'approved'", [id]) !== undefined && this.approvals.validApproved(id) !== null;
    return {
      summary,
      // Nobody has a newer copy of a made-up list.
      outdatedSources: (context.example ? [] : this.documents.outdatedFor(id)).map((document) => ({ id: document.id, title: document.title, ageDays: document.ageDays })),
      missingLists: context.example ? [] : this.missingLists(summary),
      client,
      clientQuestion: this.caseClients.question(id),
      contacts: client ? this.clients.contacts(client.id) : [],
      messages: this.cases.messages(id),
      viaClaudeApp: context.viaClaudeApp ?? [],
      facts: this.facts.list(id),
      conflicts: this.facts.conflicts(id),
      drafts: this.drafts.versions(id),
      approvals: this.approvals.list({ caseId: id }),
      tasks: this.tasks.list({ caseId: id }),
      reminders: this.reminders.list({ caseId: id }),
      documents: this.documents.list({ caseId: id }),
      runs: this.runs.list({ caseId: id, limit: 20 }),
      timeline: this.cases.timeline(id),
      memoryProposals: client ? this.memory.list({ state: ['proposed'], clientId: client.id }) : [],
      notes: context.notes ? { text: context.notes.text, meetingDate: context.notes.meetingDate, summary: context.notes.result?.summary ?? null } : null,
      documentSummary: context.summary ? { title: context.summary.title, summary: context.summary.summary, keyPoints: context.summary.keyPoints } : null,
      refusedSources: context.refusedSources ?? [],
      mailboxDraft: this.mailbox.latest(id),
      mails: this.mail.mailsOf(id),
      chat: context.chat ? { id: context.chat.id, name: context.chat.name, canOpen: context.chat.url !== null } : null,
      colleagueNotes: this.notes.list(id),
      repliesInConversation: this.replyStaysInConversation(id),
      unreadReply: context.unreadReply?.length ? { count: context.unreadReply.length, unsentDraft: this.workflows.hasUnsentDraft(id) } : null,
      example: context.example !== undefined,
      canCopy,
      copied: canCopy && this.cases.copiedSinceApproval(id),
      replyTo: replyContact(this.cases, this.clients, id),
    };
  }

  private missingLists({ id, clientId, workflow }: CaseSummary): DocumentCategory[] {
    const needed = NEEDED_SOURCES[workflow] ?? [];
    return needed.length > 0 ? missingLists(needed, this.documents.sourcesForCase(id, clientId).sources) : [];
  }

  private replyStaysInConversation(caseId: string): boolean | null {
    const draft = this.drafts.current(caseId);
    return draft && this.mail.conversation(caseId) ? this.mail.conversationFor(caseId, draft.subject) !== null : null;
  }

  // ------------------------------------------------------------------

  private buildHandlers(): Handlers {
    const done = null;
    return {
      'app.state': () => this.state(),
      'app.completeOnboarding': () => {
        this.db.run('UPDATE workspace SET onboardedAt = COALESCE(onboardedAt, ?)', [this.clock.now().toISOString()]);
        this.emit(['workspace']);
        return this.state();
      },
      'profile.import': ({ json }) => {
        const result = parseProfileJson(json);
        if (result.ok) {
          this.setProfile(result.profile);
          this.log({ actor: 'employee', kind: 'profile.imported', summary: this.tr('Applied the profile for {name}', { name: result.profile.employee.displayName }) });
        }
        return result;
      },
      'profile.validate': ({ json }) => parseProfileJson(json),
      'profile.update': ({ profile }) => {
        this.setProfile(profile);
        return this.state();
      },
      'settings.update': ({ patch }) => {
        const { readInbox: reading, readChat: readingChat } = this.settingsCache.mailbox;
        const { readInbox, readChat } = this.updateSettings(patch).mailbox;
        // E-mails nobody started on are not kept once reading is switched off.
        if (reading && !readInbox) this.inbox.clear();
        else if (reading !== readInbox) this.emit(['inbox']);
        if (readingChat && !readChat) this.chats.clear();
        else if (readingChat !== readChat) this.emit(['inbox']);
        return this.state();
      },
      'policy.describe': () => this.policy.describe().map((row) => ({ ...row, reason: this.tr(row.reason) })),
      'runtime.status': async () => {
        const runtime = this.runtime();
        const status = await runtime.checkHealth();
        this.setup.remember(runtime, status.ready);
        return status;
      },
      'setup.status': () => this.setup.state(),
      'example.start': () => this.example.start(),
      'example.remove': async () => {
        await this.example.remove();
        return done;
      },
      'usage.summary': () => this.assistants.usage(),

      'briefing.daily': () => this.briefing.daily(),
      'office.snapshot': () => ({
        assistants: this.assistants.views(),
        rooms: this.assistants.roomSignals(this.documents.outdated().length),
        activeRuns: this.runs.list({ active: true, limit: 20 }),
        waitingForClaude: this.db.get<{ n: number }>("SELECT COUNT(DISTINCT caseId) AS n FROM runs WHERE status = 'waiting_for_input'")?.n ?? 0,
      }),

      'capture.analyze': ({ text, clientId, asMessage }) => this.intake.analyze(text, { clientId, asMessage }),
      'capture.glance': ({ text }) => this.pasted.glance(text),
      'capture.reply': (request) => this.pasted.reply(request),
      'capture.start': (request) => this.intake.start(request),

      'cases.list': (filter) => this.cases.list(filter),
      'cases.get': ({ id }) => this.caseDetail(id),
      'cases.update': ({ id, patch }) => {
        const before = this.cases.get(id).clientId;
        const updated = this.cases.update(id, patch);
        if (patch.clientId !== undefined) this.cases.patchContext(id, { clientByName: false });
        // Which records may be used depends on who is asking.
        if (updated.clientId !== before) this.workflows.refresh(id, this.tr('The client of this case was changed.'));
        return this.cases.get(id);
      },
      'cases.setClient': ({ id, ...choice }) => {
        this.caseClients.choose(id, choice);
        return done;
      },
      'cases.setStatus': ({ id, status }) => {
        if (status !== 'in_progress') {
          this.reminders.cancelFollowUps(id, status === 'completed' ? this.tr('The case was completed.') : this.tr('The case was cancelled.'));
          for (const approval of this.approvals.list({ caseId: id, pendingOnly: true })) this.approvals.close(approval.id, 'cancelled', null);
          for (const run of this.runs.list({ caseId: id, active: true })) this.runs.cancel(run.id);
        }
        return this.cases.move(id, status, status === 'in_progress' ? this.tr('Reopened') : '', 'employee');
      },
      'cases.prepareReply': ({ id, mode, level }) => {
        this.workflows.requestReply(id, mode ?? 'full', level ?? null);
        return done;
      },
      'cases.revise': ({ id, instruction }) => {
        this.workflows.requestRevision(id, instruction);
        return done;
      },
      'cases.setItems': ({ id, items }) => {
        this.workflows.setItems(id, items);
        return done;
      },
      'cases.saveDraft': ({ id, subject, body }) => this.workflows.saveDraftEdit(id, { subject, body }),
      'cases.restoreDraft': ({ versionId }) => {
        const version = this.drafts.restore(versionId);
        this.approvals.revalidate(version.caseId, this.tr('An earlier draft version was restored.'));
        this.workflows.settle(version.caseId);
        return version;
      },
      'cases.resolveConflict': ({ conflictId, chosenIndex, note }) => {
        this.workflows.resolveConflict(conflictId, chosenIndex, note ?? null);
        return done;
      },
      'cases.copyApproved': ({ id, part }) => this.workflows.copyApproved(id, part),
      'cases.confirmSent': ({ id, scheduleFollowUp }) => {
        const result = this.workflows.confirmSent(id, { scheduleFollowUp });
        this.mailbox.markSent(id);
        return result;
      },
      'mailbox.placeDraft': ({ caseId }) => this.mailbox.placeDraft(caseId),
      'mailbox.check': async ({ caseId }) => {
        const draft = await this.mailbox.check(caseId);
        const threadId = draft?.status === 'gone' ? this.mailbox.vanishedFrom(caseId) : null;
        return threadId && (await this.inbox.lookForSent(caseId, threadId)) ? this.mailbox.latest(caseId) : draft;
      },
      'mailbox.resolve': ({ caseId, outcome }) => this.mailbox.resolve(caseId, outcome),
      'cases.recordReply': ({ id, text }) => {
        this.workflows.recordClientReply(id, text);
        return done;
      },
      'cases.answerReply': ({ id, choice }) => {
        this.workflows.answerReply(id, choice);
        return done;
      },
      'inbox.list': () => this.inbox.view(),
      'inbox.refresh': () => this.inbox.refresh(),
      'inbox.start': ({ id, ...options }) => this.inbox.start(id, options),
      'inbox.addToCase': ({ id, caseId }) => this.inbox.addToCase(id, caseId),
      'inbox.hide': ({ id }) => {
        this.inbox.hide(id);
        return done;
      },
      'inbox.showHidden': () => this.inbox.showHidden(),
      'chat.list': () => this.chats.view(),
      'chat.refresh': () => this.chats.refresh(),
      'chat.available': () => this.chats.available(),
      'chat.choose': ({ id, clientId }) => this.chats.choose(id, clientId),
      'chat.keepColleagues': ({ id }) => this.chats.keepColleagues(id),
      'chat.remove': ({ id }) => this.chats.remove(id),
      'chat.start': ({ id, messageIds, ...options }) => this.chats.start(id, messageIds, options),
      'chat.addToCase': ({ id, messageIds, caseId }) => this.chats.addToCase(id, messageIds, caseId),
      'chat.done': ({ id, messageIds }) => {
        this.chats.done(id, messageIds);
        return done;
      },
      'notes.confirm': ({ id, text, answers }) => {
        const note = this.notes.confirm(id, text, answers);
        this.workflows.colleagueNoteDecided(note.caseId, true);
        return this.notes.get(id);
      },
      'notes.reopen': ({ id }) => {
        const note = this.notes.reopen(id);
        this.workflows.colleagueNoteDecided(note.caseId, false);
        return note;
      },
      'notes.dismiss': ({ id }) => this.notes.dismiss(id),
      'cases.linkDocument': ({ id, documentId }) => {
        this.documents.link(id, documentId);
        this.workflows.refresh(id, this.tr('A source was added to the case.'));
        return done;
      },
      'cases.unlinkDocument': ({ id, documentId }) => {
        this.documents.unlink(id, documentId);
        this.workflows.refresh(id, this.tr('A source was removed from the case.'));
        return done;
      },
      'runs.cancel': ({ id }) => this.runs.cancel(id),
      'runs.retry': ({ id }) => this.runs.retry(id),

      'approvals.list': ({ pendingOnly }) => this.approvals.list({ pendingOnly }),
      'approvals.approve': ({ id, acknowledged, note }) => {
        this.workflows.approve(id, acknowledged, note ?? null);
        return done;
      },
      'approvals.reject': ({ id, note }) => {
        this.workflows.reject(id, note ?? null);
        return done;
      },
      'approvals.cancel': ({ id }) => {
        this.approvals.close(id, 'cancelled', null);
        return done;
      },
      'approvals.snooze': ({ id, hours }) =>
        this.approvals.snooze(id, hours === 0 ? null : new Date(this.clock.now().getTime() + hours * 3_600_000).toISOString()),

      'clients.list': () => this.clientList(),
      'clients.get': ({ id }) => this.clientDetail(id),
      'clients.create': (input) => this.clients.create(input),
      'clients.update': ({ id, patch }) => this.clients.update(id, patch),
      'clients.addContact': ({ clientId, ...contact }) => this.clients.addContact(clientId, contact),
      'clients.removeContact': ({ contactId }) => {
        this.clients.removeContact(contactId);
        return done;
      },
      'clients.briefing': ({ id }) => this.briefing.clientBriefing(id),
      'clients.planImport': ({ rows }) => this.clients.planImport(rows),
      'clients.import': (request) => this.clients.importList(request),

      'documents.list': (filter) => this.documents.list(filter),
      'documents.get': ({ id }) => ({ document: this.documents.get(id), versions: this.documents.versions(id) }),
      'documents.content': ({ versionId, offset, limit }) => this.documents.content(versionId, { offset, limit }),
      'documents.update': ({ id, patch }) => {
        const document = this.documents.update(id, patch);
        // How often a list is updated says nothing about what it means.
        if (patch.category || patch.scope || patch.clientId !== undefined) this.workflows.sourcesChanged(this.tr('A source was reclassified.'));
        return document;
      },
      'documents.confirmCurrent': ({ id }) => this.documents.confirmCurrent(id),
      'documents.settleCopy': ({ id, earlierId, answer }) => {
        const document = this.documents.settleCopy(id, earlierId, answer);
        if (document) this.workflows.sourcesChanged(answer === 'replace' ? this.tr('A source was replaced with a new version.') : this.tr('A new source was added.'));
        return document;
      },
      'documents.columns': ({ id }) => this.documents.columns(id),
      'documents.setColumns': ({ id, choice }) => {
        const overview = this.documents.setColumns(id, choice);
        this.workflows.sourcesChanged(this.tr('The meaning of a source\u2019s columns was confirmed.'));
        return overview;
      },
      'sources.list': () => this.apiSources.list(),
      'sources.refresh': ({ id }) => this.apiSources.refresh(id),
      'documents.archive': ({ id }) => {
        this.documents.archive(id);
        this.workflows.sourcesChanged(this.tr('A source was removed.'));
        return done;
      },
      'documents.importText': async ({ filename, text, scope, clientId, caseId }) => {
        const name = /\.(txt|md)$/i.test(filename) ? filename : `${filename}.txt`;
        return this.importDocument({ filename: name, bytes: new TextEncoder().encode(text), scope, clientId, caseId });
      },

      'memory.list': (filter) => this.memory.list(filter),
      'memory.add': (input) => this.memory.add(input),
      'memory.confirm': ({ id, value, category }) => this.memory.confirm(id, { value, category }),
      'memory.dismiss': ({ id }) => {
        this.memory.dismiss(id);
        return done;
      },
      'memory.update': ({ id, patch }) => this.memory.update(id, patch),
      'memory.delete': ({ id }) => {
        this.memory.delete(id);
        return done;
      },
      'memory.uses': ({ id }) => this.memory.uses(id),

      'tasks.list': (filter) => this.tasks.list(filter),
      'tasks.add': (input) => this.tasks.add(input),
      'tasks.confirm': ({ id, ...patch }) => this.tasks.confirm(id, patch),
      'tasks.setStatus': ({ id, status }) => this.tasks.setStatus(id, status),

      'reminders.list': (filter) => this.reminders.list(filter),
      'reminders.create': (input) => this.intake.createReminder(input),
      'reminders.snooze': ({ id, local, minutes }) => {
        const reminder = local ? this.reminders.snooze(id, local) : this.reminders.snoozeByMinutes(id, minutes ?? 60);
        this.restoreWaitingAfterSnooze(reminder.caseId);
        return reminder;
      },
      'reminders.complete': ({ id }) => this.reminders.complete(id),
      'reminders.cancel': ({ id }) => this.reminders.cancel(id, this.tr('Cancelled by you.')),

      'assistants.setPaused': ({ id, paused }) => {
        this.assistants.setPaused(id, paused);
        return done;
      },

      'automations.list': () => this.automations.list(),
      'automations.setEnabled': ({ id, enabled }) => this.automations.setEnabled(id, enabled),
      'automations.setSchedule': ({ id, localTime, weekday }) => this.automations.setSchedule(id, localTime, weekday),
      'automations.runNow': ({ id }) => this.automations.runNow(id),

      'activity.list': (options) => this.cases.activity(options),
      'search.query': ({ text }) => this.search.query(text, { limit: 40 }),

      'demo.advanceClock': ({ hours, toLocal }) => {
        if (!(this.clock instanceof ManualClock)) throw new RuleError('The clock can only be moved in demo mode.');
        if (toLocal) {
          const local = parseLocalString(toLocal);
          if (!local) throw new RuleError('That is not a valid date and time.');
          const target = fromLocal(local, this.calendar().timeZone);
          if (target.getTime() < this.clock.now().getTime()) throw new RuleError('The demo clock only moves forward.');
          this.clock.set(target.toISOString());
        } else {
          this.clock.advanceMs((hours ?? 1) * 3_600_000);
        }
        this.db.run(
          "INSERT INTO settings (key, value, updatedAt) VALUES ('demoClock', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt",
          [JSON.stringify(this.clock.now().toISOString()), this.clock.now().toISOString()],
        );
        this.tick();
        this.emit(['workspace', 'reminders', 'cases']);
        return this.state();
      },
      'demo.samples': () => {
        const dir = this.options.fixturesDir;
        if (!dir) return [];
        const texts = SAMPLE_TEXTS.filter((s) => existsSync(join(dir, s.path))).map((s) => ({ name: s.name, kind: s.kind, text: readFileSync(join(dir, s.path), 'utf8') }));
        const files = Object.keys(SAMPLE_FILES).filter((name) => existsSync(join(dir, SAMPLE_FILES[name] ?? ''))).map((name) => ({ name, kind: 'file' as const, text: null }));
        return [...texts, ...files];
      },
      'demo.profiles': () => {
        const dir = this.options.fixturesDir ? join(this.options.fixturesDir, 'profiles') : null;
        if (!dir || !existsSync(dir)) return [];
        return readdirSync(dir)
          .filter((file) => file.endsWith('.deskfolk.json'))
          .sort()
          .map((file) => ({ name: file.replace('.deskfolk.json', ''), json: readFileSync(join(dir, file), 'utf8') }));
      },
      'demo.importSample': async ({ name, caseId }) => {
        const dir = this.options.fixturesDir;
        const relative = SAMPLE_FILES[name];
        if (!dir || !relative) throw new RuleError('Sample files are not available in this build.');
        return this.importDocument({ filename: name, bytes: readFileSync(join(dir, relative)), scope: caseId ? 'case' : 'organization', caseId });
      },
    };
  }

  /** Imports a source and brings every affected case up to date. Used by commands and by the desktop host. */
  async importDocument(request: ImportRequest) {
    return (await this.addSource(request)).document;
  }

  async addSource(request: ImportRequest): Promise<ImportOutcome> {
    const outcome = await this.documents.import(request);
    if (!outcome.unchanged && !outcome.earlier) this.workflows.sourcesChanged(request.replaceDocumentId ? this.tr('A source was replaced with a new version.') : this.tr('A new source was added.'));
    return outcome;
  }

  /** Reads a spreadsheet of clients for the employee to check. Nothing of it is stored. */
  async readClientList(filename: string, bytes: Uint8Array): Promise<ClientListFile> {
    const { columns, rows } = await extractDocument(filename, bytes);
    if (columns.length === 0 || rows.length === 0) throw new RuleError('This file has no table with clients in it. Choose a CSV or Excel file with one client in each row.');
    return { filename, columns, rows: rows.slice(0, MAX_CLIENT_ROWS).map((row) => row.cells), total: rows.length, guess: guessClientColumns(columns) };
  }

  private restoreWaitingAfterSnooze(caseId: string | null): void {
    if (!caseId) return;
    const summary = this.cases.get(caseId);
    if (summary.status === 'follow_up_due') this.cases.move(caseId, 'waiting_for_customer', this.tr('Follow-up snoozed'), 'employee');
  }

  private clientList(): ClientListItem[] {
    return this.clients.list().map((client) => ({
      ...client,
      openCases: this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM cases WHERE clientId = ? AND status NOT IN ('completed','cancelled')", [client.id])?.n ?? 0,
      lastActivityAt: this.db.get<{ at: string | null }>('SELECT MAX(updatedAt) AS at FROM cases WHERE clientId = ?', [client.id])?.at ?? null,
      primaryContact: this.clients.primaryContact(client.id)?.name ?? null,
    }));
  }

  private clientDetail(id: string): ClientDetail {
    return {
      client: this.clients.get(id),
      contacts: this.clients.contacts(id),
      cases: this.cases.list({ clientId: id, limit: 100 }),
      documents: this.documents.list({ clientId: id }),
      memory: this.memory.list({ clientId: id }),
      reminders: this.reminders.list({ status: ['scheduled', 'due'] }).filter((r) => r.clientId === id),
      briefing: this.briefing.storedClientBriefing(id),
      activity: this.cases.activity({ clientId: id, limit: 40 }),
    };
  }

  private initialiseWorkspace(initialProfile: EmployeeProfile | undefined): void {
    const now = (this.options.clock ?? this.clock).now().toISOString();
    const row = this.db.get<{ profile: string }>('SELECT profile FROM workspace LIMIT 1');
    if (!row) {
      const profile = initialProfile ?? DEFAULT_PROFILE;
      this.db.run('INSERT INTO workspace (id, mode, profile, createdAt) VALUES (?, ?, ?, ?)', [newId('wsp'), this.options.mode, JSON.stringify(profile), now]);
      this.profileCache = profile;
    } else {
      const parsed = employeeProfileSchema.safeParse(parseJson<unknown>(row.profile, null));
      this.profileCache = parsed.success ? parsed.data : DEFAULT_PROFILE;
    }
    const stored = this.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'app'");
    const defaults: AppSettings = { ...DEFAULT_SETTINGS, runtime: { ...DEFAULT_SETTINGS.runtime, kind: this.options.mode === 'demo' ? 'demo' : 'claude' } };
    const parsedSettings = appSettingsSchema.safeParse(withDefaults(parseJson<Record<string, unknown>>(stored?.value, {}), defaults));
    this.settingsCache = parsedSettings.success ? parsedSettings.data : defaults;
  }

  private restoreDemoClock(): ManualClock {
    const stored = this.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'demoClock'");
    return new ManualClock(parseJson<string>(stored?.value, DEMO_CLOCK_START));
  }

  private log(entry: LogEntry): void {
    const clientId = entry.clientId ?? (entry.caseId ? (this.db.get<{ clientId: string | null }>('SELECT clientId FROM cases WHERE id = ?', [entry.caseId])?.clientId ?? null) : null);
    this.db.run('INSERT INTO events (at, caseId, clientId, actor, kind, summary, data) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      this.clock.now().toISOString(),
      entry.caseId ?? null,
      clientId,
      entry.actor,
      entry.kind,
      entry.summary.slice(0, 500),
      entry.data === undefined ? null : JSON.stringify(entry.data),
    ]);
  }

  private emit(topics: Topic[]): void {
    for (const topic of topics) this.pendingTopics.add(topic);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      const batch = [...this.pendingTopics];
      this.pendingTopics.clear();
      if (batch.length > 0) this.options.onChange?.(batch);
    });
  }
}

/** Settings saved by an older version lack newer fields, also inside groups. One missing field must not reset all the others. */
function withDefaults(stored: Record<string, unknown>, defaults: AppSettings): Record<string, unknown> {
  const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  const merged: Record<string, unknown> = { ...defaults, ...stored };
  for (const [key, group] of Object.entries(defaults)) if (isGroup(group) && isGroup(stored[key])) merged[key] = { ...group, ...stored[key] };
  return merged;
}

function toCommandError(error: unknown, tr: Tr): { kind: 'validation' | 'rule' | 'policy' | 'not-found' | 'internal'; message: string } {
  if (error instanceof PolicyDeniedError) return { kind: 'policy', message: tr(error.decision.reason) };
  if (error instanceof NotFoundError) return { kind: 'not-found', message: error.localized(tr) };
  if (error instanceof LocalizedError) return { kind: 'rule', message: error.localized(tr) };
  // Internal details stay in the trusted process log; the interface gets a neutral message.
  console.error('[deskfolk] unexpected error', error);
  return { kind: 'internal', message: tr('Something went wrong. Nothing was lost; please try again.') };
}

export function createOffice(options: OfficeOptions): Office {
  return new Office(options);
}
