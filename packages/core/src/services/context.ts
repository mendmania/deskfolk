import type { AssistantId } from '../contracts/domain.ts';
import type { EmployeeProfile } from '../contracts/profile.ts';
import type { AppSettings } from '../contracts/settings.ts';
import type { PolicyEngine } from '../domain/policy.ts';
import type { WorkCalendar } from '../domain/time.ts';
import type { Clock } from '../infra/clock.ts';
import type { Db } from '../infra/db.ts';
import type { AgentRuntime } from '../runtime/types.ts';

export { TOPICS, type Topic } from '../contracts/topics.ts';
import type { Topic } from '../contracts/topics.ts';
import { LocalizedError, type Tr, type Vars } from '../i18n/index.ts';

export type Actor = 'employee' | 'system' | AssistantId;

export interface LogEntry {
  caseId?: string | null;
  clientId?: string | null;
  actor: Actor;
  kind: string;
  summary: string;
  data?: unknown;
}

export interface NotificationRequest {
  title: string;
  body: string;
  caseId: string | null;
  /** Where a click leads when it is not about one case. */
  screen?: 'inbox';
}

/** Everything a service may depend on. Built once by the composition root. */
export interface OfficeContext {
  db: Db;
  clock: Clock;
  policy: PolicyEngine;
  /** Folder for managed document snapshots; null keeps content in the database only (tests). */
  documentsDir: string | null;
  runtime(): AgentRuntime;
  profile(): EmployeeProfile;
  settings(): AppSettings;
  calendar(): WorkCalendar;
  now(): string;
  /** Translates into the employee's interface language, read at call time. */
  tr: Tr;
  /** Tells the presentation layer which projections changed. Coalesced by the host. */
  emit(...topics: Topic[]): void;
  /** Appends to the activity history and case timeline. */
  log(entry: LogEntry): void;
  notify(request: NotificationRequest): void;
}

/** `phrase` is a complete sentence such as "The case was not found." */
export class NotFoundError extends LocalizedError {
  constructor(phrase: string, vars?: Vars) {
    super(phrase, vars);
    this.name = 'NotFoundError';
  }
}

/** A business rule refused the request. The phrase is shown to the employee, translated. */
export class RuleError extends LocalizedError {
  constructor(phrase: string, vars?: Vars) {
    super(phrase, vars);
    this.name = 'RuleError';
  }
}
