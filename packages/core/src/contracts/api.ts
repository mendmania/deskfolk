import { z } from 'zod';
import { apiSourceSchema, type ApiSource, type ApiSourcePreview } from './api-source.ts';
import { MAX_CLIENT_ROWS, clientListRowSchema, type ClientListFile, type ClientPlan } from './client-list.ts';
import { columnChoiceSchema, type ColumnOverview } from './columns.ts';
import { MAX_QUOTE_ITEMS, quoteItemSchema } from './quote.ts';
import {
  ASSISTANT_IDS,
  CASE_STATUSES,
  DOCUMENT_CATEGORIES,
  WORKFLOW_KINDS,
  type ActivityEvent,
  type Approval,
  type AssistantView,
  type AvailableChat,
  type Automation,
  type Briefing,
  type CaptureAnalysis,
  type CaptureGlance,
  type CaseDetail,
  type CaseSummary,
  type Client,
  type ClientBriefing,
  type ChatView,
  type ColleagueNote,
  type Contact,
  type DocumentContent,
  type DocumentSummary,
  type DocumentVersion,
  type DraftVersion,
  type InboxView,
  type MailboxDraft,
  type MemoryFact,
  type MemoryUse,
  type MessageStart,
  type NewerCopyQuestion,
  type Reminder,
  type RoomSignal,
  type Run,
  type RuntimeName,
  type RuntimeStatus,
  type SearchHit,
  type Task,
  type UsageSummary,
} from './domain.ts';
import { employeeProfileSchema, type EmployeeProfile, type ProfileIssue } from './profile.ts';
import type { RoleTemplate } from './roles.ts';
import { appSettingsSchema, type AppSettings } from './settings.ts';
import type { SetupState } from './setup.ts';

/**
 * The complete command surface between presentation and core.
 *
 * Every command has a strict input schema, validated in the trusted process
 * before the handler runs. The same table can later back an authenticated
 * HTTP transport without changing the core.
 */

/** Longer than any message a client writes. Whole documents belong in the Library. */
export const MAX_MESSAGE = 20_000;

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().max(max);
const none = z.strictObject({});
/** The message unless said otherwise: an answer goes into a conversation that already has its subject. */
const copiedPart = z.enum(['message', 'subject']).optional();
/** Google's name for a chat. */
const chatId = z.string().regex(/^spaces\/[A-Za-z0-9_-]{1,120}$/);
const chatMessages = z.array(id).min(1).max(300);
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const language = z.enum(['en', 'sq']);
const scope = z.enum(['organization', 'client', 'case']);
const memoryScope = z.enum(['employee', 'client', 'case', 'organization']);

const reviseInstruction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('shorten') }),
  z.strictObject({ kind: z.literal('clarify') }),
  z.strictObject({ kind: z.literal('tone'), tone: z.enum(['concise', 'formal', 'warm']) }),
  z.strictObject({ kind: z.literal('translate'), language }),
  z.strictObject({ kind: z.literal('custom'), text: text(500).min(1) }),
]);

const settingsPatch = appSettingsSchema
  .omit({ runtime: true, claude: true, notifications: true, background: true, mailbox: true })
  .partial()
  .extend({
    runtime: appSettingsSchema.shape.runtime.partial().optional(),
    claude: appSettingsSchema.shape.claude.partial().optional(),
    notifications: appSettingsSchema.shape.notifications.partial().optional(),
    background: appSettingsSchema.shape.background.partial().optional(),
    // The connected account is set only by the Google sign-in itself, never through settings.
    mailbox: appSettingsSchema.shape.mailbox.omit({ account: true, canRead: true, canReadChat: true, userId: true }).partial().optional(),
  })
  .strict();

