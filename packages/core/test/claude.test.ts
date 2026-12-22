import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_MODELS, ClaudeRuntime, DEFAULT_SETTINGS, NANO_USD, Office, RuntimeError, chooseLevel, costNanoUsd, nextLevel, normalizeClaudeKey, type ClaudeConfig, type RuntimeRequest } from '../src/index.ts';
import { FakeClaude, GOOD_REPLY, INQUIRY, type ClaudeRequest } from './fake-claude.ts';
import { ARTA, FIXTURES, createTestOffice, fixture, openSalesCase, run, settle, tempDir } from './helpers.ts';

const auto = DEFAULT_SETTINGS.claude;
const HAIKU = CLAUDE_MODELS.fast.id;
const SONNET = CLAUDE_MODELS.standard.id;
const OPUS = CLAUDE_MODELS.strong.id;
const FABLE = CLAUDE_MODELS.top.id;

let claude: FakeClaude;
beforeEach(async () => {
  claude = await new FakeClaude().start();
});
afterEach(async () => {
  await claude.stop();
});

const read = (message: string): RuntimeRequest => ({ purpose: 'understand-message', runId: 'r', message });
const compose = { purpose: 'compose-reply', runId: 'r', brief: { language: 'en', facts: [] } } as unknown as RuntimeRequest;

describe('which model does what', () => {
  it('reads short English with the cheapest model and writes with the standard one', () => {
    expect(chooseLevel(read(fixture('sales/inquiry.txt')), auto)).toBe('fast');
    expect(chooseLevel(compose, auto)).toBe('standard');
    expect(chooseLevel({ purpose: 'understand-notes', runId: 'r', notes: fixture('general/meeting-notes.txt'), language: 'en' }, auto)).toBe('fast');
    expect(chooseLevel({ purpose: 'summarize', runId: 'r', title: 't', text: 'The report is short.', language: 'en' }, auto)).toBe('fast');
  });

  it('moves Albanian and long texts up one level', () => {
    expect(chooseLevel(read(fixture('operations/request.txt')), auto)).toBe('standard');
    expect(chooseLevel(read('We would like to order. '.repeat(400)), auto)).toBe('standard');
    expect(chooseLevel({ purpose: 'summarize', runId: 'r', title: 't', text: 'The report is short.', language: 'sq' }, auto)).toBe('standard');
    expect(chooseLevel({ purpose: 'summarize', runId: 'r', title: 't', text: 'The report is long. '.repeat(1000), language: 'en' }, auto)).toBe('standard');
  });

  it('follows a level IT fixed, and never reaches the most expensive model by itself', () => {
    expect(chooseLevel(read('hello'), { ...auto, reading: 'strong' })).toBe('strong');
    const everythingAllowed = { ...auto, strongerAllowed: true, topAllowed: true };
    expect(nextLevel('fast', everythingAllowed)).toBe('standard');
    expect(nextLevel('standard', everythingAllowed)).toBe('strong');
    expect(nextLevel('strong', everythingAllowed)).toBeNull();
    expect(nextLevel('standard', { ...auto, strongerAllowed: false })).toBeNull();
  });

  it('estimates cost in exact integers, with the long-prompt price where there is one', () => {
    expect(costNanoUsd(HAIKU, 1_000_000, 0)).toBe(0.5 * NANO_USD);
    expect(costNanoUsd(HAIKU, 1_000, 500)).toBe(350_000);
    expect(costNanoUsd(SONNET, 1_000, 500)).toBe(7_000_000);
    expect(costNanoUsd(OPUS, 1_000, 500)).toBe(14_000_000);
    expect(costNanoUsd(FABLE, 1_000, 500)).toBe(28_000_000);
    expect(costNanoUsd('some-other-model', 1, 1)).toBeNull();
  });
});

