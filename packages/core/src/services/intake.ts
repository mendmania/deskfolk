import type { CaptureAnalysis, CaseSummary, DocumentCategory, Reminder, WorkflowKind } from '../contracts/domain.ts';
import { appHelp } from '../domain/app-help.ts';
import { senderOf, splitHeaders } from '../domain/message-headers.ts';
import { parseReminderIntent } from '../domain/reminder-intent.ts';
import { localDateString, localString, toLocal } from '../domain/time.ts';
import { newId } from '../infra/ids.ts';
import { detectLanguage } from '../runtime/language.ts';
import type { Understanding } from '../runtime/types.ts';
import type { BriefingService } from './briefing.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { RuleError, type OfficeContext } from './context.ts';
import type { DocumentService } from './documents.ts';
import type { ReminderService } from './reminders.ts';
import type { RunQueue } from './runs.ts';
import type { ResearchService } from './research.ts';
import { OBJECTIVES, titleFor, workflowFor } from './work-kind.ts';
import type { WorkflowService } from './workflows.ts';

interface Services {
  cases: CaseService;
  clients: ClientService;
  documents: DocumentService;
  research: ResearchService;
  reminders: ReminderService;
  briefing: BriefingService;
  runs: RunQueue;
  workflows: WorkflowService;
}

export interface StartRequest {
  text: string;
  /** Null: decided when the message is read. */
  workflow: WorkflowKind | null;
  title?: string;
  clientId?: string | null;
  /** Creates the client first; only ever on the employee's explicit confirmation. */
  newClient?: { name: string; contactName?: string | null; contactEmail?: string | null } | null;
  documentIds?: string[];
  /** For meeting notes: the date the meeting took place (YYYY-MM-DD), confirmed by the employee. */
  meetingDate?: string | null;
  /** For document summaries. */
  versionId?: string | null;
}

/** Both null when the Claude app will read the message later. */
export interface MailReading {
  understanding: Understanding | null;
  workflow: WorkflowKind | null;
  title: string;
}

/** A client's message that came from the Inbox: who sent it is known, and unless the Claude app will read it later, it has been read once. */
export interface ReceivedMail {
  understanding: Understanding | null;
  senderName: string | null;
  senderEmail: string | null;
  /** Chat messages have none. */
  subject: string | null;
  receivedAt: string;
}

export const NEEDED_SOURCES: Partial<Record<WorkflowKind, DocumentCategory[]>> = {
  'quote-reply': ['price-list', 'stock-list'],
  'order-status-reply': ['order-list'],
};

/**
 * Universal task capture: turns one free-text input into a suggested piece
 * of work, asking at most a couple of focused questions.
 */
export class IntakeService {
  /** The message read most recently. Kept in memory only, so starting work does not read the same text twice. */
  private lastRead: { text: string; understanding: Understanding } | null = null;

  constructor(
    private readonly ctx: OfficeContext,
    private readonly s: Services,
  ) {}

  /** With `asMessage`, a short question is treated as a client's words instead of the employee's own. */
  async analyze(text: string, options: { clientId?: string | null; asMessage?: boolean } = {}): Promise<CaptureAnalysis> {
    return this.notAMessage(text, options) ?? this.message(text.trim(), options.clientId ?? null);
  }

  private nothingYet(input: string): CaptureAnalysis {
    return {
      kind: 'unknown',
      suggestedWorkflow: null,
      title: input.split('\n')[0]?.slice(0, 80) ?? this.ctx.tr('New work'),
      language: detectLanguage(input),
      understood: '',
      client: null,
      newClient: null,
      similarClients: [],
      reminder: null,
      answer: null,
      questions: [],
      missingSources: [],
    };
  }

