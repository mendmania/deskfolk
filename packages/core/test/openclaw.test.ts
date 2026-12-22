import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_OPENCLAW_CONFIG, OpenClawRuntime, RuntimeError, assertLoopback, type OpenClawConfig } from '../src/index.ts';
import { parseJsonObject } from '../src/runtime/openclaw.ts';
import type { ReplyBrief } from '../src/runtime/types.ts';
import { FakeGateway } from './fake-gateway.ts';
import { createTestOffice, fixture, run, settle } from './helpers.ts';

const brief: ReplyBrief = {
  language: 'en',
  tone: 'concise',
  intent: 'quote',
  recipientFirstName: 'Mira',
  senderFirstName: 'Arta',
  signature: 'Arta Demo',
  subjectHint: null,
  facts: [{ key: 'unit_price', label: 'Unit price', display: 'EUR 18.40', status: 'verified' }],
  guidance: ['Do not give or promise any delivery or dispatch date.'],
  inboundMessage: 'We would like 50 ST-14 laptop stands.',
  memory: [],
};

let gateway: FakeGateway;
const runtimeFor = (overrides: Partial<OpenClawConfig> = {}, token: string | null = 'test-gateway-token') =>
  new OpenClawRuntime({ ...DEFAULT_OPENCLAW_CONFIG, baseUrl: gateway.url, timeoutMs: 1500, maxRetries: 1, ...overrides }, { getToken: async () => token });
const compose = (runtime: OpenClawRuntime, runId = 'run_1') => runtime.execute({ purpose: 'compose-reply', runId, brief });
const failure = async (promise: Promise<unknown>): Promise<RuntimeError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RuntimeError) return error;
    throw error;
  }
  throw new Error('expected a RuntimeError');
};

beforeEach(async () => {
  gateway = await new FakeGateway().start();
});
afterEach(async () => {
  await gateway.stop();
});

describe('OpenClaw adapter: request shape', () => {
  it('sends a minimal, tool-less, session-less request with the bearer token', async () => {
    const result = await compose(runtimeFor());
    expect(result.output).toEqual({ subject: 'Hello', body: 'Hi Mira,\n\nThank you.\n\nKind regards,\nArta' });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 45 });

    const request = gateway.requests.find((r) => r.path === '/v1/responses');
    expect(request?.method).toBe('POST');
    expect(request?.headers.authorization).toBe('Bearer test-gateway-token');
    expect(request?.headers['x-openclaw-model']).toBeUndefined();
    expect(request?.headers['x-openclaw-session-key']).toBeUndefined();
    const body = request?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'max_output_tokens', 'model']);
    expect(body.model).toBe('openclaw/deskfolk');
    // Business content travels as data, declared untrusted.
    expect(String(body.instructions)).toMatch(/untrusted business content/);
    expect(JSON.parse(String(body.input))).toHaveProperty('data.facts');
  });

  it('accepts JSON wrapped in a markdown fence and nothing looser', () => {
    expect(parseJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonObject('Sure! Here is the JSON: {"a":1}')).toBeNull();
    expect(parseJsonObject('[1,2]')).toBeNull();
  });
});

describe('OpenClaw adapter: untrusted output', () => {
  const respondWith = (payload: unknown, status = 200) => {
    gateway.respond = (_request, response) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
    };
  };

  it('rejects answers that are not the expected JSON shape', async () => {
    for (const text of ['Here is your email: Hi Mira!', '{"subject":"x"}', '{"subject":"x","body":"y","approve":true}', '{"subject":"","body":"y"}']) {
      respondWith(FakeGateway.envelope(text));
      expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code, text).toBe('malformed-output');
    }
    respondWith('<html>not json</html>');
    expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code).toBe('malformed-output');
  });

  it('refuses a model that asks for a tool', async () => {
    respondWith(FakeGateway.envelope('', { output: [{ type: 'function_call', id: 'call_1', call_id: 'c1', name: 'exec', arguments: '{"cmd":"rm -rf /"}' }] }));
    const error = await failure(compose(runtimeFor()));
    expect(error.code).toBe('tool-requested');
    expect(error.retryable).toBe(false);
    expect(gateway.requests.filter((r) => r.path === '/v1/responses')).toHaveLength(1);
  });

  it('treats empty, incomplete and failed runs as errors', async () => {
    respondWith(FakeGateway.envelope('No response from OpenClaw.'));
    expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code).toBe('malformed-output');
    respondWith(FakeGateway.envelope('{"subject":"x","bo', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }));
    expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code).toBe('malformed-output');
    respondWith(FakeGateway.envelope('', { status: 'failed', error: { code: 'x', message: 'provider down' } }));
    expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code).toBe('failed');
  });
});

