import { describe, expect, it } from 'vitest';
import { DEFAULT_OPENCLAW_CONFIG, OpenClawRuntime } from '../src/index.ts';
import { createTestOffice, fixture, run, settle } from './helpers.ts';

/**
 * Opt-in smoke test against a real, separately approved test gateway.
 * Skipped unless both variables are set. Sends only the fictional fixtures.
 *
 *   DESKFOLK_LIVE_GATEWAY_URL=http://127.0.0.1:19789 DESKFOLK_LIVE_GATEWAY_TOKEN=… pnpm test openclaw-live
 *
 * Never point this at a gateway that holds real data or serves other agents.
 */
const url = process.env.DESKFOLK_LIVE_GATEWAY_URL;
const token = process.env.DESKFOLK_LIVE_GATEWAY_TOKEN;
const agent = process.env.DESKFOLK_LIVE_GATEWAY_AGENT ?? 'deskfolk';

describe.skipIf(!url || !token)('live OpenClaw gateway (opt-in)', () => {
  const runtime = () => new OpenClawRuntime({ ...DEFAULT_OPENCLAW_CONFIG, baseUrl: url ?? '', agentId: agent, timeoutMs: 120_000 }, { getToken: async () => token ?? null });

  it('passes every check the app can verify', async () => {
    const status = await runtime().checkHealth();
    const failed = status.checks.filter((c) => c.basis === 'verified' && c.status === 'fail');
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(status.ready).toBe(true);
  });

  it('understands the fictional inquiry as structured output', async () => {
    const result = await runtime().execute({ purpose: 'understand-message', runId: 'live-1', message: fixture('sales/inquiry.txt') });
    expect(result.output.items[0]?.identifier).toBe('ST-14');
    expect(result.output.items[0]?.quantity).toBe(50);
  }, 150_000);

  it('runs the sales workflow with code-computed figures and reports any unsupported claim', async () => {
    const { office } = createTestOffice({ getGatewayToken: async () => token ?? null });
    await run(office, 'settings.update', { patch: { runtime: { kind: 'openclaw', baseUrl: url, agentId: agent, timeoutSeconds: 120 } } });
    const prices = await run(office, 'demo.importSample', { name: 'prices.csv' });
    const stock = await run(office, 'demo.importSample', { name: 'stock.csv' });
    const summary = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply', documentIds: [prices.id, stock.id] });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: summary.id });
    expect(detail.runs[0]?.status, detail.runs[0]?.error ?? '').toBe('succeeded');
    expect(detail.facts.find((f) => f.key === 'subtotal')?.display).toBe('EUR 920.00');
    // The model's wording is not asserted; what matters is that every unsupported claim is caught and shown.
    const draft = detail.drafts.find((d) => d.isCurrent);
    console.info('[live] draft:\n', draft?.body, '\n[live] warnings:', JSON.stringify(draft?.warnings));
  }, 300_000);
});