export const API = {
  'app.state': none,
  'app.completeOnboarding': none,
  'profile.import': z.strictObject({ json: text(20_000) }),
  'profile.validate': z.strictObject({ json: text(20_000) }),
  'profile.update': z.strictObject({ profile: employeeProfileSchema }),
  'settings.update': z.strictObject({ patch: settingsPatch }),
  'policy.describe': none,
  'runtime.status': none,
  'setup.status': none,
  'example.start': none,
  'example.remove': none,
  'usage.summary': none,

  'briefing.daily': none,
  'office.snapshot': none,

  'capture.analyze': z.strictObject({ text: text(MAX_MESSAGE).min(1), clientId: id.nullable().optional(), asMessage: z.boolean().optional() }),
  'capture.glance': z.strictObject({ text: text(MAX_MESSAGE).min(1) }),
  /** One click from a pasted message to a case. */
  'capture.reply': z.strictObject({
    text: text(MAX_MESSAGE).min(1),
    /** Missing: the employee has not seen whom Deskfolk recognised. Null: they will say it later. */
    clientId: id.nullable().optional(),
    caseId: id.optional(),
    isNew: z.boolean().optional(),
    asMessage: z.boolean().optional(),
  }),
  'capture.start': z.strictObject({
    text: text(MAX_MESSAGE),
    /** Null: decided when the message is read. */
    workflow: z.enum(WORKFLOW_KINDS).nullable(),
    title: text(200).optional(),
    clientId: id.nullable().optional(),
    newClient: z.strictObject({ name: text(160).min(1), contactName: text(120).nullable().optional(), contactEmail: text(200).nullable().optional() }).nullable().optional(),
    documentIds: z.array(id).max(20).optional(),
    meetingDate: localDate.nullable().optional(),
    versionId: id.nullable().optional(),
  }),

  'cases.list': z.strictObject({ status: z.array(z.enum(CASE_STATUSES)).optional(), clientId: id.optional(), openOnly: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional() }),
  'cases.get': z.strictObject({ id }),
  'cases.update': z.strictObject({ id, patch: z.strictObject({ title: text(200).optional(), objective: text(2000).optional(), priority: z.enum(['low', 'normal', 'high']).optional(), dueAt: z.string().max(40).nullable().optional(), clientId: id.nullable().optional() }) }),
  'cases.setClient': z.strictObject({ id, clientId: id.nullish(), newClientName: text(160).min(1).nullish() }).refine((choice) => Boolean(choice.clientId) !== Boolean(choice.newClientName)),
  'cases.setStatus': z.strictObject({ id, status: z.enum(['completed', 'cancelled', 'in_progress']) }),
  'cases.prepareReply': z.strictObject({ id, mode: z.enum(['full', 'recompose', 'nudge']).optional(), level: z.enum(['strong', 'top']).optional() }),
  'cases.revise': z.strictObject({ id, instruction: reviseInstruction }),
  'cases.setItems': z.strictObject({ id, items: z.array(quoteItemSchema).min(1).max(MAX_QUOTE_ITEMS) }),
  'cases.saveDraft': z.strictObject({ id, subject: text(300), body: text(8000) }),
  'cases.restoreDraft': z.strictObject({ versionId: id }),
  'cases.resolveConflict': z.strictObject({ conflictId: id, chosenIndex: z.number().int().min(0).max(20), note: text(500).nullable().optional() }),
  'cases.copyApproved': z.strictObject({ id, part: copiedPart }),
  'cases.confirmSent': z.strictObject({ id, scheduleFollowUp: z.boolean() }),
  'cases.recordReply': z.strictObject({ id, text: text(20_000).min(1) }),
  'cases.answerReply': z.strictObject({ id, choice: z.enum(['prepare', 'keep-draft', 'keep-waiting']) }),
  'inbox.list': none,
  'inbox.refresh': none,
  'inbox.start': z.strictObject({
    id,
    workflow: z.enum(['quote-reply', 'order-status-reply', 'general-reply']).optional(),
    clientId: id.nullable().optional(),
    newClientName: text(160).min(1).nullable().optional(),
  }),
  'inbox.addToCase': z.strictObject({ id, caseId: id }),
  'inbox.hide': z.strictObject({ id }),
  'inbox.showHidden': none,
  'chat.list': none,
  'chat.refresh': none,
  'chat.available': none,
  'chat.choose': z.strictObject({ id: chatId, clientId: id.nullable() }),
  'chat.keepColleagues': z.strictObject({ id: chatId }),
  'chat.remove': z.strictObject({ id: chatId }),
  'chat.start': z.strictObject({ id: chatId, messageIds: chatMessages, workflow: z.enum(['quote-reply', 'order-status-reply', 'general-reply']).optional() }),
  'chat.addToCase': z.strictObject({ id: chatId, messageIds: chatMessages, caseId: id }),
  'chat.done': z.strictObject({ id: chatId, messageIds: chatMessages }),
  'notes.confirm': z.strictObject({ id, text: text(2000).min(1), answers: text(200).nullable() }),
  'notes.reopen': z.strictObject({ id }),
  'notes.dismiss': z.strictObject({ id }),
  'cases.linkDocument': z.strictObject({ id, documentId: id }),
  'cases.unlinkDocument': z.strictObject({ id, documentId: id }),
  'mailbox.placeDraft': z.strictObject({ caseId: id }),
  'mailbox.check': z.strictObject({ caseId: id }),
  'mailbox.resolve': z.strictObject({ caseId: id, outcome: z.enum(['found', 'not-found', 'deleted']) }),
  'runs.cancel': z.strictObject({ id }),
  'runs.retry': z.strictObject({ id }),

  'approvals.list': z.strictObject({ pendingOnly: z.boolean().optional() }),
  'approvals.approve': z.strictObject({ id, acknowledged: z.array(text(600)).max(30), note: text(500).nullable().optional() }),
  'approvals.reject': z.strictObject({ id, note: text(500).nullable().optional() }),
  'approvals.cancel': z.strictObject({ id }),
  'approvals.snooze': z.strictObject({ id, hours: z.number().int().min(0).max(24 * 14) }),

  'clients.list': none,
  'clients.get': z.strictObject({ id }),
  'clients.create': z.strictObject({ name: text(160).min(1), preferredLanguage: language.nullable().optional(), communicationNotes: text(2000).optional(), contact: z.strictObject({ name: text(120).min(1), email: text(200).nullable().optional(), role: text(120).nullable().optional() }).optional() }),
  'clients.update': z.strictObject({ id, patch: z.strictObject({ name: text(160).optional(), preferredLanguage: language.nullable().optional(), communicationNotes: text(2000).optional() }) }),
  'clients.addContact': z.strictObject({ clientId: id, name: text(120).min(1), email: text(200).nullable().optional(), role: text(120).nullable().optional() }),
  'clients.removeContact': z.strictObject({ contactId: id }),
  'clients.briefing': z.strictObject({ id }),
  /** What a spreadsheet of clients would add. Changes nothing. */
  'clients.planImport': z.strictObject({ rows: z.array(clientListRowSchema).max(MAX_CLIENT_ROWS) }),
  'clients.import': z.strictObject({
    filename: text(200),
    rows: z.array(clientListRowSchema).max(MAX_CLIENT_ROWS),
    /** Names that resemble an existing client and that the employee says are other ones. */
    alsoAdd: z.array(text(160)).max(MAX_CLIENT_ROWS),
  }),

  'documents.list': z.strictObject({ caseId: id.optional(), clientId: id.optional(), includeArchived: z.boolean().optional() }),
  'documents.get': z.strictObject({ id }),
  'documents.content': z.strictObject({ versionId: id, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(500).optional() }),
  'documents.update': z.strictObject({ id, patch: z.strictObject({ category: z.enum(DOCUMENT_CATEGORIES).optional(), scope: scope.optional(), clientId: id.nullable().optional(), updateDays: z.number().int().min(0).max(365).optional() }) }),
  /** The employee looked, and the list is still right. */
  'documents.confirmCurrent': z.strictObject({ id }),
  /** Answers whether a new file replaces an earlier list, is used beside it, or is not wanted. */
  'documents.settleCopy': z.strictObject({ id, earlierId: id, answer: z.enum(['replace', 'both', 'neither']) }),
  'documents.columns': z.strictObject({ id }),
  'documents.setColumns': z.strictObject({ id, choice: columnChoiceSchema }),
  'sources.list': none,
  'sources.refresh': z.strictObject({ id }),
  'documents.archive': z.strictObject({ id }),
  'documents.importText': z.strictObject({ filename: text(120).min(1), text: text(200_000).min(1), scope, clientId: id.nullable().optional(), caseId: id.nullable().optional() }),

  'memory.list': z.strictObject({ state: z.array(z.enum(['proposed', 'confirmed'])).optional(), scope: memoryScope.optional(), clientId: id.optional(), query: text(120).optional() }),
  'memory.add': z.strictObject({ scope: memoryScope, clientId: id.nullable().optional(), category: text(60).min(1), value: text(600).min(1), expiresAt: z.string().max(40).nullable().optional() }),
  'memory.confirm': z.strictObject({ id, value: text(600).optional(), category: text(60).optional() }),
  'memory.dismiss': z.strictObject({ id }),
  'memory.update': z.strictObject({ id, patch: z.strictObject({ value: text(600).optional(), category: text(60).optional(), scope: memoryScope.optional(), clientId: id.nullable().optional(), expiresAt: z.string().max(40).nullable().optional(), sensitivity: z.enum(['normal', 'sensitive']).optional() }) }),
  'memory.delete': z.strictObject({ id }),
  'memory.uses': z.strictObject({ id }),

  'tasks.list': z.strictObject({ caseId: id.optional(), status: z.array(z.enum(['proposed', 'open', 'done', 'cancelled'])).optional() }),
  'tasks.add': z.strictObject({ title: text(240).min(1), caseId: id.nullable().optional(), dueAt: z.string().max(40).nullable().optional(), assignee: text(80).nullable().optional() }),
  'tasks.confirm': z.strictObject({ id, title: text(240).optional(), dueAt: z.string().max(40).nullable().optional(), assignee: text(80).nullable().optional() }),
  'tasks.setStatus': z.strictObject({ id, status: z.enum(['open', 'done', 'cancelled']) }),

  'reminders.list': z.strictObject({ caseId: id.optional(), status: z.array(z.enum(['scheduled', 'due', 'done', 'cancelled'])).optional(), from: z.string().max(40).optional(), to: z.string().max(40).optional() }),
  'reminders.create': z.strictObject({ title: text(240).min(1), local: localDateTime, rule: text(200).nullable().optional(), caseId: id.nullable().optional(), clientId: id.nullable().optional(), recurring: z.strictObject({ every: z.enum(['day', 'weekday', 'week', 'month']), weekday: z.number().int().min(1).max(7).optional(), localTime: z.string().regex(/^\d{2}:\d{2}$/) }).nullable().optional() }),
  'reminders.snooze': z.strictObject({ id, local: localDateTime.optional(), minutes: z.number().int().min(5).max(60 * 24 * 30).optional() }),
  'reminders.complete': z.strictObject({ id }),
  'reminders.cancel': z.strictObject({ id }),

  'assistants.setPaused': z.strictObject({ id: z.enum(ASSISTANT_IDS), paused: z.boolean() }),

  'automations.list': none,
  'automations.setEnabled': z.strictObject({ id, enabled: z.boolean() }),
  'automations.setSchedule': z.strictObject({ id, localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weekday: z.number().int().min(1).max(7).nullable() }),
  'automations.runNow': z.strictObject({ id }),

  'activity.list': z.strictObject({ beforeId: z.number().int().optional(), limit: z.number().int().min(1).max(300).optional(), clientId: id.optional() }),
  'search.query': z.strictObject({ text: text(200) }),

  'demo.advanceClock': z.strictObject({ hours: z.number().min(0).max(24 * 60).optional(), toLocal: localDateTime.optional() }),
  'demo.samples': none,
  'demo.profiles': none,
  'demo.importSample': z.strictObject({ name: z.enum(['prices.csv', 'stock.csv', 'prices-conflict.csv', 'orders.csv']), caseId: id.nullable().optional() }),
} as const;