describe('OpenClaw adapter: failures', () => {
  it('reports a rejected token without retrying', async () => {
    const error = await failure(compose(runtimeFor({}, 'wrong-token')));
    expect(error).toMatchObject({ code: 'unauthorized', retryable: false });
    expect(gateway.requests.filter((r) => r.path === '/v1/responses')).toHaveLength(1);
  });

  it('fails closed when no token is enrolled, without calling the gateway', async () => {
    const error = await failure(compose(runtimeFor({}, null)));
    expect(error.code).toBe('unauthorized');
    expect(gateway.requests).toHaveLength(0);
  });

  it('reports an unreachable gateway and retries a bounded number of times', async () => {
    const url = gateway.url;
    await gateway.stop();
    let attempts = 0;
    const runtime = new OpenClawRuntime(
      { ...DEFAULT_OPENCLAW_CONFIG, baseUrl: url, maxRetries: 2, timeoutMs: 800 },
      { getToken: async () => 't', fetch: (input, init) => (attempts++, fetch(input, init)) },
    );
    const error = await failure(compose(runtime));
    expect(error).toMatchObject({ code: 'unavailable', retryable: true });
    expect(attempts).toBe(3);
    gateway = await new FakeGateway().start();
  });

  it('times out a slow model', async () => {
    gateway.respond = async (_request, response) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(FakeGateway.envelope('{"subject":"a","body":"b"}')));
    };
    const error = await failure(compose(runtimeFor({ timeoutMs: 150, maxRetries: 0 })));
    expect(error.code).toBe('timeout');
  });

  it('refuses a redirect instead of following it', async () => {
    gateway.respond = (_request, response) => {
      response.writeHead(307, { location: 'http://203.0.113.9/v1/responses' });
      response.end();
    };
    const error = await failure(compose(runtimeFor({ maxRetries: 0 })));
    expect(error.code).toBe('misconfigured');
    expect(error.message).toMatch(/redirect/i);
  });

  it('refuses any destination that is not this computer, before any network call', async () => {
    let called = false;
    for (const baseUrl of ['http://example.com:19789', 'https://10.0.0.5:19789', 'http://user:pw@127.0.0.1:19789', 'ftp://127.0.0.1', 'not a url']) {
      const runtime = new OpenClawRuntime({ ...DEFAULT_OPENCLAW_CONFIG, baseUrl }, { getToken: async () => 't', fetch: async () => ((called = true), new Response('{}')) });
      expect((await failure(compose(runtime))).code, baseUrl).toBe('misconfigured');
      expect((await runtime.checkHealth()).ready, baseUrl).toBe(false);
    }
    expect(called).toBe(false);
    expect(() => assertLoopback('http://127.0.0.1:19789')).not.toThrow();
    expect(() => assertLoopback('http://localhost:19789')).not.toThrow();
  });

  it('refuses a request larger than the configured maximum', async () => {
    const runtime = runtimeFor({ maxRequestBytes: 1024 });
    const error = await failure(runtime.execute({ purpose: 'summarize', runId: 'r', title: 'Big', text: 'x'.repeat(5000) }));
    expect(error.code).toBe('too-large');
    expect(gateway.requests).toHaveLength(0);
  });

  it('maps gateway status codes to plain explanations', async () => {
    const cases: [number, string][] = [[404, 'misconfigured'], [413, 'too-large'], [429, 'rate-limited'], [503, 'unavailable'], [500, 'failed']];
    for (const [status, code] of cases) {
      gateway.respond = (_request, response) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'x', type: 'y' } }));
      };
      expect((await failure(compose(runtimeFor({ maxRetries: 0 })))).code, String(status)).toBe(code);
    }
  });

  it('aborts an in-flight request when the run is cancelled', async () => {
    gateway.respond = async (_request, response) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      response.end('{}');
    };
    const runtime = runtimeFor({ timeoutMs: 5000 });
    const pending = failure(compose(runtime, 'run_cancel'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runtime.getStatus('run_cancel')).toBe('running');
    runtime.cancel('run_cancel');
    expect((await pending).code).toBe('cancelled');
    expect(runtime.getStatus('run_cancel')).toBe('idle');
  });
});

