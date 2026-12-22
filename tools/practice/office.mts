import { mkdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_CLOCK_START, ManualClock, Office, parseProfileJson, seedDemoWorkspace } from '../../packages/core/src/index.ts';
import { FakeGoogle, ME, type FakeChat, type FakeChatPerson } from '../../packages/core/test/fake-google.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures');
const PREFERRED_PORT = 5190;
const MAX_FORM_BYTES = 50_000;

interface PracticeChat {
  chat: FakeChat;
  other: FakeChatPerson;
  about: string;
  /** What the other person says next, so that nobody has to type it. */
  suggestion: () => string;
}

export interface Practice {
  /** The page that plays Google Chat. */
  url: string;
  /** What the app needs to use this practice office instead of a real one. */
  env: { DESKFOLK_DATA_DIR: string; DESKFOLK_DEMO: '1'; DESKFOLK_GOOGLE_ENDPOINTS: string };
  stop(): Promise<void>;
}

/** A practice office in an empty folder, with a pretend Google on this computer. Nothing here reaches the internet. */
export async function startPractice(dataDir: string, port = PREFERRED_PORT): Promise<Practice> {
  await prepareOffice(join(dataDir, 'demo-workspace'));
  const google = await new FakeGoogle().start();
  const chats = practiceChats(google);
  const server = createServer((request, response) => void answer(request, response, google, chats));
  await listen(server, port);
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    env: { DESKFOLK_DATA_DIR: dataDir, DESKFOLK_DEMO: '1', DESKFOLK_GOOGLE_ENDPOINTS: JSON.stringify(google.endpoints) },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await google.stop();
    },
  };
}

/** The demo office, past the welcome screens and with Google switched on, so practice starts at the first real step. */
async function prepareOffice(dir: string): Promise<void> {
  const parsed = parseProfileJson(readFileSync(join(FIXTURES, 'profiles/arta-sales.deskfolk.json'), 'utf8'));
  if (!parsed.ok) throw new Error('The sample profile could not be read.');
  const profile = structuredClone(parsed.profile);
  profile.brand.workspace = 'PRACTICE office';
  profile.brand.monogram = 'PR';
  mkdirSync(join(dir, 'documents'), { recursive: true });
  const office = new Office({
    dbPath: join(dir, 'deskfolk.sqlite'),
    documentsDir: join(dir, 'documents'),
    mode: 'demo',
    clock: new ManualClock(DEMO_CLOCK_START),
    fixturesDir: FIXTURES,
    initialProfile: profile,
    onChange: () => undefined,
    onNotify: () => undefined,
  });
  const run = async (name: Parameters<Office['execute']>[0], input: unknown) => {
    const result = await office.execute(name, input);
    if (!result.ok) throw new Error(`${name}: ${result.error.message}`);
  };
  seedDemoWorkspace(office);
  await run('demo.importSample', { name: 'prices.csv' });
  await run('demo.importSample', { name: 'stock.csv' });
  await run('settings.update', { patch: { mailbox: { provider: 'gmail', clientId: 'practice', readChat: true } } });
  await run('app.completeOnboarding', {});
  await office.close();
}

function practiceChats(google: FakeGoogle): PracticeChat[] {
  const mira: FakeChatPerson = { id: 'users/501', name: 'Mira Demo', email: 'mira@lisi.example' };
  const dren: FakeChatPerson = { id: 'users/502', name: 'Dren Demo', email: 'dren@northline.example' };
  const ana: FakeChatPerson = { id: 'users/503', name: 'Ana (family)', email: 'ana@family.example' };
  const lisi = google.addChat({ displayName: 'Lisi Studio', external: true, members: [mira] });
  const colleague = google.addChat({ members: [dren] });
  const family = google.addChat({ members: [ana] });

  const inquiry = readFileSync(join(FIXTURES, 'sales/inquiry.txt'), 'utf8').split(/\r?\n\r?\n/).slice(1).join('\n\n').trim();
  google.say(lisi, mira, inquiry, { minutesAgo: 20 });
  google.say(family, ana, 'Dinner on Sunday at seven?', { minutesAgo: 15 });

  const answered = (chat: FakeChat) => chat.messages.at(-1)?.sender.id === ME.id;
  return [
    { chat: lisi, other: mira, about: 'your client', suggestion: () => (answered(lisi) ? 'Thanks. What would shipping cost?' : '') },
    { chat: colleague, other: dren, about: 'your colleague', suggestion: () => (colleague.messages.length === 0 ? 'The other 18 stands arrive on 4 January.' : '') },
    { chat: family, other: ana, about: 'private: Deskfolk must never show this', suggestion: () => '' },
  ];
}

