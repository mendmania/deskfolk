/* eslint-disable */
// Screenshot helper for the office preview. Run with Electron:
//   apps/desktop/node_modules/.bin/electron apps/desktop/office-preview/capture.cjs [outDir] [jobs...]
// Each job is "name|query|width|height|waitMs|crop", e.g. "busy|scenario=busy&bare|1100|640|1500".
// The optional crop is "x,y,w,h" in screenshot pixels. An optional seventh field lists keys to press
// after loading, e.g. "Tab,Right,Enter", and an eighth a point to hover, "x,y".
// Set OFFICE_DPR to force a device scale factor (default 1).
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const outDir = args[0] || path.join(process.cwd(), 'office-shots');
const jobs = args.slice(1).map((spec) => {
  const [name, query, width, height, wait, crop, keys, hover] = spec.split('|');
  const c = crop ? crop.split(',').map(Number) : null;
  return {
    name,
    query: query || '',
    width: Number(width) || 1100,
    height: Number(height) || 640,
    wait: Number(wait) || 1500,
    crop: c && c.length === 4 ? { x: c[0], y: c[1], width: c[2], height: c[3] } : null,
    keys: keys ? keys.split(',') : [],
    hover: hover ? hover.split(',').map(Number) : null,
  };
});
const base = process.env.OFFICE_URL || 'http://localhost:5199/';

app.commandLine.appendSwitch('force-device-scale-factor', process.env.OFFICE_DPR || '1');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.disableHardwareAcceleration();

async function shoot(job) {
  const win = new BrowserWindow({
    width: job.width,
    height: job.height,
    useContentSize: true,
    show: false,
    webPreferences: { backgroundThrottling: false, offscreen: true },
  });
  win.webContents.setFrameRate(30);
  await win.loadURL(`${base}?${job.query}`);
  if (job.keys.length || job.hover) await new Promise((resolve) => setTimeout(resolve, 500));
  if (job.keys.length) {
    // A hidden window never has focus; ask the page to behave as if it did so focus rings render.
    try {
      win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    } catch (error) {
      console.log(`  focus emulation unavailable: ${error.message}`);
    }
    win.webContents.focus();
  }
  for (const keyCode of job.keys) {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: String.fromCharCode(13) });
    if (keyCode === 'Space') win.webContents.sendInputEvent({ type: 'char', keyCode: ' ' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  if (job.keys.length) {
    const active = await win.webContents.executeJavaScript(
      "(() => { const e = document.activeElement; return e ? (e.getAttribute('data-room') || e.getAttribute('data-assistant') || e.tagName) + ' | ' + (e.matches(':focus-visible') ? 'focus-visible' : 'no ring') + ' | ' + (document.querySelector('.pv-log') || { textContent: '' }).textContent : 'none'; })()",
    );
    console.log(`  after keys [${job.keys.join(',')}]: ${active}`);
  }
  if (job.hover) win.webContents.sendInputEvent({ type: 'mouseMove', x: job.hover[0], y: job.hover[1] });
  await new Promise((resolve) => setTimeout(resolve, job.wait));
  const full = await win.webContents.capturePage();
  const image = job.crop ? full.crop(job.crop) : full;
  const file = path.join(outDir, `${job.name}.png`);
  fs.writeFileSync(file, image.toPNG());
  const size = image.getSize();
  console.log(`${file} ${size.width}x${size.height}`);
  win.destroy();
}

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  try {
    for (const job of jobs) await shoot(job);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
  app.quit();
});
app.on('window-all-closed', () => {});
