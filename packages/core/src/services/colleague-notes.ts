import type { ColleagueNote, Fact } from '../contracts/domain.ts';
import { splitFactKey } from '../contracts/quote.ts';
import { saysRelativeDay } from '../domain/statements.ts';
import { words } from '../domain/words.ts';
import { newId } from '../infra/ids.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import type { FactStore, NewFact } from './facts.ts';

export interface NewNote {
  author: string;
  chatName: string | null;
  saidAt: string;
  question: string | null;
  text: string;
}

type NoteRow = Pick<ColleagueNote, 'id' | 'caseId' | 'author' | 'chatName' | 'saidAt' | 'question' | 'original' | 'text' | 'answers' | 'status'> & { usedIn: string | null };

/** Facts from colleagues have keys that start with this. */
export const COLLEAGUE_FACT = 'colleague:';
const MAX_TEXT = 2000;

/** What a question or answer in the office is usually about. The employee confirms the guess. */
const TOPICS: { keys: string[]; about: RegExp }[] = [
  { keys: ['shipping_cost'], about: words(/\b(?:shipping cost|shipping rate|cost of shipping|freight|transport(?:it|in|i)?|postage|posta|kosto(?:ja|n|s)?)\b/i) },
  { keys: ['confirmed_delivery', 'dispatch'], about: words(/\b(?:deliver\w*|arriv\w*|dispatch\w*|ship(?:s|ped|ping)?|left|dorëz\p{L}*|dorez\w*|arri\p{L}*|vij\p{L}*|vjen|nis\p{L}*|dërg\p{L}*|derg\w*)\b/iu) },
  { keys: ['available_units'], about: words(/\b(?:stock|available|availability|warehouse|stok\p{L}*|gjendje|depo\p{L}*|magazin\p{L}*)\b/iu) },
  { keys: ['unit_price'], about: words(/\b(?:price\w*|çmim\p{L}*|cmim\w*)\b/iu) },
];

/**
 * What colleagues wrote about a case. A chat message is not evidence like a
 * price list, so nothing here reaches a reply, or an AI, before the employee
 * has read it, corrected the wording if needed and confirmed it.
 */
