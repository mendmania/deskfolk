import type { Approval, DraftVersion } from '../contracts/domain.ts';
import { fingerprint } from '../domain/fingerprint.ts';
import { parseJson } from '../infra/db.ts';
import { newId } from '../infra/ids.ts';
import type { CaseService } from './cases.ts';
import type { ClientService } from './clients.ts';
import { NotFoundError, RuleError, type OfficeContext } from './context.ts';
import { replyContact } from './recipient.ts';
import type { DraftService } from './drafts.ts';
import type { FactStore } from './facts.ts';

type ApprovalRow = Omit<Approval, 'acknowledged' | 'caseTitle' | 'clientName'> & {
  acknowledged: string;
  caseTitle: string;
  clientName: string | null;
  sourceVersions: string;
};

const SELECT = `SELECT a.*, c.title AS caseTitle, cl.name AS clientName
                  FROM approvals a JOIN cases c ON c.id = a.caseId LEFT JOIN clients cl ON cl.id = c.clientId`;

/**
 * Approvals are bound to the exact reviewed action.
 *
 * The fingerprint covers the draft text, the recipients, every source version
 * the facts rest on, the facts themselves, the decisions taken on conflicts and
 * the policy version.
 * If any of those change, an earlier approval no longer matches and is
 * invalidated — it can never be carried over to different content.
 */
