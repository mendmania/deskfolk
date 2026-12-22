import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

export type Responder = (request: RecordedRequest, response: ServerResponse) => void | Promise<void>;

/**
 * A stand-in for a dedicated OpenClaw gateway, listening on loopback only.
 * It implements just the surface the adapter uses, as documented for
 * v2026.12.17: /health, /readyz, /v1/models and POST /v1/responses.
 */
export class FakeGateway {
  readonly requests: RecordedRequest[] = [];
  token = 'test-gateway-token';
  agents = ['openclaw', 'openclaw/default', 'openclaw/deskfolk'];
  responsesEnabled = true;
  ready = true;
  /** Overrides the default behaviour of POST /v1/responses. */
  respond: Responder | null = null;
  private server: Server | null = null;

  get url(): string {
    const address = this.server?.address() as AddressInfo | null;
    return `http://127.0.0.1:${address?.port ?? 0}`;
  }

  async start(): Promise<this> {
    this.server = createServer((request, response) => void this.handle(request, response));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }

  /** Wraps model text in the non-streaming OpenResponses envelope. */
  static envelope(text: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'resp_test',
      object: 'response',
      created_at: 0,
      status: 'completed',
      model: 'openclaw/deskfolk',
      output: [{ type: 'message', id: 'msg_test', role: 'assistant', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 120, output_tokens: 45, total_tokens: 165 },
      ...extra,
    };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = parseBody(raw);
    const recorded: RecordedRequest = { method: request.method ?? '', path: request.url ?? '', headers: request.headers, body };
    this.requests.push(recorded);
    const json = (status: number, payload: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(payload));
    };
    const authorised = request.headers.authorization === `Bearer ${this.token}`;

    if (recorded.path === '/health') return json(200, { ok: true, status: 'live' });
    if (recorded.path === '/readyz') return json(this.ready ? 200 : 503, { ready: this.ready });
    if (recorded.path === '/v1/models') {
      if (!this.responsesEnabled) return json(404, { error: { message: 'Not found' } });
      if (!authorised) return json(401, { error: { message: 'Unauthorized', type: 'unauthorized' } });
      return json(200, { object: 'list', data: this.agents.map((id) => ({ id, object: 'model' })) });
    }
    if (recorded.path === '/v1/responses') {
      if (!this.responsesEnabled) return json(404, { error: { message: 'Not found' } });
      if (request.method !== 'POST') {
        response.writeHead(405, { allow: 'POST' });
        return void response.end('Method Not Allowed');
      }
      if (!authorised) return json(401, { error: { message: 'Unauthorized', type: 'unauthorized' } });
      if (this.respond) return void (await this.respond(recorded, response));
      return json(200, FakeGateway.envelope(JSON.stringify({ subject: 'Hello', body: 'Hi Mira,\n\nThank you.\n\nKind regards,\nArta' })));
    }
    return json(404, { error: { message: 'Not found' } });
  }
}

function parseBody(raw: string): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}
