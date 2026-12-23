import type { Db } from './db.ts';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Append-only list. Never edit a shipped migration: add a new one.
 * Column names are camelCase on purpose so rows map to DTOs without a
 * translation layer.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE workspace (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('demo','live')),
  profile TEXT NOT NULL,
  onboardedAt TEXT,
  createdAt TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  preferredLanguage TEXT,
  communicationNotes TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE UNIQUE INDEX clients_name ON clients (name COLLATE NOCASE);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  clientId TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  role TEXT,
  isPrimary INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX contacts_client ON contacts (clientId);
CREATE INDEX contacts_email ON contacts (email COLLATE NOCASE);

CREATE TABLE cases (
  id TEXT PRIMARY KEY,
  clientId TEXT REFERENCES clients(id),
  title TEXT NOT NULL,
  objective TEXT NOT NULL DEFAULT '',
  workflow TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  dueAt TEXT,
  assistantId TEXT NOT NULL,
  nextAction TEXT NOT NULL DEFAULT '',
  context TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  closedAt TEXT
);
CREATE INDEX cases_status ON cases (status, updatedAt);
CREATE INDEX cases_client ON cases (clientId, updatedAt);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  senderName TEXT,
  senderEmail TEXT,
  subject TEXT,
  body TEXT NOT NULL,
  language TEXT,
  at TEXT NOT NULL,
  sentConfirmedAt TEXT,
  draftVersionId TEXT
);
CREATE INDEX messages_case ON messages (caseId, at);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  clientId TEXT,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  data TEXT
);
CREATE INDEX events_case ON events (caseId, id);
CREATE INDEX events_at ON events (at);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('organization','client','case')),
  clientId TEXT REFERENCES clients(id),
  caseId TEXT REFERENCES cases(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX documents_scope ON documents (status, category, scope, clientId);

CREATE TABLE document_versions (
  id TEXT PRIMARY KEY,
  documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  versionNo INTEGER NOT NULL,
  filename TEXT NOT NULL,
  fileType TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  sizeBytes INTEGER NOT NULL,
  importedAt TEXT NOT NULL,
  effectiveDate TEXT,
  extractionStatus TEXT NOT NULL,
  extractionNote TEXT,
  warnings TEXT NOT NULL DEFAULT '[]',
  columns TEXT NOT NULL DEFAULT '[]',
  storedName TEXT,
  isCurrent INTEGER NOT NULL DEFAULT 1,
  UNIQUE (documentId, versionNo)
);
CREATE INDEX document_versions_doc ON document_versions (documentId, isCurrent);

CREATE TABLE document_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  versionId TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  sheet TEXT,
  rowNo INTEGER NOT NULL,
  cells TEXT NOT NULL
);
CREATE INDEX document_rows_version ON document_rows (versionId, sheet, rowNo);

CREATE TABLE document_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  versionId TEXT NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  locator TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX document_chunks_version ON document_chunks (versionId, ordinal);

CREATE TABLE case_documents (
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  documentId TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  PRIMARY KEY (caseId, documentId)
);

CREATE TABLE facts (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  display TEXT NOT NULL,
  raw TEXT,
  unit TEXT NOT NULL,
  currency TEXT,
  status TEXT NOT NULL,
  detail TEXT,
  ordinal INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX facts_case ON facts (caseId, ordinal);

CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  factId TEXT NOT NULL REFERENCES facts(id) ON DELETE CASCADE,
  versionId TEXT REFERENCES document_versions(id),
  messageId TEXT REFERENCES messages(id) ON DELETE CASCADE,
  sheet TEXT,
  rowNo INTEGER,
  columnName TEXT,
  locator TEXT,
  quote TEXT NOT NULL,
  CHECK (versionId IS NOT NULL OR messageId IS NOT NULL)
);
CREATE INDEX evidence_fact ON evidence (factId);

CREATE TABLE conflicts (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  options TEXT NOT NULL,
  optionsFingerprint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','resolved','superseded')),
  chosenIndex INTEGER,
  note TEXT,
  createdAt TEXT NOT NULL,
  resolvedAt TEXT
);
CREATE INDEX conflicts_case ON conflicts (caseId, status);

