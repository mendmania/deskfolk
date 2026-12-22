#!/usr/bin/env node
// Thin launcher: the logic lives in packages/core/src/tools/gateway-cli.ts, where it is type-checked and tested.
import { tsImport } from 'tsx/esm/api';

const { runGatewayCli } = await tsImport('../packages/core/src/tools/gateway-cli.ts', import.meta.url);
const result = runGatewayCli(process.argv.slice(2));
for (const line of result.stdout) console.log(line);
for (const line of result.stderr) console.error(line);
process.exit(result.code);
