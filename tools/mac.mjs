#!/usr/bin/env node
// Deskfolk as an app on a Mac, from a clone of this repository.
//   pnpm install:mac          builds it and puts it into this Mac's Applications folder; the same again after an update
//   pnpm package:mac          makes the file that other Macs open (needs an Apple certificate, see below)
//   pnpm package:mac --x64    the same for Macs with an Intel processor
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = 'Deskfolk.app';
const USAGE = 'Usage: node tools/mac.mjs install [--from <Deskfolk.app>] [--to <folder>]\n       node tools/mac.mjs package [--x64] [--unsigned] [--out <folder>]';

const CERTIFICATE = `A "Developer ID Application" certificate.
     In Xcode: Settings, Apple Accounts, your account, your team, Manage Certificates, +, Developer ID Application.
     Or on the web: https://developer.apple.com/account/resources/certificates
     Not offered there? Only the Account Holder of a paid membership can create it. Sign in with that Apple account.`;
const NOTARY = (profile) => `Your permission to have Apple check the app (notarisation).
     Create a key with the role Developer on https://appstoreconnect.apple.com/access/integrations/api, then run this:
       xcrun notarytool store-credentials ${profile} --key <the downloaded file> --key-id <key ID> --issuer <issuer ID>
     Afterwards, delete the file. docs/DEPLOYMENT-MACOS.md describes every step, and a way with a password instead.`;

/** A reason to stop that is meant for the person at the keyboard. */
class Stop extends Error {}

const run = (command, args) => spawnSync(command, args, { encoding: 'utf8' });

/** Runs a long step quietly: what it prints matters only when it fails. */
function step(title, command, args, env = {}) {
  process.stdout.write(`${title}… `);
  const started = Date.now();
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
  if (result.status !== 0) {
    const said = [result.stdout, result.stderr, result.error?.message].filter(Boolean).join('\n').trim().split('\n').slice(-25).join('\n');
    throw new Stop(`failed.\n\n${said}`);
  }
  console.log(`done (${Math.max(1, Math.round((Date.now() - started) / 1000))} s)`);
}

/** electron-builder has to be started by pnpm, or it misreads how pnpm links the dependencies. */
function build(script, args, env) {
  step('Building Deskfolk', 'pnpm', ['build']);
  step(env ? 'Packing it, signing it and having Apple check it (a few minutes)' : 'Packing it', 'pnpm', ['--filter', '@deskfolk/desktop', script, ...args], env);
}

/** Where electron-builder leaves the app: its folder names say "mac" for Intel. */
const appIn = (folder, arch) => join(folder, arch === 'x64' ? 'mac' : `mac-${arch}`, APP);

const infoOf = (app, key) => run('plutil', ['-extract', key, 'raw', join(app, 'Contents/Info.plist')]).stdout.trim();

function isOpen(app) {
  const literally = `${app}/Contents/MacOS/`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return run('pgrep', ['-f', literally]).status === 0;
}

/** Where Deskfolk already is; otherwise the shared folder, or a person's own when they may not change that one. */
function applicationsFolder() {
  const own = join(homedir(), 'Applications');
  const existing = ['/Applications', own].find((folder) => existsSync(join(folder, APP)));
  if (existing) return existing;
  try {
    accessSync('/Applications', constants.W_OK);
    return '/Applications';
  } catch {
    mkdirSync(own, { recursive: true });
    return own;
  }
}

function refuseToReplace(app) {
  if (!existsSync(app)) return;
  if (!infoOf(app, 'CFBundleIdentifier').endsWith('.deskfolk')) throw new Stop(`${app} is a different app with the same name. Nothing was changed.`);
  if (isOpen(app)) throw new Stop('Deskfolk is open. Quit it (Command+Q) and run this again. Nothing was changed.');
}

/** The old copy stays usable until the new one is complete. */
function place(source, app) {
  const arriving = join(dirname(app), '.Deskfolk-new.app');
  const leaving = join(dirname(app), '.Deskfolk-old.app');
  rmSync(arriving, { recursive: true, force: true });
  rmSync(leaving, { recursive: true, force: true });
  const copy = run('cp', ['-Rc', source, arriving]);
  if (copy.status !== 0) {
    rmSync(arriving, { recursive: true, force: true });
    throw new Stop(`The app could not be copied, and nothing was changed: ${copy.stderr.trim()}`);
  }
  if (existsSync(app)) renameSync(app, leaving);
  renameSync(arriving, app);
  rmSync(leaving, { recursive: true, force: true });
}

function install({ from, to }) {
  const app = join(to ? resolve(to) : applicationsFolder(), APP);
  refuseToReplace(app);
  const release = join(ROOT, 'apps/desktop/release');
  const source = from ? resolve(from) : appIn(release, process.arch);
  if (!from) build('package:dir', []);
  if (!infoOf(source, 'CFBundleIdentifier').endsWith('.deskfolk')) throw new Stop(`${source} is not Deskfolk.`);
  const update = existsSync(app);
  // Someone may have opened it while it was being built.
  refuseToReplace(app);
  place(source, app);
  if (!from) rmSync(dirname(source), { recursive: true, force: true });

  console.log(`\nDeskfolk ${infoOf(app, 'CFBundleShortVersionString')} is in ${dirname(app)}. Open it there, or press Command+Space and type Deskfolk.`);
  if (!update) return;
  console.log('Cases, documents and settings were not touched.');
  console.log('If macOS asks for the password of this Mac because of "Deskfolk Safe Storage", that is the new version opening a key you stored: enter it and choose Always Allow.');
}