export type ApiName = keyof typeof API;
export type ApiInput<K extends ApiName> = z.input<(typeof API)[K]>;

export interface AppState {
  mode: 'demo' | 'live';
  onboarded: boolean;
  profile: EmployeeProfile;
  role: RoleTemplate;
  settings: AppSettings;
  /** The application's notion of "now" (fixed in demo mode). */
  now: string;
  clockIsSimulated: boolean;
  timeZone: string;
  policyVersion: string;
  runtime: RuntimeName;
  openclawTestedVersion: string;
  schemaVersion: number;
}

export interface ClientListItem extends Client {
  openCases: number;
  lastActivityAt: string | null;
  primaryContact: string | null;
}

export interface ClientDetail {
  client: Client;
  contacts: Contact[];
  cases: CaseSummary[];
  documents: DocumentSummary[];
  memory: MemoryFact[];
  reminders: Reminder[];
  briefing: ClientBriefing | null;
  activity: ActivityEvent[];
}

export interface PolicyRow {
  capability: string;
  effect: 'allow' | 'require-approval' | 'deny';
  reason: string;
}

export interface ApiOutputs {
  'app.state': AppState;
  'app.completeOnboarding': AppState;
  'profile.import': { ok: true; profile: EmployeeProfile } | { ok: false; issues: ProfileIssue[] };
  'profile.validate': { ok: true; profile: EmployeeProfile } | { ok: false; issues: ProfileIssue[] };
  'profile.update': AppState;
  'settings.update': AppState;
  'policy.describe': PolicyRow[];
  'runtime.status': RuntimeStatus;
  'setup.status': SetupState;
  'example.start': CaseSummary;
  'example.remove': null;
  'usage.summary': UsageSummary;
  'briefing.daily': Briefing;
  'office.snapshot': { assistants: AssistantView[]; rooms: RoomSignal[]; activeRuns: Run[]; /** Cases whose next step the employee has to ask their own Claude app for. */ waitingForClaude: number };
  'capture.analyze': CaptureAnalysis;
  'capture.glance': CaptureGlance;
  'capture.reply': MessageStart;
  'capture.start': CaseSummary;
  'cases.list': CaseSummary[];
  'cases.get': CaseDetail;
  'cases.update': CaseSummary;
  'cases.setClient': null;
  'cases.setStatus': CaseSummary;
  'cases.prepareReply': null;
  'cases.revise': null;
  'cases.setItems': null;
  'cases.saveDraft': DraftVersion;
  'cases.restoreDraft': DraftVersion;
  'cases.resolveConflict': null;
  'cases.copyApproved': { subject: string | null; body: string };
  'cases.confirmSent': { reminder: Reminder | null };
  'cases.recordReply': null;
  'cases.answerReply': null;
  'inbox.list': InboxView;
  'inbox.refresh': InboxView;
  'inbox.start': CaseSummary;
  'inbox.addToCase': CaseSummary;
  'inbox.hide': null;
  'inbox.showHidden': InboxView;
  'chat.list': ChatView;
  'chat.refresh': ChatView;
  'chat.available': { chats: AvailableChat[]; complete: boolean };
  'chat.choose': ChatView;
  'chat.keepColleagues': ChatView;
  'chat.remove': ChatView;
  'chat.start': CaseSummary;
  'chat.addToCase': CaseSummary;
  'chat.done': null;
  'notes.confirm': ColleagueNote;
  'notes.reopen': ColleagueNote;
  'notes.dismiss': ColleagueNote;
  'cases.linkDocument': null;
  'cases.unlinkDocument': null;
  'mailbox.placeDraft': MailboxDraft;
  'mailbox.check': MailboxDraft | null;
  'mailbox.resolve': MailboxDraft | null;
  'runs.cancel': Run;
  'runs.retry': Run;
  'approvals.list': Approval[];
  'approvals.approve': null;
  'approvals.reject': null;
  'approvals.cancel': null;
  'approvals.snooze': Approval;
  'clients.list': ClientListItem[];
  'clients.get': ClientDetail;
  'clients.create': Client;
  'clients.update': Client;
  'clients.addContact': Contact;
  'clients.removeContact': null;
  'clients.briefing': ClientBriefing;
  'clients.planImport': ClientPlan;
  'clients.import': { added: number; contacts: number };
  'documents.list': DocumentSummary[];
  'documents.get': { document: DocumentSummary; versions: DocumentVersion[] };
  'documents.content': DocumentContent;
  'documents.update': DocumentSummary;
  'documents.confirmCurrent': DocumentSummary;
  'documents.settleCopy': DocumentSummary | null;
  'documents.columns': ColumnOverview;
  'documents.setColumns': ColumnOverview;
  'sources.list': ApiSource[];
  'sources.refresh': ApiSource;
  'documents.archive': null;
  'documents.importText': DocumentSummary;
  'memory.list': MemoryFact[];
  'memory.add': MemoryFact;
  'memory.confirm': MemoryFact;
  'memory.dismiss': null;
  'memory.update': MemoryFact;
  'memory.delete': null;
  'memory.uses': MemoryUse[];
  'tasks.list': Task[];
  'tasks.add': Task;
  'tasks.confirm': Task;
  'tasks.setStatus': Task;
  'reminders.list': Reminder[];
  'reminders.create': Reminder;
  'reminders.snooze': Reminder;
  'reminders.complete': Reminder;
  'reminders.cancel': Reminder;
  'assistants.setPaused': null;
  'automations.list': Automation[];
  'automations.setEnabled': Automation;
  'automations.setSchedule': Automation;
  'automations.runNow': Automation;
  'activity.list': ActivityEvent[];
  'search.query': SearchHit[];
  'demo.advanceClock': AppState;
  'demo.samples': { name: string; kind: 'message' | 'reply' | 'notes' | 'file'; text: string | null }[];
  'demo.profiles': { name: string; json: string }[];
  'demo.importSample': DocumentSummary;
}

