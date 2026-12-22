#!/usr/bin/env node
// Developer utility for a local database file. Never touches an installed employee workspace unless pointed at it.
//   node tools/db.mjs migrate [file]   apply pending migrations
//   node tools/db.mjs seed [file]      create the fictional demo clients
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tsImport } from 'tsx/esm/api';

const [command, file = '.dev/deskfolk.sqlite'] = process.argv.slice(2);
if (command !== 'migrate' && command !== 'seed') {
  console.error('Usage: node tools/db.mjs <migrate|seed> [database file]');
  process.exit(2);
}
const core = await tsImport('../packages/core/src/index.ts', import.meta.url);
const path = resolve(file);
mkdirSync(dirname(path), { recursive: true });

if (command === 'migrate') {
  const db = core.Db.open(path);
  const applied = core.migrate(db, new Date().toISOString());
  console.log(`${path}: ${applied} migration(s) applied, schema version ${core.currentSchemaVersion(db)}.`);
  db.close();
} else {
  const office = core.createOffice({ dbPath: path, documentsDir: null, mode: 'demo' });
  core.seedDemoWorkspace(office);
  console.log(`${path}: demo clients present (${office.clients.list().map((c) => c.name).join(', ')}).`);
  await office.close();
}