  /** A reminder, a question to Deskfolk, notes or a document to summarise. Found without an AI. Null for anything a client may have written. */
  notAMessage(text: string, options: { clientId?: string | null; asMessage?: boolean } = {}): CaptureAnalysis | null {
    const input = text.trim();
    if (!input) throw new RuleError('Describe what you need, or paste a message.');
    const tr = this.ctx.tr;
    const base = this.nothingYet(input);

    if (/^\s*(?:please\s+)?(?:remind me|më kujto|set a reminder|follow up (?:in|if))\b/i.test(input)) {
      const intent = parseReminderIntent(input, this.ctx.clock.now(), this.ctx.calendar(), tr);
      if (!intent) return { ...base, kind: 'reminder', understood: tr('A reminder, but no date was given.'), questions: [tr('When should I remind you?')] };
      return {
        ...base,
        kind: 'reminder',
        title: intent.title,
        understood: tr('A reminder for {date} at {time}.', { date: localString(intent.local).slice(0, 10), time: localString(intent.local).slice(11) }),
        reminder: { title: intent.title, local: localString(intent.local), rule: intent.rule, recurring: intent.recurrence !== null, ambiguity: intent.ambiguity },
        questions: intent.ambiguity ? [intent.ambiguity] : [],
      };
    }

    const { provider, account } = this.ctx.settings().mailbox;
    const help = options.asMessage ? null : appHelp(input, tr, provider === 'gmail' && account !== null);
    if (help) {
      const items = help.lines.map((line) => ({ kind: 'task' as const, priority: 'normal' as const, title: line.title, detail: line.detail ?? '', caseId: null, reminderId: null, taskId: null }));
      return { ...base, kind: 'question', title: help.title, understood: help.title, answer: { title: help.title, items, about: 'app' } };
    }

    const answer = this.answerQuestion(input, options.clientId ?? null);
    if (answer) return { ...base, kind: 'question', title: answer.title, understood: answer.title, answer };

    const records = !options.asMessage && isOwnQuestion(input) ? this.s.research.quickLookup(input) : [];
    if (records.length > 0) {
      const title = tr('From your files');
      const items = records.map((record) => ({ kind: 'task' as const, priority: 'normal' as const, title: record.title, detail: record.detail, caseId: null, reminderId: null, taskId: null }));
      return { ...base, kind: 'question', title, understood: title, answer: { title, items, about: 'records' } };
    }

    if (looksLikeMeetingNotes(input)) {
      return {
        ...base,
        kind: 'notes',
        suggestedWorkflow: 'meeting-notes',
        title: tr('Meeting notes'),
        understood: tr('Meeting notes. I can summarise them and suggest tasks for you to confirm.'),
        questions: [tr('Which day was the meeting? Dates like "next Tuesday" are resolved from it.')],
      };
    }

    if (/^\s*(summari[sz]e|përmblidh)\b/i.test(input) && input.length < 200) {
      return { ...base, kind: 'unknown', suggestedWorkflow: 'document-summary', understood: tr('A document summary. Choose the document to summarise.'), questions: [tr('Which document should I summarise?')] };
    }
    return null;
  }

  private async message(input: string, clientId: string | null): Promise<CaptureAnalysis> {
    const tr = this.ctx.tr;
    const base = this.nothingYet(input);
    if (this.readsLater()) return this.unreadMessage(base, input, clientId);

    const understanding = await this.read(input);
    const match = clientId
      ? { client: this.s.clients.get(clientId), matchedBy: null as 'email' | 'company-name' | null, similar: [] }
      : this.s.clients.identify({ email: understanding.senderEmail, company: understanding.company });
    const workflow = workflowFor(understanding, this.ctx.profile().employee.role);
    const needed = NEEDED_SOURCES[workflow] ?? [];
    const available = new Set(this.s.documents.list().filter((d) => d.scope === 'organization' || (match.client && d.clientId === match.client.id)).map((d) => d.category));
    const questions: string[] = [];
    if (!match.client && !understanding.company && !understanding.senderEmail && workflow !== 'order-status-reply') questions.push(tr('Which client is this from?'));
    if (workflow === 'quote-reply' && understanding.items.some((i) => i.quantity === null)) questions.push(tr('How many units does the client need?'));

    return {
      ...base,
      kind: 'message',
      suggestedWorkflow: workflow,
      language: understanding.language,
      title: titleFor(understanding, match.client?.name ?? understanding.company, this.ctx.profile().preferences.uiLanguage),
      understood: understanding.summary,
      client: match.client ? { id: match.client.id, name: match.client.name, matchedBy: match.matchedBy } : null,
      newClient:
        !match.client && understanding.company
          ? { name: understanding.company, contactName: understanding.senderName, contactEmail: understanding.senderEmail }
          : null,
      similarClients: match.similar.map((c) => ({ id: c.id, name: c.name })),
      questions: questions.slice(0, 2),
      missingSources: needed.filter((category) => !available.has(category)),
    };
  }

  /** With the Claude app, a message is read when the employee asks the app to, not while they wait here. */
  private readsLater(): boolean {
    return this.ctx.runtime().name === 'claude-app';
  }

  /** What can be said about a message without an AI: who wrote it, if that is on it. */
  private unreadMessage(base: CaptureAnalysis, input: string, clientId: string | null): CaptureAnalysis {
    const tr = this.ctx.tr;
    const { headers, body } = splitHeaders(input);
    const sender = senderOf(headers.from);
    const company = headers.company || null;
    const match = clientId ? { client: this.s.clients.get(clientId), matchedBy: null, similar: [] } : this.s.clients.identify({ email: sender.email, company });
    return {
      ...base,
      kind: 'message',
      title: provisionalTitle(headers.subject || body, match.client?.name ?? company),
      understood: tr('A message. Claude reads it when you ask your Claude app to prepare your replies.'),
      client: match.client ? { id: match.client.id, name: match.client.name, matchedBy: match.matchedBy } : null,
      newClient: !match.client && company ? { name: company, contactName: sender.name, contactEmail: sender.email } : null,
      similarClients: match.similar.map((client) => ({ id: client.id, name: client.name })),
      questions: !match.client && !company && !sender.email ? [tr('Which client is this from?')] : [],
    };
  }

