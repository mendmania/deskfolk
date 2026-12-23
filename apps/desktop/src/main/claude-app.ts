import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shell } from 'electron';
import { strToU8, zipSync } from 'fflate';
import { ADD_ON_VERSION, ClaudeAppLink, type Office } from '@deskfolk/core';
import server from '../claude-addon/server.mjs?raw';

/** Connects this office to the employee's own Claude app: the private line, and the add-on that uses it. */
export class ClaudeAppConnection {
  private readonly link: ClaudeAppLink;
  private readonly dir: string;

  constructor(
    private readonly office: Office,
    base: string,
  ) {
    this.dir = join(base, 'claude-app');
    this.link = new ClaudeAppLink(this.dir, (request) => office.claudeApp.handle(request));
  }

  /** The line is open only while the employee has chosen the Claude app. */
  sync(): void {
    if (this.office.state().settings.runtime.kind !== 'claude-app') this.link.close();
    else if (!this.link.isOpen) this.link.open().catch((error: unknown) => console.error('[deskfolk] could not open the Claude app connection', error));
  }

  close(): void {
    this.link.close();
  }

  /** Opens the add-on, which the Claude app then offers to install. False when no program opened it. */
  async addToClaude(): Promise<boolean> {
    this.sync();
    const problem = await shell.openPath(this.writeAddon());
    if (problem) console.warn('[deskfolk] the add-on could not be opened:', problem);
    return problem === '';
  }

  showAddon(): void {
    this.sync();
    shell.showItemInFolder(this.writeAddon());
  }

  /** Opens a new chat in the Claude app with the request already written. The employee sends it. */
  async openChat(): Promise<boolean> {
    this.sync();
    try {
      await shell.openExternal(`claude://claude.ai/new?q=${encodeURIComponent(this.office.claudeApp.request())}`);
      return true;
    } catch (error) {
      console.warn('[deskfolk] the Claude app could not be opened:', error);
      return false;
    }
  }

  private writeAddon(): string {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = join(this.dir, 'Deskfolk.mcpb');
    writeFileSync(file, addon(process.env.DESKFOLK_DATA_DIR?.trim() || null), { mode: 0o600 });
    return file;
  }
}

/** A Claude Desktop extension (MCPB, manifest 0.3): a zip with a manifest and one script that Claude's own Node.js runs. */
export function addon(dataFolder: string | null): Uint8Array {
  const version = ADD_ON_VERSION;
  const manifest = {
    manifest_version: '0.3',
    name: 'deskfolk',
    display_name: 'Deskfolk',
    version,
    description: 'Prepares your client replies from the facts in Deskfolk.',
    long_description: 'Claude reads the client messages waiting in the Deskfolk on this computer and writes the replies. Deskfolk checks every reply. You approve and send it yourself.\n\nWrite in a chat: "Prepare my Deskfolk replies." Or paste a message from a client and write: "Answer this with Deskfolk." Deskfolk has to be open.',
    author: { name: 'mendmania', url: 'https://github.com/mendmania/deskfolk' },
    license: 'MIT',
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: dataFolder ? { DESKFOLK_DATA_DIR: dataFolder } : {} },
    },
    tools: [
      { name: 'add_client_message', description: 'Opens a case in Deskfolk for a client’s message that you paste into the chat.' },
      { name: 'list_waiting_work', description: 'Shows what is waiting in Deskfolk.' },
      { name: 'get_work', description: 'Gets the next message or reply to work on.' },
      { name: 'save_work', description: 'Saves a finished piece of work in Deskfolk as a draft.' },
    ],
    compatibility: { platforms: ['darwin', 'win32'] },
  };
  return zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest, null, 2)),
    'package.json': strToU8(JSON.stringify({ name: 'deskfolk', version, type: 'module', private: true })),
    'server/index.js': strToU8(server.replace('__DESKFOLK_VERSION__', version)),
  });
}
