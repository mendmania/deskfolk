import type { Contact } from '../contracts/domain.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';

/**
 * Who a reply goes to: the contact who wrote last, otherwise the client's main
 * contact. Always a contact saved for this client, never an address that only
 * appears in a message. Approvals, drafts and greetings all ask here.
 */
export function replyContact(cases: CaseService, clients: ClientService, caseId: string): Contact | null {
  const { clientId } = cases.get(caseId);
  if (!clientId) return null;
  const contacts = clients.contacts(clientId);
  const writer = (cases.latestInbound(caseId)?.senderEmail ?? cases.context(caseId).understanding?.senderEmail)?.trim().toLowerCase();
  return contacts.find((contact) => writer !== undefined && contact.email?.toLowerCase() === writer) ?? contacts[0] ?? null;
}

/** For greetings. "Demo, Mira" is how some mail programs write a name; an address is not a name. */
export function firstName(name: string | null | undefined): string | null {
  const full = name?.trim() ?? '';
  if (full === '' || full.includes('@')) return null;
  const swapped = /^\S+,\s*(\S.*)$/.exec(full);
  return (swapped?.[1] ?? full).split(/[\s,]+/)[0] || null;
}
