import { describe, expect, it } from 'vitest';
import { extractCorePhrases, templateLiteralPhrases } from '../../../tools/i18n-core.mjs';
import { sq } from '../src/i18n/sq.ts';
import { english, translator } from '../src/i18n/index.ts';
import { DREN, createTestOffice, fixture, openSalesCase, run, settle } from './helpers.ts';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('core phrase catalogue', () => {
  const phrases = extractCorePhrases() as Map<string, string>;

  it('finds the phrases and no un-translatable template literals', () => {
    expect(phrases.size).toBeGreaterThan(400);
    expect(templateLiteralPhrases()).toEqual([]);
  });

  it('has an Albanian entry for every phrase', () => {
    const missing = [...phrases.keys()].filter((key) => !(key in sq));
    expect(missing).toEqual([]);
  });

  it('keeps every placeholder in every Albanian entry', () => {
    const broken = Object.entries(sq).filter(([key, value]) => placeholders(key).join() !== placeholders(value).join());
    expect(broken).toEqual([]);
  });

  it('has no stale entries', () => {
    expect(Object.keys(sq).filter((key) => !phrases.has(key))).toEqual([]);
  });

  it('fills placeholders and falls back to English for unknown phrases', () => {
    expect(english('Found {n} units in {file}, row {row}.', { n: 32, file: 'stock.csv', row: 2 })).toBe('Found 32 units in stock.csv, row 2.');
    expect(translator('sq')('A phrase nobody wrote', {})).toBe('A phrase nobody wrote');
  });
});

describe('records written for an Albanian-speaking employee', () => {
  const sqTr = translator('sq');

  it('writes next steps, facts, suggested tasks and history in Albanian', async () => {
    const { office } = createTestOffice({ profile: DREN });
    const orders = await run(office, 'demo.importSample', { name: 'orders.csv' });
    const text = fixture('operations/request.txt');
    const summary = await run(office, 'capture.start', { text, workflow: 'order-status-reply', documentIds: [orders.id] });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });

    const expectAlbanian = (actual: string | undefined, phrase: string, vars?: Record<string, string | number>) => {
      const expected = sqTr(phrase, vars);
      expect(expected, `no Albanian for "${phrase}"`).not.toBe(english(phrase, vars));
      expect(actual).toBe(expected);
    };
    expectAlbanian(detail.summary.nextAction, 'Review the reply to {name}', { name: 'Nora' });
    expectAlbanian(detail.facts.find((f) => f.key === 'order_status')?.label, 'Order status');
    expectAlbanian(detail.facts.find((f) => f.key === 'confirmed_delivery')?.display, 'Unknown');
    expectAlbanian(detail.facts.find((f) => f.key === 'order_id')?.detail ?? undefined, 'Matched exactly. Not the same as {others}.', { others: 'PO-880' });
    expectAlbanian(detail.tasks[0]?.title, 'Confirm dispatch of {order} with the dispatch team', { order: 'PO-88' });
    expectAlbanian(detail.timeline.find((e) => e.kind === 'case.created')?.summary, 'Opened case: {title}', { title: summary.title });
    expect(detail.timeline.some((e) => e.summary === sqTr('Checked draft version {n}: every amount and claim is supported by evidence', { n: 1 }))).toBe(true);

    // The assistant status shown in the office follows too.
    expect(sqTr('Checking your sources')).not.toBe('Checking your sources');

    // Errors reach the interface in Albanian.
    const refused = await office.execute('cases.copyApproved', { id: summary.id });
    expect(refused).toMatchObject({ ok: false, error: { message: sqTr('Only the exact approved version can be copied. Review and approve the current draft first.') } });

    // The briefing and the AI diagnostic as well.
    const briefing = await run(office, 'briefing.daily');
    expect(briefing.headline[0]).toBe(sqTr('You have 1 reply ready for review.'));
    const status = await run(office, 'runtime.status');
    expect(status.summary).toBe(sqTr('Demo assistant: built-in, offline, and limited to the example patterns. No AI provider is contacted.'));
  });

  it('keeps an English employee’s records in English', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.summary.nextAction).toBe('Review the reply to Mira');
    expect(detail.facts.find((f) => f.key === 'unit_price')?.label).toBe('Unit price');
  });

  it('keeps a ticked warning ticked when the interface language changes', async () => {
    const { office } = createTestOffice();
    const { caseId } = await openSalesCase(office);
    const original = (await run(office, 'cases.get', { id: caseId })).drafts.find((d) => d.isCurrent);
    await run(office, 'cases.saveDraft', { id: caseId, subject: original?.subject, body: `${original?.body}\n\nAll 50 will arrive on Friday.` });
    const detail = await run(office, 'cases.get', { id: caseId });
    const blocking = detail.drafts.find((d) => d.isCurrent)?.warnings.filter((w) => w.severity === 'block') ?? [];
    expect(blocking.length).toBeGreaterThan(0);
    const keys = blocking.map((w) => w.key);

    // The employee switches to Albanian between reading the warnings and approving.
    const state = await run(office, 'app.state');
    await run(office, 'profile.update', { profile: { ...state.profile, preferences: { ...state.profile.preferences, uiLanguage: 'sq' } } });
    const pending = detail.approvals.find((a) => a.status === 'pending');
    await run(office, 'approvals.approve', { id: pending?.id, acknowledged: keys });
    expect((await run(office, 'cases.get', { id: caseId })).summary.status).toBe('approved_for_copy');
  });
});
