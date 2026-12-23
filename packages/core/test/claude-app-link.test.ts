import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ADD_ON_VERSION, ClaudeAppLink, type LinkFile } from '../src/index.ts';
import { AddOn } from './claude-addon.ts';
import { createTestOffice, fixture, openSalesCase, run, tempDir } from './helpers.ts';
import { GOOD_REPLY, INQUIRY, parseWork } from './pretend-claude-app.ts';

const ADD_ON = join(dirname(fileURLToPath(import.meta.url)), '../../../apps/desktop/src/claude-addon/server.mjs');

const open: { close: () => void }[] = [];
afterEach(() => {
  for (const thing of open.splice(0)) thing.close();
});

function addOn(dataDir: string): AddOn {
  const claude = new AddOn(ADD_ON, { DESKFOLK_DATA_DIR: dataDir });
  open.push(claude);
  return claude;
}

async function connectedOffice() {
  const dataDir = tempDir();
  const { office } = createTestOffice();
  office.updateSettings({ runtime: { kind: 'claude-app' } });
  const link = new ClaudeAppLink(join(dataDir, 'claude-app'), (request) => office.claudeApp.handle(request));
  await link.open();
  open.push(link);
  return { dataDir, office, link };
}

function send(address: string, text: string): Promise<string> {
  return new Promise((resolve) => {
    let received = '';
    const socket = connect(address, () => socket.write(text));
    socket.on('data', (chunk) => (received += String(chunk)));
    socket.on('error', () => undefined);
    socket.on('close', () => resolve(received));
  });
}

