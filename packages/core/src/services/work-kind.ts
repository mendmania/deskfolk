import type { Language, WorkflowKind } from '../contracts/domain.ts';
import type { RoleId } from '../contracts/profile.ts';
import { ROLE_TEMPLATES } from '../contracts/roles.ts';
import { phrase } from '../i18n/index.ts';
import type { Understanding } from '../runtime/types.ts';

/** The kind of work a message asks for, once it has been read. */
export function workflowFor(understanding: Understanding, role: RoleId): WorkflowKind {
  const allowed = ROLE_TEMPLATES[role].workflows;
  const wanted: WorkflowKind = understanding.intent === 'quote' ? 'quote-reply' : understanding.intent === 'order-status' ? 'order-status-reply' : 'general-reply';
  // Any role may still handle any message; the template only sets what is suggested first.
  return allowed.includes(wanted) || wanted !== 'general-reply' ? wanted : 'general-reply';
}

const forClient = (client: string | null) => (client ? ` \u2014 ${client}` : '');

/** The same title once somebody else turns out to be the client. One the employee wrote stays as it is. */
export function renamedFor(title: string, before: string | null, client: string): string {
  const ending = forClient(before);
  return ending && title.endsWith(ending) ? title.slice(0, -ending.length) + forClient(client) : title;
}

/** Case titles are the employee's own records, so they follow the interface language. */
export function titleFor(understanding: Understanding, client: string | null, language: Language): string {
  const who = forClient(client);
  const item = understanding.items[0];
  if (understanding.intent === 'quote' && item) {
    const more = new Set(understanding.items.map((entry) => entry.identifier)).size - 1;
    const rest = more > 0 ? (language === 'sq' ? ` dhe ${more} të tjera` : ` and ${more} more`) : '';
    return `${language === 'sq' ? 'Ofertë' : 'Quote'}: ${item.quantity ?? ''} ${item.identifier}`.replace(/\s+/g, ' ').trim() + rest + who;
  }
  if (understanding.intent === 'order-status' && understanding.orderIds[0]) {
    const id = understanding.orderIds[0];
    return (language === 'sq' ? `Porosia ${id}: statusi i dorëzimit` : `Order ${id}: delivery status`) + who;
  }
  return (understanding.subject ?? understanding.summary.slice(0, 60)) + who;
}

export const OBJECTIVES: Record<WorkflowKind, string> = {
  'quote-reply': phrase('Answer the client\u2019s price and availability request with evidence.'),
  'order-status-reply': phrase('Tell the client the verified status of their order.'),
  'general-reply': phrase('Prepare a reply for review.'),
  'meeting-notes': phrase('Summarise the meeting and agree the follow-up tasks.'),
  'document-summary': phrase('Summarise the selected document.'),
  'client-briefing': phrase('Understand where things stand with this client.'),
  'personal-task': phrase('Personal task.'),
};