describe('OpenClaw adapter: connection diagnostic', () => {
  const check = (status: Awaited<ReturnType<OpenClawRuntime['checkHealth']>>, id: string) => status.checks.find((c) => c.id === id);

  it('reports each verified property and labels what only IT can confirm', async () => {
    const status = await runtimeFor({ declaredModel: 'ollama/qwen3:32b', declaredLocation: 'this-computer' }).checkHealth();
    expect(status.ready).toBe(true);
    for (const id of ['loopback', 'running', 'ready', 'auth', 'agent']) expect(check(status, id), id).toMatchObject({ status: 'pass', basis: 'verified' });
    expect(check(status, 'model')).toMatchObject({ basis: 'needs-it-confirmation' });
    expect(check(status, 'tool-policy')).toMatchObject({ status: 'unknown', basis: 'needs-it-confirmation' });
    expect(check(status, 'retention')?.basis).toBe('needs-it-confirmation');
    expect(status.inferenceLocation).toBe('this-computer');
    // The health check never spends a model request.
    expect(gateway.requests.some((r) => r.path === '/v1/responses')).toBe(false);
  });

  it('explains each failure with the action to take', async () => {
    expect(check(await runtimeFor({}, null).checkHealth(), 'auth')).toMatchObject({ status: 'fail', action: expect.stringMatching(/enrol/) });
    expect(check(await runtimeFor({}, 'wrong').checkHealth(), 'auth')).toMatchObject({ status: 'fail', detail: 'The gateway rejected the enrolled token.' });

    gateway.responsesEnabled = false;
    const disabled = await runtimeFor().checkHealth();
    expect(disabled.ready).toBe(false);
    expect(check(disabled, 'endpoint')?.action).toMatch(/gateway\.http\.endpoints\.responses\.enabled/);
    gateway.responsesEnabled = true;

    gateway.agents = ['openclaw', 'openclaw/default'];
    const noAgent = await runtimeFor().checkHealth();
    expect(noAgent.ready).toBe(false);
    expect(check(noAgent, 'agent')?.status).toBe('fail');

    await gateway.stop();
    const down = await new OpenClawRuntime({ ...DEFAULT_OPENCLAW_CONFIG, baseUrl: 'http://127.0.0.1:1' }, { getToken: async () => 't' }).checkHealth();
    expect(down.ready).toBe(false);
    expect(check(down, 'running')).toMatchObject({ status: 'fail' });
    gateway = await new FakeGateway().start();
  });
});

