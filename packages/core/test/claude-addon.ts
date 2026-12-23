import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

/** Talks to the real add-on the way the Claude app does: JSON-RPC lines over stdio. */
export class AddOn {
  private readonly process: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (message: Record<string, unknown>) => void>();
  readonly output: Record<string, unknown>[] = [];
  private next = 1;

  constructor(script: string, env: Record<string, string>) {
    this.process = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, ...env } });
    createInterface({ input: this.process.stdout }).on('line', (line) => {
      const message = JSON.parse(line) as Record<string, unknown>;
      this.output.push(message);
      this.waiting.get(message.id as number)?.(message);
    });
  }

  close(): void {
    this.process.kill();
  }

  write(text: string | Uint8Array): void {
    this.process.stdin.write(text);
  }

  request(method: string, params: unknown = {}): Promise<{ result?: Record<string, unknown>; error?: { code: number } }> {
    const id = this.next++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async call(name: string, args: unknown = {}): Promise<{ text: string; isError: boolean }> {
    const { result } = await this.request('tools/call', { name, arguments: args });
    const { content, isError } = result as { content: { text: string }[]; isError: boolean };
    return { text: content[0]?.text ?? '', isError };
  }
}