export type ApiOutput<K extends ApiName> = ApiOutputs[K];

/**
 * Commands only a desktop host can fulfil (native dialogs, OS credential
 * storage, clipboard). Kept separate so the core never depends on Electron.
 */
export const HOST_API = {
  'host.importDocuments': z.strictObject({ scope, clientId: id.nullable().optional(), caseId: id.nullable().optional(), replaceDocumentId: id.optional() }),
  /** Reads a spreadsheet of clients the employee picks, for them to check. Stores nothing. */
  'host.readClientList': none,
  'host.importProfile': none,
  'host.exportProfile': z.strictObject({ profile: employeeProfileSchema }),
  'host.copyApproved': z.strictObject({ caseId: id, part: copiedPart }),
  'host.enrollGatewayToken': z.strictObject({ token: z.string().min(8).max(512) }),
  'host.clearGatewayToken': none,
  'host.gatewayTokenStatus': none,
  'host.setClaudeKey': z.strictObject({ key: z.string().min(1).max(512) }),
  'host.clearClaudeKey': none,
  'host.claudeKeyStatus': none,
  'host.addToClaudeApp': none,
  'host.showClaudeAddon': none,
  'host.openClaudeApp': none,
  'host.previewSource': z.strictObject({ id: id.nullable(), source: apiSourceSchema, key: z.string().max(4000).nullable() }),
  'host.saveSource': z.strictObject({ id: id.nullable(), source: apiSourceSchema, key: z.string().max(4000).nullable() }),
  'host.removeSource': z.strictObject({ id }),
  'host.sourceKeyStatus': z.strictObject({ id }),
  'host.createBackup': z.strictObject({ passphrase: z.string().min(12).max(256) }),
  'host.restoreBackup': z.strictObject({ passphrase: z.string().min(1).max(256) }),
  'host.diagnostics': none,
  'host.exportSupportBundle': none,
  'host.setBackground': appSettingsSchema.shape.background.partial(),
  /** Shows one notification now. */
  'host.tryNotification': none,
  /** Whether the keyboard shortcut for a copied message works right now. */
  'host.shortcut': none,
  /** The text that was copied when the employee pressed the shortcut. Handed over once; null when none waits. */
  'host.takeCopied': none,
  'host.restart': none,
  'host.switchMode': z.strictObject({ mode: z.enum(['demo', 'live']) }),
  'host.openDataFolder': none,
  'host.mailboxConnect': none,
  'host.mailboxDisconnect': none,
  'host.mailboxStatus': none,
  'host.mailboxSetClientSecret': z.strictObject({ secret: z.string().max(200) }),
  'host.openMailbox': z.strictObject({ messageId: z.string().max(260).optional() }),
  'host.openChat': z.strictObject({ id: chatId }),
} as const;

