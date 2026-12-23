import type { ClientListColumns, ClientListRow, ClientPlan, PlannedClient } from '../contracts/client-list.ts';
import type { Language } from '../contracts/domain.ts';
import { foldText } from './cells.ts';
import { companyKey } from './matching.ts';

/**
 * Turns a spreadsheet of clients into clients and contacts.
 *
 * Nothing here is stored: the result is shown to the employee first. A name
 * that only resembles an existing client is left for them to decide.
 */

const NAMES: Record<keyof ClientListColumns, string[]> = {
  name: ['client', 'client name', 'customer', 'customer name', 'company', 'company name', 'account', 'account name', 'klienti', 'klient', 'emri i klientit', 'emri klientit', 'kompania', 'emri i kompanise', 'firma', 'emri i firmes', 'partneri', 'bleresi', 'biznesi', 'emri i biznesit', 'shitesi', 'seller', 'shop', 'dyqani', 'organization', 'organisation', 'name', 'emri', 'emertimi'],
  contact: ['contact', 'contact name', 'contact person', 'main contact', 'primary contact', 'person', 'full name', 'kontakti', 'personi kontaktues', 'personi i kontaktit', 'emri i kontaktit', 'emri dhe mbiemri', 'emri mbiemri', 'perfaqesuesi', 'pergjegjesi'],
  email: ['email', 'e mail', 'mail', 'email address', 'e mail address', 'contact email', 'client email', 'company email', 'emaili', 'e maili', 'adresa e emailit', 'adresa elektronike', 'posta elektronike', 'email i klientit', 'emaili i kontaktit'],
  language: ['language', 'preferred language', 'gjuha', 'gjuha e preferuar'],
};

/** The columns that are unmistakably meant. Anything else the employee chooses. */
export function guessClientColumns(columns: readonly string[]): ClientListColumns {
  const taken = new Set<string>();
  const find = (names: string[]): string | null => {
    for (const name of names) {
      const hit = columns.find((column) => !taken.has(column) && foldText(column.replace(/[_\-.]+/g, ' ')).replace(/\s+/g, ' ').trim() === name);
      if (hit) {
        taken.add(hit);
        return hit;
      }
    }
    return null;
  };
  const email = find(NAMES.email);
  const contact = find(NAMES.contact);
  const language = find(NAMES.language);
  return { name: find(NAMES.name), contact, email, language };
}

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:".]{2,}$/;

/** The first address in a cell; people write "a@x.com; b@x.com" and "Mira <a@x.com>". */
function addressIn(cell: string): string | null {
  return cell.split(/[\s,;<>]+/).find((part) => ADDRESS.test(part))?.toLowerCase() ?? null;
}

function languageIn(cell: string): Language | null {
  const word = foldText(cell).trim();
  if (['sq', 'al', 'alb', 'albanian', 'shqip', 'shqipe'].includes(word)) return 'sq';
  if (['en', 'eng', 'english', 'anglisht', 'angleze'].includes(word)) return 'en';
  return null;
}

export interface KnownClient {
  id: string;
  name: string;
  emails: string[];
}

export function planClients(rows: readonly ClientListRow[], known: readonly KnownClient[]): ClientPlan {
  const owner = new Map(known.flatMap((client) => client.emails.map((email) => [email.toLowerCase(), foldName(client.name)] as const)));
  const byName = new Map(known.map((client) => [foldName(client.name), client]));
  const planned = new Map<string, PlannedClient>();
  /** The first client seen under each look-alike name, whether already here or earlier in the file. */
  const lookalikes = new Map(known.map((client) => [companyKey(client.name), client.name]));
  const left = { noName: 0, badEmail: 0, takenEmail: 0 };

  for (const row of rows) {
    const name = row.name.replace(/\s+/g, ' ').trim();
    if (!name) {
      if (row.contact.trim() || row.email.trim()) left.noName += 1;
      continue;
    }
    const key = foldName(name);
    const existing = byName.get(key) ?? null;
    let entry = planned.get(key);
    if (!entry) {
      const similarTo = existing ? null : (lookalikes.get(companyKey(name)) ?? null);
      if (!existing && !similarTo) lookalikes.set(companyKey(name), name);
      entry = { name: existing?.name ?? name, clientId: existing?.id ?? null, language: null, contacts: [], similarTo };
      planned.set(key, entry);
    }
    entry.language ??= languageIn(row.language);

    let email = addressIn(row.email);
    if (!email && row.email.trim()) left.badEmail += 1;
    const holder = email ? owner.get(email) : undefined;
    if (email && holder !== undefined) {
      // The address decides whose e-mail it is, so it can belong to one client only.
      if (holder !== key) left.takenEmail += 1;
      email = null;
      if (holder === key) continue;
    }
    const contact = row.contact.replace(/\s+/g, ' ').trim();
    if (!contact && !email) continue;
    if (!email && entry.contacts.some((other) => foldName(other.name) === foldName(contact))) continue;
    if (email) owner.set(email, key);
    entry.contacts.push({ name: contact || entry.name, email });
  }

  const all = [...planned.values()];
  return {
    fresh: all.filter((entry) => !entry.clientId && !entry.similarTo),
    similar: all.filter((entry) => entry.similarTo !== null),
    // For a client already here only an address is news; a bare name may be the same person written differently.
    known: all.filter((entry) => entry.clientId !== null).map((entry) => ({ ...entry, contacts: entry.contacts.filter((contact) => contact.email !== null) })),
    left,
  };
}

function foldName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}
