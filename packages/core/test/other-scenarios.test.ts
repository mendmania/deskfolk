import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/index.ts';
import { DREN, createTestOffice, fixture, run, settle } from './helpers.ts';

describe('Operations scenario: Nora asks about order PO-88 in Albanian', () => {
  async function openOrderCase() {
    const { office } = createTestOffice({ profile: DREN });
    const orders = await run(office, 'demo.importSample', { name: 'orders.csv' });
    const text = fixture('operations/request.txt');
    const analysis = await run(office, 'capture.analyze', { text });
    const summary = await run(office, 'capture.start', { text, workflow: analysis.suggestedWorkflow, title: analysis.title, documentIds: [orders.id] });
    await settle(office);
    return { office, analysis, detail: await run(office, 'cases.get', { id: summary.id }) };
  }

  it('reuses the same engine for a different department and language', async () => {
    const { analysis, detail } = await openOrderCase();
    expect(analysis.suggestedWorkflow).toBe('order-status-reply');
    expect(analysis.language).toBe('sq');

    const value = (key: string) => detail.facts.find((f) => f.key === key);
    expect(value('order_id')?.display).toBe('PO-88');
    expect(value('company')?.display).toBe('Drini Office');
    expect(value('boxes')?.display).toBe('12');
    expect(value('order_status')?.display).toBe('packed');
    expect(value('dispatch')?.status).toBe('missing');
    expect(value('confirmed_delivery')?.status).toBe('missing');
    expect(value('order_status')?.evidence[0]).toMatchObject({ filename: 'orders.csv', rowNo: 2, columnName: 'status' });

    // Nothing from PO-880 leaks in.
    const everything = JSON.stringify(detail.facts);
    expect(everything).not.toContain('TEST-000');
    expect(everything).not.toContain('2026-12-22');
    expect(everything).not.toContain('Other Demo');
    expect(everything).not.toContain('shipped');

    // The client was identified from the order record, exactly.
    expect(detail.client?.name).toBe('Drini Office');
  });

  it('prepares the expected Albanian reply and suggests confirming dispatch', async () => {
    const { detail } = await openOrderCase();
    const draft = detail.drafts.find((d) => d.isCurrent);
    expect(draft?.language).toBe('sq');
    expect(draft?.body).toBe(
      [
        'Përshëndetje Nora,',
        'Të 12 kutitë e porosisë PO-88 janë paketuar.',
        'Ende nuk kemi konfirmim për nisjen ose dorëzimin\nnesër në mëngjes.',
        'Do ta verifikoj me ekipin e dërgesave.',
        'Faleminderit,\nDren',
      ].join('\n\n'),
    );
    expect(draft?.warnings).toEqual([]);
    expect(detail.summary.status).toBe('awaiting_review');
    // Dren works in Albanian, so the suggestion is written in Albanian.
    expect(detail.tasks.map((t) => `${t.status}:${t.title}`)).toContain(`proposed:${translator('sq')('Confirm dispatch of {order} with the dispatch team', { order: 'PO-88' })}`);
  });
});

describe('Personal productivity scenario: supplier meeting notes', () => {
  const notes = fixture('general/meeting-notes.txt');

  it('recognises notes and asks for the meeting date', async () => {
    const { office } = createTestOffice();
    const analysis = await run(office, 'capture.analyze', { text: notes });
    expect(analysis.kind).toBe('notes');
    expect(analysis.suggestedWorkflow).toBe('meeting-notes');
    expect(analysis.questions[0]).toMatch(/Which day was the meeting/);
  });

  it('summarises, proposes tasks with owners and dates, and creates nothing until confirmed', async () => {
    const { office } = createTestOffice();
    const summary = await run(office, 'capture.start', { text: notes, workflow: 'meeting-notes', title: 'Supplier meeting', meetingDate: '2026-12-21' });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });

    expect(detail.notes?.summary).toMatch(/Meeting with supplier/);
    const tasks = detail.tasks;
    expect(tasks.every((t) => t.status === 'proposed')).toBe(true);
    const byTitle = (pattern: RegExp) => tasks.find((t) => pattern.test(t.title));

    expect(byTitle(/product comparison/)?.assignee).toBe('Arta');
    expect(byTitle(/stock availability/)?.assignee).toBe('Dren');

    // "next Tuesday" said on a Monday is ambiguous, and says so.
    const pricing = byTitle(/updated pricing/);
    expect(pricing?.dueNote).toMatch(/could mean 2026-12-22 or 2026-12-29/);
    // "before Friday" resolves against the confirmed meeting date.
    const report = byTitle(/Prepare a summary/);
    expect(report?.dueAt).toBe('2026-12-25T16:00:00.000Z');
    expect(report?.dueNote).toMatch(/no later than 2026-12-25/);

    // Missing information is surfaced.
    expect(detail.facts.filter((f) => f.status === 'missing').map((f) => f.display)).toEqual(['Confirmation of transportation costs']);

    // No real tasks, reminders or messages exist yet; nobody was contacted.
    expect(await run(office, 'tasks.list', { status: ['open'] })).toHaveLength(0);
    expect(await run(office, 'reminders.list', {})).toHaveLength(0);
    expect(detail.messages).toHaveLength(0);

    const confirmed = await run(office, 'tasks.confirm', { id: byTitle(/product comparison/)?.id });
    expect(confirmed.status).toBe('open');
    expect(await run(office, 'tasks.list', { status: ['open'] })).toHaveLength(1);
  });

  it('leaves relative dates unresolved when the meeting date is not confirmed', async () => {
    const { office } = createTestOffice();
    const summary = await run(office, 'capture.start', { text: notes, workflow: 'meeting-notes', title: 'Supplier meeting', meetingDate: null });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });
    const pricing = detail.tasks.find((t) => /updated pricing/.test(t.title));
    expect(pricing?.dueAt).toBeNull();
    expect(pricing?.dueNote).toMatch(/cannot be resolved until the meeting date is confirmed/);
  });
});

describe('capture: reminders and questions answered without a model', () => {
  it('creates a reminder from plain language', async () => {
    const { office } = createTestOffice();
    const analysis = await run(office, 'capture.analyze', { text: 'Remind me to contact this seller on Thursday' });
    expect(analysis.kind).toBe('reminder');
    expect(analysis.reminder).toMatchObject({ title: 'Contact this seller', local: '2026-12-24T09:00' });
    const reminder = await run(office, 'reminders.create', { title: analysis.reminder?.title, local: analysis.reminder?.local });
    expect(reminder.dueAt).toBe('2026-12-24T08:00:00.000Z');
    expect(reminder.localIntent.timeZone).toBe('Europe/Belgrade');
  });

  it('answers questions about open work from local records', async () => {
    const { office } = createTestOffice();
    const analysis = await run(office, 'capture.analyze', { text: 'Which customers have been waiting for more than five days?' });
    expect(analysis.kind).toBe('question');
    expect(analysis.answer?.items).toEqual([]);
    const sq = await run(office, 'capture.analyze', { text: 'Cilët klientë presin më shumë se pesë ditë?' });
    expect(sq.kind).toBe('question');
    const usage = office.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM model_usage');
    expect(usage?.n).toBe(0);
  });
});
