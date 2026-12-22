import type { RuntimeStatus } from '../contracts/domain.ts';
import { english, type Tr } from '../i18n/index.ts';
import { composeReply, reviseDraft } from './demo-compose.ts';
import { summarizeText, understandMessage, understandNotes } from './demo-understand.ts';
import {
  InFlight,
  RuntimeError,
  type AgentRuntime,
  type OutputByPurpose,
  type Purpose,
  type RuntimeCapabilities,
  type RuntimeRequest,
  type RuntimeResponse,
} from './types.ts';

export interface DemoRuntimeOptions {
  /**
   * Optional delay per request so the stages of a run are visible during a
   * demonstration. Zero in tests. This slows real work down; it never
   * simulates work that is not happening.
   */
  pacingMs?: number;
  /** Writes the diagnostic in the employee's language. */
  tr?: Tr;
}

/**
 * Deterministic, offline runtime for demos, onboarding and tests.
 * It is selected explicitly; a failing production runtime never falls back to it.
 */
export class DemoRuntime implements AgentRuntime {
  readonly name = 'demo' as const;
  private readonly inFlight = new InFlight();

  constructor(private readonly options: DemoRuntimeOptions = {}) {}

  async checkHealth(): Promise<RuntimeStatus> {
    const tr = this.options.tr ?? english;
    return {
      runtime: 'demo',
      ready: true,
      model: null,
      inferenceLocation: 'none',
      summary: tr('Demo assistant: built-in, offline, and limited to the example patterns. No AI provider is contacted.'),
      checks: [
        {
          id: 'demo',
          label: tr('Demo assistant'),
          status: 'info',
          detail: tr('Responses come from built-in rules on this computer. Nothing leaves it.'),
          basis: 'verified',
          action: null,
        },
      ],
      checkedAt: new Date().toISOString(),
    };
  }

  getCapabilities(): RuntimeCapabilities {
    return {
      name: 'demo',
      freeFormInstructions: false,
      streaming: false,
      structuredOutput: 'validated-json',
      maxRequestBytes: 256 * 1024,
      testedAgainst: null,
    };
  }

  async execute<R extends RuntimeRequest>(request: R, signal?: AbortSignal): Promise<RuntimeResponse<R['purpose']>> {
    const inner = this.inFlight.begin(request.runId, signal);
    try {
      await pause(this.options.pacingMs ?? 0, inner);
      const output = this.run(request) as OutputByPurpose[R['purpose']];
      return {
        output,
        model: null,
        usage: { inputTokens: null, outputTokens: null },
        costNanoUsd: null,
        requestBytes: Buffer.byteLength(JSON.stringify(request)),
      };
    } finally {
      this.inFlight.end(request.runId);
    }
  }

  cancel(runId: string): void {
    this.inFlight.cancel(runId);
  }

  getStatus(runId: string): 'running' | 'idle' {
    return this.inFlight.has(runId) ? 'running' : 'idle';
  }

  private run(request: RuntimeRequest): OutputByPurpose[Purpose] {
    switch (request.purpose) {
      case 'understand-message':
        return understandMessage(request.message);
      case 'compose-reply':
        return composeReply(request.brief);
      case 'revise-draft': {
        const revised = reviseDraft(request.brief, request.draft, request.instruction);
        if (!revised) {
          throw new RuntimeError(
            'unsupported',
            'The demo assistant cannot follow free-form instructions. Connect an AI runtime to use this.',
          );
        }
        return revised;
      }
      case 'understand-notes':
        return understandNotes(request.notes, request.language);
      case 'summarize':
        return summarizeText(request.title, request.text, request.language);
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new RuntimeError('cancelled', 'Cancelled.'));
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new RuntimeError('cancelled', 'Cancelled.'));
      },
      { once: true },
    );
  });
}