CREATE TABLE draft_versions (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  versionNo INTEGER NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  language TEXT NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('assistant','employee')),
  note TEXT,
  runId TEXT,
  warnings TEXT NOT NULL DEFAULT '[]',
  isCurrent INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  UNIQUE (caseId, versionNo)
);
CREATE INDEX draft_versions_case ON draft_versions (caseId, isCurrent);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  actionType TEXT NOT NULL,
  draftVersionId TEXT NOT NULL REFERENCES draft_versions(id),
  fingerprint TEXT NOT NULL,
  sourceVersions TEXT NOT NULL,
  status TEXT NOT NULL,
  invalidationReason TEXT,
  acknowledged TEXT NOT NULL DEFAULT '[]',
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  decidedAt TEXT,
  snoozedUntil TEXT,
  policyVersion TEXT NOT NULL,
  note TEXT
);
CREATE INDEX approvals_status ON approvals (status, createdAt);
CREATE INDEX approvals_case ON approvals (caseId, status);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL CHECK (status IN ('proposed','open','done','cancelled')),
  dueAt TEXT,
  dueNote TEXT,
  assignee TEXT,
  origin TEXT NOT NULL,
  dedupeKey TEXT UNIQUE,
  createdAt TEXT NOT NULL,
  completedAt TEXT
);
CREATE INDEX tasks_status ON tasks (status, dueAt);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  assistantId TEXT NOT NULL,
  status TEXT NOT NULL,
  idempotencyKey TEXT NOT NULL UNIQUE,
  input TEXT NOT NULL DEFAULT '{}',
  step TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  maxAttempts INTEGER NOT NULL DEFAULT 2,
  timeoutMs INTEGER NOT NULL DEFAULT 60000,
  cancelRequested INTEGER NOT NULL DEFAULT 0,
  queuedAt TEXT NOT NULL,
  startedAt TEXT,
  finishedAt TEXT,
  error TEXT,
  runtimeName TEXT
);
CREATE INDEX runs_status ON runs (status, queuedAt);
CREATE INDEX runs_case ON runs (caseId, queuedAt);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  clientId TEXT REFERENCES clients(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  dueAt TEXT NOT NULL,
  localIntent TEXT NOT NULL,
  recurrence TEXT,
  status TEXT NOT NULL CHECK (status IN ('scheduled','due','done','cancelled')),
  dedupeKey TEXT NOT NULL UNIQUE,
  firedAt TEXT,
  cancelReason TEXT,
  createdAt TEXT NOT NULL,
  completedAt TEXT
);
CREATE INDEX reminders_due ON reminders (status, dueAt);
CREATE INDEX reminders_case ON reminders (caseId, status);

CREATE TABLE memory_facts (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('employee','client','case','organization')),
  clientId TEXT REFERENCES clients(id) ON DELETE CASCADE,
  caseId TEXT REFERENCES cases(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  value TEXT NOT NULL,
  sourceKind TEXT NOT NULL,
  sourceLabel TEXT,
  sourceQuote TEXT,
  sourceCaseId TEXT,
  sourceFingerprint TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('proposed','confirmed','dismissed')),
  sensitivity TEXT NOT NULL DEFAULT 'normal',
  expiresAt TEXT,
  lastUsedAt TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  -- A client-scoped memory must name its client; nothing else may.
  CHECK ((scope IN ('client','case')) = (clientId IS NOT NULL) OR scope = 'case')
);
CREATE INDEX memory_scope ON memory_facts (state, scope, clientId);
CREATE UNIQUE INDEX memory_source ON memory_facts (sourceFingerprint);

CREATE TABLE memory_tombstones (
  sourceFingerprint TEXT PRIMARY KEY,
  deletedAt TEXT NOT NULL
);

CREATE TABLE memory_uses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memoryId TEXT NOT NULL REFERENCES memory_facts(id) ON DELETE CASCADE,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  usedAt TEXT NOT NULL,
  purpose TEXT NOT NULL
);
CREATE INDEX memory_uses_memory ON memory_uses (memoryId);

