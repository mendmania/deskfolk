/** Minimal `--flag value` parser for the administrator tools. Unknown flags are errors. */
export function parseArgs(argv: string[], known: readonly string[], booleans: readonly string[] = []): { values: Record<string, string>; flags: Set<string>; errors: string[] } {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const errors: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (!arg.startsWith('--')) {
      errors.push(`Unexpected argument: ${arg}`);
      continue;
    }
    const name = arg.slice(2);
    if (booleans.includes(name)) {
      flags.add(name);
    } else if (known.includes(name)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) errors.push(`--${name} needs a value`);
      else {
        values[name] = value;
        i += 1;
      }
    } else {
      errors.push(`Unknown option: --${name}`);
    }
  }
  return { values, flags, errors };
}

export interface CliResult {
  code: number;
  stdout: string[];
  stderr: string[];
}