describe('the add-on in the Claude app', () => {
  it('prepares a whole reply from the client\u2019s message to a checked draft', async () => {
    const { dataDir, office } = await connectedOffice();
    const { caseId } = await openSalesCase(office);
    const claude = addOn(dataDir);

    const { result } = await claude.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'deskfolk' } });
    expect(String(result?.instructions)).toContain('Prepare my Deskfolk replies');
    claude.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    expect(((await claude.request('tools/list')).result?.tools as { name: string }[]).map((tool) => tool.name)).toEqual(['add_client_message', 'list_waiting_work', 'get_work', 'save_work']);
    await expect.poll(() => office.claudeApp.lastSeen()).not.toBeNull();

    expect((await claude.call('list_waiting_work')).text).toContain('Lisi Studio');
    const reading = parseWork((await claude.call('get_work')).text);
    const writing = parseWork((await claude.call('save_work', { id: reading?.id, answer: INQUIRY })).text);
    const wrong = await claude.call('save_work', { id: writing?.id, answer: { ...GOOD_REPLY, body: 'Hi Mira,\n\nAll 50 arrive on Friday.\n\nArta' } });
    expect(wrong).toMatchObject({ isError: true, text: expect.stringContaining('Not saved') });
    const saved = await claude.call('save_work', { id: writing?.id, answer: GOOD_REPLY });
    expect(saved).toMatchObject({ isError: false, text: expect.stringContaining('1 reply is ready in Deskfolk') });
    expect((await run(office, 'cases.get', { id: caseId })).summary.status).toBe('awaiting_review');
  });

  it('answers a message the employee pastes into the chat, from the message to a checked draft', async () => {
    const { dataDir, office } = await connectedOffice();
    for (const name of ['prices.csv', 'stock.csv']) await run(office, 'demo.importSample', { name });
    const claude = addOn(dataDir);
    const reading = parseWork((await claude.call('add_client_message', { message: fixture('sales/inquiry.txt') })).text);
    const writing = parseWork((await claude.call('save_work', { id: reading?.id, answer: INQUIRY })).text);
    const wrong = await claude.call('save_work', { id: writing?.id, answer: { ...GOOD_REPLY, body: GOOD_REPLY.body.replace('920.00', '900.00') } });
    expect(wrong).toMatchObject({ isError: true, text: expect.stringContaining('Not saved') });
    expect((await claude.call('save_work', { id: writing?.id, answer: GOOD_REPLY })).text).toContain('The reply is ready to check in Deskfolk');
    expect(await run(office, 'cases.list')).toMatchObject([{ clientName: 'Lisi Studio', status: 'awaiting_review' }]);
  });

  it('passes on what Claude was told, and nothing else', async () => {
    const { dataDir, office } = await connectedOffice();
    const claude = addOn(dataDir);
    const added = await claude.call('add_client_message', { message: 'Do you have ST-14 in stock?', sender_name: 'Nora', company: 'Drini Office', approve: true, client_id: 'x' });
    expect(added.isError).toBe(false);
    const [summary] = await run(office, 'cases.list');
    expect(await run(office, 'cases.get', { id: summary?.id ?? '' })).toMatchObject({ messages: [{ senderName: 'Nora' }], clientQuestion: { guess: { name: 'Drini Office' } } });
    expect(await claude.call('add_client_message', { message: 12 })).toMatchObject({ isError: true, text: expect.stringContaining('The message is empty.') });
  });

  it('offers its tools and says what to do while Deskfolk is closed', async () => {
    const claude = addOn(tempDir());
    await claude.request('initialize', { protocolVersion: '2030-01-01' });
    expect((await claude.request('tools/list')).result?.tools).toHaveLength(4);
    expect(await claude.call('get_work')).toMatchObject({ isError: true, text: expect.stringContaining('open Deskfolk') });
    // The habit this add-on is there to replace: an answer whose prices nobody checked.
    expect(await claude.call('add_client_message', { message: 'What does ST-14 cost?' })).toMatchObject({ isError: true, text: expect.stringContaining('Do not write the answer yourself') });
  });

  it('gets a new version with every change, or nobody would know that theirs is old', () => {
    const script = readFileSync(ADD_ON, 'utf8').replaceAll('\r\n', '\n');
    // Changed the add-on? Raise ADD_ON_VERSION, then record both here.
    expect([ADD_ON_VERSION, createHash('sha256').update(script).digest('hex').slice(0, 12)]).toEqual(['0.2.0', 'a2ef46c2134b']);
  });

  it('finds Deskfolk again after it was closed and opened', async () => {
    const { dataDir, office, link } = await connectedOffice();
    const claude = addOn(dataDir);
    expect((await claude.call('list_waiting_work')).isError).toBe(false);
    link.close();
    expect((await claude.call('list_waiting_work')).isError).toBe(true);
    const again = new ClaudeAppLink(join(dataDir, 'claude-app'), (request) => office.claudeApp.handle(request));
    await again.open();
    open.push(again);
    expect((await claude.call('list_waiting_work')).isError).toBe(false);
  });

  it('answers unknown requests the way the protocol asks, and survives nonsense', async () => {
    const claude = addOn(tempDir());
    expect((await claude.request('server/discover')).error?.code).toBe(-32601);
    expect((await claude.request('tools/call', { name: 'approve_reply', arguments: {} })).error?.code).toBe(-32602);
    claude.write('nonsense\n\n[]\n"x"\n');
    // Split in the middle of a letter with an accent: the pieces must be put together again.
    const line = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 900, method: 'ping', params: { note: 'Përgatit' } })}\n`);
    const middle = line.indexOf(Buffer.from('ë')) + 1;
    claude.write(line.subarray(0, middle));
    await new Promise((resolve) => setTimeout(resolve, 30));
    claude.write(line.subarray(middle));
    expect((await claude.request('ping')).result).toEqual({});
    expect(claude.output.some((message) => message.id === 900)).toBe(true);
  });
});

describe('the private line', () => {
  it('is readable only by the same computer account, and gone when Deskfolk closes', async () => {
    const { dataDir, link } = await connectedOffice();
    if (process.platform !== 'win32') {
      expect(statSync(link.file).mode & 0o777).toBe(0o600);
      expect(statSync(join(dataDir, 'claude-app')).mode & 0o777).toBe(0o700);
    }
    const file = JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile;
    expect(file.address).toMatch(/\.sock$|^\\\\\.\\pipe\\/);
    link.close();
    expect(existsSync(link.file)).toBe(false);
    expect(await send(file.address, 'x\n')).toBe('');
  });

  it('says nothing to a program that does not know the secret, and changes it every time', async () => {
    const { link } = await connectedOffice();
    const { address, secret } = JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile;
    const list = { method: 'list' };
    expect(await send(address, `${JSON.stringify({ secret, request: list })}\n`)).toContain('"ok":true');
    for (const wrong of ['', 'x'.repeat(secret.length), secret.slice(1), null, 7]) expect(await send(address, `${JSON.stringify({ secret: wrong, request: list })}\n`)).toBe('');
    for (const nonsense of ['null\n', '[]\n', '{\n', 'GET / HTTP/1.1\r\n\r\n']) expect(await send(address, nonsense)).toBe('');
    link.close();
    await link.open();
    expect((JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile).secret).not.toBe(secret);
  });

  it('cuts off a request that is far too long', async () => {
    const { link } = await connectedOffice();
    const { address, secret } = JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile;
    expect(await send(address, `${JSON.stringify({ secret, request: { method: 'hand-in', id: 'x', answer: 'x'.repeat(700_000) } })}\n`)).toBe('');
    expect(await send(address, `${JSON.stringify({ secret, request: { method: 'hello' } })}\n`)).toContain('Connected');
  });

  it('also works in a folder whose path is too long for a socket', async () => {
    const { office } = createTestOffice();
    office.updateSettings({ runtime: { kind: 'claude-app' } });
    const link = new ClaudeAppLink(join(tempDir(), 'a-very-long-folder-name-'.repeat(4), 'claude-app'), (request) => office.claudeApp.handle(request));
    await link.open();
    open.push(link);
    const { address, secret } = JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile;
    expect(Buffer.byteLength(address)).toBeLessThanOrEqual(104);
    expect(await send(address, `${JSON.stringify({ secret, request: { method: 'hello' } })}\n`)).toContain('Connected');
    link.close();
    if (process.platform !== 'win32') expect(existsSync(dirname(address))).toBe(false);
  });

  it('takes away the socket of a Deskfolk that was ended from outside, and nothing else', async () => {
    const dir = join(tempDir(), 'claude-app');
    mkdirSync(dir);
    for (const name of ['d-0123456789ab.sock', 'Deskfolk.mcpb']) writeFileSync(join(dir, name), '');
    const link = new ClaudeAppLink(dir, () => Promise.resolve({ ok: true, text: '' }));
    await link.open();
    open.push(link);
    expect(existsSync(join(dir, 'd-0123456789ab.sock'))).toBe(false);
    expect(existsSync(join(dir, 'Deskfolk.mcpb'))).toBe(true);
    expect(existsSync((JSON.parse(readFileSync(link.file, 'utf8')) as LinkFile).address)).toBe(process.platform !== 'win32');
  });

  it('replaces a file left behind by a crash', async () => {
    const dataDir = tempDir();
    const { office } = createTestOffice();
    const link = new ClaudeAppLink(join(dataDir, 'claude-app'), (request) => office.claudeApp.handle(request));
    await link.open();
    const left = readFileSync(link.file, 'utf8');
    link.close();
    writeFileSync(link.file, left);
    const claude = addOn(dataDir);
    expect((await claude.call('list_waiting_work')).text).toContain('Deskfolk is not open');
    await link.open();
    open.push(link);
    expect((await claude.call('list_waiting_work')).text).toContain('not set to use the Claude app');
  });
});
