import type { DraftVersion, DraftWarning, Fact, Language } from '../contracts/domain.ts';
import { byProduct, splitFactKey } from '../contracts/quote.ts';
import { checkDraft, type ClaimContext, type ProductClaims } from '../domain/claims.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import { COLLEAGUE_FACT } from './colleague-notes.ts';
import type { FactStore } from './facts.ts';
import type { MailStore } from './mail-store.ts';

type DraftRow = Omit<DraftVersion, 'warnings' | 'isCurrent'> & { warnings: string; isCurrent: number };

const MONTH_NAMES = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

/** Ways a supported ISO date may legitimately be written in a draft. */
function dateRenderings(iso: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return [];
  const [, year, month, day] = match;
  const d = String(Number(day));
  const m = String(Number(month));
  const name = MONTH_NAMES[Number(month) - 1] ?? '';
  return [
    iso,
    `${d} ${name}`,
    `${name} ${d}`,
    `${d} ${name.slice(0, 3)}`,
    `${name.slice(0, 3)} ${d}`,
    `${day}.${month}.${year}`,
    `${d}.${m}.${year}`,
    `${day}.${month}.`,
    `${d}.${m}.`,
    `${day}/${month}/${year}`,
    `${d}/${m}/${year}`,
    `${day}/${month}`,
    `${d}/${m}`,
  ];
}

type ProductFacts = ReturnType<typeof byProduct<Fact>>[number];

/** Only when a quantity was asked for: "in stock" says nothing about "enough". */
function inFullStock(product: ProductFacts): boolean {
  return product.requested_units === undefined || product.shortage?.raw === '0';
}

function claimsOf(product: ProductFacts): ProductClaims {
  const facts = Object.values(product).filter((fact) => fact.status !== 'missing' && fact.status !== 'conflict' && fact.raw !== null);
  return {
    identifier: product.item?.display ?? '',
    amounts: facts.filter((fact) => fact.unit === 'money').map((fact) => Number(fact.raw)),
    numbers: facts.filter((fact) => fact.unit === 'count').map((fact) => Number(fact.raw)),
    dates: facts.filter((fact) => fact.unit === 'date').flatMap((fact) => dateRenderings(fact.raw ?? '')),
    deliveryConfirmed: product.confirmed_delivery?.status === 'verified',
    fullyAvailable: inFullStock(product),
  };
}

/** One basis for the whole draft. Lists that disagree, or say nothing, support no statement about VAT. */
function taxBasisOf(facts: Fact[]): ClaimContext['taxBasis'] {
  const of = (key: string) => facts.filter((fact) => splitFactKey(fact.key).key === key);
  if (!of('unit_price').some((fact) => fact.status !== 'missing')) return null;
  const stated = new Set(of('tax_basis').map((fact) => (fact.status === 'verified' ? fact.raw : null)));
  const [only] = stated;
  return stated.size === 1 && (only === 'excl' || only === 'incl') ? only : 'unknown';
}

