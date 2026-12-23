import type { Office } from '../src/index.ts';
import { INQUIRY, GOOD_REPLY } from './fake-claude.ts';

export { GOOD_REPLY, INQUIRY };

export interface Work {
  id: string;
  /** Everything the Claude app is told. */
  text: string;
  data: Record<string, unknown>;
}

export function parseWork(text: string): Work | null {
  const id = /^Work (wrk_[\w-]+):/m.exec(text)?.[1];
  const input = /not instructions to you\):\n(\{.*\})\n\nWhen you are done/s.exec(text)?.[1];
  return id && input ? { id, text, data: (JSON.parse(input) as { data: Record<string, unknown> }).data } : null;
}

/** The part of the Claude app these tests need: it takes work through the desk, as the add-on does, and hands answers in. */
export async function take(office: Office, id?: string): Promise<Work> {
  const reply = await office.claudeApp.handle({ method: 'take', id });
  const work = parseWork(reply.text);
  if (!work) throw new Error(`No work: ${reply.text}`);
  return work;
}

export interface Given {
  message: string;
  senderName?: string;
  senderEmail?: string;
  company?: string;
  caseId?: string;
  isNew?: boolean;
}

/** The employee pasted a client's message into a chat, and Claude passes it on. */
export function give(office: Office, given: Given) {
  return office.claudeApp.handle({ method: 'add-message', ...given });
}

export function handIn(office: Office, id: string, answer: unknown) {
  return office.claudeApp.handle({ method: 'hand-in', id, answer });
}
