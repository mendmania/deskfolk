import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TOOL = join(import.meta.dirname, 'mac.mjs');
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deskfolk-mac-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

function script(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

/** An app bundle with just what the tool looks at. */
function fakeApp(path: string, version: string, id = 'io.github.mendmania.deskfolk'): string {
  script(join(path, 'Contents/MacOS/Deskfolk'), 'sleep 20');
  writeFileSync(
    join(path, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  );
  return path;
}

function mac(args: string[], env: Record<string, string> = {}): { code: number | null; said: string } {
  const { CSC_LINK: _a, CSC_NAME: _b, APPLE_ID: _c, APPLE_API_KEY: _d, APPLE_KEYCHAIN_PROFILE: _e, ...own } = process.env;
  const result = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...own, ...env } });
  return { code: result.status, said: result.stdout + result.stderr };
}

describe.skipIf(process.platform !== 'darwin')('Deskfolk on this Mac', () => {
  const versionAt = (app: string) => /<string>([\d.]+)<\/string><\/dict>/.exec(readFileSync(join(app, 'Contents/Info.plist'), 'utf8'))?.[1];

  it('installs, then replaces the older copy and leaves nothing behind', () => {
    const target = join(dir, 'Applications');
    mkdirSync(target);
    const first = mac(['install', '--from', fakeApp(join(dir, 'one/Deskfolk.app'), '0.1.0'), '--to', target]);
    expect(first).toMatchObject({ code: 0, said: expect.stringContaining(`Deskfolk 0.1.0 is in ${target}`) });
    expect(first.said).not.toContain('Safe Storage');

    const update = mac(['install', '--from', fakeApp(join(dir, 'two/Deskfolk.app'), '0.2.0'), '--to', target]);
    expect(update).toMatchObject({ code: 0, said: expect.stringContaining('Cases, documents and settings were not touched.') });
    expect(versionAt(join(target, 'Deskfolk.app'))).toBe('0.2.0');
    expect(readdirSync(target)).toEqual(['Deskfolk.app']);
  });

  it('leaves an open Deskfolk alone', async () => {
    const app = fakeApp(join(dir, 'Deskfolk.app'), '0.1.0');
    const open = spawn(join(app, 'Contents/MacOS/Deskfolk'), { detached: true, stdio: 'ignore' });
    try {
      await expect.poll(() => spawnSync('pgrep', ['-f', join(app, 'Contents/MacOS/')]).status).toBe(0);
      const result = mac(['install', '--from', fakeApp(join(dir, 'two/Deskfolk.app'), '0.2.0'), '--to', dir]);
      expect(result).toMatchObject({ code: 1, said: expect.stringContaining('Deskfolk is open. Quit it') });
      expect(versionAt(app)).toBe('0.1.0');
    } finally {
      process.kill(-(open.pid ?? 0));
    }
  });

  it('never replaces, and never installs, an app that is not Deskfolk', () => {
    const other = fakeApp(join(dir, 'Deskfolk.app'), '9.9.9', 'com.example.other');
    const ours = fakeApp(join(dir, 'two/Deskfolk.app'), '0.2.0');
    expect(mac(['install', '--from', ours, '--to', dir])).toMatchObject({ code: 1, said: expect.stringContaining('a different app with the same name') });
    expect(versionAt(other)).toBe('9.9.9');
    expect(mac(['install', '--from', other, '--to', join(dir, 'two')])).toMatchObject({ code: 1, said: expect.stringContaining('is not Deskfolk') });
    expect(versionAt(ours)).toBe('0.2.0');
  });
});

