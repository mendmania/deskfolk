import { describe, expect, it } from 'vitest';
import { createTestOffice, fixture, openSalesCase, run, settle } from './helpers.ts';

const fact = (detail: { facts: { key: string; display: string; status: string; evidence: unknown[] }[] }, key: string) => {
  const found = detail.facts.find((f) => f.key === key);
  if (!found) throw new Error(`fact ${key} missing; have ${detail.facts.map((f) => f.key).join(', ')}`);
  return found;
};

describe('B2B sales scenario: Lisi Studio asks for 50 ST-14', () => {
  it('identifies the customer, the quantity and the exact SKU from the inquiry', async () => {
    const { office } = createTestOffice();
    const analysis = await run(office, 'capture.analyze', { text: fixture('sales/inquiry.txt') });
    expect(analysis.kind).toBe('message');
    expect(analysis.suggestedWorkflow).toBe('quote-reply');
    expect(analysis.client?.name).toBe('Lisi Studio');
    expect(analysis.client?.matchedBy).toBe('email');
    expect(analysis.title).toContain('50 ST-14');
    expect(analysis.missingSources).toEqual(['price-list', 'stock-list']);

    // The employee's own choice counts, and is not called a finding of Deskfolk's.
    const other = (await run(office, 'clients.list')).find((client) => client.name === 'Drini Office');
    const chosen = await run(office, 'capture.analyze', { text: fixture('sales/inquiry.txt'), clientId: other?.id });
    expect(chosen.client).toEqual({ id: other?.id, name: 'Drini Office', matchedBy: null });
  });

  it('computes the expected results from the right rows and never from ST-140', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });

    expect(fact(detail, 'requested_units').display).toBe('50');
    expect(fact(detail, 'unit_price').display).toBe('EUR 18.40');
    expect(fact(detail, 'subtotal').display).toBe('EUR 920.00');
    expect(fact(detail, 'subtotal').status).toBe('computed');
    expect(fact(detail, 'available_units').display).toBe('32');
    expect(fact(detail, 'shortage').display).toBe('18');
    expect(fact(detail, 'confirmed_delivery').display).toBe('Unknown');
    expect(fact(detail, 'confirmed_delivery').status).toBe('missing');

    // Evidence points at row 2 of both source files.
    const priceEvidence = detail.facts.find((f) => f.key === 'unit_price')?.evidence[0];
    expect(priceEvidence).toMatchObject({ filename: 'prices.csv', rowNo: 2, columnName: 'unit_price', quote: 'EUR 18.40' });
    const stockEvidence = detail.facts.find((f) => f.key === 'available_units')?.evidence[0];
    expect(stockEvidence).toMatchObject({ filename: 'stock.csv', rowNo: 2, columnName: 'available_units', quote: '32' });

    // Nothing from the look-alike product leaks into the facts.
    const everything = JSON.stringify(detail.facts);
    expect(everything).not.toContain('31.00');
    expect(everything).not.toContain('260');
    expect(everything).not.toContain('2026-12-23');
    expect(fact(detail, 'item').display).toBe('ST-14');
  });

  it('prepares the expected reply with no invented claims and asks for review', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    const draft = detail.drafts.find((d) => d.isCurrent);

    expect(draft?.subject).toBe('Quotation for 50 ST-14 laptop stands');
    expect(draft?.body).toBe(
      [
        'Hi Mira,',
        'At EUR 18.40 per unit, 50 ST-14 laptop stands would cost EUR 920.00 excluding VAT.',
        'Our latest stock list shows 32 units available.',
        'I cannot currently confirm Friday delivery for all 50 units.',
        'Would you like me to check partial delivery options and the earliest possible availability for the remaining 18 units?',
        'Kind regards,\nArta',
      ].join('\n\n'),
    );
    expect(draft?.warnings).toEqual([]);
    expect(draft?.body).not.toMatch(/ST-140|31\.00|260|December|2026-12/);
    expect(detail.summary.status).toBe('awaiting_review');
    expect(detail.approvals.filter((a) => a.status === 'pending')).toHaveLength(1);
    expect(detail.canCopy).toBe(false);
  });

  it('blocks approval while two active price sources disagree, and records the decision', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    const before = await run(office, 'cases.get', { id: caseId });
    const firstApproval = before.approvals.find((a) => a.status === 'pending');

    await run(office, 'demo.importSample', { name: 'prices-conflict.csv', caseId });
    await settle(office);
    const conflicted = await run(office, 'cases.get', { id: caseId });

    expect(conflicted.summary.status).toBe('blocked');
    expect(conflicted.conflicts).toHaveLength(1);
    expect(conflicted.conflicts[0]?.options.map((o) => o.display)).toEqual(['EUR 18.40', 'EUR 19.00']);
    expect(conflicted.conflicts[0]?.options.map((o) => o.filename)).toEqual(['prices.csv', 'prices-conflict.csv']);
    expect(fact(conflicted, 'unit_price').status).toBe('conflict');
    expect(conflicted.approvals.find((a) => a.id === firstApproval?.id)?.status).toBe('invalidated');
    expect(conflicted.drafts.find((d) => d.isCurrent)?.warnings.some((w) => w.code === 'unresolved-conflict')).toBe(true);

    // The earlier approval request can no longer be approved.
    const stale = await office.execute('approvals.approve', { id: firstApproval?.id, acknowledged: [] });
    expect(stale.ok).toBe(false);

    // Deskfolk never picks a value itself.
    expect(JSON.stringify(conflicted.facts)).not.toContain('"display":"EUR 920.00"');

    await run(office, 'cases.resolveConflict', { conflictId: conflicted.conflicts[0]?.id, chosenIndex: 0, note: 'Official December list' });
    await settle(office);
    const resolved = await run(office, 'cases.get', { id: caseId });
    expect(resolved.conflicts[0]?.status).toBe('resolved');
    expect(resolved.summary.status).toBe('awaiting_review');
    expect(fact(resolved, 'unit_price').display).toBe('EUR 18.40');
    expect(resolved.timeline.some((e) => e.kind === 'decision' && e.summary.includes('EUR 18.40') && e.summary.includes('Official December list'))).toBe(true);
  });

  it('rewrites the assistant draft when the employee decides for the other price', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    await run(office, 'demo.importSample', { name: 'prices-conflict.csv', caseId });
    await settle(office);
    const conflicted = await run(office, 'cases.get', { id: caseId });
    await run(office, 'cases.resolveConflict', { conflictId: conflicted.conflicts[0]?.id, chosenIndex: 1 });
    await settle(office);
    const resolved = await run(office, 'cases.get', { id: caseId });
    expect(fact(resolved, 'subtotal').display).toBe('EUR 950.00');
    const draft = resolved.drafts.find((d) => d.isCurrent);
    expect(draft?.body).toContain('EUR 19.00 per unit');
    expect(draft?.body).toContain('EUR 950.00');
    expect(draft?.warnings).toEqual([]);
  });

  it('runs edit, approve, copy, confirm sent and schedules the follow-up two business days later', async () => {
    const { office, clock } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    let detail = await run(office, 'cases.get', { id: caseId });
    const original = detail.drafts.find((d) => d.isCurrent);
    const pending = detail.approvals.find((a) => a.status === 'pending');

    // Copying before approval is refused.
    expect((await office.execute('cases.copyApproved', { id: caseId })).ok).toBe(false);

    // Editing creates a new version and invalidates the request bound to the old text.
    const edited = await run(office, 'cases.saveDraft', { id: caseId, subject: original?.subject, body: original?.body.replace('Hi Mira,', 'Hello Mira,') });
    expect(edited.versionNo).toBe(2);
    expect(edited.author).toBe('employee');
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.approvals.find((a) => a.id === pending?.id)?.status).toBe('invalidated');
    const fresh = detail.approvals.find((a) => a.status === 'pending');
    expect(fresh?.draftVersionId).toBe(edited.id);

    await run(office, 'approvals.approve', { id: fresh?.id, acknowledged: [] });
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('approved_for_copy');
    expect(detail.canCopy).toBe(true);
    // Approved is not sent.
    expect(detail.messages.filter((m) => m.direction === 'outbound')).toHaveLength(0);
    // Who gets it is part of what was approved.
    expect(detail.replyTo).toMatchObject({ name: 'Mira Demo', email: 'mira@lisi.example' });

    // The subject alone is not the reply.
    await run(office, 'cases.copyApproved', { id: caseId, part: 'subject' });
    expect((await run(office, 'cases.get', { id: caseId })).copied).toBe(false);
    const copied = await run(office, 'cases.copyApproved', { id: caseId });
    expect(copied.body).toContain('Hello Mira,');
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.copied).toBe(true);
    // Copied is not sent either.
    expect(detail.summary.status).toBe('approved_for_copy');

    // Another text needs its own approval, and nobody has copied that one.
    const later = await run(office, 'cases.saveDraft', { id: caseId, subject: edited.subject, body: edited.body.replace('Hello Mira,', 'Dear Mira,') });
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail).toMatchObject({ canCopy: false, copied: false });
    await run(office, 'approvals.approve', { id: detail.approvals.find((a) => a.draftVersionId === later.id)?.id, acknowledged: [] });
    expect((await run(office, 'cases.get', { id: caseId })).copied).toBe(false);

    const sent = await run(office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    // Monday 21 Dec 09:15 + 2 business days = Wednesday 23 Dec 09:15, Europe/Belgrade (UTC+1).
    expect(sent.reminder?.localIntent).toMatchObject({ local: '2026-12-23T09:15', timeZone: 'Europe/Belgrade' });
    expect(sent.reminder?.dueAt).toBe('2026-12-23T08:15:00.000Z');
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('waiting_for_customer');
    expect(detail.messages.filter((m) => m.direction === 'outbound' && m.sentConfirmedAt)).toHaveLength(1);

    // A double click does not create a second message or a second reminder.
    await run(office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.messages.filter((m) => m.direction === 'outbound')).toHaveLength(1);
    expect(detail.reminders.filter((r) => r.kind === 'follow-up')).toHaveLength(1);

    // The reminder becomes due exactly once.
    clock.set('2026-12-23T08:20:00.000Z');
    office.tick();
    office.tick();
    detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.status).toBe('follow_up_due');
    expect(detail.reminders.filter((r) => r.status === 'due')).toHaveLength(1);
  });

  it('handles the client reply: cancels the follow-up, flags missing shipping and proposes a scoped memory', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    let detail = await run(office, 'cases.get', { id: caseId });
    await run(office, 'approvals.approve', { id: detail.approvals.find((a) => a.status === 'pending')?.id, acknowledged: [] });
    await run(office, 'cases.confirmSent', { id: caseId, scheduleFollowUp: true });

    await run(office, 'cases.recordReply', { id: caseId, text: fixture('sales/reply.txt') });
    await settle(office);
    detail = await run(office, 'cases.get', { id: caseId });

    expect(detail.reminders.filter((r) => r.kind === 'follow-up').map((r) => r.status)).toEqual(['cancelled']);
    expect(detail.reminders[0]?.cancelReason).toBe('The client replied.');
    expect(detail.summary.status).toBe('waiting_for_information');
    expect(detail.summary.nextAction).toMatch(/shipping rate/i);
    expect(fact(detail, 'shipping_cost').status).toBe('missing');
    expect(fact(detail, 'first_shipment_subtotal').display).toBe('EUR 588.80');
    expect(detail.tasks.some((t) => t.status === 'proposed' && /shipping rate/i.test(t.title))).toBe(true);

    // EUR is proposed, not silently remembered.
    const proposal = detail.memoryProposals.find((m) => m.category === 'preferred-currency');
    expect(proposal).toMatchObject({ value: 'EUR', state: 'proposed', scope: 'client', clientName: 'Lisi Studio' });
    expect(proposal?.sourceQuote).toContain('EUR is our preferred currency');
    expect(await run(office, 'memory.list', { state: ['confirmed'] })).toHaveLength(0);

    await run(office, 'memory.confirm', { id: proposal?.id });
    const confirmed = await run(office, 'memory.list', { state: ['confirmed'] });
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.clientName).toBe('Lisi Studio');
  });
});
