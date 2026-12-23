import type { ColumnStatus } from './columns.ts';

/**
 * Shared vocabulary between the trusted core and the renderer.
 * Pure data types only: nothing here may import Node, Electron or React.
 */

export const CASE_STATUSES = [
  'new',
  'in_progress',
  'waiting_for_information',
  'blocked',
  'awaiting_review',
  'approved_for_copy',
  'waiting_for_customer',
  'follow_up_due',
  'completed',
  'cancelled',
] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const RUN_STATUSES = [
  'queued',
  'running',
  'waiting_for_input',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const WORKFLOW_KINDS = [
  'quote-reply',
  'order-status-reply',
  'general-reply',
  'meeting-notes',
  'document-summary',
  'client-briefing',
  'personal-task',
] as const;
export type WorkflowKind = (typeof WORKFLOW_KINDS)[number];

/** The kinds of work that end in an answer to a client. */
export const REPLY_WORKFLOWS = ['quote-reply', 'order-status-reply', 'general-reply'] as const satisfies readonly WorkflowKind[];

export function isReplyWorkflow(kind: WorkflowKind): boolean {
  return (REPLY_WORKFLOWS as readonly WorkflowKind[]).includes(kind);
}

export const ASSISTANT_IDS = [
  'chief-of-staff',
  'research',
  'communication',
  'operations',
  'quality',
  'scheduling',
] as const;
export type AssistantId = (typeof ASSISTANT_IDS)[number];

export const ROOM_IDS = ['intake', 'research', 'writing', 'review', 'followup', 'operations'] as const;
export type RoomId = (typeof ROOM_IDS)[number];

export type Priority = 'low' | 'normal' | 'high';
export type Language = 'en' | 'sq';

export const DOCUMENT_CATEGORIES = [
  'price-list',
  'stock-list',
  'order-list',
  'data-table',
  'shipping-rates',
  'policy',
  'template',
  'correspondence',
  'other',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export type DocumentScope = 'organization' | 'client' | 'case';
export type FileType = 'csv' | 'xlsx' | 'json' | 'pdf' | 'txt' | 'md';

export interface Client {
  id: string;
  name: string;
  preferredLanguage: Language | null;
  communicationNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: string;
  clientId: string;
  name: string;
  email: string | null;
  role: string | null;
  isPrimary: boolean;
}

export interface CaseSummary {
  id: string;
  clientId: string | null;
  clientName: string | null;
  title: string;
  objective: string;
  workflow: WorkflowKind;
  status: CaseStatus;
  priority: Priority;
  dueAt: string | null;
  assistantId: AssistantId;
  nextAction: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  caseId: string;
  direction: 'inbound' | 'outbound';
  senderName: string | null;
  senderEmail: string | null;
  subject: string | null;
  body: string;
  language: Language | null;
  at: string;
  /** Outbound only: set by the employee's manual confirmation, never by copying or approving. */
  sentConfirmedAt: string | null;
  draftVersionId: string | null;
}

export type FactStatus = 'verified' | 'computed' | 'stated' | 'missing' | 'conflict';

export interface EvidenceRef {
  id: string;
  factId: string;
  /** Set when the evidence is a row or passage of an imported source. */
  versionId: string | null;
  documentId: string | null;
  /** Set when the evidence is the client's own message. */
  messageId: string | null;
  /** Whether the cited source version is still the current one. */
  isCurrentVersion: boolean;
  filename: string;
  sheet: string | null;
  rowNo: number | null;
  columnName: string | null;
  locator: string | null;
  quote: string;
}

export interface Fact {
  id: string;
  caseId: string;
  key: string;
  label: string;
  display: string;
  /** Canonical machine value: integer minor units for money, integer for counts, ISO date, or text. */
  raw: string | null;
  unit: 'money' | 'count' | 'date' | 'text';
  currency: string | null;
  status: FactStatus;
  detail: string | null;
  evidence: EvidenceRef[];
}

export interface ConflictOption {
  display: string;
  raw: string;
  versionId: string;
  documentId: string;
  filename: string;
  sheet: string | null;
  rowNo: number;
  columnName: string;
}

export interface Conflict {
  id: string;
  caseId: string;
  key: string;
  label: string;
  options: ConflictOption[];
  status: 'open' | 'resolved';
  chosenIndex: number | null;
  note: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export type WarningSeverity = 'block' | 'warn';

export interface DraftWarning {
  /** Stable across languages; what an employee's "I checked this" refers to. */
  key: string;
  code:
    | 'unresolved-conflict'
    | 'unsupported-vat'
    | 'wrong-product'
    | 'unsupported-amount'
    | 'unsupported-number'
    | 'unsupported-date'
    | 'unsupported-promise'
    | 'foreign-identifier'
    | 'other-client'
    | 'wrong-recipient'
    | 'missing-information'
    | 'stale-source';
  severity: WarningSeverity;
  message: string;
  excerpt: string | null;
}

export interface DraftVersion {
  id: string;
  caseId: string;
  versionNo: number;
  subject: string;
  body: string;
  language: Language;
  author: 'assistant' | 'employee';
  note: string | null;
  runId: string | null;
  warnings: DraftWarning[];
  isCurrent: boolean;
  createdAt: string;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'invalidated' | 'expired' | 'cancelled';

export interface Approval {
  id: string;
  caseId: string;
  caseTitle: string;
  clientName: string | null;
  actionType: 'copy-draft';
  draftVersionId: string;
  fingerprint: string;
  status: ApprovalStatus;
  invalidationReason: string | null;
  acknowledged: string[];
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  snoozedUntil: string | null;
  policyVersion: string;
  note: string | null;
}

export type TaskStatus = 'proposed' | 'open' | 'done' | 'cancelled';

export interface Task {
  id: string;
  caseId: string | null;
  caseTitle: string | null;
  title: string;
  detail: string | null;
  status: TaskStatus;
  dueAt: string | null;
  dueNote: string | null;
  assignee: string | null;
  origin: 'assistant' | 'employee';
  createdAt: string;
  completedAt: string | null;
}

export interface Run {
  id: string;
  caseId: string | null;
  kind: string;
  assistantId: AssistantId;
  status: RunStatus;
  step: string | null;
  attempt: number;
  maxAttempts: number;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  runtimeName: string | null;
}

export type ReminderStatus = 'scheduled' | 'due' | 'done' | 'cancelled';
export type ReminderKind = 'follow-up' | 'reminder' | 'commitment';

export interface LocalIntent {
  /** Wall-clock time the employee meant, e.g. 2026-12-23T09:15. */
  local: string;
  timeZone: string;
  /** Human rule the time was derived from, kept so it can be re-evaluated if settings change. */
  rule: string | null;
}

export interface Recurrence {
  every: 'day' | 'weekday' | 'week' | 'month';
  /** ISO weekday 1-7 for weekly rules. */
  weekday?: number;
  localTime: string;
}

export interface Reminder {
  id: string;
  caseId: string | null;
  caseTitle: string | null;
  clientId: string | null;
  clientName: string | null;
  kind: ReminderKind;
  title: string;
  dueAt: string;
  localIntent: LocalIntent;
  recurrence: Recurrence | null;
  status: ReminderStatus;
  firedAt: string | null;
  createdAt: string;
  cancelReason: string | null;
}

export type MemoryScope = 'employee' | 'client' | 'case' | 'organization';
export type MemoryState = 'proposed' | 'confirmed' | 'dismissed';

export interface MemoryFact {
  id: string;
  scope: MemoryScope;
  clientId: string | null;
  clientName: string | null;
  caseId: string | null;
  category: string;
  value: string;
  sourceKind: 'message' | 'document' | 'employee' | 'profile';
  sourceLabel: string | null;
  sourceQuote: string | null;
  sourceCaseId: string | null;
  state: MemoryState;
  sensitivity: 'normal' | 'sensitive';
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryUse {
  caseId: string;
  caseTitle: string;
  usedAt: string;
  purpose: string;
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  versionNo: number;
  filename: string;
  fileType: FileType;
  sha256: string;
  sizeBytes: number;
  importedAt: string;
  effectiveDate: string | null;
  extractionStatus: 'ok' | 'partial' | 'failed';
  extractionNote: string | null;
  warnings: string[];
  isCurrent: boolean;
  rowCount: number;
  chunkCount: number;
}

/** A spreadsheet or text the employee added. */
export interface DocumentSummary {
  id: string;
  title: string;
  category: DocumentCategory;
  scope: DocumentScope;
  clientId: string | null;
  clientName: string | null;
  caseId: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  current: DocumentVersion;
  versionCount: number;
  /** Whether Deskfolk can look things up in this file, or needs the employee to say what a column means. */
  columnStatus: ColumnStatus;
  /** How many days old the data is, in the employee's calendar. */
  ageDays: number;
  /** How often the employee updates it, in days; 0 when they never want to be asked. */
  updateDays: number;
  /** Older than that, or a connected system that has stopped answering. */
  outdated: boolean;
}

/** A new file that looks like a later copy of a list already in use. It is not used until the employee answers. */
export interface NewerCopyQuestion {
  document: DocumentSummary;
  earlier: { id: string; title: string };
}

export interface DocumentRow {
  sheet: string | null;
  rowNo: number;
  cells: Record<string, string>;
}

export interface DocumentChunk {
  ordinal: number;
  locator: string;
  text: string;
}

export interface DocumentContent {
  version: DocumentVersion;
  title: string;
  columns: string[];
  rows: DocumentRow[];
  chunks: DocumentChunk[];
  totalRows: number;
}

export interface ActivityEvent {
  id: number;
  at: string;
  caseId: string | null;
  caseTitle: string | null;
  clientId: string | null;
  actor: 'employee' | 'system' | AssistantId;
  kind: string;
  summary: string;
}

export interface TaskProposal {
  title: string;
  assignee: string | null;
  dueAt: string | null;
  dueNote: string | null;
  ambiguous: boolean;
}

export interface AssistantView {
  id: AssistantId;
  room: RoomId;
  paused: boolean;
  activity: 'idle' | 'working' | 'waiting' | 'error' | 'paused';
  step: string | null;
  activeRun: Run | null;
  activeCaseTitle: string | null;
  recentRuns: Run[];
  completedToday: number;
}

export interface RoomSignal {
  room: RoomId;
  /** Count of items that need the employee in this room right now. */
  attention: number;
  label: string | null;
}

export interface BriefingItem {
  kind: 'overdue' | 'due-today' | 'review' | 'send' | 'conflict' | 'blocked' | 'waiting' | 'follow-up' | 'task' | 'unfinished' | 'mail' | 'reply' | 'data';
  priority: 'high' | 'normal';
  title: string;
  detail: string | null;
  caseId: string | null;
  reminderId: string | null;
  taskId: string | null;
  /** The Inbox conversation to open, for e-mails nobody has started on. */
  mailId?: string;
  /** The Google Chat conversation to open in the Inbox. */
  chatId?: string;
  /** The list in the Library that needs a newer copy. */
  documentId?: string;
}

export interface Briefing {
  forDate: string;
  generatedAt: string;
  /** First name; empty until the employee has filled in their profile. */
  greetingName: string;
  partOfDay: 'morning' | 'afternoon' | 'evening';
  /** Deterministic sentences built from persisted work only. */
  headline: string[];
  sections: { id: 'high' | 'inbox' | 'review' | 'followups' | 'tasks' | 'data' | 'waiting'; items: BriefingItem[] }[];
  suggestedNext: BriefingItem | null;
  total: number;
}

export interface Automation {
  id: string;
  kind: 'morning-briefing' | 'overdue-followups' | 'weekly-summary' | 'stale-sources';
  enabled: boolean;
  localTime: string;
  weekday: number | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'ok' | 'failed' | null;
  lastSummary: string | null;
  lastError: string | null;
  history: { at: string; status: 'ok' | 'failed'; summary: string | null; error: string | null }[];
}

export interface SearchHit {
  kind: 'case' | 'client' | 'document' | 'memory' | 'message' | 'task';
  refId: string;
  title: string;
  snippet: string;
  caseId: string | null;
  clientId: string | null;
}

export interface RuntimeHealthCheck {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'unknown' | 'info';
  detail: string;
  /** Whether this was technically verified by the app, or is a policy only IT can confirm. */
  basis: 'verified' | 'needs-it-confirmation';
  action: string | null;
}

/** What produces language: the offline demo, Claude directly, the employee's own Claude app, or a dedicated OpenClaw gateway. */
export type RuntimeName = 'demo' | 'claude' | 'claude-app' | 'openclaw';

export interface RuntimeStatus {
  runtime: RuntimeName;
  ready: boolean;
  model: string | null;
  inferenceLocation: 'this-computer' | 'remote-provider' | 'none' | 'unknown';
  summary: string;
  checks: RuntimeHealthCheck[];
  /** The employee's Claude app has an older add-on, which still works but can do less. */
  addOnOutdated?: boolean;
  checkedAt: string;
}

export interface UsageSummary {
  today: { requests: number; inputTokens: number; outputTokens: number };
  month: { requests: number; inputTokens: number; outputTokens: number };
  dailyLimit: number;
  failedToday: number;
  /** Estimated from list prices, in nano-dollars. Null when the runtime has no known prices. */
  monthCostNanoUsd: number | null;
  /** This month, per model, most requests first. */
  byModel: { model: string; label: string; requests: number; costNanoUsd: number | null }[];
}

export interface ClientBriefing {
  clientId: string;
  clientName: string;
  generatedAt: string;
  /** True when a memory this briefing relied on was changed or forgotten afterwards. */
  stale: boolean;
  headline: string;
  openCases: { id: string; title: string; status: CaseStatus; nextAction: string }[];
  lastContact: { at: string; direction: 'inbound' | 'outbound'; excerpt: string } | null;
  commitments: { title: string; dueAt: string | null }[];
  decisions: string[];
  outstanding: string[];
  memory: { category: string; value: string }[];
}

export type MailboxDraftStatus = 'creating' | 'in-mailbox' | 'uncertain' | 'gone' | 'deleted' | 'replaced' | 'sent';

/** An approved reply placed in the employee's own mailbox as a draft. */
export interface MailboxDraft {
  id: string;
  caseId: string;
  approvalId: string;
  draftVersionId: string;
  provider: 'gmail';
  account: string;
  recipient: string;
  status: MailboxDraftStatus;
  /** Whether it answers inside the client's conversation instead of starting a new one. */
  inConversation: boolean;
  /** True while the mailbox draft holds exactly the currently approved version. */
  matchesApproval: boolean;
  createdAt: string;
  updatedAt: string;
  checkedAt: string | null;
}

/** One client e-mail, as read from Gmail. Plain text only. */
export interface InboxMail {
  id: string;
  senderName: string | null;
  senderEmail: string;
  receivedAt: string;
  body: string;
  /** Part of the text was too long or could not be read. */
  truncated: boolean;
  /** Older messages quoted below the text were left out. */
  quotedLeftOut: boolean;
  /** Names only. Deskfolk does not open attachments. */
  attachments: string[];
  /** Finds the message in Gmail. */
  messageId: string | null;
}

/** A conversation waiting in the Inbox: the client's messages nobody has answered or started work on. */
export interface InboxItem {
  /** The newest message; commands take this id and act on the whole conversation. */
  id: string;
  subject: string;
  client: { id: string; name: string } | null;
  senderName: string | null;
  senderEmail: string;
  receivedAt: string;
  /** Oldest first. */
  mails: InboxMail[];
  /** Open cases this may belong to, best match first. */
  suggestedCases: { id: string; title: string; sameConversation: boolean }[];
}

export interface InboxView {
  state: 'off' | 'not-connected' | 'no-permission' | 'ready';
  account: string | null;
  checkedAt: string | null;
  checking: boolean;
  /** Why the last check failed, in the employee's language. */
  error: string | null;
  /** More e-mails are waiting in Gmail than one check reads. */
  moreToCome: boolean;
  /** Whether the "Deskfolk" label exists in Gmail; null until the first check. */
  labelFound: boolean | null;
  hidden: number;
  items: InboxItem[];
}

export type ChatKind = 'direct' | 'group' | 'space';

/** A Google Chat conversation the employee is in. Listed by name only, so they can choose which ones Deskfolk may read. */
export interface AvailableChat {
  id: string;
  name: string | null;
  kind: ChatKind;
  /** People outside the company may take part. */
  external: boolean;
  lastActiveAt: string | null;
}

export interface ChosenChat {
  id: string;
  name: string | null;
  kind: ChatKind;
  external: boolean;
  /** A chat with a client is answered in a case; what colleagues say can be added to one. */
  who: 'client' | 'colleagues';
  client: { id: string; name: string } | null;
  /** Set to colleagues, but it looks like a chat with this client. Asked until the employee answers. */
  looksLike: { id: string; name: string } | null;
  /** Why this one chat could not be read, in the employee's language. */
  error: string | null;
}

export interface ChatLine {
  id: string;
  senderName: string | null;
  own: boolean;
  /** Can be started on, added to a case or marked as done. The others are shown as context. */
  waiting: boolean;
  text: string;
  truncated: boolean;
  /** Names only. Deskfolk does not open attachments. */
  attachments: string[];
  sentAt: string;
}

/** A chosen chat with messages nobody has dealt with in Deskfolk. */
export interface ChatItem {
  chat: ChosenChat;
  /** Whether there is a page to open in Google Chat. */
  canOpen: boolean;
  /** Oldest first. */
  lines: ChatLine[];
  newestAt: string;
  /** The employee, or for a client a colleague, wrote in Google Chat afterwards. */
  answered: boolean;
  /** The chat holds more messages than one check reads. */
  more: boolean;
  /** Cases the messages may belong to, best match first. */
  cases: { id: string; title: string; likely: boolean }[];
}

export interface ChatView {
  state: 'off' | 'not-connected' | 'no-permission' | 'ready';
  checkedAt: string | null;
  checking: boolean;
  /** Why the last check failed, in the employee's language. */
  error: string | null;
  chosen: ChosenChat[];
  items: ChatItem[];
}

/** Something a colleague wrote in Google Chat. It is used in a reply only after the employee confirms it. */
export interface ColleagueNote {
  id: string;
  caseId: string;
  author: string;
  chatName: string | null;
  saidAt: string;
  /** What the employee had written just before, when it is known. */
  question: string | null;
  /** The message as it was written. */
  original: string;
  /** The wording the employee confirmed; the original until then. */
  text: string;
  /** The missing fact this answers. */
  answers: string | null;
  answersLabel: string | null;
  status: 'unconfirmed' | 'confirmed' | 'dismissed';
  /** The best guess at the missing fact, for a note that is not confirmed yet. */
  suggestedAnswer: string | null;
  /** Says "today" or "tomorrow", which means another day once time has passed. */
  relativeDay: boolean;
  /** A reply that could contain it has been sent. */
  used: boolean;
}

/** What is known about the e-mail behind a message in a case. */
export interface CaseMail {
  caseMessageId: string;
  receivedAt: string;
  truncated: boolean;
  quotedLeftOut: boolean;
  attachments: string[];
  messageId: string | null;
}

/** Only the employee can say who a message is from when no known address does. */
export interface ClientQuestion {
  /** The client the case has for now, found by name alone. Nothing is approved until the employee confirms it. */
  guess: { id: string; name: string } | null;
  /** Who wrote it, as far as the message says. */
  company: string | null;
  name: string | null;
  email: string | null;
  /** Other clients it might be. Nothing is matched by similarity. */
  similar: { id: string; name: string }[];
}

export interface CaseDetail {
  summary: CaseSummary;
  /** Lists this reply was built from that are older than the employee wants them to be. */
  outdatedSources: { id: string; title: string; ageDays: number }[];
  /** Lists a reply like this needs that nothing can be looked up in yet. */
  missingLists: DocumentCategory[];
  client: Client | null;
  /** Who is this message from? Null when that is known. */
  clientQuestion: ClientQuestion | null;
  contacts: Contact[];
  messages: Message[];
  /** Ids of messages the employee gave to their Claude app, which passed them on. */
  viaClaudeApp: string[];
  facts: Fact[];
  conflicts: Conflict[];
  drafts: DraftVersion[];
  approvals: Approval[];
  tasks: Task[];
  reminders: Reminder[];
  documents: DocumentSummary[];
  runs: Run[];
  timeline: ActivityEvent[];
  memoryProposals: MemoryFact[];
  notes: { text: string; meetingDate: string | null; summary: string | null } | null;
  documentSummary: { title: string; summary: string; keyPoints: string[] } | null;
  refusedSources: string[];
  /** Whether the current draft may be copied right now (an approval matches it exactly). */
  canCopy: boolean;
  /** Whether it was copied since it was approved. What is left is then to send it. */
  copied: boolean;
  /** Who the reply goes to. Part of what is approved. */
  replyTo: Contact | null;
  /** The latest mailbox draft for this case, if any. */
  mailboxDraft: MailboxDraft | null;
  /** The e-mails behind this case's messages, when they came from Gmail. */
  mails: CaseMail[];
  /** The Google Chat conversation the client wrote in last. The reply is then a chat message. */
  chat: { id: string; name: string | null; canOpen: boolean } | null;
  /** What colleagues said in Google Chat about this case. */
  colleagueNotes: ColleagueNote[];
  /** Whether a Gmail draft of the current text would answer inside the client's conversation. Null when there is none. */
  repliesInConversation: boolean | null;
  /** Answers from the client nobody has dealt with yet. No assistant reads them until the employee asks. */
  unreadReply: { count: number; unsentDraft: boolean } | null;
  /** Made-up data to try Deskfolk with. Nobody receives this reply, and all of it can be removed. */
  example: boolean;
}

export interface CaptureAnalysis {
  kind: 'message' | 'notes' | 'reminder' | 'question' | 'unknown';
  /** Null for a message nobody has read yet: what it asks for is then decided when it is read. */
  suggestedWorkflow: WorkflowKind | null;
  title: string;
  language: Language;
  /** What the assistant understood, in one or two sentences. */
  understood: string;
  /** Matched by nothing when the employee chose the client. */
  client: { id: string; name: string; matchedBy: 'email' | 'company-name' | null } | null;
  /** A client named in the message that does not exist yet. Offered for creation, never auto-created. */
  newClient: { name: string; contactName: string | null; contactEmail: string | null } | null;
  similarClients: { id: string; name: string }[];
  reminder: { title: string; local: string; rule: string | null; recurring: boolean; ambiguity: string | null } | null;
  /** `about: 'app'` explains Deskfolk itself; `records` comes from the employee's own work and files. */
  answer: { title: string; items: BriefingItem[]; about: 'records' | 'app' } | null;
  /** Focused questions to ask before starting, at most two. */
  questions: string[];
  /** Source categories this workflow needs that are not available yet. */
  missingSources: DocumentCategory[];
}

/** What can be said about a text while it is still in the box, on this computer and without an AI. */
export interface CaptureGlance {
  kind: CaptureAnalysis['kind'];
  /** Who seems to have written it. The employee sees this before anything starts. */
  client: CaptureAnalysis['client'];
}

/** What became of a message the employee wants answered. */
export type MessageStart =
  | { outcome: 'opened' | 'added' | 'already-here'; summary: CaseSummary }
  /** This client has open cases. Only the employee knows whether the message belongs to one of them. */
  | { outcome: 'which-case'; client: string; cases: CaseSummary[] }
  /** No client wrote this, as far as Deskfolk can tell. Nothing was started. */
  | { outcome: 'ask'; analysis: CaptureAnalysis };
