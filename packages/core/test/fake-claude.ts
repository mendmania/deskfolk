import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ClaudeRequest {
  path: string;
  headers: IncomingMessage['headers'];
  model: string;
  body: Record<string, unknown> & { system?: string; output_config?: { effort?: string; format?: { schema?: { properties?: Record<string, unknown> } } } };
  /** The `data` object Deskfolk put in the user message. */
  data: Record<string, unknown>;
}

export interface ClaudeAnswer {
  /** Object to return as the JSON answer, or raw text. */
  output?: unknown;
  stopReason?: string;
  status?: number;
  errorType?: string;
  inputTokens?: number;
  outputTokens?: number;
  /** Per-model usage, as reported when Anthropic's own fallback stepped in. */
  iterations?: unknown[];
  servedBy?: string;
  delayMs?: number;
  drop?: boolean;
  redirectTo?: string;
}

const EVERY_MODEL = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2'];

export const INQUIRY = {
  language: 'en', senderName: 'Mira Demo', senderEmail: 'mira@lisi.example', company: 'Lisi Studio', subject: '50 ST-14 stands for our new office', intent: 'quote',
  items: [{ identifier: 'ST-14', quantity: 50, label: 'laptop stands' }], orderIds: [], quantities: [{ value: 50, unit: 'units' }],
  asks: ['price', 'delivery-date', 'partial-availability'], deadlineText: 'by Friday', statedPreferences: [], summary: 'Asks for a price and delivery of 50 ST-14.',
};

export const GOOD_REPLY = {
  subject: 'Quotation for 50 ST-14 laptop stands',
  body: 'Hi Mira,\n\n50 ST-14 laptop stands come to EUR 920.00 excluding VAT, at EUR 18.40 each.\n\nWe have 32 in stock; I cannot confirm Friday delivery for all 50 yet.\n\nKind regards,\nArta',
};

/** Stands in for the Claude Messages and Models endpoints, on loopback, following Anthropic's documented shapes. */
export class FakeClaude {
  readonly requests: ClaudeRequest[] = [];
  key = 'sk-ant-api03-test-key-for-the-fake-server';
  models = [...EVERY_MODEL];
  /** Decides the answer. By default: the Lisi Studio inquiry is read and answered correctly. */
  answer: (request: ClaudeRequest) => ClaudeAnswer = (request) => ({ output: 'message' in request.data ? INQUIRY : GOOD_REPLY });
  private server: Server | null = null;

  get url(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo | null)?.port ?? 0}`;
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

  modelsAsked(): string[] {
    return this.requests.map((request) => request.model);
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const path = (request.url ?? '').split('?')[0] ?? '';
    const json = (status: number, payload: unknown) => {
      // Without this header the SDK would wait and retry, which is right in production and slow in tests.
      response.writeHead(status, { 'content-type': 'application/json', 'request-id': 'req_fake', 'x-should-retry': 'false' });
      response.end(JSON.stringify(payload));
    };
    const error = (status: number, type: string) => json(status, { type: 'error', error: { type, message: type }, request_id: 'req_fake' });

    const sent = request.headers['x-api-key'] ?? request.headers.authorization?.replace(/^Bearer /, '');
    if (sent !== this.key) return error(401, 'authentication_error');
    if (path === '/v1/models') {
      return json(200, { data: this.models.map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })), has_more: false, first_id: this.models[0], last_id: this.models.at(-1) });
    }
    if (path !== '/v1/messages') return error(404, 'not_found_error');

    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ClaudeRequest['body'] & { model: string; messages: { content: string }[] };
    const recorded: ClaudeRequest = { path, headers: request.headers, model: body.model, body, data: (JSON.parse(body.messages[0]?.content ?? '{}') as { data: Record<string, unknown> }).data };
    this.requests.push(recorded);
    if (!this.models.includes(body.model)) return error(404, 'not_found_error');

    const answer = this.answer(recorded);
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    if (answer.drop) return void request.socket.destroy();
    if (answer.redirectTo) {
      response.writeHead(307, { location: answer.redirectTo });
      return void response.end();
    }
    if (answer.status) return error(answer.status, answer.errorType ?? 'api_error');
    const text = typeof answer.output === 'string' ? answer.output : JSON.stringify(answer.output ?? {});
    return json(200, {
      id: 'msg_fake',
      type: 'message',
      role: 'assistant',
      model: answer.servedBy ?? body.model,
      // Current models think first: the answer is not the first block.
      content: [{ type: 'thinking', thinking: '', signature: 'sig' }, ...(text ? [{ type: 'text', text, citations: null }] : [])],
      stop_reason: answer.stopReason ?? 'end_turn',
      stop_sequence: null,
      stop_details: null,
      usage: { input_tokens: answer.inputTokens ?? 1000, output_tokens: answer.outputTokens ?? 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...(answer.iterations ? { iterations: answer.iterations } : {}) },
    });
  }
}