export class ApprovalService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly cases: CaseService,
    private readonly clients: ClientService,
    private readonly drafts: DraftService,
    private readonly facts: FactStore,
  ) {}

  /** The fingerprint the case's current draft and evidence produce right now. */
  currentFingerprint(caseId: string, draft: DraftVersion): { fingerprint: string; sources: { versionId: string; sha256: string }[] } {
    const recipient = replyContact(this.cases, this.clients, caseId);
    const recipients = recipient ? [recipient.email ?? recipient.name] : [];
    const sources = this.facts.sourceVersions(caseId);
    const decisions = this.facts
      .conflicts(caseId)
      .map((c) => ({ key: c.key, status: c.status, chosen: c.chosenIndex === null ? null : (c.options[c.chosenIndex]?.raw ?? null) }));
    return {
      fingerprint: fingerprint({
        actionType: 'copy-draft',
        caseId,
        subject: draft.subject,
        body: draft.body,
        language: draft.language,
        recipients,
        // The account a reply would leave from is part of what was approved.
        sendingAccount: this.ctx.settings().mailbox.provider === 'none' ? null : this.ctx.settings().mailbox.account,
        // A chat message goes to everyone in that chat, an e-mail to one contact.
        chat: this.cases.context(caseId).chat?.id ?? null,
        sources: this.facts.approvedSources(caseId),
        decisions,
        // The same file can say something else once a column's meaning is changed.
        facts: this.facts.list(caseId).filter((fact) => fact.status !== 'stated').map((fact) => ({ key: fact.key, status: fact.status, raw: fact.raw })),
        policyVersion: this.ctx.policy.version,
      }),
      sources,
    };
  }

  list(filter: { caseId?: string; pendingOnly?: boolean } = {}): Approval[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.caseId) {
      conditions.push('a.caseId = ?');
      params.push(filter.caseId);
    }
    if (filter.pendingOnly) conditions.push("a.status = 'pending'");
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.ctx.db.all<ApprovalRow>(`${SELECT} ${where} ORDER BY a.createdAt DESC LIMIT 300`, params).map(toApproval);
  }

  get(id: string): Approval {
    const row = this.ctx.db.get<ApprovalRow>(`${SELECT} WHERE a.id = ?`, [id]);
    if (!row) throw new NotFoundError('The approval was not found.');
    return toApproval(row);
  }

  /** Asks the employee to review the current draft. Any earlier request for this case is replaced. */
  request(caseId: string): Approval {
    const draft = this.drafts.current(caseId);
    if (!draft) throw new RuleError('There is no draft to review yet.');
    const { fingerprint: print, sources } = this.currentFingerprint(caseId, draft);
    const existing = this.ctx.db.get<{ id: string }>(
      "SELECT id FROM approvals WHERE caseId = ? AND status = 'pending' AND fingerprint = ?",
      [caseId, print],
    );
    if (existing) return this.get(existing.id);

    const id = newId('apr');
    const now = this.ctx.clock.now();
    const expires = new Date(now.getTime() + this.ctx.settings().approvalExpiryDays * 86_400_000);
    this.ctx.db.tx(() => {
      this.ctx.db.run(
        "UPDATE approvals SET status = 'invalidated', invalidationReason = ?, decidedAt = ? WHERE caseId = ? AND status IN ('pending','approved')",
        [this.ctx.tr('A newer version is ready for review.'), now.toISOString(), caseId],
      );
      this.ctx.db.run(
        `INSERT INTO approvals (id, caseId, actionType, draftVersionId, fingerprint, sourceVersions, status, createdAt, expiresAt, policyVersion)
         VALUES (?, ?, 'copy-draft', ?, ?, ?, 'pending', ?, ?, ?)`,
        [id, caseId, draft.id, print, JSON.stringify(sources), now.toISOString(), expires.toISOString(), this.ctx.policy.version],
      );
    });
    this.ctx.emit('approvals');
    return this.get(id);
  }

  /**
   * Checks every open approval of a case against what is true now and
   * invalidates the ones that no longer match. Returns true if any changed.
   */
  revalidate(caseId: string, reason: string): boolean {
    const draft = this.drafts.current(caseId);
    const live = this.ctx.db.all<{ id: string; fingerprint: string; expiresAt: string; status: string }>(
      "SELECT id, fingerprint, expiresAt, status FROM approvals WHERE caseId = ? AND status IN ('pending','approved')",
      [caseId],
    );
    if (live.length === 0) return false;
    const print = draft ? this.currentFingerprint(caseId, draft).fingerprint : null;
    const now = this.ctx.now();
    let changed = false;
    for (const approval of live) {
      if (approval.fingerprint !== print) {
        this.ctx.db.run("UPDATE approvals SET status = 'invalidated', invalidationReason = ?, decidedAt = ? WHERE id = ?", [reason, now, approval.id]);
        this.ctx.log({ caseId, actor: 'system', kind: 'approval.invalidated', summary: this.ctx.tr('Approval no longer valid: {reason}', { reason }) });
        changed = true;
      } else if (approval.status === 'pending' && approval.expiresAt <= now) {
        this.ctx.db.run("UPDATE approvals SET status = 'expired', decidedAt = ? WHERE id = ?", [now, approval.id]);
        changed = true;
      }
    }
    if (changed) this.ctx.emit('approvals', 'activity');
    return changed;
  }

  /** Takes back every open approval even though the draft is unchanged: the situation it was given in has changed. */
  withdraw(caseId: string, reason: string): void {
    const result = this.ctx.db.run("UPDATE approvals SET status = 'invalidated', invalidationReason = ?, decidedAt = ? WHERE caseId = ? AND status IN ('pending','approved')", [reason, this.ctx.now(), caseId]);
    if (result.changes === 0) return;
    this.ctx.log({ caseId, actor: 'system', kind: 'approval.invalidated', summary: this.ctx.tr('Approval no longer valid: {reason}', { reason }) });
    this.ctx.emit('approvals', 'activity');
  }

  /** An approval that is approved and still matches the case exactly, or null. */
  validApproved(caseId: string): Approval | null {
    this.revalidate(caseId, this.ctx.tr('The draft or its sources changed after approval.'));
    const row = this.ctx.db.get<ApprovalRow>(`${SELECT} WHERE a.caseId = ? AND a.status = 'approved' ORDER BY a.decidedAt DESC LIMIT 1`, [caseId]);
    return row ? toApproval(row) : null;
  }

  approve(id: string, input: { acknowledged: string[]; note?: string | null }): Approval {
    this.ctx.policy.enforce('approve-draft', { actor: 'employee' });
    const approval = this.get(id);
    if (approval.status === 'approved') return approval;
    if (approval.status !== 'pending') throw new RuleError('This approval request is no longer open.');
    if (approval.expiresAt <= this.ctx.now()) {
      this.revalidate(approval.caseId, this.ctx.tr('The approval request expired.'));
      throw new RuleError('This approval request has expired. Ask for a fresh review.');
    }
    const draft = this.drafts.current(approval.caseId);
    if (!draft || draft.id !== approval.draftVersionId || this.currentFingerprint(approval.caseId, draft).fingerprint !== approval.fingerprint) {
      this.revalidate(approval.caseId, this.ctx.tr('The draft or its sources changed after it was sent for review.'));
      throw new RuleError('The draft or its sources changed. Review the latest version.');
    }
    if (this.facts.openConflicts(approval.caseId).length > 0) {
      throw new RuleError('Sources disagree on a value in this draft. Decide which one applies first.');
    }
    if (this.cases.context(approval.caseId).clientByName) throw new RuleError('First say who this message is from.');
    const blocking = this.drafts.check(approval.caseId, draft).filter((w) => w.severity === 'block');
    const unacknowledged = blocking.filter((w) => !input.acknowledged.includes(w.key));
    if (unacknowledged.length > 0) {
      throw new RuleError('Confirm you have checked: {items}', { items: unacknowledged.map((w) => w.message).join(' ') });
    }
    this.ctx.db.run("UPDATE approvals SET status = 'approved', decidedAt = ?, acknowledged = ?, note = ? WHERE id = ?", [
      this.ctx.now(),
      JSON.stringify(blocking.map((w) => w.key)),
      input.note?.trim() || null,
      id,
    ]);
    this.ctx.log({
      caseId: approval.caseId,
      actor: 'employee',
      kind: 'approval.approved',
      summary:
        blocking.length > 0
          ? this.ctx.tr('Approved draft version {n}, having personally verified {checked} flagged point(s)', { n: draft.versionNo, checked: blocking.length })
          : this.ctx.tr('Approved draft version {n}', { n: draft.versionNo }),
      data: { approvalId: id, fingerprint: approval.fingerprint, acknowledged: blocking.map((w) => ({ key: w.key, message: w.message })) },
    });
    this.ctx.emit('approvals', 'activity');
    return this.get(id);
  }

  close(id: string, status: 'rejected' | 'cancelled', note: string | null): Approval {
    const approval = this.get(id);
    if (approval.status !== 'pending' && approval.status !== 'approved') return approval;
    this.ctx.db.run('UPDATE approvals SET status = ?, decidedAt = ?, note = ? WHERE id = ?', [status, this.ctx.now(), note?.trim() || null, id]);
    this.ctx.log({
      caseId: approval.caseId,
      actor: 'employee',
      kind: `approval.${status}`,
      summary:
        status === 'rejected'
          ? note?.trim()
            ? this.ctx.tr('Rejected the draft: {reason}', { reason: note.trim() })
            : this.ctx.tr('Rejected the draft')
          : this.ctx.tr('Cancelled the approval request'),
    });
    this.ctx.emit('approvals', 'activity');
    return this.get(id);
  }

  snooze(id: string, until: string | null): Approval {
    this.ctx.db.run('UPDATE approvals SET snoozedUntil = ? WHERE id = ?', [until, id]);
    this.ctx.emit('approvals');
    return this.get(id);
  }

  /** After a policy update, nothing approved under the old policy may still be acted on. */
  invalidateOtherPolicyVersions(): number {
    const result = this.ctx.db.run(
      "UPDATE approvals SET status = 'invalidated', invalidationReason = ?, decidedAt = ? WHERE status IN ('pending','approved') AND policyVersion != ?",
      [this.ctx.tr('Company policy was updated.'), this.ctx.now(), this.ctx.policy.version],
    );
    return result.changes;
  }
}

function toApproval(row: ApprovalRow): Approval {
  const { sourceVersions: _sources, acknowledged, ...rest } = row;
  return { ...rest, acknowledged: parseJson<string[]>(acknowledged, []) };
}
