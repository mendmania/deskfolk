import type { AssistantId, DocumentCategory, RoomId, WorkflowKind } from './domain.ts';
import type { RoleId, Tone } from './profile.ts';

/**
 * Declarative role templates. Data only — a template can suggest workflows
 * and defaults but cannot grant a capability; that stays in the policy engine.
 */
export interface QuickAction {
  id: string;
  workflow: WorkflowKind;
  /** i18n key suffix under `quick.` */
  labelKey: string;
  placeholderKey: string;
}

export interface RoleTemplate {
  id: RoleId;
  nameKey: string;
  descriptionKey: string;
  assistants: AssistantId[];
  workflows: WorkflowKind[];
  quickActions: QuickAction[];
  followUpBusinessDays: number;
  knowledgeCategories: DocumentCategory[];
  defaultTone: Tone;
  /** Order of sections on the Today screen. */
  todayLayout: ('review' | 'high' | 'followups' | 'tasks' | 'waiting')[];
  /** Names of deterministic validation rule sets applied to drafts for this role. */
  validation: ('pricing' | 'stock' | 'delivery' | 'order-status' | 'recipient')[];
}

const ALL_ASSISTANTS: AssistantId[] = ['chief-of-staff', 'research', 'communication', 'operations', 'quality', 'scheduling'];

export const ROLE_TEMPLATES: Record<RoleId, RoleTemplate> = {
  'b2b-sales': {
    id: 'b2b-sales',
    nameKey: 'role.b2b-sales',
    descriptionKey: 'role.b2b-sales.description',
    assistants: ALL_ASSISTANTS,
    workflows: ['quote-reply', 'general-reply', 'client-briefing', 'meeting-notes', 'document-summary', 'personal-task'],
    quickActions: [
      { id: 'quote', workflow: 'quote-reply', labelKey: 'quote', placeholderKey: 'quote.placeholder' },
      { id: 'reply', workflow: 'general-reply', labelKey: 'reply', placeholderKey: 'reply.placeholder' },
      { id: 'briefing', workflow: 'client-briefing', labelKey: 'briefing', placeholderKey: 'briefing.placeholder' },
      { id: 'notes', workflow: 'meeting-notes', labelKey: 'notes', placeholderKey: 'notes.placeholder' },
    ],
    followUpBusinessDays: 2,
    knowledgeCategories: ['price-list', 'stock-list', 'shipping-rates', 'template'],
    defaultTone: 'concise',
    todayLayout: ['high', 'review', 'followups', 'waiting', 'tasks'],
    validation: ['pricing', 'stock', 'delivery', 'recipient'],
  },
  operations: {
    id: 'operations',
    nameKey: 'role.operations',
    descriptionKey: 'role.operations.description',
    assistants: ALL_ASSISTANTS,
    workflows: ['order-status-reply', 'general-reply', 'meeting-notes', 'document-summary', 'personal-task'],
    quickActions: [
      { id: 'order', workflow: 'order-status-reply', labelKey: 'order', placeholderKey: 'order.placeholder' },
      { id: 'reply', workflow: 'general-reply', labelKey: 'reply', placeholderKey: 'reply.placeholder' },
      { id: 'summary', workflow: 'document-summary', labelKey: 'summary', placeholderKey: 'summary.placeholder' },
      { id: 'notes', workflow: 'meeting-notes', labelKey: 'notes', placeholderKey: 'notes.placeholder' },
    ],
    followUpBusinessDays: 1,
    knowledgeCategories: ['order-list', 'stock-list', 'policy', 'template'],
    defaultTone: 'concise',
    todayLayout: ['high', 'tasks', 'review', 'followups', 'waiting'],
    validation: ['order-status', 'delivery', 'recipient'],
  },
  'account-management': {
    id: 'account-management',
    nameKey: 'role.account-management',
    descriptionKey: 'role.account-management.description',
    assistants: ALL_ASSISTANTS,
    workflows: ['client-briefing', 'general-reply', 'meeting-notes', 'quote-reply', 'personal-task'],
    quickActions: [
      { id: 'briefing', workflow: 'client-briefing', labelKey: 'briefing', placeholderKey: 'briefing.placeholder' },
      { id: 'notes', workflow: 'meeting-notes', labelKey: 'notes', placeholderKey: 'notes.placeholder' },
      { id: 'reply', workflow: 'general-reply', labelKey: 'reply', placeholderKey: 'reply.placeholder' },
    ],
    followUpBusinessDays: 3,
    knowledgeCategories: ['price-list', 'policy', 'correspondence', 'template'],
    defaultTone: 'warm',
    todayLayout: ['followups', 'high', 'review', 'waiting', 'tasks'],
    validation: ['pricing', 'recipient'],
  },
  general: {
    id: 'general',
    nameKey: 'role.general',
    descriptionKey: 'role.general.description',
    assistants: ['chief-of-staff', 'research', 'communication', 'quality', 'scheduling'],
    workflows: ['general-reply', 'meeting-notes', 'document-summary', 'personal-task'],
    quickActions: [
      { id: 'notes', workflow: 'meeting-notes', labelKey: 'notes', placeholderKey: 'notes.placeholder' },
      { id: 'summary', workflow: 'document-summary', labelKey: 'summary', placeholderKey: 'summary.placeholder' },
      { id: 'reply', workflow: 'general-reply', labelKey: 'reply', placeholderKey: 'reply.placeholder' },
    ],
    followUpBusinessDays: 2,
    knowledgeCategories: ['policy', 'template', 'other'],
    defaultTone: 'concise',
    todayLayout: ['high', 'tasks', 'review', 'followups', 'waiting'],
    validation: ['recipient'],
  },
};

export interface AssistantDefinition {
  id: AssistantId;
  /** Friendly character name shown beside the role. */
  name: string;
  room: RoomId;
  /** Whether this responsibility ever calls a language model. */
  usesModel: boolean;
  sources: ('case-documents' | 'organization-knowledge' | 'client-record' | 'memory' | 'reminders' | 'tasks')[];
  actions: string[];
}

export const ASSISTANTS: Record<AssistantId, AssistantDefinition> = {
  'chief-of-staff': {
    id: 'chief-of-staff',
    name: 'Vera',
    room: 'intake',
    usesModel: true,
    sources: ['client-record', 'tasks', 'reminders', 'memory'],
    actions: ['understand-request', 'plan-work', 'prepare-briefing'],
  },
  research: {
    id: 'research',
    name: 'Bram',
    room: 'research',
    usesModel: false,
    sources: ['case-documents', 'organization-knowledge', 'client-record'],
    actions: ['find-evidence', 'calculate', 'detect-conflicts'],
  },
  communication: {
    id: 'communication',
    name: 'Lule',
    room: 'writing',
    usesModel: true,
    sources: ['case-documents', 'memory'],
    actions: ['draft-reply', 'revise-draft', 'translate'],
  },
  operations: {
    id: 'operations',
    name: 'Tomor',
    room: 'operations',
    usesModel: false,
    sources: ['case-documents', 'organization-knowledge', 'tasks'],
    actions: ['track-process', 'check-requirements', 'suggest-tasks'],
  },
  quality: {
    id: 'quality',
    name: 'Ilir',
    room: 'review',
    usesModel: false,
    sources: ['case-documents', 'client-record'],
    actions: ['check-claims', 'check-recipient', 'flag-sensitive'],
  },
  scheduling: {
    id: 'scheduling',
    name: 'Dita',
    room: 'followup',
    usesModel: false,
    sources: ['reminders', 'tasks'],
    actions: ['schedule-follow-up', 'recover-reminders', 'track-commitments'],
  },
};
