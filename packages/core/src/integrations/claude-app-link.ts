import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface LinkReply {
  ok: boolean;
  text: string;
}

/**
 * Raised with every change to the add-on. The Claude app then offers it as an
 * update, and Deskfolk can tell who still has an older one.
 */
export const ADD_ON_VERSION = '0.2.0';

/** What the add-on reads to find the running office. */
export interface LinkFile {
  version: 1;
  /** A Unix socket or a Windows named pipe: never a network address. */
  address: string;
  secret: string;
}

const MAX_REQUEST_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
/** Unix socket addresses are cut off at 104 bytes on macOS and 108 on Linux. */
const MAX_SOCKET_PATH = 100;

/**
 * The private line between the add-on in the employee's Claude app and this
 * office: one JSON line in, one JSON line out, on this computer only.
 *
 * Only programs of the same computer account can read the file with the address
 * and the secret. Both are new every time Deskfolk opens and are removed when it closes.
 */
export class ClaudeAppLink {
  private server: Server | null = null;
  private readonly sockets = new Set<Socket>();
  private temporary: string | null = null;

  constructor(
    /** A folder of its own, e.g. "<data>/claude-app". */
    private readonly dir: string,
    private readonly handle: (request: unknown) => Promise<LinkReply>,
  ) {}

  get file(): string {
    return join(this.dir, 'connection.json');
  }

  get isOpen(): boolean {
    return this.server !== null;
  }

  async open(): Promise<void> {
    if (this.server) return;
    const secret = randomBytes(32).toString('hex');
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    this.removeLeftovers();
    const address = this.newAddress();
    const server = createServer((socket) => this.serve(socket, secret));
    this.server = server;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(address, resolve);
      });
    } catch (error) {
      this.close();
      throw error;
    }
    if (this.server !== server) return;
    server.on('error', (error) => console.error('[deskfolk] the Claude app connection failed', error));
    const content: LinkFile = { version: 1, address, secret };
    // Written beside it first, so the add-on never reads half a file.
    const draft = `${this.file}.new`;
    writeFileSync(draft, JSON.stringify(content), { mode: 0o600 });
    renameSync(draft, this.file);
  }

  /** Synchronous, so it also works while the app is quitting. */
  close(): void {
    const { server } = this;
    if (!server) return;
    this.server = null;
    rmSync(this.file, { force: true });
    server.close();
    for (const socket of this.sockets) socket.destroy();
    if (this.temporary) rmSync(this.temporary, { recursive: true, force: true });
    this.temporary = null;
  }

  /** When Deskfolk was ended from outside or crashed, nobody took its socket away. */
  private removeLeftovers(): void {
    for (const name of readdirSync(this.dir)) {
      if (/^d-[0-9a-f]{12}\.sock$/.test(name)) rmSync(join(this.dir, name), { force: true });
    }
  }

  private newAddress(): string {
    const name = `d-${randomBytes(6).toString('hex')}`;
    if (process.platform === 'win32') return `\\\\.\\pipe\\deskfolk-${randomBytes(16).toString('hex')}`;
    const path = join(this.dir, `${name}.sock`);
    if (Buffer.byteLength(path) <= MAX_SOCKET_PATH) return path;
    this.temporary = mkdtempSync(join(tmpdir(), 'deskfolk-'));
    return join(this.temporary, `${name}.sock`);
  }

  private serve(socket: Socket, secret: string): void {
    this.sockets.add(socket);
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => socket.destroy(), REQUEST_TIMEOUT_MS);
    socket.on('close', () => {
      clearTimeout(timer);
      this.sockets.delete(socket);
    });
    socket.on('error', () => socket.destroy());
    const receive = (chunk: Buffer): void => {
      const end = chunk.indexOf(10);
      const part = end === -1 ? chunk : chunk.subarray(0, end);
      size += part.length;
      if (size > MAX_REQUEST_BYTES) {
        socket.destroy();
        return;
      }
      chunks.push(part);
      if (end === -1) return;
      // One request per connection; anything after it is ignored.
      socket.off('data', receive);
      socket.resume();
      clearTimeout(timer);
      void this.answer(Buffer.concat(chunks).toString('utf8'), secret).then((reply) => {
        if (reply === null) socket.destroy();
        else socket.end(`${JSON.stringify(reply)}\n`);
      });
    };
    socket.on('data', receive);
  }

  /** Null: not from the add-on, so not even an explanation. */
  private async answer(line: string, secret: string): Promise<LinkReply | null> {
    let message: { secret?: unknown; request?: unknown };
    try {
      message = JSON.parse(line) as { secret?: unknown; request?: unknown };
    } catch {
      return null;
    }
    const given = Buffer.from(typeof message?.secret === 'string' ? message.secret : '');
    const expected = Buffer.from(secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      return await this.handle(message.request);
    } catch (error) {
      console.error('[deskfolk] a request from the Claude app failed', error);
      return { ok: false, text: 'Something went wrong in Deskfolk. Ask the person to look at Deskfolk, then try again.' };
    }
  }
}
