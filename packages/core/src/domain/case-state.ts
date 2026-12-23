import type { CaseStatus, RunStatus } from '../contracts/domain.ts';
import { LocalizedError } from '../i18n/index.ts';

/**
 * Business status of a case. Kept deliberately separate from the technical
 * status of an execution run: a failed run does not fail the case.
 */
const CASE_TRANSITIONS: Record<CaseStatus, readonly CaseStatus[]> = {
  new: ['in_progress', 'waiting_for_information', 'blocked', 'awaiting_review', 'cancelled', 'completed'],
  in_progress: ['waiting_for_information', 'blocked', 'awaiting_review', 'waiting_for_customer', 'completed', 'cancelled'],
  waiting_for_information: ['in_progress', 'blocked', 'awaiting_review', 'completed', 'cancelled'],
  blocked: ['in_progress', 'waiting_for_information', 'awaiting_review', 'completed', 'cancelled'],
  awaiting_review: ['in_progress', 'blocked', 'waiting_for_information', 'approved_for_copy', 'completed', 'cancelled'],
  // Approval never implies sending: the only way forward is the employee confirming they sent it.
  approved_for_copy: ['awaiting_review', 'in_progress', 'blocked', 'waiting_for_customer', 'completed', 'cancelled'],
  waiting_for_customer: ['follow_up_due', 'in_progress', 'completed', 'cancelled'],
  follow_up_due: ['in_progress', 'waiting_for_customer', 'awaiting_review', 'completed', 'cancelled'],
  completed: ['in_progress'],
  cancelled: ['in_progress'],
};

const RUN_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  queued: ['running', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled', 'interrupted', 'waiting_for_input', 'queued'],
  waiting_for_input: ['running', 'queued', 'cancelled'],
  interrupted: ['queued', 'cancelled', 'failed'],
  succeeded: [],
  failed: ['queued'],
  cancelled: [],
};

export class InvalidTransitionError extends LocalizedError {
  constructor(kind: string, from: string, to: string) {
    super('This {kind} cannot move from "{from}" to "{to}".', { kind, from: from.replace(/_/g, ' '), to: to.replace(/_/g, ' ') });
    this.name = 'InvalidTransitionError';
  }
}

export function canMoveCase(from: CaseStatus, to: CaseStatus): boolean {
  return from === to || CASE_TRANSITIONS[from].includes(to);
}

export function assertCaseMove(from: CaseStatus, to: CaseStatus): void {
  if (!canMoveCase(from, to)) throw new InvalidTransitionError('case', from, to);
}

export function canMoveRun(from: RunStatus, to: RunStatus): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}

export function assertRunMove(from: RunStatus, to: RunStatus): void {
  if (!canMoveRun(from, to)) throw new InvalidTransitionError('run', from, to);
}

export const OPEN_CASE_STATUSES: readonly CaseStatus[] = [
  'new',
  'in_progress',
  'waiting_for_information',
  'blocked',
  'awaiting_review',
  'approved_for_copy',
  'waiting_for_customer',
  'follow_up_due',
];

export function isOpen(status: CaseStatus): boolean {
  return OPEN_CASE_STATUSES.includes(status);
}
