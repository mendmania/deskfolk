import { ASSISTANTS } from '@deskfolk/core/contracts';
import type { ActivityEvent, AssistantId, AssistantView, CaptureGlance, CaseStatus, DocumentCategory, RoomId, WorkflowKind } from '@deskfolk/core/contracts';
import type { Tone } from '../ui/feedback';
import type { Translate } from './i18n';

export const STATUS_TONE: Record<CaseStatus, Tone> = {
  new: 'neutral',
  in_progress: 'accent',
  waiting_for_information: 'attention',
  blocked: 'block',
  awaiting_review: 'attention',
  approved_for_copy: 'accent',
  waiting_for_customer: 'neutral',
  follow_up_due: 'attention',
  completed: 'ok',
  cancelled: 'neutral',
};

export function statusLabel(t: Translate, status: CaseStatus): string {
  const labels: Record<CaseStatus, string> = {
    new: t('New'),
    in_progress: t('In progress'),
    waiting_for_information: t('Needs information'),
    blocked: t('Needs your decision'),
    awaiting_review: t('Ready for review'),
    approved_for_copy: t('Approved, not sent'),
    waiting_for_customer: t('Waiting for client'),
    follow_up_due: t('Follow-up due'),
    completed: t('Completed'),
    cancelled: t('Cancelled'),
  };
  return labels[status];
}

export function roleLabel(t: Translate, id: AssistantId): string {
  const labels: Record<AssistantId, string> = {
    'chief-of-staff': t('Chief of staff'),
    research: t('Research analyst'),
    communication: t('Communication'),
    operations: t('Operations'),
    quality: t('Quality reviewer'),
    scheduling: t('Scheduling'),
  };
  return labels[id];
}

export function roleDescription(t: Translate, id: AssistantId): string {
  const labels: Record<AssistantId, string> = {
    'chief-of-staff': t('Reads each request, works out what is being asked and keeps your day in order.'),
    research: t('Looks things up in the sources you chose and does the arithmetic. Never guesses.'),
    communication: t('Writes replies in your tone and language, using only facts that have evidence.'),
    operations: t('Tracks what is still open and suggests the next practical step.'),
    quality: t('Checks every number, date and promise in a draft against the evidence.'),
    scheduling: t('Keeps reminders and follow-ups, and recovers them if the computer was off.'),
  };
  return labels[id];
}

export function roomLabel(t: Translate, id: RoomId): string {
  const labels: Record<RoomId, string> = {
    intake: t('Reception'),
    research: t('Library'),
    writing: t('Writing room'),
    review: t('Your office'),
    followup: t('Follow-up'),
    operations: t('Operations'),
  };
  return labels[id];
}

export function workflowLabel(t: Translate, kind: WorkflowKind): string {
  const labels: Record<WorkflowKind, string> = {
    'quote-reply': t('Price and availability reply'),
    'order-status-reply': t('Order status reply'),
    'general-reply': t('Reply to a message'),
    'meeting-notes': t('Meeting notes to tasks'),
    'document-summary': t('Summarise a document'),
    'client-briefing': t('Client briefing'),
    'personal-task': t('Personal task'),
  };
  return labels[kind];
}

export function categoryLabel(t: Translate, category: DocumentCategory): string {
  const labels: Record<DocumentCategory, string> = {
    'price-list': t('Price list'),
    'stock-list': t('Stock list'),
    'order-list': t('Order list'),
    'data-table': t('Table for questions'),
    'shipping-rates': t('Shipping rates'),
    policy: t('Policy'),
    template: t('Template'),
    correspondence: t('Correspondence'),
    other: t('Other'),
  };
  return labels[category];
}

/** Who did something, as the employee knows them: "You", an assistant's name, or Deskfolk itself. */
export function actorLabel(t: Translate, actor: ActivityEvent['actor']): string {
  if (actor === 'employee') return t('You');
  if (actor === 'system') return 'Deskfolk';
  return ASSISTANTS[actor].name;
}

export function activityLabel(t: Translate, view: AssistantView): string {
  switch (view.activity) {
    case 'working':
      return view.step ?? t('Working');
    case 'waiting':
      return view.step ?? t('Waiting to start');
    case 'error':
      return view.step ?? t('Could not finish');
    case 'paused':
      return t('Paused');
    case 'idle':
      return t('Nothing to do right now');
  }
}

export function filesAdded(t: Translate, n: number): string {
  return n === 1 ? t('1 file added') : t('{n} files added', { n });
}

/** How Deskfolk came to this client. Nothing to explain when the employee chose it. */
export function foundBy(t: Translate, { matchedBy }: NonNullable<CaptureGlance['client']>): string | undefined {
  if (matchedBy === null) return undefined;
  return matchedBy === 'email' ? t('Recognised from the sender’s e-mail address.') : t('Recognised by the name. Please check it.');
}
