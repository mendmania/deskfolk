import type { ClientListRow, ClientPlan } from '../contracts/client-list.ts';
import type { Client, Contact, Language } from '../contracts/domain.ts';
import { planClients } from '../domain/client-list.ts';
import { matchClientName, samePerson } from '../domain/matching.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { SearchService } from './search.ts';

type ContactRow = Omit<Contact, 'isPrimary'> & { isPrimary: number };

export interface NewClient {
  name: string;
  preferredLanguage?: Language | null;
  communicationNotes?: string;
  contact?: { name: string; email?: string | null; role?: string | null };
}

export interface ClientMatch {
  client: Client | null;
  contact: Contact | null;
  /** Clients with similar names. Shown for a human to choose; never auto-selected. */
  similar: Client[];
  matchedBy: 'email' | 'company-name' | null;
}

export class ClientService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly search: SearchService,
  ) {}

  list(): Client[] {
    return this.ctx.db.all<Client>('SELECT * FROM clients ORDER BY name COLLATE NOCASE');
  }

  get(id: string): Client {
    const client = this.ctx.db.get<Client>('SELECT * FROM clients WHERE id = ?', [id]);
    if (!client) throw new NotFoundError('The client was not found.');
    return client;
  }

  contacts(clientId: string): Contact[] {
    return this.ctx.db
      .all<ContactRow>('SELECT * FROM contacts WHERE clientId = ? ORDER BY isPrimary DESC, name', [clientId])
      .map((row) => ({ ...row, isPrimary: row.isPrimary === 1 }));
  }

  primaryContact(clientId: string): Contact | null {
    return this.contacts(clientId)[0] ?? null;
  }

  create(input: NewClient): Client {
    const name = input.name.trim();
    if (!name) throw new RuleError('A client needs a name.');
    if (matchClientName(this.list(), name).exact) throw new RuleError('A client named "{name}" already exists.', { name });
    const id = this.ctx.db.tx(() => {
      const created = this.insert({ ...input, name });
      this.ctx.log({ clientId: created, actor: 'employee', kind: 'client.created', summary: this.ctx.tr('Added client {name}', { name }) });
      return created;
    });
    this.ctx.emit('clients');
    return this.get(id);
  }

  private insert(input: NewClient): string {
    const now = this.ctx.now();
    const id = newId('cli');
    this.ctx.db.run(
      'INSERT INTO clients (id, name, preferredLanguage, communicationNotes, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
      [id, input.name, input.preferredLanguage ?? null, input.communicationNotes ?? '', now, now],
    );
    if (input.contact?.name.trim()) this.addContact(id, { ...input.contact, isPrimary: true });
    this.reindex(id);
    return id;
  }

  /** What a spreadsheet of clients would add. Changes nothing. */
  planImport(rows: ClientListRow[]): ClientPlan {
    const emails = new Map<string, string[]>();
    for (const { clientId, email } of this.ctx.db.all<{ clientId: string; email: string }>('SELECT clientId, email FROM contacts WHERE email IS NOT NULL')) {
      emails.set(clientId, [...(emails.get(clientId) ?? []), email]);
    }
    return planClients(rows, this.list().map(({ id, name }) => ({ id, name, emails: emails.get(id) ?? [] })));
  }

  /** Adds the clients of a spreadsheet the employee has checked. All of them, or none if something goes wrong. */
  importList(request: { filename: string; rows: ClientListRow[]; alsoAdd: string[] }): { added: number; contacts: number } {
    this.ctx.policy.enforce('add-data-source', { actor: 'employee' });
    const plan = this.planImport(request.rows);
    const fresh = [...plan.fresh, ...plan.similar.filter((client) => request.alsoAdd.includes(client.name))];
    let contacts = 0;
    this.ctx.db.tx(() => {
      for (const client of fresh) {
        const [first, ...others] = client.contacts;
        const id = this.insert({ name: client.name, preferredLanguage: client.language, contact: first });
        for (const contact of others) this.addContact(id, contact);
      }
      for (const client of plan.known) {
        for (const contact of client.contacts) {
          this.addContact(client.clientId as string, { ...contact, isPrimary: this.contacts(client.clientId as string).length === 0 });
          contacts += 1;
        }
      }
      if (fresh.length > 0 || contacts > 0) {
        this.ctx.log({ actor: 'employee', kind: 'client.imported', summary: this.ctx.tr('Added {n} client(s) from {file}', { n: fresh.length, file: request.filename }) });
      }
    });
    this.ctx.emit('clients', 'activity');
    return { added: fresh.length, contacts };
  }

  update(id: string, patch: { name?: string; preferredLanguage?: Language | null; communicationNotes?: string }): Client {
    const current = this.get(id);
    const name = patch.name?.trim() || current.name;
    this.ctx.db.run('UPDATE clients SET name = ?, preferredLanguage = ?, communicationNotes = ?, updatedAt = ? WHERE id = ?', [
      name,
      patch.preferredLanguage === undefined ? current.preferredLanguage : patch.preferredLanguage,
      patch.communicationNotes ?? current.communicationNotes,
      this.ctx.now(),
      id,
    ]);
    this.reindex(id);
    this.ctx.emit('clients');
    return this.get(id);
  }

  addContact(clientId: string, input: { name: string; email?: string | null; role?: string | null; isPrimary?: boolean }): Contact {
    const id = newId('con');
    this.ctx.db.run('INSERT INTO contacts (id, clientId, name, email, role, isPrimary) VALUES (?, ?, ?, ?, ?, ?)', [
      id,
      clientId,
      input.name.trim(),
      input.email?.trim() || null,
      input.role?.trim() || null,
      input.isPrimary ?? false,
    ]);
    this.reindex(clientId);
    this.ctx.emit('clients');
    return this.contacts(clientId).find((c) => c.id === id) as Contact;
  }

  removeContact(contactId: string): void {
    const row = this.ctx.db.get<{ clientId: string }>('SELECT clientId FROM contacts WHERE id = ?', [contactId]);
    if (!row) return;
    this.ctx.db.run('DELETE FROM contacts WHERE id = ?', [contactId]);
    this.reindex(row.clientId);
    this.ctx.emit('clients');
  }

  /**
   * Identifies the client behind a message. An exact e-mail address wins,
   * then an exact company name. Look-alike names are only ever suggested.
   */
  identify(hint: { email?: string | null; company?: string | null }): ClientMatch {
    const clients = this.list();
    if (hint.email) {
      const row = this.ctx.db.get<ContactRow>('SELECT * FROM contacts WHERE email = ? COLLATE NOCASE', [hint.email.trim()]);
      if (row) {
        return { client: this.get(row.clientId), contact: { ...row, isPrimary: row.isPrimary === 1 }, similar: [], matchedBy: 'email' };
      }
    }
    if (hint.company) {
      const { exact, similar } = matchClientName(clients, hint.company);
      if (exact) return { client: exact, contact: this.primaryContact(exact.id), similar, matchedBy: 'company-name' };
      return { client: null, contact: null, similar, matchedBy: null };
    }
    return { client: null, contact: null, similar: [], matchedBy: null };
  }

  /** The one client with a contact of one of these names, or none when several clients have one. */
  withContactNamed(people: string[]): Client | null {
    const contacts = this.ctx.db.all<{ clientId: string; name: string }>('SELECT clientId, name FROM contacts');
    const owners = new Set(contacts.filter((contact) => people.some((person) => samePerson(person, contact.name))).map((contact) => contact.clientId));
    return owners.size === 1 ? this.get([...owners][0] as string) : null;
  }

  /** Deletes a client and what is remembered about them. Stays when a case, a file, a reminder or a chat still belongs to them. */
  eraseUnused(id: string): void {
    const used = ['cases', 'documents', 'reminders', 'chat_spaces'].some((table) => this.ctx.db.get(`SELECT 1 AS found FROM ${table} WHERE clientId = ? LIMIT 1`, [id]));
    if (used) return;
    this.search.removeClient(id);
    this.ctx.db.run('DELETE FROM events WHERE clientId = ? AND caseId IS NULL', [id]);
    this.ctx.db.run('DELETE FROM clients WHERE id = ?', [id]);
  }

  private reindex(clientId: string): void {
    const client = this.get(clientId);
    const contacts = this.contacts(clientId).map((c) => `${c.name} ${c.email ?? ''} ${c.role ?? ''}`).join('\n');
    this.search.index('client', clientId, {
      title: client.name,
      body: `${contacts}\n${client.communicationNotes}`,
      clientId,
    });
  }
}
