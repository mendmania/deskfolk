/** Names of the projections the core can announce as changed. */
export const TOPICS = [
  'workspace',
  'cases',
  'clients',
  'documents',
  'approvals',
  'reminders',
  'memory',
  'tasks',
  'runs',
  'automations',
  'activity',
  'inbox',
] as const;
export type Topic = (typeof TOPICS)[number];