/** Uses another free port when the usual one is taken. */
async function listen(server: Server, port: number): Promise<void> {
  const attempt = (candidate: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(candidate, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  try {
    await attempt(port);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    await attempt(0);
  }
}

async function answer(request: IncomingMessage, response: ServerResponse, google: FakeGoogle, chats: PracticeChat[]): Promise<void> {
  const own = `127.0.0.1:${request.socket.localPort}`;
  const { host, origin } = request.headers;
  if (host !== own || (origin !== undefined && origin !== `http://${own}`)) return void response.writeHead(403).end();
  if (request.method !== 'POST') {
    return void response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(chats));
  }
  let body = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_FORM_BYTES) return void response.writeHead(413).end();
  }
  const form = new URLSearchParams(body);
  const target = chats[Number(form.get('chat'))];
  const text = (form.get('text') ?? '').replace(/\r\n/g, '\n').trim();
  if (target && text) google.say(target.chat, form.get('as') === 'me' ? ME : target.other, text, { minutesAgo: 0 });
  response.writeHead(303, { location: '/' }).end();
}

/** Button names in <b> are the app's own; the end-to-end test follows them. */
const STEPS: { title: string; steps: string[] }[] = [
  {
    title: 'Connect and choose chats',
    steps: [
      'In Deskfolk, open <b>Settings</b>, scroll to <b>Email</b> and click <b>Connect Google account</b>. A browser tab opens and finishes by itself.',
      'Open <b>Inbox</b> and click <b>Choose chats</b>.',
      'Set Lisi Studio to <b>Show: client Lisi Studio</b> and Dren Demo to <b>Show: colleagues</b>. Leave Ana as she is and click <b>Done</b>.<i>Mira’s message appears. Ana’s does not.</i>',
    ],
  },
  {
    title: 'Answer the client',
    steps: [
      'Click <b>Start</b>.<i>The reply has the price and the stock, but no delivery date.</i>',
      'On this page, send Dren’s answer with <b>Write as Dren</b>.',
      'In Deskfolk, press Esc, click the round arrow at the top of the Inbox (<b>Check now</b>), then <b>Add to this case</b>.<i>Dren’s answer is shown, but it is not in the reply yet.</i>',
      'Click <b>Use in the reply</b>.<i>Now the reply says 4 January.</i>',
    ],
  },
  {
    title: 'Send it and get an answer',
    steps: [
      'Click <b>Approve this version</b>, then <b>Copy approved reply</b>.',
      'Paste it here under Lisi Studio and click <b>Write as you</b>. In Deskfolk, click <b>I sent it</b>.<i>The case waits for the client.</i>',
      'On this page, send Mira’s answer with <b>Write as Mira</b>. In Deskfolk, press Esc, click the round arrow, then <b>Add to this case</b>.<i>Her answer joins the same case.</i>',
    ],
  },
];

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function guide(): string {
  let first = 1;
  return STEPS.map(({ title, steps }) => {
    const list = `<h3>${title}</h3><ol start="${first}">${steps.map((step) => `<li>${step}</li>`).join('')}</ol>`;
    first += steps.length;
    return list;
  }).join('');
}

function chatCard({ chat, other, about, suggestion }: PracticeChat, index: number): string {
  const name = escape(chat.displayName ?? other.name);
  const messages = chat.messages.map(({ sender, text }) => `<li><b>${sender.id === ME.id ? 'You' : escape(sender.name)}</b>${escape(text)}</li>`).join('');
  return `<section><h2>${name}</h2><small>${escape(about)}</small><ul>${messages}</ul>
<form method="post"><input type="hidden" name="chat" value="${index}"><textarea name="text" rows="4" required aria-label="Message in ${name}">${escape(suggestion())}</textarea>
<button name="as" value="other">Write as ${escape(other.name.split(' ')[0] ?? other.name)}</button><button name="as" value="me">Write as you</button></form></section>`;
}

function page(chats: PracticeChat[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Practice Google Chat</title><style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:24px 32px;background:#f1f3f2;color:#1c2421}
h1{font-size:22px;margin:0}h2{font-size:17px;margin:0}h3{font-size:15px;margin:16px 0 4px}p{margin:4px 0 20px;max-width:75ch}small{color:#5a6662}
.columns{display:grid;grid-template-columns:minmax(280px,400px) 1fr;gap:32px;align-items:start}@media(max-width:800px){.columns{grid-template-columns:1fr}}
.chats{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;align-items:start}
section{background:#fff;border:1px solid #cfd6d3;border-radius:6px;padding:16px}
ol{margin:0;padding-left:28px}ol li{margin:0 0 8px}ol i{display:block;color:#16685a;font-style:normal}
ul{list-style:none;padding:0;margin:12px 0}ul li{border-top:1px solid #e3e8e6;padding:8px 0;white-space:pre-wrap;overflow-wrap:anywhere}ul b{display:block;font-size:14px}
textarea{width:100%;box-sizing:border-box;font:inherit;padding:8px;border:1px solid #7d8a85;border-radius:4px}
button{font:inherit;padding:6px 12px;margin:8px 8px 0 0;border:1px solid #16685a;border-radius:4px;background:#fff;color:#16685a;cursor:pointer}button:hover{background:#e7f0ed}
</style></head><body><h1>Practice Google Chat</h1><p>This page plays Google Chat on this computer. All people are made up and nothing is sent anywhere. Skip <b>Open in Google Chat</b> in Deskfolk: it opens the real Google, where these chats do not exist.</p>
<div class="columns"><aside>${guide()}</aside><main class="chats">${chats.map(chatCard).join('')}</main></div></body></html>`;
}