describe.skipIf(process.platform !== 'darwin')('an installer for other Macs', () => {
  /** Stand-ins for pnpm and Apple's programs, so that no test signs anything or talks to Apple. */
  function computer(has: { certificate?: boolean; permission?: boolean; refusedBy?: 'codesign' | 'stapler' | 'spctl' }): { PATH: string } {
    const bin = join(dir, 'bin');
    const log = (name: string) => `echo "${name} $* signed=$DESKFOLK_SIGNED profile=$APPLE_KEYCHAIN_PROFILE" >> "${join(dir, 'calls')}"`;
    const fails = (name: string) => (has.refusedBy === name ? 'echo "refused for a reason" >&2; exit 3' : 'exit 0');
    script(join(bin, 'security'), has.certificate ? 'echo \'  1) 0A1B "Developer ID Application: Demo Person (TEAM123456)"\'' : 'echo \'  1) 0A1B "Apple Development: Demo Person (TEAM123456)"\'');
    script(join(bin, 'xcrun'), `${log('xcrun')}\nif [ "$1" = notarytool ]; then ${has.permission ? 'exit 0' : 'echo "Error: No Keychain password item found" >&2; exit 69'}; fi\n${fails('stapler')}`);
    script(join(bin, 'codesign'), `if [ "$1" = -dvv ]; then echo "Authority=Developer ID Application: Demo Person (TEAM123456)" >&2; exit 0; fi\n${fails('codesign')}`);
    script(join(bin, 'spctl'), fails('spctl'));
    script(join(bin, 'pnpm'), `${log('pnpm')}\n[ "$DESKFOLK_SIGNED" = 1 ] || suffix=-UNSIGNED-DEV\nfor a in "$@"; do case "$a" in -c.directories.output=*) mkdir -p "\${a#*=}/mac-arm64/Deskfolk.app"; touch "\${a#*=}/Deskfolk-0.1.0-mac-arm64$suffix.dmg";; esac; done`);
    return { PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter) };
  }
  const calls = () => (existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '');
  const make = (has: Parameters<typeof computer>[0], ...args: string[]) => mac(['package', '--out', join(dir, 'out'), ...args], computer(has));

  it('says everything that is missing, and builds nothing', () => {
    const nothing = make({});
    expect(nothing.code).toBe(1);
    expect(nothing.said).toMatch(/1\. A "Developer ID Application" certificate[^]*2\. Your permission to have Apple check the app/);
    expect(nothing.said).toContain('xcrun notarytool store-credentials deskfolk');
    const half = make({ certificate: true });
    expect(half).toMatchObject({ code: 1, said: expect.stringMatching(/1\. Your permission[^]*No Keychain password item found/) });
    expect(half.said).not.toContain('Manage Certificates');
    expect(calls()).not.toContain('pnpm');
  });

  it('signs, has Apple check it, and hands it over only after three checks', () => {
    mkdirSync(join(dir, 'out'));
    writeFileSync(join(dir, 'out/Deskfolk-0.0.9-mac-arm64.dmg'), 'an earlier version');
    const result = make({ certificate: true, permission: true });
    expect(result).toMatchObject({ code: 0, said: expect.stringMatching(/Would another Mac open it\? Yes[^]*Ready to hand out: .*Deskfolk-0\.1\.0-mac-arm64\.dmg/) });
    expect(result.said).toContain('Developer ID Application: Demo Person');
    expect(readdirSync(join(dir, 'out')).sort()).toEqual(['Deskfolk-0.0.9-mac-arm64.dmg', 'Deskfolk-0.1.0-mac-arm64.dmg']);
    expect(calls()).toMatch(/pnpm --filter @deskfolk\/desktop package:mac --arm64 .* signed=1 profile=deskfolk/);
  });

  it.each(['codesign', 'stapler', 'spctl'] as const)('warns against handing out a file that %s refuses', (refusedBy) => {
    const result = make({ certificate: true, permission: true, refusedBy });
    expect(result).toMatchObject({ code: 1, said: expect.stringContaining('Do not hand this file out: refused for a reason') });
    expect(result.said).not.toContain('Ready to hand out');
    expect(existsSync(join(dir, 'out/mac-arm64/Deskfolk.app'))).toBe(true);
  });

  it('makes an unsigned one only when asked, and says what it is for', () => {
    const result = make({}, '--unsigned');
    expect(result).toMatchObject({ code: 0, said: expect.stringContaining('Other Macs refuse it') });
    expect(readdirSync(join(dir, 'out'))).toEqual(['Deskfolk-0.1.0-mac-arm64-UNSIGNED-DEV.dmg']);
    expect(calls()).toMatch(/package:mac --arm64 .* signed= profile=/);
  });
});

it('explains itself when called wrongly', () => {
  expect(mac([])).toMatchObject({ code: 1, said: expect.stringContaining('Usage:') });
  expect(mac(['install', '--force'])).toMatchObject({ code: 1 });
});