describe('the API key', () => {
  it('accepts an ordinary key and refuses admin keys, subscription tokens and other text', () => {
    expect(normalizeClaudeKey('  sk-ant-api03-abcdefghijklmnopqrstuvwxyz \n')).toBe('sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
    expect(() => normalizeClaudeKey('sk-ant-admin01-abcdefghijklmnopqrstuvwxyz')).toThrow(/admin key/);
    expect(() => normalizeClaudeKey('sk-ant-oat01-abcdefghijklmnopqrstuvwxyz')).toThrow(/personal Claude plan/);
    expect(() => normalizeClaudeKey('my password')).toThrow(/does not look like/);
  });
});

const config = (overrides: Partial<ClaudeConfig> = {}): ClaudeConfig => ({ baseUrl: claude.url, timeoutMs: 2_000, maxRequestBytes: 256 * 1024, maxRetries: 0, monthlyBudgetUsd: 20, levels: ['fast', 'standard', 'strong'], ...overrides });
const runtimeFor = (overrides: Partial<ClaudeConfig> = {}, key: string | null = claude.key) => new ClaudeRuntime(config(overrides), { getApiKey: async () => key });
const failure = async (promise: Promise<unknown>): Promise<RuntimeError> => {
  const error = await promise.then(() => null, (reason: unknown) => reason);
  if (error instanceof RuntimeError) return error;
  throw new Error(`expected a RuntimeError, got ${String(error)}`);
};
const inquiry = { purpose: 'understand-message', runId: 'run_1', message: fixture('sales/inquiry.txt') } as const;

describe('requests to Claude', () => {
  it('sends one stand-alone, tool-less request held to a schema, and reads the answer after the thinking', async () => {
    const result = await runtimeFor().execute(inquiry, undefined, { level: 'fast' });
    expect(result.output.items[0]).toMatchObject({ identifier: 'ST-14', quantity: 50 });
    expect(result).toMatchObject({ model: HAIKU, usage: { inputTokens: 1000, outputTokens: 500 }, costNanoUsd: 350_000 });

    const [sent] = claude.requests;
    expect(sent?.body).toMatchObject({ model: HAIKU, max_tokens: 16_000, output_config: { effort: 'low', format: { type: 'json_schema' } } });
    expect(sent?.body).not.toHaveProperty('tools');
    expect(sent?.body).not.toHaveProperty('metadata');
    expect(sent?.body).not.toHaveProperty('temperature');
    expect(sent?.body).not.toHaveProperty('fallbacks');
    expect(sent?.body.messages).toHaveLength(1);
    expect(Object.keys(sent?.body.output_config?.format?.schema?.properties ?? {})).toContain('orderIds');
  });

  it('lets Anthropic answer with another Claude model when a safety filter declines, and prices each share', async () => {
    claude.answer = () => ({
      output: INQUIRY,
      servedBy: 'claude-sonnet-5',
      iterations: [
        { type: 'message', model: SONNET, input_tokens: 1000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
        { type: 'fallback_message', model: 'claude-sonnet-5', input_tokens: 1000, output_tokens: 400, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
      ],
    });
    const result = await runtimeFor().execute(inquiry, undefined, { level: 'standard' });
    expect(claude.requests[0]?.body).toMatchObject({ fallbacks: 'default' });
    expect(claude.requests[0]?.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(result).toMatchObject({ model: 'claude-sonnet-5', usage: { inputTokens: 2000, outputTokens: 410 }, costNanoUsd: 2000 * 2000 + 410 * 10_000 });
  });

  it('ignores a key or address set in the computer’s environment', async () => {
    const before = { ...process.env };
    Object.assign(process.env, { ANTHROPIC_API_KEY: 'sk-ant-from-env', ANTHROPIC_AUTH_TOKEN: 'env-token', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' });
    try {
      await runtimeFor().execute(inquiry, undefined, { level: 'fast' });
      expect(JSON.stringify(claude.requests[0]?.headers)).not.toMatch(/env-token|from-env/);
    } finally {
      process.env = before;
    }
  });

  it.each([
    ['schema_enforcement_failed', 'malformed-output'],
    ['max_tokens', 'malformed-output'],
    ['refusal', 'refused'],
    ['tool_use', 'tool-requested'],
  ])('treats stop reason %s as a failure that was still billed', async (stopReason, code) => {
    claude.answer = () => ({ output: INQUIRY, stopReason });
    const error = await failure(runtimeFor().execute(inquiry, undefined, { level: 'fast' }));
    expect(error.code).toBe(code);
    expect(error.billed).toMatchObject({ model: HAIKU, costNanoUsd: 350_000 });
  });

  it.each([
    [401, 'authentication_error', 'unauthorized', /Ask IT for a new one/],
    [402, 'billing_error', 'misconfigured', /billing problem/],
    [403, 'permission_error', 'misconfigured', /cannot use Haiku 5\.5/],
    [404, 'not_found_error', 'misconfigured', /cannot use Haiku 5\.5/],
    [413, 'request_too_large', 'too-large', /too large/],
    [429, 'rate_limit_error', 'rate-limited', /spending limit/],
    [500, 'api_error', 'unavailable', /Your work is saved/],
    [529, 'overloaded_error', 'unavailable', /Your work is saved/],
    [400, 'invalid_request_error', 'failed', /HTTP 400/],
  ])('explains HTTP %i in plain words', async (status, errorType, code, message) => {
    claude.answer = () => ({ status, errorType });
    const error = await failure(runtimeFor().execute(inquiry, undefined, { level: 'fast' }));
    expect(error.code).toBe(code);
    expect(error.message).toMatch(message);
  });

  it('handles a missing key, an unreachable service, a redirect and cancellation', async () => {
    expect((await failure(runtimeFor({}, null).execute(inquiry))).code).toBe('unauthorized');

    const elsewhere = await new FakeClaude().start();
    claude.answer = () => ({ redirectTo: `${elsewhere.url}/v1/messages` });
    expect((await failure(runtimeFor().execute(inquiry))).code).toBe('unavailable');
    expect(elsewhere.requests).toHaveLength(0);
    await elsewhere.stop();

    const controller = new AbortController();
    controller.abort();
    expect((await failure(runtimeFor().execute(inquiry, controller.signal))).code).toBe('cancelled');
    expect((await failure(runtimeFor({ baseUrl: 'http://127.0.0.1:9' }).execute(inquiry))).code).toBe('unavailable');
  });

  it('checks the key and the models without a billed request', async () => {
    expect(await runtimeFor().checkHealth()).toMatchObject({ runtime: 'claude', ready: true, inferenceLocation: 'remote-provider' });
    expect((await runtimeFor({}, 'sk-ant-wrong').checkHealth()).checks[0]).toMatchObject({ id: 'key', status: 'fail' });
    expect((await runtimeFor({}, null).checkHealth()).summary).toMatch(/not connected yet/);
    claude.models = [HAIKU, SONNET];
    const limited = await runtimeFor().checkHealth();
    expect(limited.ready).toBe(false);
    expect(limited.checks.find((check) => check.id === 'models')?.detail).toMatch(/Opus 5\.6/);
    expect(claude.requests).toHaveLength(0);
  });
});

async function claudeOffice(settings: Partial<typeof auto> = {}, key: string | null = claude.key) {
  const context = createTestOffice({ getClaudeKey: async () => key, claudeBaseUrl: claude.url });
  await run(context.office, 'settings.update', { patch: { runtime: { kind: 'claude', maxRetries: 0 }, claude: settings } });
  return context;
}
const isReading = (request: ClaudeRequest) => 'message' in request.data;
const currentDraft = (detail: { drafts: { isCurrent: boolean; body: string; note: string | null; warnings: { severity: string }[] }[] }) => detail.drafts.find((draft) => draft.isCurrent);

describe('the sales workflow on Claude', () => {
  it('uses Haiku to read and Sonnet to write, and adds up the cost', async () => {
    const { office } = await claudeOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(claude.modelsAsked()).toEqual([HAIKU, SONNET]);
    expect(detail.summary.status).toBe('awaiting_review');
    expect(detail.facts.find((fact) => fact.key === 'subtotal')?.display).toBe('EUR 920.00');
    expect(currentDraft(detail)?.warnings).toEqual([]);

    const usage = await run(office, 'usage.summary');
    expect(usage.monthCostNanoUsd).toBe(350_000 + 7_000_000);
    expect(usage.byModel.map((row) => [row.label, row.requests, row.costNanoUsd])).toEqual(expect.arrayContaining([['Haiku 5.5', 1, 350_000], ['Sonnet 5.6', 1, 7_000_000]]));

    // Only the brief travels: no file names, no other product's row, no other client.
    expect(JSON.stringify(claude.requests.map((request) => request.body))).not.toMatch(/prices\.csv|stock\.csv|Adjustable desk stand|Drini Office/);
  });

  it('reads a message once, unless the text changes', async () => {
    const { office } = await claudeOffice();
    const text = fixture('sales/inquiry.txt');
    await run(office, 'capture.analyze', { text });
    await run(office, 'capture.start', { text, workflow: 'quote-reply' });
    await settle(office);
    expect(claude.requests.filter(isReading)).toHaveLength(1);
    await run(office, 'capture.start', { text: `${text}\nPS: make it 60.`, workflow: 'quote-reply' });
    await settle(office);
    expect(claude.requests.filter(isReading)).toHaveLength(2);
  });

  it('merges the rewrites that several new files would each cause', async () => {
    const { office } = await claudeOffice({ strongerAllowed: false });
    const { caseId } = await openSalesCase(office);
    claude.answer = () => ({ output: GOOD_REPLY, delayMs: 60 });
    const before = claude.requests.length;
    const prices = (await run(office, 'documents.list')).find((document) => document.title === 'prices.csv');
    for (const price of ['18.50', '18.60', '18.70', '18.80']) {
      const bytes = new TextEncoder().encode(fixture('sales/prices.csv').replace('18.40', price));
      await office.importDocument({ filename: 'prices.csv', bytes, scope: 'organization', replaceDocumentId: prices?.id });
    }
    await settle(office);
    // One rewrite was already under way; the other three became one, written from the latest price.
    expect(claude.requests.length - before).toBe(2);
    expect(JSON.stringify(claude.requests.at(-1)?.data)).toContain('18.80');
    expect((await run(office, 'cases.get', { id: caseId })).facts.find((fact) => fact.key === 'unit_price')?.display).toBe('EUR 18.80');
  });

  it('gives an invented price one try on the stronger model, and keeps the good answer', async () => {
    claude.answer = (request) => ({ output: isReading(request) ? INQUIRY : request.model === SONNET ? { ...GOOD_REPLY, body: 'Hi Mira,\n\nThat is EUR 870.00 and will arrive on Friday.\n\nArta' } : GOOD_REPLY });
    const { office } = await claudeOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(claude.modelsAsked()).toEqual([HAIKU, SONNET, OPUS]);
    expect(detail.drafts).toHaveLength(1);
    expect(currentDraft(detail)?.body).toBe(GOOD_REPLY.body);
    expect((await run(office, 'usage.summary')).monthCostNanoUsd).toBe(350_000 + 7_000_000 + 14_000_000);
  });

  it('stops after one stronger try and still shows the employee what is wrong', async () => {
    claude.answer = (request) => ({ output: isReading(request) ? INQUIRY : { ...GOOD_REPLY, body: 'Hi Mira,\n\nThat is EUR 870.00.\n\nArta' } });
    const { office } = await claudeOffice({ topAllowed: true });
    const { caseId } = await openSalesCase(office);
    expect(claude.modelsAsked()).toEqual([HAIKU, SONNET, OPUS]);
    expect(currentDraft(await run(office, 'cases.get', { id: caseId }))?.warnings.some((warning) => warning.severity === 'block')).toBe(true);
  });

  it('keeps the first draft when the stronger model fails', async () => {
    claude.answer = (request) => (isReading(request) ? { output: INQUIRY } : request.model === SONNET ? { output: { ...GOOD_REPLY, body: 'Hi Mira,\n\nThat is EUR 870.00.\n\nArta' } } : { status: 529, errorType: 'overloaded_error' });
    const { office } = await claudeOffice();
    const { caseId } = await openSalesCase(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(currentDraft(detail)?.body).toContain('870.00');
    expect(detail.summary.status).toBe('awaiting_review');
  });

  it('does not use the stronger model when IT switched it off', async () => {
    claude.answer = (request) => ({ output: isReading(request) ? INQUIRY : { ...GOOD_REPLY, body: 'Hi Mira,\n\nThat is EUR 870.00.\n\nArta' } });
    const { office } = await claudeOffice({ strongerAllowed: false });
    const { caseId } = await openSalesCase(office);
    expect(claude.modelsAsked()).toEqual([HAIKU, SONNET]);
    expect(await office.execute('cases.prepareReply', { id: caseId, mode: 'recompose', level: 'strong' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/switched off/) } });
  });

  it('rewrites with the stronger model on request, and the old approval no longer counts', async () => {
    const { office } = await claudeOffice();
    const { caseId } = await openSalesCase(office);
    const before = await run(office, 'cases.get', { id: caseId });
    await run(office, 'approvals.approve', { id: before.approvals.find((approval) => approval.status === 'pending')?.id, acknowledged: [] });
    claude.answer = () => ({ output: { ...GOOD_REPLY, body: GOOD_REPLY.body.replace('Kind regards', 'Best regards') } });

    await run(office, 'cases.prepareReply', { id: caseId, mode: 'recompose', level: 'strong' });
    await settle(office);
    const after = await run(office, 'cases.get', { id: caseId });
    // The request was already understood, so only the writing is paid for again.
    expect(claude.modelsAsked()).toEqual([HAIKU, SONNET, OPUS]);
    expect(claude.requests.at(-1)?.body.output_config?.effort).toBe('high');
    expect(currentDraft(after)).toMatchObject({ body: expect.stringContaining('Best regards'), note: 'Rewritten with a stronger model' });
    expect(after.summary.status).toBe('awaiting_review');
    expect(after.canCopy).toBe(false);
  });

  it('uses the most capable model only after IT allowed it and the employee asked', async () => {
    const { office } = await claudeOffice();
    const { caseId } = await openSalesCase(office);
    expect((await office.execute('cases.prepareReply', { id: caseId, mode: 'recompose', level: 'top' })).ok).toBe(false);
    await run(office, 'settings.update', { patch: { claude: { topAllowed: true } } });
    await run(office, 'cases.prepareReply', { id: caseId, mode: 'recompose', level: 'top' });
    await settle(office);
    expect(claude.modelsAsked().at(-1)).toBe(FABLE);
  });

  it('stops at the monthly budget, and starts again in a new month', async () => {
    claude.answer = (request) => ({ output: isReading(request) ? INQUIRY : GOOD_REPLY, inputTokens: 60_000, outputTokens: 90_000 });
    const { office, clock } = await claudeOffice({ monthlyBudgetUsd: 1 });
    const { caseId } = await openSalesCase(office);
    const asked = claude.requests.length;
    await run(office, 'cases.revise', { id: caseId, instruction: { kind: 'shorten' } });
    await settle(office);
    const detail = await run(office, 'cases.get', { id: caseId });
    expect(detail.runs.find((entry) => entry.kind === 'revise-draft')?.error).toMatch(/budget of \$1 is used up/);
    expect(claude.requests).toHaveLength(asked);
    // The work itself is untouched.
    expect(currentDraft(detail)?.body).toBe(GOOD_REPLY.body);

    clock.set('2027-01-04T09:00:00.000Z');
    await run(office, 'cases.revise', { id: caseId, instruction: { kind: 'clarify' } });
    await settle(office);
    expect(claude.requests.length).toBeGreaterThan(asked);
  });

  it('refuses to send anything when only local processing is allowed', async () => {
    const { office } = await claudeOffice();
    await run(office, 'settings.update', { patch: { runtime: { localOnlyRequired: true } } });
    const { id } = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply' });
    await settle(office);
    expect((await run(office, 'cases.get', { id })).runs[0]?.error).toMatch(/requires local-only processing/);
    expect(claude.requests).toHaveLength(0);
  });

  it('never falls back to the demo assistant, and keeps the key out of everything stored', async () => {
    const { office } = await claudeOffice({}, null);
    const { id } = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply' });
    await settle(office);
    const detail = await run(office, 'cases.get', { id });
    expect(detail.drafts).toHaveLength(0);
    expect(detail.runs[0]).toMatchObject({ status: 'failed', runtimeName: 'claude' });

    const connected = await claudeOffice();
    await openSalesCase(connected.office);
    const dump = ['settings', 'events', 'runs', 'model_usage', 'workspace'].map((table) => JSON.stringify(connected.office.db.all(`SELECT * FROM ${table}`))).join('\n');
    expect(dump + JSON.stringify(await run(connected.office, 'app.state')) + JSON.stringify(await run(connected.office, 'runtime.status'))).not.toContain(claude.key);
  });
});

describe('existing offices', () => {
  it('keeps every setting of an office saved before Claude existed, and starts new ones on Claude', async () => {
    const dbPath = `${tempDir()}/office.sqlite`;
    const open = () => new Office({ dbPath, documentsDir: null, mode: 'live', fixturesDir: FIXTURES, initialProfile: ARTA });
    const first = open();
    expect(first.state().settings.runtime.kind).toBe('claude');
    const { claude: _added, ...older } = first.updateSettings({ theme: 'dark', runtime: { kind: 'openclaw', dailyRequestLimit: 42 } });
    first.db.run("UPDATE settings SET value = ? WHERE key = 'app'", [JSON.stringify(older)]);
    await first.close();

    const reopened = open();
    expect(reopened.state().settings).toMatchObject({ theme: 'dark', runtime: { kind: 'openclaw', dailyRequestLimit: 42 }, claude: auto });
    await reopened.close();
  });
});
