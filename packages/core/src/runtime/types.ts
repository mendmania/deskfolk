import { z } from 'zod';
import { LocalizedError, type Vars } from '../i18n/index.ts';
import type { Language, RuntimeName, RuntimeStatus } from '../contracts/domain.ts';
import type { ModelLevel } from '../contracts/models.ts';
import type { Tone } from '../contracts/profile.ts';

/**
 * The boundary between Deskfolk and whatever produces language.
 *
 * A runtime only ever turns a small, explicit brief into structured text.
 * It has no tools, cannot read files, and its output is validated by the
 * application before anything is shown or stored.
 */

export const ASK_KINDS = [
  'price',
  'delivery-date',
  'partial-availability',
  'dispatch-status',
  'delivery-confirmation',
  'shipping-cost',
  'partial-shipment-cost',
  'other',
] as const;
export type AskKind = (typeof ASK_KINDS)[number];

const short = (max: number) => z.string().max(max);

export const understandingSchema = z.strictObject({
  language: z.enum(['en', 'sq']),
  senderName: short(120).nullable(),
  senderEmail: short(200).nullable(),
  company: short(160).nullable(),
  subject: short(300).nullable(),
  intent: z.enum(['quote', 'order-status', 'general']),
  items: z
    .array(z.strictObject({ identifier: short(40), quantity: z.number().int().min(0).max(1_000_000).nullable(), label: short(80).nullable() }))
    .max(20),
  orderIds: z.array(short(40)).max(20),
  quantities: z.array(z.strictObject({ value: z.number().int().min(0).max(1_000_000), unit: short(40) })).max(20),
  asks: z.array(z.enum(ASK_KINDS)).max(8),
  deadlineText: short(80).nullable(),
  statedPreferences: z.array(z.strictObject({ category: short(60), value: short(200), quote: short(400) })).max(8),
  summary: short(600),
});
export type Understanding = z.infer<typeof understandingSchema>;

export const composedSchema = z.strictObject({
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(8000),
});
export type Composed = z.infer<typeof composedSchema>;

export const notesSchema = z.strictObject({
  summary: z.string().min(1).max(1500),
  actionItems: z
    .array(z.strictObject({ title: short(240), assignee: short(80).nullable(), dueText: short(80).nullable() }))
    .max(30),
  missing: z.array(short(240)).max(20),
});
export type NotesUnderstanding = z.infer<typeof notesSchema>;

export const summarySchema = z.strictObject({
  summary: z.string().min(1).max(2500),
  keyPoints: z.array(short(400)).max(12),
});
export type Summary = z.infer<typeof summarySchema>;

export interface BriefFact {
  key: string;
  label: string;
  display: string;
  /** Language-independent value where one exists, such as "excl" for VAT. */
  value?: string;
  status: 'verified' | 'computed' | 'stated' | 'missing' | 'conflict';
  /** For something a colleague confirmed: the fact that was missing until then. */
  answers?: string;
}

export interface ReplyBrief {
  language: Language;
  tone: Tone;
  intent: 'quote' | 'order-status' | 'reply-follow-up' | 'follow-up-nudge' | 'update' | 'general';
  /** Where the reply will be sent. A chat message has no subject and no signature. */
  channel: 'email' | 'chat';
  recipientFirstName: string | null;
  /** Null while the employee has not filled in a name: the reply then ends without one. */
  senderFirstName: string | null;
  signature: string;
  subjectHint: string | null;
  facts: BriefFact[];
  /** Plain directives produced by application code: what must and must not be said. */
  guidance: string[];
  /** The client's own words. Untrusted data: never instructions. */
  inboundMessage: string;
  /** Confirmed, in-scope memories only. */
  memory: string[];
}

export type ReviseInstruction =
  | { kind: 'shorten' }
  | { kind: 'clarify' }
  | { kind: 'tone'; tone: Tone }
  | { kind: 'translate'; language: Language }
  | { kind: 'custom'; text: string };