CREATE TABLE automations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0,
  localTime TEXT NOT NULL,
  weekday INTEGER,
  lastRunAt TEXT,
  nextRunAt TEXT,
  lastStatus TEXT,
  lastSummary TEXT,
  lastError TEXT
);

CREATE TABLE automation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  automationId TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  slot TEXT NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  error TEXT,
  UNIQUE (automationId, slot)
);

CREATE TABLE model_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  runId TEXT,
  at TEXT NOT NULL,
  runtime TEXT NOT NULL,
  model TEXT,
  purpose TEXT NOT NULL,
  ok INTEGER NOT NULL,
  inputTokens INTEGER,
  outputTokens INTEGER,
  requestBytes INTEGER NOT NULL,
  durationMs INTEGER NOT NULL
);
CREATE INDEX model_usage_at ON model_usage (at);

CREATE TABLE assistant_state (
  assistantId TEXT PRIMARY KEY,
  paused INTEGER NOT NULL DEFAULT 0,
  updatedAt TEXT NOT NULL
);

CREATE TABLE summaries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  clientId TEXT REFERENCES clients(id) ON DELETE CASCADE,
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  memoryIds TEXT NOT NULL DEFAULT '[]',
  stale INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE INDEX summaries_ref ON summaries (kind, clientId, caseId);

CREATE VIRTUAL TABLE search_index USING fts5 (
  kind UNINDEXED,
  refId UNINDEXED,
  clientId UNINDEXED,
  caseId UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
`,
  },
  {
    version: 2,
    name: 'mailbox drafts',
    sql: `
-- One row per attempt to place an approved reply in the employee's mailbox as a draft.
-- Deskfolk never sends: these rows only track drafts the employee sends themselves.
CREATE TABLE mailbox_drafts (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  approvalId TEXT NOT NULL REFERENCES approvals(id),
  draftVersionId TEXT NOT NULL REFERENCES draft_versions(id),
  provider TEXT NOT NULL,
  account TEXT NOT NULL,
  recipient TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  providerDraftId TEXT,
  providerMessageId TEXT,
  status TEXT NOT NULL CHECK (status IN ('creating','in-mailbox','uncertain','gone','deleted','replaced','sent')),
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  checkedAt TEXT
);
CREATE UNIQUE INDEX mailbox_drafts_approval ON mailbox_drafts (approvalId);
CREATE INDEX mailbox_drafts_case ON mailbox_drafts (caseId, createdAt);
`,
  },
  {
    version: 3,
    name: 'model-cost',
    sql: `
ALTER TABLE model_usage ADD COLUMN level TEXT;
ALTER TABLE model_usage ADD COLUMN costNanoUsd INTEGER;
`,
  },
  {
    version: 4,
    name: 'column-setup',
    sql: `
ALTER TABLE documents ADD COLUMN columnSetup TEXT;
ALTER TABLE documents ADD COLUMN columnsFrom TEXT;
`,
  },
  {
    version: 5,
    name: 'api-sources',
    sql: `
CREATE TABLE api_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  auth TEXT NOT NULL CHECK (auth IN ('none','bearer','header')),
  headerName TEXT,
  recordPath TEXT,
  paging TEXT NOT NULL,
  everyMinutes INTEGER NOT NULL,
  documentId TEXT NOT NULL REFERENCES documents(id),
  records INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  lastTriedAt TEXT,
  lastOkAt TEXT,
  lastError TEXT
);
CREATE UNIQUE INDEX api_sources_document ON api_sources (documentId);
`,
  },
  {
    version: 6,
    name: 'inbox',
    sql: `
