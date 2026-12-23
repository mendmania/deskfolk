import { z } from 'zod';

/**
 * The employee profile: branding and preferences only.
 *
 * It is deliberately incapable of expressing permissions, credentials,
 * endpoints, file paths or data. The schema is strict, so a profile carrying
 * anything else is rejected outright rather than partially applied.
 */

export const ROLE_IDS = ['b2b-sales', 'operations', 'account-management', 'general'] as const;
export type RoleId = (typeof ROLE_IDS)[number];

export const AVATAR_IDS = ['cedar', 'iris', 'sky', 'coral'] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];

export const TONES = ['concise', 'formal', 'warm'] as const;
export type Tone = (typeof TONES)[number];

const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => isPlainText(value, false), 'must be plain single-line text');

/** Imported strings are inert data: no control characters and no markup. */
function isPlainText(value: string, allowNewlines: boolean): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === '<' || char === '>' || code === 0x7f) return false;
    if (code < 0x20 && !(allowNewlines && code === 0x0a)) return false;
  }
  return true;
}

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a 24-hour time like 09:00');

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/.test(value);
  } catch {
    return false;
  }
}

export const employeeProfileSchema = z.strictObject({
  schemaVersion: z.literal(1),
  brand: z.strictObject({
    company: singleLine(80),
    workspace: singleLine(80),
    accent: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'must be a hex colour like #16685A'),
    monogram: z.string().regex(/^[\p{Lu}\p{N}]{1,3}$/u, 'must be 1–3 capital letters or digits'),
  }),
  employee: z.strictObject({
    displayName: singleLine(80),
    role: z.enum(ROLE_IDS),
    avatar: z.enum(AVATAR_IDS),
    signature: z
      .string()
      .max(400)
      .refine((value) => isPlainText(value, true), 'must be plain text')
      .refine((value) => value.split('\n').length <= 8, 'must be at most 8 lines'),
  }),
  preferences: z.strictObject({
    uiLanguage: z.enum(['en', 'sq']),
    replyLanguage: z.enum(['en', 'sq', 'match-client']),
    tone: z.enum(TONES),
    timeZone: z.string().max(64).refine(isTimeZone, 'must be an IANA time zone like Europe/Belgrade'),
    morningBriefLocal: timeOfDay,
    followUpBusinessDays: z.number().int().min(1).max(30),
    defaultView: z.enum(['office', 'queue']),
    workdayStart: timeOfDay.optional(),
    workdayEnd: timeOfDay.optional(),
    workdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).optional(),
  }),
});

export type EmployeeProfile = z.infer<typeof employeeProfileSchema>;

export interface ProfileIssue {
  path: string;
  message: string;
}

export type ProfileParseResult = { ok: true; profile: EmployeeProfile } | { ok: false; issues: ProfileIssue[] };

/** Validates untrusted profile input. Never throws; unknown properties are errors. */
export function parseProfile(input: unknown): ProfileParseResult {
  const result = employeeProfileSchema.safeParse(input);
  if (result.success) return { ok: true, profile: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
      message: issue.message,
    })),
  };
}

export function parseProfileJson(text: string): ProfileParseResult {
  if (text.length > 20_000) return { ok: false, issues: [{ path: '(root)', message: 'file is too large to be a profile' }] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, issues: [{ path: '(root)', message: 'not valid JSON' }] };
  }
  return parseProfile(parsed);
}

export const DEFAULT_PROFILE: EmployeeProfile = {
  schemaVersion: 1,
  brand: { company: 'Your company', workspace: 'My office', accent: '#16685A', monogram: 'DF' },
  employee: { displayName: 'New colleague', role: 'general', avatar: 'cedar', signature: '' },
  preferences: {
    uiLanguage: 'en',
    replyLanguage: 'match-client',
    tone: 'concise',
    timeZone: 'Europe/Belgrade',
    morningBriefLocal: '09:00',
    followUpBusinessDays: 2,
    defaultView: 'office',
  },
};

/** The signature of someone who has not written one: their name and company, as far as they have given them. */
export function suggestedSignature({ employee, brand }: Pick<EmployeeProfile, 'employee' | 'brand'>): string {
  const name = employee.displayName === DEFAULT_PROFILE.employee.displayName ? '' : employee.displayName.trim();
  const company = brand.company === DEFAULT_PROFILE.brand.company ? '' : brand.company.trim();
  return [name, company].filter(Boolean).join('\n');
}

/** The initials of a company that has chosen none. The built-in ones stand in while there is no name to take them from. */
export function suggestedMonogram(company: string): string {
  const words = company === DEFAULT_PROFILE.brand.company ? [] : company.split(/\s+/);
  const initials = words.map((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? '').join('');
  // Not every script has capital letters, and a profile accepts nothing else.
  return initials.toUpperCase().match(/[\p{Lu}\p{N}]/gu)?.slice(0, 2).join('') ?? DEFAULT_PROFILE.brand.monogram;
}

/** What to call the employee, and what goes under their replies. Null until they have filled in a name. */
export function employeeFirstName({ employee }: EmployeeProfile): string | null {
  return employee.displayName === DEFAULT_PROFILE.employee.displayName ? null : (employee.displayName.trim().split(/\s+/)[0] ?? null);
}
