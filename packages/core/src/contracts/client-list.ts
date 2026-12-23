import { z } from 'zod';
import type { Language } from './domain.ts';

/** The most rows of a client list read at once. */
export const MAX_CLIENT_ROWS = 5000;

/** Which column of a spreadsheet holds what. Nothing else in the file is kept. */
export interface ClientListColumns {
  name: string | null;
  contact: string | null;
  email: string | null;
  language: string | null;
}

export const clientListRowSchema = z.strictObject({
  name: z.string().max(160),
  contact: z.string().max(120),
  email: z.string().max(200),
  language: z.string().max(40),
});
export type ClientListRow = z.infer<typeof clientListRowSchema>;

/** A spreadsheet the employee chose, as read. Not stored. */
export interface ClientListFile {
  filename: string;
  columns: string[];
  rows: Record<string, string>[];
  /** Rows in the file; more than `rows` holds when the file is very long. */
  total: number;
  guess: ClientListColumns;
}

export interface PlannedClient {
  name: string;
  /** Set when this client is already in Deskfolk. */
  clientId: string | null;
  language: Language | null;
  contacts: { name: string; email: string | null }[];
  /** A client with nearly the same name, already here or earlier in the file. The employee decides whether it is another one. */
  similarTo: string | null;
}

/** What adding a list would do. */
export interface ClientPlan {
  fresh: PlannedClient[];
  similar: PlannedClient[];
  /** Clients already here, with only the contacts that are new. */
  known: PlannedClient[];
  /** Rows and cells that could not be used. */
  left: { noName: number; badEmail: number; takenEmail: number };
}