  /**
   * Reads a client's e-mail. Unlike `analyze`, the text is always a message to
   * the employee: "Remind me on Friday" in it is the client's request, and never
   * a command to Deskfolk.
   */
  async readMail(text: string, clientName: string | null): Promise<MailReading> {
    if (this.readsLater()) {
      const { headers, body } = splitHeaders(text.trim());
      return { understanding: null, workflow: null, title: provisionalTitle(headers.subject || body, clientName) };
    }
    const understanding = await this.read(text.trim());
    return { understanding, workflow: workflowFor(understanding, this.ctx.profile().employee.role), title: titleFor(understanding, clientName ?? understanding.company, this.ctx.profile().preferences.uiLanguage) };
  }

  /** Opens a case for a client's message before anyone has read it. Who sent it is known only as far as given. */
  startUnread(text: string, from: { clientId: string | null; company: string | null; name: string | null; email: string | null }): CaseSummary {
    const { headers, body } = splitHeaders(text);
    return this.start(
      { text, workflow: null, title: provisionalTitle(headers.subject || body, from.company), clientId: from.clientId },
      { understanding: null, senderName: from.name, senderEmail: from.email, subject: null, receivedAt: this.ctx.now() },
    );
  }

  private async read(text: string): Promise<Understanding> {
    const understanding = this.alreadyRead(text) ?? (await this.s.runs.ask({ purpose: 'understand-message', runId: newId('ask'), message: text }));
    this.lastRead = { text, understanding };
    return understanding;
  }

  private alreadyRead(text: string): Understanding | null {
    return this.lastRead?.text === text.trim() ? this.lastRead.understanding : null;
  }

  /** Opens a case and queues the work. Returns immediately; nothing waits on a model. */
  start(request: StartRequest, mail?: ReceivedMail): CaseSummary {
    const text = request.text.trim();
    let clientId = request.clientId ?? null;
    if (!clientId && request.newClient?.name.trim()) {
      clientId = this.s.clients.create({
        name: request.newClient.name,
        contact: request.newClient.contactName ? { name: request.newClient.contactName, email: request.newClient.contactEmail } : undefined,
      }).id;
    }

    return this.ctx.db.tx(() => {
      // Decided when the message is read; until then the case is a plain reply.
      const workflow = request.workflow ?? 'general-reply';
      const summary = this.s.cases.create({
        title: request.title?.trim() || text.split('\n')[0]?.slice(0, 80) || this.ctx.tr('New case'),
        objective: this.ctx.tr(OBJECTIVES[workflow]),
        workflow,
        clientId,
        assistantId: 'chief-of-staff',
      });
      for (const documentId of request.documentIds ?? []) this.s.documents.link(summary.id, documentId);

      if (workflow === 'meeting-notes') {
        this.s.cases.patchContext(summary.id, { notes: { text, meetingDate: request.meetingDate ?? null } });
        this.s.runs.enqueue({ caseId: summary.id, kind: 'process-notes', assistantId: 'chief-of-staff', idempotencyKey: `process-notes:${summary.id}` });
        return this.s.cases.move(summary.id, 'in_progress', this.readsLater() ? this.ctx.tr('Waiting for your Claude app') : this.ctx.tr('Your assistants are reading the notes'), 'employee');
      }
      if (workflow === 'document-summary') {
        if (!request.versionId) throw new RuleError('Choose the document to summarise.');
        this.s.runs.enqueue({ caseId: summary.id, kind: 'summarize-document', assistantId: 'research', input: { versionId: request.versionId }, idempotencyKey: `summarize:${summary.id}:${request.versionId}` });
        return this.s.cases.move(summary.id, 'in_progress', this.readsLater() ? this.ctx.tr('Waiting for your Claude app') : this.ctx.tr('Your assistants are reading the document'), 'employee');
      }
      if (workflow === 'personal-task' || workflow === 'client-briefing') {
        return this.s.cases.move(summary.id, 'in_progress', text.slice(0, 160), 'employee');
      }
      const now = this.ctx.now();
      const message = this.s.cases.addMessage({
        caseId: summary.id,
        direction: 'inbound',
        body: text,
        language: detectLanguage(text),
        ...(mail ? { senderName: mail.senderName, senderEmail: mail.senderEmail, subject: mail.subject, at: mail.receivedAt < now ? mail.receivedAt : now } : {}),
      });
      // Work continues from the reading the employee just confirmed, instead of paying for (and perhaps getting) a different one.
      const understanding = mail?.understanding ?? this.alreadyRead(text);
      if (understanding) this.s.cases.patchContext(summary.id, { understanding, understoodMessageId: message.id });
      if (request.workflow === null) this.s.cases.patchContext(summary.id, { undecided: { title: summary.title } });
      this.s.workflows.requestReply(summary.id, 'full');
      return this.s.cases.get(summary.id);
    });
  }

