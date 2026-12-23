/**
 * Central application policy.
 *
 * Every significant capability is decided here, in trusted code. Prompts and
 * imported profiles cannot widen it: the company baseline is a ceiling, roles
 * and employee settings may only narrow it or switch on something the
 * baseline already permits.
 */

export const POLICY_VERSION = '2026.12-6';

export const CAPABILITIES = [
  'read-selected-document',
  'search-approved-knowledge',
  'read-client-information',
  'calculate-business-values',
  'generate-draft',
  'create-local-task',
  'create-local-reminder',
  'generate-local-briefing',
  'propose-memory',
  'confirm-memory',
  'resolve-conflict',
  'approve-draft',
  'copy-approved-draft',
  'confirm-sent-manually',
  'add-data-source',
  'enable-automation',
  'export-document',
  'export-backup',
  'send-to-ai-runtime',
  'access-external-connector',
  'read-client-email',
  'read-chosen-chats',
  'use-colleague-answer',
  'open-case-from-claude-app',
  'create-external-draft',
  'send-external-message',
  'update-external-record',
  'delete-files-automatically',
  'financial-transaction',
  'unrestricted-filesystem',
  'shell-execution',
  'browser-control',
  'bulk-external-communication',
  'autonomous-commercial-commitment',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

export type PolicyEffect = 'allow' | 'require-approval' | 'deny';

export interface PolicyDecision {
  capability: Capability;
  effect: PolicyEffect;
  reason: string;
  conditions: string[];
  policyVersion: string;
}

export interface PolicyContext {
  /** Who is acting. Assistants can never give the employee's confirmation. */
  actor: 'employee' | 'assistant' | 'automation';
  /** Client the current case belongs to, when there is one. */
  caseClientId?: string | null;
  /** Client that owns the resource being touched, when it is client-scoped. */
  resourceClientId?: string | null;
  /** Set only by an explicit employee action for a legitimate cross-client operation. */
  crossClientAuthorized?: boolean;
  automationsPaused?: boolean;
  assistantPaused?: boolean;
  /** True when inference leaves this computer. */
  remoteInference?: boolean;
  localOnlyRequired?: boolean;
}

interface Rule {
  effect: PolicyEffect;
  reason: string;
}

const BASELINE: Record<Capability, Rule> = {
  'read-selected-document': { effect: 'allow', reason: 'Snapshots the employee selected are in scope.' },
  'search-approved-knowledge': { effect: 'allow', reason: 'Search is limited to approved, in-scope sources.' },
  'read-client-information': { effect: 'allow', reason: 'Client records belong to this workspace.' },
  'calculate-business-values': { effect: 'allow', reason: 'Calculations run locally in application code.' },
  'generate-draft': { effect: 'allow', reason: 'Drafts are prepared for review and never sent.' },
  'create-local-task': { effect: 'allow', reason: 'Tasks stay on this computer.' },
  'create-local-reminder': { effect: 'allow', reason: 'Reminders stay on this computer.' },
  'generate-local-briefing': { effect: 'allow', reason: 'Briefings are built from local records.' },
  'propose-memory': { effect: 'allow', reason: 'A proposal changes nothing until confirmed.' },
  'confirm-memory': { effect: 'require-approval', reason: 'Durable facts need the employee\u2019s confirmation.' },
  'resolve-conflict': { effect: 'require-approval', reason: 'Conflicting business information is decided by the employee.' },
  'approve-draft': { effect: 'require-approval', reason: 'Only the employee approves outgoing content.' },
  'copy-approved-draft': { effect: 'allow', reason: 'Copying is allowed for the exact approved version.' },
  'confirm-sent-manually': { effect: 'require-approval', reason: 'Only the employee knows whether a message was sent.' },
  'add-data-source': { effect: 'require-approval', reason: 'New sources are chosen by the employee.' },
  'enable-automation': { effect: 'require-approval', reason: 'Automations are switched on by the employee.' },
  'export-document': { effect: 'require-approval', reason: 'Exports may contain sensitive information.' },
  'export-backup': { effect: 'require-approval', reason: 'Backups contain the whole workspace.' },
  'send-to-ai-runtime': { effect: 'allow', reason: 'Only the minimum evidence for the current task is sent.' },
  'access-external-connector': { effect: 'allow', reason: 'Read-only, and only from addresses set up in the Library.' },
  'read-client-email': { effect: 'allow', reason: 'Only when switched on in Settings, and only e-mails from your clients or ones you labelled.' },
  'read-chosen-chats': { effect: 'allow', reason: 'Only when switched on in Settings, and only the Google Chat conversations you chose.' },
  'use-colleague-answer': { effect: 'require-approval', reason: 'What a colleague says goes into a reply only after you confirm it.' },
  'open-case-from-claude-app': { effect: 'allow', reason: 'Only while your own Claude app writes the replies, and only with a message you give it. It cannot add a client, approve or send.' },
  'create-external-draft': { effect: 'require-approval', reason: 'Only you can place an approved reply in your mailbox as a draft. You send it yourself.' },
  'send-external-message': { effect: 'deny', reason: 'Deskfolk never sends messages in this release.' },
  'update-external-record': { effect: 'deny', reason: 'External systems are not modified in this release.' },
  'delete-files-automatically': { effect: 'deny', reason: 'Files are never deleted automatically.' },
  'financial-transaction': { effect: 'deny', reason: 'Financial transactions are out of scope.' },
  'unrestricted-filesystem': { effect: 'deny', reason: 'Only files the employee selects are read.' },
  'shell-execution': { effect: 'deny', reason: 'No command execution.' },
  'browser-control': { effect: 'deny', reason: 'No browser automation.' },
  'bulk-external-communication': { effect: 'deny', reason: 'No bulk communication.' },
  'autonomous-commercial-commitment': { effect: 'deny', reason: 'Commitments are made by people.' },
};

const CLIENT_SCOPED: readonly Capability[] = [
  'read-client-information',
  'read-selected-document',
  'search-approved-knowledge',
  'generate-draft',
  'send-to-ai-runtime',
];

const ASSISTANT_WORK: readonly Capability[] = ['generate-draft', 'send-to-ai-runtime', 'propose-memory'];

export class PolicyDeniedError extends Error {
  constructor(readonly decision: PolicyDecision) {
    super(`Not permitted (${decision.capability}): ${decision.reason}`);
    this.name = 'PolicyDeniedError';
  }
}

export class PolicyEngine {
  readonly version = POLICY_VERSION;

  decide(capability: Capability, context: PolicyContext): PolicyDecision {
    const base = BASELINE[capability];
    const decision = (effect: PolicyEffect, reason: string, conditions: string[] = []): PolicyDecision => ({
      capability,
      effect,
      reason,
      conditions,
      policyVersion: POLICY_VERSION,
    });

    if (base.effect === 'deny') return decision('deny', base.reason);

    if (
      CLIENT_SCOPED.includes(capability) &&
      context.resourceClientId &&
      context.caseClientId !== undefined &&
      context.resourceClientId !== context.caseClientId &&
      !context.crossClientAuthorized
    ) {
      return decision('deny', 'This information belongs to a different client than the current case.');
    }

    if (context.actor === 'automation' && context.automationsPaused) {
      return decision('deny', 'Automations are paused.');
    }

    if (ASSISTANT_WORK.includes(capability) && context.assistantPaused) {
      return decision('deny', 'This assistant is paused.');
    }

    if (capability === 'send-to-ai-runtime' && context.localOnlyRequired && context.remoteInference) {
      return decision('deny', 'This workspace requires local-only processing, and the AI connection is remote.');
    }

    if (base.effect === 'require-approval') {
      // The employee acting in person is the approval; nobody else can supply it.
      return context.actor === 'employee'
        ? decision('allow', base.reason, ['Performed by the employee in person.'])
        : decision('require-approval', base.reason);
    }

    return decision('allow', base.reason);
  }

  /** Throws unless the action may proceed right now. */
  enforce(capability: Capability, context: PolicyContext): PolicyDecision {
    const decision = this.decide(capability, context);
    if (decision.effect !== 'allow') throw new PolicyDeniedError(decision);
    return decision;
  }

  /** The full table, for the read-only permissions screen. */
  describe(): { capability: Capability; effect: PolicyEffect; reason: string }[] {
    return CAPABILITIES.map((capability) => ({ capability, ...BASELINE[capability] }));
  }
}