/** Other Macs open an app only with a certificate from Apple and Apple's own check. Says everything that is missing at once. */
function credentials() {
  const profile = process.env.APPLE_KEYCHAIN_PROFILE || 'deskfolk';
  const fromBuildServer = Boolean(process.env.APPLE_API_KEY || process.env.APPLE_ID);
  const missing = [];
  if (!process.env.CSC_LINK && !run('security', ['find-identity', '-v', '-p', 'codesigning']).stdout.includes('"Developer ID Application: ')) missing.push(CERTIFICATE);
  if (!fromBuildServer) {
    const asked = run('xcrun', ['notarytool', 'history', '--keychain-profile', profile]);
    if (asked.status !== 0) missing.push(`${NOTARY(profile)}\n     (Apple's tool says: ${asked.stderr.trim().split('\n')[0] || 'nothing'})`);
  }
  if (missing.length > 0) {
    throw new Stop(`Other Macs would refuse Deskfolk from here. What is missing:\n\n${missing.map((item, i) => `  ${i + 1}. ${item}`).join('\n\n')}\n\nThen run this again. To use Deskfolk on this Mac only: pnpm install:mac`);
  }
  return { DESKFOLK_SIGNED: '1', ...(fromBuildServer ? {} : { APPLE_KEYCHAIN_PROFILE: profile }) };
}

function makeInstaller({ x64, unsigned, out }) {
  const arch = x64 ? 'x64' : 'arm64';
  const folder = out ? resolve(out) : join(ROOT, 'apps/desktop/release');
  const env = unsigned ? undefined : credentials();
  build('package:mac', [`--${arch}`, `-c.directories.output=${folder}`], env);
  // By its exact name: files of earlier versions may lie beside it.
  const { version } = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8'));
  const file = join(folder, `Deskfolk-${version}-mac-${arch}${unsigned ? '-UNSIGNED-DEV' : ''}.dmg`);
  if (!existsSync(file)) throw new Stop(`The installer is missing: ${file}`);
  const where = `${relative(process.cwd(), file)} (${Math.round(statSync(file).size / 1e6)} MB)`;
  const app = appIn(folder, arch);
  // The app is inside the installer now. A loose copy beside it would turn up in Spotlight as a second Deskfolk.
  const leaveOnlyTheInstaller = () => {
    rmSync(app, { recursive: true, force: true });
    run('rmdir', [dirname(app)]);
  };
  if (unsigned) {
    leaveOnlyTheInstaller();
    console.log(`\n${where}\nOnly for trying the installer on this Mac. Other Macs refuse it; do not hand it out.`);
    return;
  }

  for (const [question, command, args] of [
    ['Is the signature complete', 'codesign', ['--verify', '--deep', '--strict', app]],
    ['Is Apple’s approval attached', 'xcrun', ['stapler', 'validate', app]],
    ['Would another Mac open it', 'spctl', ['--assess', '--type', 'execute', app]],
  ]) {
    const answer = run(command, args);
    console.log(`${question}? ${answer.status === 0 ? 'Yes' : 'No'}`);
    if (answer.status !== 0) throw new Stop(`Do not hand this file out: ${(answer.stderr || answer.stdout).trim()}`);
  }
  const name = run('codesign', ['-dvv', app]).stderr.match(/^Authority=(Developer ID Application: .*)$/m)?.[1];
  leaveOnlyTheInstaller();
  console.log(`\nReady to hand out: ${where}`);
  console.log(x64 ? 'For Macs with an Intel processor.' : 'For Macs with an Apple chip (Apple menu, About This Mac). For Intel: pnpm package:mac --x64');
  if (name) console.log(`Anyone who looks sees who signed it: ${name}`);
}

const COMMANDS = {
  install: { options: { from: { type: 'string' }, to: { type: 'string' } }, act: install },
  package: { options: { x64: { type: 'boolean' }, unsigned: { type: 'boolean' }, out: { type: 'string' } }, act: makeInstaller },
};

const [name, ...rest] = process.argv.slice(2);
const command = Object.hasOwn(COMMANDS, name ?? '') ? COMMANDS[name] : null;
try {
  if (!command) throw new Stop(USAGE);
  if (process.platform !== 'darwin') throw new Stop('This needs a Mac. For Windows, see docs/DEPLOYMENT-WINDOWS.md.');
  let options;
  try {
    options = parseArgs({ args: rest, options: command.options }).values;
  } catch (error) {
    throw new Stop(`${error.message}\n${USAGE}`);
  }
  command.act(options);
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(error.message);
  process.exit(1);
}