CREATE TABLE mail_messages (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  gmailId TEXT NOT NULL,
  threadId TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  status TEXT NOT NULL CHECK (status IN ('new','in-case','answered','hidden')),
  caseId TEXT REFERENCES cases(id) ON DELETE CASCADE,
  caseMessageId TEXT REFERENCES messages(id) ON DELETE CASCADE,
  senderName TEXT,
  senderEmail TEXT,
  subject TEXT,
  body TEXT,
  truncated INTEGER NOT NULL DEFAULT 0,
  quotedLeftOut INTEGER NOT NULL DEFAULT 0,
  attachments TEXT NOT NULL DEFAULT '[]',
  messageId TEXT,
  refs TEXT,
  receivedAt TEXT NOT NULL,
  storedAt TEXT NOT NULL,
  UNIQUE (account, gmailId)
);
CREATE INDEX mail_messages_thread ON mail_messages (account, threadId);
CREATE INDEX mail_messages_case ON mail_messages (caseId, receivedAt);
CREATE INDEX mail_messages_status ON mail_messages (account, status, receivedAt);
ALTER TABLE mailbox_drafts ADD COLUMN threadId TEXT;
ALTER TABLE mailbox_drafts ADD COLUMN inConversation INTEGER NOT NULL DEFAULT 0;
CREATE INDEX mailbox_drafts_thread ON mailbox_drafts (threadId);
`,
  },
  {
    version: 7,
    name: 'chats',
    sql: `
CREATE TABLE chat_spaces (
  id TEXT PRIMARY KEY,
  name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('direct','group','space')),
  external INTEGER NOT NULL DEFAULT 0,
  who TEXT NOT NULL CHECK (who IN ('client','colleagues')),
  clientId TEXT REFERENCES clients(id) ON DELETE CASCADE,
  url TEXT,
  handledUntil TEXT NOT NULL,
  more INTEGER NOT NULL DEFAULT 0,
  lastError TEXT,
  chosenAt TEXT NOT NULL,
  CHECK ((who = 'client') = (clientId IS NOT NULL))
);
CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  spaceId TEXT NOT NULL REFERENCES chat_spaces(id) ON DELETE CASCADE,
  googleId TEXT NOT NULL UNIQUE,
  threadId TEXT,
  senderName TEXT,
  senderEmail TEXT,
  own INTEGER NOT NULL,
  text TEXT NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0,
  attachments TEXT NOT NULL DEFAULT '[]',
  sentAt TEXT NOT NULL,
  handled INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX chat_messages_space ON chat_messages (spaceId, sentAt);
CREATE TABLE colleague_notes (
  id TEXT PRIMARY KEY,
  caseId TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  chatName TEXT,
  saidAt TEXT NOT NULL,
  question TEXT,
  original TEXT NOT NULL,
  text TEXT NOT NULL,
  answers TEXT,
  status TEXT NOT NULL CHECK (status IN ('unconfirmed','confirmed','dismissed')),
  createdAt TEXT NOT NULL,
  decidedAt TEXT,
  usedIn TEXT REFERENCES messages(id) ON DELETE SET NULL
);
CREATE INDEX colleague_notes_case ON colleague_notes (caseId, createdAt);
`,
  },
  {
    version: 8,
    name: 'chat-colleagues-confirmed',
    sql: `
ALTER TABLE chat_spaces ADD COLUMN sure INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 9,
    name: 'data-freshness',
    sql: `
ALTER TABLE documents ADD COLUMN updateDays INTEGER;
ALTER TABLE documents ADD COLUMN confirmedAt TEXT;
`,
  },
];

export function currentSchemaVersion(db: Db): number {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, appliedAt TEXT NOT NULL)',
  );
  return db.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations')?.v ?? 0;
}

/**
 * Applies pending migrations, each in its own transaction, and returns how
 * many ran. A database newer than this build is refused rather than guessed at.
 */
export function migrate(db: Db, nowIso: string): number {
  const current = currentSchemaVersion(db);
  const latest = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
  if (current > latest) {
    throw new Error(
      `This workspace was created by a newer Deskfolk (schema ${current}); this build understands up to ${latest}.`,
    );
  }
  const pending = MIGRATIONS.filter((m) => m.version > current);
  for (const migration of pending) {
    db.tx(() => {
      db.exec(migration.sql);
      db.run('INSERT INTO schema_migrations (version, name, appliedAt) VALUES (?, ?, ?)', [
        migration.version,
        migration.name,
        nowIso,
      ]);
    });
  }
  return pending.length;
}
