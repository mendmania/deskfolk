import { describe, expect, it } from 'vitest';
import { createTestOffice, fixture, openSalesCase, run, settle } from './helpers.ts';

/**
 * Opt-in check against the real Claude API, with fictional data only. It costs a few cents:
 *
 *   DESKFOLK_LIVE_CLAUDE_KEY=sk-ant-… pnpm test claude-live
 *
 * Without the variable every test here is skipped. Nothing else reads it.
 */
const key = process.env.DESKFOLK_LIVE_CLAUDE_KEY;

async function liveOffice() {
  const context = createTestOffice({ getClaudeKey: async () => key ?? null });
  await run(context.office, 'settings.update', { patch: { runtime: { kind: 'claude', timeoutSeconds: 120 }, claude: { monthlyBudgetUsd: 1 } } });
  return context.office;
}

async function report(office: Awaited<ReturnType<typeof liveOffice>>, title: string, body: string | undefined) {
  const usage = await run(office, 'usage.summary');
  console.info(`\n[live] ${title}\n${usage.byModel.map((row) => `  ${row.label}: ${row.requests} request(s)`).join('\n')}\n  estimated $${((usage.monthCostNanoUsd ?? 0) / 1e9).toFixed(4)}\n${body ?? '(no draft)'}`);
}

describe.skipIf(!key)('real Claude models', () => {
  it('connects and can use every model in the plan', async () => {
    const office = await liveOffice();
    expect(await run(office, 'runtime.status')).toMatchObject({ ready: true });
  });

  it('answers the English quotation request with supported facts only', { timeout: 180_000 }, async () => {
    const office = await liveOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    const draft = detail.drafts.find((entry) => entry.isCurrent);
    await report(office, 'English quotation', draft?.body);
    expect(detail.runs.map((entry) => entry.error).filter(Boolean)).toEqual([]);
    expect(draft?.body).toContain('920.00');
    expect(draft?.warnings.filter((warning) => warning.severity === 'block')).toEqual([]);
  });

  it('answers the Albanian order question in Albanian', { timeout: 180_000 }, async () => {
    const office = await liveOffice();
    const orders = await run(office, 'demo.importSample', { name: 'orders.csv' });
    const summary = await run(office, 'capture.start', { text: fixture('operations/request.txt'), workflow: 'order-status-reply', documentIds: [orders.id] });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });
    const draft = detail.drafts.find((entry) => entry.isCurrent);
    await report(office, 'Albanian order question', draft?.body);
    expect(draft?.language).toBe('sq');
    expect(draft?.body).toContain('PO-88');
    expect(draft?.warnings.filter((warning) => warning.severity === 'block')).toEqual([]);
  });
});
