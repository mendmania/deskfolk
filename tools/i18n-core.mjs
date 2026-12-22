#!/usr/bin/env node
// Catalogue of phrases the core (and the desktop host) writes for the employee.
//   node tools/i18n-core.mjs            print all phrases
//   node tools/i18n-core.mjs --missing  print phrases without an Albanian entry
//
// A phrase is any string literal passed to tr()/phrase(), the message of a
// RuleError / NotFoundError / DocumentRejectedError / RuntimeError / HostError,
// a `phrase:` field, or a policy `reason:`. Values compared with === / !== are not phrases.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = [join(root, 'packages/core/src'), join(root, 'apps/desktop/src/main')];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !name.endsWith('.test.ts') && !path.endsWith(join('i18n', 'sq.ts')) ? [path] : [];
  });
}

/** Decodes a JS single- or double-quoted literal body. */
function decode(body) {
  return body.replace(/\\u([0-9a-fA-F]{4})|\\(.)/g, (_, hex, ch) => (hex ? String.fromCharCode(parseInt(hex, 16)) : ch === 'n' ? '\n' : ch));
}

const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g;

/** The text of a call's argument starting at `start`, up to the comma or bracket that ends it. */
function argumentText(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) {
      if (depth === 0) return source.slice(start, i);
      depth -= 1;
    } else if (ch === ',' && depth === 0) return source.slice(start, i);
  }
  return source.slice(start);
}

function literalsIn(text) {
  const found = [];
  for (const match of text.matchAll(LITERAL)) {
    const before = text.slice(0, match.index).trimEnd();
    if (/(===|!==)$/.test(before)) continue;
    const body = match[1] ?? match[2] ?? '';
    if (body.trim()) found.push(decode(body));
  }
  return found;
}

export function extractCorePhrases() {
  const phrases = new Map();
  const add = (text, file) => {
    if (!phrases.has(text)) phrases.set(text, relative(root, file));
  };
  for (const dir of SOURCES) {
    for (const file of files(dir)) {
      const source = readFileSync(file, 'utf8');
      // tr('…'), this.ctx.tr(…), office.tr(…), phrase('…'): every literal of the first argument.
      for (const match of source.matchAll(/\b(?:tr|phrase)\(/g)) {
        for (const text of literalsIn(argumentText(source, match.index + match[0].length))) add(text, file);
      }
      for (const match of source.matchAll(/new (?:RuleError|NotFoundError|DocumentRejectedError|HostError|LocalizedError)\(/g)) {
        for (const text of literalsIn(argumentText(source, match.index + match[0].length))) add(text, file);
      }
      for (const match of source.matchAll(/new RuntimeError\(\s*'[a-z-]+',\s*/g)) {
        for (const text of literalsIn(argumentText(source, match.index + match[0].length))) add(text, file);
      }
      for (const match of source.matchAll(/\bphrase: ('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g)) add(decode(match[1].slice(1, -1)), file);
      if (file.endsWith(join('domain', 'policy.ts'))) {
        for (const match of source.matchAll(/\breason: ('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g)) add(decode(match[1].slice(1, -1)), file);
      }
    }
  }
  return phrases;
}

/** Template literals where a phrase is expected are a mistake: they cannot be looked up. */
export function templateLiteralPhrases() {
  const problems = [];
  for (const dir of SOURCES) {
    for (const file of files(dir)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/(?:\b(?:tr|phrase)\(|new (?:RuleError|NotFoundError|DocumentRejectedError|HostError)\(|new RuntimeError\(\s*'[a-z-]+',\s*)\s*`/g)) {
        problems.push(`${relative(root, file)}: ${source.slice(match.index, match.index + 60).replace(/\n/g, ' ')}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const phrases = extractCorePhrases();
  if (process.argv.includes('--missing')) {
    const { sq } = await import(join(root, 'packages/core/src/i18n/sq.ts')).catch(async () => {
      const { tsImport } = await import('tsx/esm/api');
      return tsImport('../packages/core/src/i18n/sq.ts', import.meta.url);
    });
    const missing = [...phrases.keys()].filter((text) => !(text in sq));
    for (const text of missing) console.log(JSON.stringify(text));
    console.error(`${missing.length} of ${phrases.size} core phrases have no Albanian translation.`);
  } else {
    for (const [text, file] of phrases) console.log(`${JSON.stringify(text)}\t${file}`);
    console.error(`${phrases.size} core phrases.`);
  }
}
