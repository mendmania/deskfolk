#!/usr/bin/env node
// Measures the desktop app on this machine: startup, idle and active memory, CPU, and workflow latency.
// Uses an isolated temporary data folder and the demo runtime (no AI gateway, no network).
//   node tools/measure/measure.mjs [path to Deskfolk executable]
import { _electron as electron } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const executablePath = process.argv[2];
const runs = [];

async function sample(app) {
  const metrics = await app.evaluate(({ app: a }) => a.getAppMetrics());
  const byType = {};
  let totalKb = 0;
  let cpu = 0;
  for (const m of metrics) {
    byType[m.type] = (byType[m.type] ?? 0) + m.memory.workingSetSize;
    totalKb += m.memory.workingSetSize;
    cpu += m.cpu.percentCPUUsage;
  }
  return { totalMb: Math.round(totalKb / 1024), byTypeMb: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, Math.round(v / 1024)])), cpuPercent: Math.round(cpu * 10) / 10 };
}

for (let i = 0; i < 3; i += 1) {
  const dataDir = mkdtempSync(join(tmpdir(), 'deskfolk-measure-'));
  const started = performance.now();
  const app = await electron.launch({
    ...(executablePath ? { executablePath, args: [] } : { args: [join(root, 'apps/desktop')] }),
    env: { ...process.env, DESKFOLK_DATA_DIR: dataDir, DESKFOLK_DEMO: '1' },
  });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Continue' }).waitFor();
  const firstScreenMs = Math.round(performance.now() - started);

  for (let s = 0; s < 8; s += 1) await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Go to my office' }).click();
  await page.getByRole('group', { name: 'Office' }).waitFor();
  await page.waitForTimeout(4000);
  await sample(app); // CPU figures are deltas since the previous call
  await page.waitForTimeout(5000);
  const idleOffice = await sample(app);

  // Workflow latency: paste the inquiry with sources in the library, until the draft is ready for review.
  await page.evaluate(async () => {
    await window.deskfolk.invoke('demo.importSample', { name: 'prices.csv' });
    await window.deskfolk.invoke('demo.importSample', { name: 'stock.csv' });
  });
  const inquiry = readFileSync(join(root, 'fixtures/sales/inquiry.txt'), 'utf8');
  const latencyMs = await page.evaluate(async (text) => {
    const t0 = performance.now();
    const analysis = await window.deskfolk.invoke('capture.analyze', { text });
    if (!analysis.ok) throw new Error(analysis.error.message);
    const started = await window.deskfolk.invoke('capture.start', { text, workflow: 'quote-reply', clientId: analysis.value.client?.id ?? null });
    if (!started.ok) throw new Error(started.error.message);
    for (;;) {
      const detail = await window.deskfolk.invoke('cases.get', { id: started.value.id });
      if (detail.ok && detail.value.summary.status === 'awaiting_review') return Math.round(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 5));
    }
  }, inquiry);
  const active = await sample(app);

  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide());
  await page.waitForTimeout(4000);
  await sample(app);
  await page.waitForTimeout(5000);
  const hidden = await sample(app);

  runs.push({ firstScreenMs, latencyMs, idleOffice, active, hidden });
  await app.close();
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(JSON.stringify({
  machine: `${process.platform} ${process.arch}`,
  build: executablePath ? 'packaged' : 'unpackaged',
  runs: runs.length,
  firstScreenMsMedian: median(runs.map((r) => r.firstScreenMs)),
  sendToReviewMsMedian: median(runs.map((r) => r.latencyMs)),
  idleOfficeViewMbMedian: median(runs.map((r) => r.idleOffice.totalMb)),
  idleOfficeViewCpuMedian: median(runs.map((r) => r.idleOffice.cpuPercent)),
  afterWorkflowMbMedian: median(runs.map((r) => r.active.totalMb)),
  hiddenWindowCpuMedian: median(runs.map((r) => r.hidden.cpuPercent)),
  detail: runs,
}, null, 2));