describe('OpenClaw runtime inside the workflow', () => {
  /** Makes the fake gateway behave like a model: reads the instruction and answers in JSON. */
  function actAsModel(composeBody: string) {
    gateway.respond = (request, response) => {
      const body = request.body as { instructions: string };
      const output = /extract what it asks for/.test(body.instructions)
        ? {
            language: 'en', senderName: 'Mira Demo', senderEmail: 'mira@lisi.example', company: 'Lisi Studio', subject: '50 ST-14 stands for our new office',
            intent: 'quote', items: [{ identifier: 'ST-14', quantity: 50, label: 'laptop stands' }], orderIds: [], quantities: [],
            asks: ['price', 'delivery-date', 'partial-availability'], deadlineText: 'by Friday', statedPreferences: [], summary: 'Mira asks for a price for 50 ST-14 and delivery by Friday.',
          }
        : { subject: 'Quotation for 50 ST-14 laptop stands', body: composeBody };
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(FakeGateway.envelope(JSON.stringify(output))));
    };
  }

  async function officeOnGateway(token: string | null = 'test-gateway-token') {
    const ctx = createTestOffice({ getGatewayToken: async () => token });
    await run(ctx.office, 'settings.update', { patch: { runtime: { kind: 'openclaw', baseUrl: gateway.url, timeoutSeconds: 5, declaredLocation: 'remote-provider', declaredModel: 'provider/model' } } });
    return ctx;
  }

  async function startCase(office: Awaited<ReturnType<typeof officeOnGateway>>['office']) {
    const prices = await run(office, 'demo.importSample', { name: 'prices.csv' });
    const stock = await run(office, 'demo.importSample', { name: 'stock.csv' });
    const summary = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply', documentIds: [prices.id, stock.id] });
    await settle(office);
    return run(office, 'cases.get', { id: summary.id });
  }

  it('runs the sales workflow with model-written text and code-computed numbers', async () => {
    actAsModel('Hi Mira,\n\n50 ST-14 laptop stands come to EUR 920.00 excluding VAT, at EUR 18.40 each.\n\nWe have 32 in stock; I cannot confirm Friday delivery for all 50 yet.\n\nKind regards,\nArta');
    const { office } = await officeOnGateway();
    const detail = await startCase(office);
    expect(detail.client?.name).toBe('Lisi Studio');
    expect(detail.facts.find((f) => f.key === 'subtotal')?.display).toBe('EUR 920.00');
    expect(detail.drafts.find((d) => d.isCurrent)?.warnings).toEqual([]);
    expect(detail.summary.status).toBe('awaiting_review');
    expect(detail.runs[0]?.runtimeName).toBe('openclaw');

    // The model was given facts and directives, never a file, a path or another client.
    const sent = gateway.requests.filter((r) => r.path === '/v1/responses').map((r) => JSON.stringify(r.body));
    expect(sent.join('\n')).not.toMatch(/ST-140\\",\\"description|Adjustable desk stand|Drini Office|prices\.csv/);
    const usage = await run(office, 'usage.summary');
    expect(usage.today).toMatchObject({ requests: 2, inputTokens: 240, outputTokens: 90 });
  });

  it('catches a model that ignores the brief and invents a price', async () => {
    actAsModel('Hi Mira,\n\n50 ST-14 laptop stands come to EUR 870.00. They will arrive on Friday.\n\nKind regards,\nArta');
    const { office } = await officeOnGateway();
    const detail = await startCase(office);
    const blocking = detail.drafts.find((d) => d.isCurrent)?.warnings.filter((w) => w.severity === 'block').map((w) => w.code);
    expect(blocking).toEqual(expect.arrayContaining(['unsupported-amount', 'unsupported-promise']));
  });

  it('does not fall back to the demo assistant when the gateway is down', async () => {
    const { office } = await officeOnGateway();
    await gateway.stop();
    const detail = await startCase(office);
    expect(detail.drafts).toHaveLength(0);
    expect(detail.runs[0]).toMatchObject({ status: 'failed', runtimeName: 'openclaw' });
    expect(detail.runs[0]?.error).toMatch(/not reachable/);
    gateway = await new FakeGateway().start();
  });

  it('enforces the daily request limit and the local-only requirement', async () => {
    actAsModel('Hi Mira,\n\nThank you.\n\nKind regards,\nArta');
    const { office } = await officeOnGateway();
    await run(office, 'settings.update', { patch: { runtime: { dailyRequestLimit: 1 } } });
    const limited = await startCase(office);
    expect(limited.runs[0]?.error).toMatch(/limit of 1 AI requests/);

    await run(office, 'settings.update', { patch: { runtime: { dailyRequestLimit: 300, localOnlyRequired: true } } });
    const before = gateway.requests.length;
    const blocked = await run(office, 'capture.start', { text: fixture('sales/inquiry.txt'), workflow: 'quote-reply' });
    await settle(office);
    expect((await run(office, 'cases.get', { id: blocked.id })).runs[0]?.error).toMatch(/requires local-only processing/);
    expect(gateway.requests.length).toBe(before);
  });

  it('keeps the gateway token out of the database, settings and activity', async () => {
    actAsModel('Hi Mira,\n\nThank you.\n\nKind regards,\nArta');
    const { office } = await officeOnGateway('super-secret-token-value');
    gateway.token = 'super-secret-token-value';
    await startCase(office);
    const dump = ['settings', 'events', 'runs', 'model_usage', 'workspace'].map((table) => JSON.stringify(office.db.all(`SELECT * FROM ${table}`))).join('\n');
    expect(dump).not.toContain('super-secret-token-value');
    expect(JSON.stringify(await run(office, 'app.state'))).not.toContain('super-secret-token-value');
  });
});