export class ColleagueNotes {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly facts: FactStore,
  ) {}

  add(caseId: string, note: NewNote): void {
    this.ctx.db.run(
      `INSERT INTO colleague_notes (id, caseId, author, chatName, saidAt, question, original, text, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unconfirmed', ?)`,
      [newId('not'), caseId, note.author.slice(0, 200), note.chatName, note.saidAt, note.question, note.text, note.text.slice(0, MAX_TEXT), this.ctx.now()],
    );
    this.log(caseId, 'note.added', this.ctx.tr('Added what {name} said in Google Chat. It is not used until you confirm it.', { name: note.author }));
  }

  list(caseId: string): ColleagueNote[] {
    const missing = this.facts.list(caseId).filter((fact) => fact.status === 'missing');
    return this.rows(caseId)
      .filter((row) => row.status !== 'dismissed')
      .map(({ usedIn, ...row }) => ({
        ...row,
        answersLabel: row.answers ? this.labelOf(row.answers) : null,
        suggestedAnswer: row.status === 'unconfirmed' ? guess(`${row.question ?? ''}\n${row.text}`, missing) : null,
        relativeDay: saysRelativeDay(row.text),
        used: usedIn !== null,
      }));
  }

  get(id: string): ColleagueNote {
    const row = this.ctx.db.get<{ caseId: string }>('SELECT caseId FROM colleague_notes WHERE id = ?', [id]);
    const note = row && this.list(row.caseId).find((candidate) => candidate.id === id);
    if (!note) throw new NotFoundError('This note was removed.');
    return note;
  }

  confirm(id: string, text: string, answers: string | null): ColleagueNote {
    this.ctx.policy.enforce('use-colleague-answer', { actor: 'employee' });
    const note = this.get(id);
    const wording = text.trim();
    if (!wording) throw new RuleError('Write what the client may be told.');
    if (note.status === 'confirmed') return note;
    if (answers !== null && !this.facts.list(note.caseId).some((fact) => fact.key === answers && fact.status === 'missing')) throw new RuleError('This is no longer missing. Choose again what the message answers.');
    this.decide(note, 'confirmed', wording.slice(0, MAX_TEXT), answers);
    this.log(note.caseId, 'note.confirmed', this.ctx.tr('You confirmed what {name} said: “{text}”', { name: note.author, text: short(wording) }));
    return this.get(id);
  }

  /** Takes a note back out of the reply, to change it or decide again. */
  reopen(id: string): ColleagueNote {
    const note = this.get(id);
    if (note.used) throw new RuleError('This was part of a reply you already sent.');
    if (note.status === 'confirmed') {
      this.decide(note, 'unconfirmed', note.text, null);
      this.log(note.caseId, 'note.reopened', this.ctx.tr('You took back what {name} said. It is no longer used.', { name: note.author }));
    }
    return this.get(id);
  }

  dismiss(id: string): ColleagueNote {
    const note = this.get(id);
    if (note.status !== 'unconfirmed') throw new RuleError('Take this back first.');
    this.decide(note, 'dismissed', note.text, null);
    this.log(note.caseId, 'note.dismissed', this.ctx.tr('What {name} said is not used in this case', { name: note.author }));
    return { ...note, status: 'dismissed' };
  }

  /** Confirmed notes as facts, and for each the missing fact it answers. */
  factsFor(caseId: string): { facts: NewFact[]; answers: Map<string, string> } {
    const confirmed = this.rows(caseId).filter((row) => row.status === 'confirmed');
    return {
      facts: confirmed.map((row) => ({
        key: `${COLLEAGUE_FACT}${row.id}`,
        label: this.ctx.tr('From {name}', { name: row.author }),
        display: row.text,
        raw: row.text,
        unit: 'text',
        status: 'verified',
        detail: this.ctx.tr('Said in Google Chat and confirmed by you'),
      })),
      answers: new Map(confirmed.flatMap((row) => (row.answers ? [[`${COLLEAGUE_FACT}${row.id}`, row.answers] as const] : []))),
    };
  }

  /** Confirmed, and not yet part of anything the client was sent. */
  fresh(caseId: string): Set<string> {
    return new Set(this.rows(caseId).filter((row) => row.status === 'confirmed' && row.usedIn === null).map((row) => `${COLLEAGUE_FACT}${row.id}`));
  }

  /** A message to the client was sent after these notes were confirmed. */
  markUsed(caseId: string, messageId: string): void {
    this.ctx.db.run("UPDATE colleague_notes SET usedIn = ? WHERE caseId = ? AND status = 'confirmed' AND usedIn IS NULL", [messageId, caseId]);
  }

  private rows(caseId: string): NoteRow[] {
    return this.ctx.db.all<NoteRow>('SELECT id, caseId, author, chatName, saidAt, question, original, text, answers, status, usedIn FROM colleague_notes WHERE caseId = ? ORDER BY createdAt, rowid', [caseId]);
  }

  private decide(note: ColleagueNote, status: ColleagueNote['status'], text: string, answers: string | null): void {
    this.ctx.db.run('UPDATE colleague_notes SET status = ?, text = ?, answers = ?, decidedAt = ? WHERE id = ?', [status, text, answers, this.ctx.now(), note.id]);
  }

  private labelOf(key: string): string {
    const { key: plain } = splitFactKey(key);
    const labels: Record<string, string> = {
      confirmed_delivery: this.ctx.tr('Confirmed delivery date'),
      dispatch: this.ctx.tr('Dispatch'),
      shipping_cost: this.ctx.tr('Shipping cost'),
      available_units: this.ctx.tr('Units available'),
      unit_price: this.ctx.tr('Unit price'),
      order_status: this.ctx.tr('Order status'),
    };
    return labels[plain] ?? this.ctx.tr('Something that was missing');
  }

  private log(caseId: string, kind: string, summary: string): void {
    this.ctx.log({ caseId, actor: 'employee', kind, summary });
    this.ctx.emit('cases', 'activity');
  }
}

function guess(text: string, missing: Fact[]): string | null {
  for (const { keys, about } of TOPICS) {
    if (!about.test(text)) continue;
    for (const key of keys) {
      const fact = missing.find((candidate) => splitFactKey(candidate.key).key === key);
      if (fact) return fact.key;
    }
  }
  return null;
}

function short(text: string): string {
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > 160 ? `${flat.slice(0, 157)}…` : flat;
}
