import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Stands in for a company's internal dashboard API, on loopback. */
export class FakeDashboard {
  key = 'dash-key-that-is-secret';
  readonly requests: { method: string; url: URL; headers: IncomingMessage['headers'] }[] = [];
  products: Record<string, unknown>[] = [
    { id: 901, code: 'ST-14', name: 'Aluminium laptop stand', price: { amount: 18.4, currency: 'EUR' }, stockQty: 32, purchasePrice: 11.2 },
    { id: 902, code: 'ST-140', name: 'Adjustable desk stand', price: { amount: 31, currency: 'EUR' }, stockQty: 260, purchasePrice: 19 },
  ];
  /** Overrides the usual answer. */
  respond: ((request: IncomingMessage, response: ServerResponse, url: URL) => void) | null = null;
  private server: Server | null = null;

  get origin(): string {
    return `http://127.0.0.1:${(this.server?.address() as AddressInfo | null)?.port ?? 0}`;
  }
  get url(): string {
    return `${this.origin}/api/products`;
  }

  async start(): Promise<this> {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', this.origin);
      this.requests.push({ method: request.method ?? '', url, headers: request.headers });
      if (this.respond) return this.respond(request, response, url);
      const sent = request.headers['x-api-key'] ?? request.headers.authorization?.replace(/^Bearer /, '');
      if (sent !== this.key) return this.json(response, 401, { error: 'unauthorized' });
      const page = Number(url.searchParams.get('page') ?? 0);
      const size = Number(url.searchParams.get('size') ?? 0);
      const items = page && size ? this.products.slice((page - 1) * size, page * size) : this.products;
      return this.json(response, 200, { data: items, meta: { total: this.products.length, generatedAt: Date.now() } });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return this;
  }

  json(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
    this.server = null;
  }
}