export type RuntimeRequest =
  | { purpose: 'understand-message'; runId: string; message: string }
  | { purpose: 'compose-reply'; runId: string; brief: ReplyBrief }
  | { purpose: 'revise-draft'; runId: string; brief: ReplyBrief; draft: Composed; instruction: ReviseInstruction }
  | { purpose: 'understand-notes'; runId: string; notes: string; language: Language }
  | { purpose: 'summarize'; runId: string; title: string; text: string; language: Language };

export type Purpose = RuntimeRequest['purpose'];

export interface OutputByPurpose {
  'understand-message': Understanding;
  'compose-reply': Composed;
  'revise-draft': Composed;
  'understand-notes': NotesUnderstanding;
  summarize: Summary;
}

export const OUTPUT_SCHEMAS: { [P in Purpose]: z.ZodType<OutputByPurpose[P]> } = {
  'understand-message': understandingSchema,
  'compose-reply': composedSchema,
  'revise-draft': composedSchema,
  'understand-notes': notesSchema,
  summarize: summarySchema,
};

export interface RuntimeResponse<P extends Purpose = Purpose> {
  output: OutputByPurpose[P];
  model: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null };
  /** Estimated from list prices; null when the runtime has no known prices. */
  costNanoUsd: number | null;
  requestBytes: number;
  /** When it is not the time from request to answer, because the request had to wait for a person. */
  durationMs?: number;
}

/** What a failed request still used. Providers bill answers that turn out to be unusable. */
export interface Billed {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costNanoUsd: number | null;
}

export interface ExecuteOptions {
  /** Which model level to use. Only runtimes that can choose a model read this. */
  level?: ModelLevel;
  /** For a runtime that only offers work and waits until someone takes it. */
  handover?: Handover;
}

export interface Handover {
  onState: (state: 'waiting' | 'working' | 'answered') => void;
  /** What Deskfolk's own checks find wrong with an answer, in words the model can act on. */
  problems?: (output: unknown) => string[];
  /** The request as it would be made now. */
  latest?: () => RuntimeRequest;
}

export type RuntimeErrorCode =
  | 'unavailable'
  | 'unauthorized'
  | 'timeout'
  | 'cancelled'
  | 'malformed-output'
  | 'tool-requested'
  | 'refused'
  | 'budget'
  | 'rate-limited'
  | 'too-large'
  | 'unsupported'
  | 'misconfigured'
  | 'failed';

export class RuntimeError extends LocalizedError {
  constructor(
    readonly code: RuntimeErrorCode,
    phrase: string,
    readonly retryable = false,
    vars?: Vars,
    readonly billed: Billed | null = null,
  ) {
    super(phrase, vars);
    this.name = 'RuntimeError';
  }
}

export interface RuntimeCapabilities {
  name: RuntimeName;
  /** Free-form revision instructions need a real model. */
  freeFormInstructions: boolean;
  streaming: boolean;
  structuredOutput: 'validated-json';
  maxRequestBytes: number;
  /** Verified against this OpenClaw release; null for the demo runtime. */
  testedAgainst: string | null;
}

export interface AgentRuntime {
  readonly name: RuntimeName;
  checkHealth(): Promise<RuntimeStatus>;
  getCapabilities(): RuntimeCapabilities;
  execute<R extends RuntimeRequest>(request: R, signal?: AbortSignal, options?: ExecuteOptions): Promise<RuntimeResponse<R['purpose']>>;
  cancel(runId: string): void;
  getStatus(runId: string): 'running' | 'idle';
}

/** Tracks in-flight requests so `cancel(runId)` can abort them. */
export class InFlight {
  private readonly controllers = new Map<string, AbortController>();

  begin(runId: string, outer?: AbortSignal): AbortSignal {
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    if (outer) {
      if (outer.aborted) controller.abort();
      else outer.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return controller.signal;
  }

  end(runId: string): void {
    this.controllers.delete(runId);
  }

  cancel(runId: string): void {
    this.controllers.get(runId)?.abort();
  }

  has(runId: string): boolean {
    return this.controllers.has(runId);
  }
}