  createReminder(input: { title: string; local: string; rule?: string | null; caseId?: string | null; clientId?: string | null; recurring?: { every: 'day' | 'weekday' | 'week' | 'month'; weekday?: number; localTime: string } | null }): Reminder {
    return this.s.reminders.schedule({
      caseId: input.caseId ?? null,
      clientId: input.clientId ?? null,
      kind: 'reminder',
      title: input.title,
      local: input.local,
      rule: input.rule ?? null,
      recurrence: input.recurring ?? null,
      dedupeKey: `manual:${input.caseId ?? ''}:${input.title.toLowerCase()}:${input.local}`,
    }).reminder;
  }

  /** Questions about the employee's own work are answered from local records, without a model. */
  private answerQuestion(input: string, clientId: string | null): CaptureAnalysis['answer'] {
    const lower = input.toLowerCase();
    const waiting =
      /waiting (?:for )?(?:more than|over|longer than)\s+(\d+|one|two|three|four|five|six|seven)\s+days?/.exec(lower) ??
      /presin (?:më shumë se|mbi)\s+(\d+|një|dy|tre|katër|pesë|gjashtë|shtatë)\s+ditë/u.exec(lower);
    if (waiting) {
      const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, një: 1, dy: 2, tre: 3, katër: 4, pesë: 5, gjashtë: 6, shtatë: 7 };
      const days = words[waiting[1] ?? ''] ?? Number(waiting[1]);
      const items = this.s.briefing.waitingLongerThan(days);
      return { title: this.ctx.tr('Cases waiting more than {days} days: {n}', { days, n: items.length }), items, about: 'records' };
    }
    if (/(unfinished|open|pending) (work|cases|tasks)|what should i do next|çfarë kam për të bërë/.test(lower)) {
      const briefing = this.s.briefing.daily();
      const items = briefing.sections.flatMap((section) => section.items);
      return { title: this.ctx.tr('Open items: {n}', { n: items.length }), items, about: 'records' };
    }
    if (/(what (?:did )?i promise|promised|my commitments|çfarë (?:i )?kam premtuar)/.test(lower)) {
      const items = this.s.briefing.commitments(clientId ?? undefined);
      return { title: this.ctx.tr('Open commitments: {n}', { n: items.length }), items, about: 'records' };
    }
    return null;
  }

  /** Default meeting date offered to the employee for confirmation: today, in their time zone. */
  todayLocalDate(): string {
    return localDateString(toLocal(this.ctx.clock.now(), this.ctx.calendar().timeZone));
  }
}

/** A short question to Deskfolk itself, or just a code, rather than a client's message or something to write. */
function isOwnQuestion(text: string): boolean {
  if (text.length > 160 || text.includes('\n')) return false;
  if (/^\s*(?:hi|hello|dear|good (?:morning|afternoon)|përshëndetje|tungjatjeta|mirëdita|i nderuar|e nderuar)\b/iu.test(text)) return false;
  const asks = /\?\s*$/.test(text) || /^\s*(?:what|which|where|when|how|who|is|are|does|has|show|find|sa|cili|cila|çfarë|cfare|kur|ku|kush|a|si|trego|gjej)\s/iu.test(text);
  return asks || text.trim().split(/\s+/).length <= 3;
}

function looksLikeMeetingNotes(text: string): boolean {
  const lower = text.toLowerCase();
  const cues = [/\bmeeting\b|\btakim/, /\bwe agreed\b|\bagreed to\b/, /\b[\p{Lu}][\p{L}]+ will\b/u, /\baction items?\b|\bnotes?\b/].filter((cue) => cue.test(lower) || cue.test(text)).length;
  return cues >= 2 && !/^from:/im.test(text);
}

/** Until the message has been read: its subject or first line, and who it is from. */
function provisionalTitle(text: string, client: string | null): string {
  const lines = text.split('\n').map((entry) => entry.trim()).filter(Boolean);
  // "Hi Arta," says nothing about the message.
  const line = lines.find((entry) => !(entry.endsWith(',') && entry.length < 40)) ?? lines[0] ?? '';
  return line.slice(0, 80) + (client ? ` \u2014 ${client}` : '');
}
