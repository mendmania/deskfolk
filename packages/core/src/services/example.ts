import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CaseSummary, Language } from '../contracts/domain.ts';
import { employeeFirstName } from '../contracts/profile.ts';
import { matchClientName } from '../domain/matching.ts';
import { localDateString, toLocal } from '../domain/time.ts';
import { detectLanguage } from '../runtime/language.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { type OfficeContext, RuleError } from './context.ts';
import type { DocumentService } from './documents.ts';
import type { MemoryService } from './memory.ts';
import type { RunQueue } from './runs.ts';
import { OBJECTIVES } from './work-kind.ts';
import type { WorkflowService } from './workflows.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  documents: DocumentService;
  memory: MemoryService;
  runs: RunQueue;
  workflows: WorkflowService;
}

interface Material {
  message: string;
  lists: { path: string; filename: string }[];
}

const MATERIAL: Record<Language, Material> = {
  en: {
    message: 'sales/inquiry.txt',
    lists: [
      { path: 'sales/prices.csv', filename: 'prices (example).csv' },
      { path: 'sales/stock.csv', filename: 'stock (example).csv' },
    ],
  },
  sq: {
    message: 'example/kerkesa.txt',
    lists: [
      { path: 'example/cmimet.csv', filename: 'çmimet (shembull).csv' },
      { path: 'example/stoku.csv', filename: 'stoku (shembull).csv' },
    ],
  },
};

/** The day the bundled lists were written for. */
const WRITTEN_FOR = '2026-12-21';

/**
 * One made-up request, so a person can see a whole reply being prepared before
 * they have added any lists or clients of their own.
 *
 * It is an ordinary case on purpose: the same assistants, checks and approval.
 * Only its data is kept apart from real work, and all of it can be removed.
 */
export class ExampleService {
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
    private readonly fixturesDir: string | null,
  ) {}

  /** Opens the example, or the one that is already there. */
  start(): Promise<CaseSummary> {
    return this.inTurn(() => this.open());
  }

  /** Removes the example with everything that came from it. The AI requests it took still count as usage. */
  remove(): Promise<void> {
    return this.inTurn(() => this.clear());
  }

  /** A double click must neither open two examples nor remove one that is still being made. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.last.then(work);
    this.last = result.catch(() => undefined);
    return result;
  }

  private async open(): Promise<CaseSummary> {
    const existing = this.s.cases.example();
    if (existing) return this.s.cases.get(existing.caseId);

    const { message, lists } = this.material();
    const caseId = this.ctx.db.tx(() => this.createCase());
    try {
      for (const { filename, text } of lists) await this.s.documents.import({ filename, bytes: Buffer.from(text), scope: 'case', caseId });
      // The lists come first: the reply is worked out as soon as it is asked for.
      this.s.cases.addMessage({ caseId, direction: 'inbound', body: message, language: detectLanguage(message) });
      this.s.workflows.requestReply(caseId, 'full');
    } catch (error) {
      await this.clear();
      throw error;
    }
    return this.s.cases.get(caseId);
  }

  private createCase(): string {
    const clientName = this.ctx.tr('Lisi Studio (example)');
    const client =
      matchClientName(this.s.clients.list(), clientName).exact ?? this.s.clients.create({ name: clientName, contact: { name: 'Mira Demo', email: 'mira@lisi.example' } });
    const workflow = 'quote-reply';
    const { id } = this.s.cases.create({ title: this.ctx.tr('Example: a quote for Lisi Studio'), objective: this.ctx.tr(OBJECTIVES[workflow]), workflow, clientId: client.id });
    this.s.cases.patchContext(id, { example: { clientId: client.id, clientName } });
    return id;
  }

  private async clear(): Promise<void> {
    const example = this.s.cases.example();
    if (!example) return;
    const { caseId, clientId, clientName } = example;
    await this.s.runs.stopAll(caseId);
    const copies = this.ctx.db.tx(() => {
      const files = this.s.documents.onlyIn(caseId);
      this.s.memory.eraseFrom(caseId);
      this.s.cases.erase(caseId);
      // Someone who gave the client another name has made it their own.
      if (this.s.clients.list().some((client) => client.id === clientId && client.name === clientName)) this.s.clients.eraseUnused(clientId);
      return files.flatMap((id) => this.s.documents.erase(id));
    });
    this.s.documents.dropCopies(copies);
    this.ctx.emit('cases', 'clients', 'documents', 'approvals', 'reminders', 'memory', 'tasks', 'runs', 'activity');
  }

  /** The bundled files, as if the message and both lists had arrived today and were meant for this employee. */
  private material(): { message: string; lists: { filename: string; text: string }[] } {
    const profile = this.ctx.profile();
    const { preferences } = profile;
    const { message, lists } = MATERIAL[preferences.uiLanguage];
    const today = localDateString(toLocal(this.ctx.clock.now(), preferences.timeZone));
    const name = employeeFirstName(profile);
    return {
      message: this.bundled(message).replace(' Arta,', () => (name ? ` ${name},` : ',')),
      lists: lists.map(({ path, filename }) => ({ filename, text: movedTo(today, this.bundled(path)) })),
    };
  }

  private bundled(path: string): string {
    const file = this.fixturesDir && join(this.fixturesDir, path);
    if (!file || !existsSync(file)) throw new RuleError('Sample files are not available in this build.');
    return readFileSync(file, 'utf8');
  }
}

function movedTo(today: string, list: string): string {
  const shift = Date.parse(today) - Date.parse(WRITTEN_FOR);
  return list.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => new Date(Date.parse(date) + shift).toISOString().slice(0, 10));
}