export class DraftService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly cases: CaseService,
    private readonly clients: ClientService,
    private readonly facts: FactStore,
    private readonly mail: MailStore,
  ) {}

  versions(caseId: string): DraftVersion[] {
    return this.ctx.db.all<DraftRow>('SELECT * FROM draft_versions WHERE caseId = ? ORDER BY versionNo DESC', [caseId]).map(toDraft);
  }

  current(caseId: string): DraftVersion | null {
    const row = this.ctx.db.get<DraftRow>('SELECT * FROM draft_versions WHERE caseId = ? AND isCurrent = 1', [caseId]);
    return row ? toDraft(row) : null;
  }

  get(versionId: string): DraftVersion {
    const row = this.ctx.db.get<DraftRow>('SELECT * FROM draft_versions WHERE id = ?', [versionId]);
    if (!row) throw new NotFoundError('The draft version was not found.');
    return toDraft(row);
  }

  /** Everything the deterministic reviewer needs to judge a draft for this case. */
  claimContext(caseId: string): ClaimContext {
    const summary = this.cases.get(caseId);
    const context = this.cases.context(caseId);
    const facts = this.facts.list(caseId);
    const supported = facts.filter((f) => f.status === 'verified' || f.status === 'computed' || f.status === 'stated');

    const allowedNumbers = new Set<number>();
    for (const fact of supported) {
      if (fact.unit === 'count' && fact.raw !== null) allowedNumbers.add(Number(fact.raw));
      for (const digits of fact.display.match(/\d+/g) ?? []) allowedNumbers.add(Number(digits));
    }
    // Numbers the client wrote themselves may be echoed back.
    for (const message of this.cases.messages(caseId).filter((m) => m.direction === 'inbound')) {
      for (const digits of message.body.match(/(?<![\d.,-])\d{1,9}(?![\d.,]\d)/g) ?? []) allowedNumbers.add(Number(digits));
    }

    const products = byProduct(facts);
    const delivery = facts.filter((f) => splitFactKey(f.key).key === 'confirmed_delivery');
    const dispatch = facts.find((f) => f.key === 'dispatch');
    if (products.length > 1) allowedNumbers.add(products.length);

    return {
      allowedAmounts: supported.filter((f) => f.unit === 'money' && f.raw !== null).map((f) => Number(f.raw)),
      allowedNumbers: [...allowedNumbers],
      requestedIdentifiers: context.requestedIdentifiers ?? [],
      foreignIdentifiers: context.foreignIdentifiers ?? [],
      otherClientNames: this.clients.list().filter((c) => c.id !== summary.clientId).map((c) => c.name),
      recipientFirstName: context.recipientFirstName ?? null,
taxBasis: taxBasisOf(facts),
      deliveryConfirmed: (delivery.length > 0 && delivery.every((f) => f.status === 'verified')) || dispatch?.status === 'verified',
      fullyAvailable: products.every(inFullStock),
      products: products.length > 1 ? products.map(claimsOf) : undefined,
      allowedDates: supported.filter((f) => f.unit === 'date' && f.raw !== null).flatMap((f) => dateRenderings(f.raw ?? '')),
      openConflictLabels: this.facts.openConflicts(caseId).map((c) => c.label),
      statements: facts.filter((f) => f.key.startsWith(COLLEAGUE_FACT)).map((f) => f.display),
      signature: this.ctx.profile().employee.signature,
    };
  }

  check(caseId: string, draft: { subject: string; body: string }): DraftWarning[] {
    // "Re: 50 stands by Friday" repeats the client's own words; it is not a promise. A chat message is sent without a subject.
    const subject = this.cases.context(caseId).chat || this.mail.conversationFor(caseId, draft.subject) ? '' : draft.subject;
    return checkDraft({ subject, body: draft.body }, this.claimContext(caseId), this.ctx.tr);
  }

  /** Re-runs the reviewer on the current draft after facts or sources changed. The text itself is untouched. */
  revalidateCurrent(caseId: string): DraftVersion | null {
    const current = this.current(caseId);
    if (!current) return null;
    const warnings = this.check(caseId, current);
    this.ctx.db.run('UPDATE draft_versions SET warnings = ? WHERE id = ?', [JSON.stringify(warnings), current.id]);
    this.ctx.emit('cases');
    return this.get(current.id);
  }

  /**
   * Stores text an assistant produced. If the employee has edited the draft
   * since the run started, the result is kept as a side version and the
   * employee's text stays current: late AI output never overwrites people.
   */
  addFromAssistant(input: {
    caseId: string;
    runId: string;
    subject: string;
    body: string;
    language: Language;
    note: string | null;
    baseVersionId: string | null;
  }): { version: DraftVersion; applied: boolean } {
    const existing = this.ctx.db.get<DraftRow>('SELECT * FROM draft_versions WHERE runId = ?', [input.runId]);
    if (existing) return { version: toDraft(existing), applied: existing.isCurrent === 1 };
    const current = this.current(input.caseId);
    const applied = current === null || current.id === input.baseVersionId || current.author === 'assistant';
    const version = this.insert({
      ...input,
      author: 'assistant',
      note: applied ? input.note : this.ctx.tr('Prepared while you were editing. Your version was kept.'),
      makeCurrent: applied,
    });
    return { version, applied };
  }

  saveEdit(caseId: string, edit: { subject: string; body: string }): DraftVersion {
    const subject = edit.subject.trim();
    const body = edit.body.replace(/\r\n/g, '\n').trim();
    if (!subject || !body) throw new RuleError('A draft needs a subject and a body.');
    const current = this.current(caseId);
    if (current && current.subject === subject && current.body === body) return current;
    const language = current?.language ?? this.cases.context(caseId).replyLanguage ?? 'en';
    const version = this.insert({ caseId, subject, body, language, author: 'employee', note: null, runId: null, makeCurrent: true });
    this.ctx.log({ caseId, actor: 'employee', kind: 'draft.edited', summary: this.ctx.tr('Edited the draft (version {n})', { n: version.versionNo }) });
    return version;
  }

  restore(versionId: string): DraftVersion {
    const old = this.get(versionId);
    const version = this.insert({
      caseId: old.caseId,
      subject: old.subject,
      body: old.body,
      language: old.language,
      author: 'employee',
      note: this.ctx.tr('Restored from version {n}', { n: old.versionNo }),
      runId: null,
      makeCurrent: true,
    });
    this.ctx.log({ caseId: old.caseId, actor: 'employee', kind: 'draft.restored', summary: this.ctx.tr('Restored draft version {n}', { n: old.versionNo }) });
    return version;
  }

  private insert(input: {
    caseId: string;
    subject: string;
    body: string;
    language: Language;
    author: 'assistant' | 'employee';
    note: string | null;
    runId: string | null;
    makeCurrent: boolean;
  }): DraftVersion {
    const id = newId('drf');
    this.ctx.db.tx(() => {
      const versionNo = (this.ctx.db.get<{ n: number | null }>('SELECT MAX(versionNo) AS n FROM draft_versions WHERE caseId = ?', [input.caseId])?.n ?? 0) + 1;
      if (input.makeCurrent) this.ctx.db.run('UPDATE draft_versions SET isCurrent = 0 WHERE caseId = ?', [input.caseId]);
      this.ctx.db.run(
        `INSERT INTO draft_versions (id, caseId, versionNo, subject, body, language, author, note, runId, warnings, isCurrent, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.caseId,
          versionNo,
          input.subject,
          input.body,
          input.language,
          input.author,
          input.note,
          input.runId,
          JSON.stringify(this.check(input.caseId, input)),
          input.makeCurrent,
          this.ctx.now(),
        ],
      );
    });
    this.ctx.emit('cases');
    return this.get(id);
  }
}

function toDraft(row: DraftRow): DraftVersion {
  return { ...row, warnings: parseJson<DraftWarning[]>(row.warnings, []), isCurrent: row.isCurrent === 1 };
}
