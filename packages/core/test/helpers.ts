import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';
import { DEMO_CLOCK_START, ManualClock, Office, seedDemoWorkspace, type AgentRuntime, type EmployeeProfile, type OfficeOptions } from '../src/index.ts';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures');

export const ARTA: EmployeeProfile = {
  schemaVersion: 1,
  brand: { company: 'Northline Supply', workspace: "Arta's Sales Office", accent: '#16685A', monogram: 'NS' },
  employee: { displayName: 'Arta Demo', role: 'b2b-sales', avatar: 'cedar', signature: 'Arta Demo\nB2B Sales\nNorthline Supply' },
  preferences: { uiLanguage: 'en', replyLanguage: 'match-client', tone: 'concise', timeZone: 'Europe/Belgrade', morningBriefLocal: '09:00', followUpBusinessDays: 2, defaultView: 'office' },
};

export const DREN: EmployeeProfile = {
  schemaVersion: 1,
  brand: { company: 'Northline Supply', workspace: 'Zyra e Drenit', accent: '#2F5D8A', monogram: 'NS' },
  employee: { displayName: 'Dren Demo', role: 'operations', avatar: 'sky', signature: 'Dren Demo\nOperacionet\nNorthline Supply' },
  preferences: { uiLanguage: 'sq', replyLanguage: 'match-client', tone: 'concise', timeZone: 'Europe/Belgrade', morningBriefLocal: '08:30', followUpBusinessDays: 1, defaultView: 'queue' },
};

export function fixture(path: string): string {
  return readFileSync(join(FIXTURES, path), 'utf8');
}

export function fixtureBytes(path: string): Uint8Array {
  return readFileSync(join(FIXTURES, path));
}

const created: string[] = [];
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(prefix = 'deskfolk-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

export interface TestOffice {
  office: Office;
  clock: ManualClock;
  changes: string[][];
  notifications: { title: string; body: string }[];
}

export function createTestOffice(overrides: Partial<OfficeOptions> & { profile?: EmployeeProfile; runtime?: AgentRuntime } = {}): TestOffice {
  const clock = (overrides.clock as ManualClock | undefined) ?? new ManualClock(DEMO_CLOCK_START);
  const changes: string[][] = [];
  const notifications: { title: string; body: string }[] = [];
  const { profile, runtime, ...rest } = overrides;
  const office = new Office({
    dbPath: ':memory:',
    documentsDir: null,
    mode: 'demo',
    clock,
    fixturesDir: FIXTURES,
    initialProfile: profile ?? ARTA,
    runtimeOverride: runtime,
    onChange: (topics) => changes.push(topics),
    onNotify: (n) => notifications.push({ title: n.title, body: n.body }),
    ...rest,
  });
  seedDemoWorkspace(office);
  office.start();
  return { office, clock, changes, notifications };
}

/** Runs a command and unwraps the result, failing the test with the real message on error. */
export async function run<K extends Parameters<Office['execute']>[0]>(office: Office, name: K, input: unknown = {}) {
  const result = await office.execute(name, input);
  if (!result.ok) throw new Error(`${name} failed: [${result.error.kind}] ${result.error.message}`);
  return result.value;
}

export async function settle(office: Office): Promise<void> {
  await office.runs.whenIdle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await office.runs.whenIdle();
}

/** What an employee does with a client's message: one click, and a yes when the case asks whether Deskfolk found the right client. */
export async function pasteMessage(office: Office, text: string): Promise<string> {
  const started = await run(office, 'capture.reply', { text, isNew: true });
  if (started.outcome !== 'opened') throw new Error(`Expected a new case, but the outcome was "${started.outcome}".`);
  await settle(office);
  const { id } = started.summary;
  const { clientQuestion } = await run(office, 'cases.get', { id });
  if (clientQuestion?.guess) await run(office, 'cases.setClient', { id, clientId: clientQuestion.guess.id });
  return id;
}

/** Opens the Lisi Studio quotation case with the standard price and stock lists and waits for the draft. */
export async function openSalesCase(office: Office) {
  const text = fixture('sales/inquiry.txt');
  const prices = await run(office, 'demo.importSample', { name: 'prices.csv' });
  const stock = await run(office, 'demo.importSample', { name: 'stock.csv' });
  const analysis = await run(office, 'capture.analyze', { text });
  const summary = await run(office, 'capture.start', {
    text,
    workflow: analysis.suggestedWorkflow,
    clientId: analysis.client?.id ?? null,
    title: analysis.title,
    documentIds: [prices.id, stock.id],
  });
  await settle(office);
  return { caseId: summary.id, analysis };
}