export type HostName = keyof typeof HOST_API;
export type HostInput<K extends HostName> = z.input<(typeof HOST_API)[K]>;

export interface Diagnostics {
  appVersion: string;
  electron: string;
  node: string;
  platform: string;
  arch: string;
  packaged: boolean;
  dataDir: string;
  databaseBytes: number;
  schemaVersion: number;
  secureStorage: { available: boolean; backend: string };
  counts: Record<string, number>;
  startupMs: number | null;
  memoryMb: number;
}

export interface HostOutputs {
  'host.importDocuments': { imported: DocumentSummary[]; questions: NewerCopyQuestion[]; rejected: { filename: string; reason: string }[]; cancelled: boolean };
  'host.readClientList': { cancelled: true } | { cancelled: false; file: ClientListFile };
  'host.importProfile': { cancelled: true } | { cancelled: false; ok: true; profile: EmployeeProfile } | { cancelled: false; ok: false; issues: ProfileIssue[] };
  'host.exportProfile': { cancelled: boolean; path: string | null };
  'host.copyApproved': { subject: string | null; body: string };
  'host.enrollGatewayToken': { stored: boolean };
  'host.clearGatewayToken': { stored: boolean };
  'host.gatewayTokenStatus': { stored: boolean; secureStorageAvailable: boolean };
  'host.setClaudeKey': { stored: boolean };
  'host.clearClaudeKey': { stored: boolean };
  'host.claudeKeyStatus': { stored: boolean; secureStorageAvailable: boolean };
  /** False when no program opened the add-on; the file is then shown in its folder instead. */
  'host.addToClaudeApp': { opened: boolean };
  'host.showClaudeAddon': null;
  /** Opens a new chat with the sentence already written. False when that was not possible; the sentence is then copied instead. */
  'host.openClaudeApp': { opened: boolean };
  'host.previewSource': ApiSourcePreview;
  'host.saveSource': ApiSource;
  'host.removeSource': null;
  'host.sourceKeyStatus': { stored: boolean };
  'host.createBackup': { cancelled: boolean; path: string | null; counts: Record<string, number> | null };
  'host.restoreBackup': { cancelled: boolean; staged: boolean; createdAt: string | null; counts: Record<string, number> | null };
  'host.diagnostics': Diagnostics;
  'host.exportSupportBundle': { cancelled: boolean; path: string | null };
  'host.setBackground': AppState;
  /** `not-installed`: macOS shows no notifications for a copy that runs from the source code. */
  'host.tryNotification': { result: 'shown' | 'refused' | 'not-installed' };
  'host.shortcut': { state: 'on' | 'off' | 'taken' };
  'host.takeCopied': string | null;
  'host.restart': null;
  'host.switchMode': null;
  'host.openDataFolder': null;
  'host.mailboxConnect': AppState;
  'host.mailboxDisconnect': AppState;
  'host.mailboxStatus': { connected: boolean; account: string | null; clientSecretStored: boolean; secureStorageAvailable: boolean };
  'host.mailboxSetClientSecret': { stored: boolean };
  'host.openMailbox': null;
  'host.openChat': null;
}

export type HostOutput<K extends HostName> = HostOutputs[K];

export type AnyCommand = ApiName | HostName;
export type CommandInput<K extends AnyCommand> = K extends ApiName ? ApiInput<K> : K extends HostName ? HostInput<K> : never;
export type CommandOutput<K extends AnyCommand> = K extends ApiName ? ApiOutput<K> : K extends HostName ? HostOutput<K> : never;

/** Result envelope sent across the process boundary. Errors are plain data, never stack traces. */
export type CommandResult<T> = { ok: true; value: T } | { ok: false; error: { kind: 'validation' | 'rule' | 'policy' | 'not-found' | 'internal'; message: string } };
