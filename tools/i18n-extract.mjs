#!/usr/bin/env node
// Lists every interface phrase passed to t('…') in the renderer, so the Albanian dictionary can be kept complete.
//   node tools/i18n-extract.mjs            print all phrases
//   node tools/i18n-extract.mjs --missing  print phrases with no Albanian translation
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../apps/desktop/src/renderer');

export function sourceFiles(dir = root) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'office' || name === 'locales' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

export function extractPhrases() {
  const phrases = new Set();
  const call = /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g;
  for (const file of sourceFiles()) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(call)) {
      const raw = match[1] ?? match[2] ?? match[3] ?? '';
      phrases.add(raw.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n'));
    }
  }
  return [...phrases].sort((a, b) => a.localeCompare(b));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const phrases = extractPhrases();
  if (process.argv.includes('--missing')) {
    const dictionary = readFileSync(join(root, 'locales/sq.ts'), 'utf8');
    const missing = phrases.filter((phrase) => !dictionary.includes(JSON.stringify(phrase)) && !dictionary.includes(`'${phrase.replace(/'/g, "\\'")}'`));
    for (const phrase of missing) console.log(phrase);
    console.error(`${missing.length} of ${phrases.length} phrases have no Albanian translation.`);
  } else {
    for (const phrase of phrases) console.log(JSON.stringify(phrase));
    console.error(`${phrases.length} phrases.`);
  }
}
