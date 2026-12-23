import { z } from 'zod';
import { MODEL_LEVELS } from './models.ts';
import { SETUP_STEPS } from './setup.ts';

const taskLevel = z.enum(['auto', ...MODEL_LEVELS.filter((level) => level !== 'top')]);

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * Local application settings. Unlike the profile these never leave the
 * computer and are never part of a reusable employee template.
 */
export const appSettingsSchema = z.strictObject({
  view: z.enum(['office', 'queue']).nullable(),
  /** The menu also lists the screens that most days pass without. */
  fullMenu: z.boolean(),
  theme: z.enum(['light', 'dark', 'system']),
  reducedMotion: z.enum(['system', 'on', 'off']),
  automationsPaused: z.boolean(),
  notifications: z.strictObject({
    enabled: z.boolean(),
    quietStart: time,
    quietEnd: time,
  }),
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60),
  runtime: z.strictObject({
    kind: z.enum(['demo', 'claude', 'claude-app', 'openclaw']),
    baseUrl: z.string().max(200),
    agentId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/),
    declaredModel: z.string().max(120).nullable(),
    declaredLocation: z.enum(['this-computer', 'remote-provider', 'unknown']),
    timeoutSeconds: z.number().int().min(5).max(600),
    maxRequestKb: z.number().int().min(16).max(2048),
    maxRetries: z.number().int().min(0).max(3),
    dailyRequestLimit: z.number().int().min(1).max(5000),
    localOnlyRequired: z.boolean(),
  }),
  /** Direct Claude connection: spending and which model level a kind of task uses. Holds no key. */
  claude: z.strictObject({
    /** Deskfolk stops asking Claude when this month's estimate reaches this many US dollars. */
    monthlyBudgetUsd: z.number().int().min(1).max(1000),
    /** The employee may ask for, and a failed check may use, the strong model. */
    strongerAllowed: z.boolean(),
    /** The employee may ask for the most capable (and most expensive) model. Never used automatically. */
    topAllowed: z.boolean(),
    reading: taskLevel,
    writing: taskLevel,
    summaries: taskLevel,
  }),
  demoPacingMs: z.number().int().min(0).max(5000),
  background: z.strictObject({
    tray: z.boolean(),
    startAtLogin: z.boolean(),
    /** A keyboard shortcut brings a copied message to Deskfolk from any program. */
    shortcut: z.boolean(),
  }),
  approvalExpiryDays: z.number().int().min(1).max(30),
  /** The employee's mailbox, for placing approved replies there as drafts. Set up by IT; holds no secrets. */
  mailbox: z.strictObject({
    provider: z.enum(['none', 'gmail']),
    /** OAuth client id of the company's internal Google Cloud app (not a secret). */
    clientId: z.string().max(200),
    /** The Google account that granted access; set by the sign-in, not typed. */
    account: z.string().max(200).nullable(),
    /** Shows client e-mails from Gmail in an Inbox. Off until someone switches it on. */
    readInbox: z.boolean(),
    /** Whether Google granted reading at the last sign-in; set by the sign-in, not typed. */
    canRead: z.boolean(),
    /** Shows the Google Chat conversations the employee has chosen in the Inbox. Off until someone switches it on. */
    readChat: z.boolean(),
    /** Whether Google granted reading Google Chat at the last sign-in; set by the sign-in, not typed. */
    canReadChat: z.boolean(),
    /** Google's number for the account, which tells the employee's own chat messages apart; set by the sign-in. */
    userId: z.string().max(100).nullable(),
  }),
  /** What the employee said about the steps of setting up. */
  setup: z.strictObject({
    /** Steps they do not need. */
    skipped: z.array(z.enum(SETUP_STEPS)).max(SETUP_STEPS.length),
    /** No longer shown on the first screen. */
    hidden: z.boolean(),
  }),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = {
  view: null,
  fullMenu: false,
  theme: 'system',
  reducedMotion: 'system',
  automationsPaused: false,
  notifications: { enabled: true, quietStart: '18:00', quietEnd: '08:00' },
  holidays: [],
  runtime: {
    kind: 'demo',
    baseUrl: 'http://127.0.0.1:19789',
    agentId: 'deskfolk',
    declaredModel: null,
    declaredLocation: 'unknown',
    timeoutSeconds: 60,
    maxRequestKb: 256,
    maxRetries: 1,
    dailyRequestLimit: 300,
    localOnlyRequired: false,
  },
  claude: { monthlyBudgetUsd: 20, strongerAllowed: true, topAllowed: false, reading: 'auto', writing: 'auto', summaries: 'auto' },
  demoPacingMs: 0,
  background: { tray: false, startAtLogin: false, shortcut: true },
  approvalExpiryDays: 7,
  mailbox: { provider: 'none', clientId: '', account: null, readInbox: false, canRead: false, readChat: false, canReadChat: false, userId: null },
  setup: { skipped: [], hidden: false },
};
