import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_PROFILE, parseProfile, parseProfileJson } from '../contracts/profile.ts';
import { parseArgs, type CliResult } from './args.ts';

const OPTIONS = ['name', 'company', 'role', 'workspace', 'monogram', 'accent', 'avatar', 'ui', 'reply', 'tone', 'days', 'tz', 'brief', 'view', 'signature', 'out', 'check'] as const;

const USAGE = `Create or check a Deskfolk employee profile.

  node tools/create-profile.mjs --name "Arta Demo" --company "Northline Supply" --role b2b-sales \\
       --workspace "Arta Sales Office" --monogram NS --accent "#16685A" --avatar cedar \\
       --ui sq --reply match-client --tone concise --days 2 --out private/arta.deskfolk.json

  node tools/create-profile.mjs --check private/arta.deskfolk.json

Options
  --name       Employee display name (required)
  --company    Company name (required)
  --role       b2b-sales | operations | account-management | general
  --workspace  Name of the employee's office
  --monogram   1–3 capital letters
  --accent     Brand colour as #RRGGBB
  --avatar     cedar | iris | sky | coral
  --ui         Interface language: en | sq
  --reply      Reply language: en | sq | match-client
  --tone       concise | formal | warm
  --days       Follow-up interval in business days
  --tz         IANA time zone (default Europe/Belgrade)
  --brief      Morning briefing time, HH:MM
  --view       office | queue
  --signature  E-mail signature; use \\n for line breaks
  --out        File to write (required unless --check)
  --force      Overwrite an existing file
  --check      Validate an existing profile file and exit

A profile holds branding and preferences only. It cannot contain credentials,
endpoints, permissions or data, and a file that tries is rejected.`;

/** Runs the profile generator. Pure apart from the file it reads or writes, so it is testable. */
export function runProfileCli(argv: string[]): CliResult {
  const { values, flags, errors } = parseArgs(argv, OPTIONS, ['force', 'help']);
  if (flags.has('help') || argv.length === 0) return { code: 0, stdout: [USAGE], stderr: [] };
  if (errors.length > 0) return { code: 2, stdout: [], stderr: [...errors, '', 'Run with --help for usage.'] };

  if (values.check !== undefined) {
    if (!existsSync(values.check)) return { code: 1, stdout: [], stderr: [`File not found: ${values.check}`] };
    const result = parseProfileJson(readFileSync(values.check, 'utf8'));
    if (result.ok) {
      const { employee, brand } = result.profile;
      return { code: 0, stdout: [`Valid profile: ${employee.displayName} (${employee.role}) at ${brand.company}.`], stderr: [] };
    }
    return { code: 1, stdout: [], stderr: ['Not a valid profile:', ...result.issues.map((issue) => `  ${issue.path}: ${issue.message}`)] };
  }

  const missing = (['name', 'company', 'out'] as const).filter((key) => !values[key]);
  if (missing.length > 0) return { code: 2, stdout: [], stderr: [`Missing required option(s): ${missing.map((m) => `--${m}`).join(', ')}`] };

  const name = values.name ?? '';
  const company = values.company ?? '';
  const days = values.days === undefined ? DEFAULT_PROFILE.preferences.followUpBusinessDays : Number(values.days);
  const candidate = {
    schemaVersion: 1,
    brand: {
      company,
      workspace: values.workspace ?? `${name.split(/\s+/)[0] ?? name}'s Office`,
      accent: values.accent ?? DEFAULT_PROFILE.brand.accent,
      monogram: values.monogram ?? company.split(/\s+/).map((word) => word[0] ?? '').join('').slice(0, 2).toUpperCase(),
    },
    employee: {
      displayName: name,
      role: values.role ?? 'general',
      avatar: values.avatar ?? 'cedar',
      signature: (values.signature ?? `${name}\n${company}`).replace(/\\n/g, '\n'),
    },
    preferences: {
      uiLanguage: values.ui ?? 'en',
      replyLanguage: values.reply ?? 'match-client',
      tone: values.tone ?? 'concise',
      timeZone: values.tz ?? 'Europe/Belgrade',
      morningBriefLocal: values.brief ?? '09:00',
      followUpBusinessDays: days,
      defaultView: values.view ?? 'office',
    },
  };

  const result = parseProfile(candidate);
  if (!result.ok) return { code: 1, stdout: [], stderr: ['The profile is not valid:', ...result.issues.map((issue) => `  ${issue.path}: ${issue.message}`)] };

  const out = values.out ?? '';
  if (existsSync(out) && !flags.has('force')) {
    return { code: 1, stdout: [], stderr: [`${out} already exists. Choose another --out, or pass --force to replace it.`] };
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(result.profile, null, 2)}\n`, { mode: 0o600 });
  return { code: 0, stdout: [`Wrote ${out}`, `${result.profile.employee.displayName} (${result.profile.employee.role}) imports this file on first launch.`], stderr: [] };
}
