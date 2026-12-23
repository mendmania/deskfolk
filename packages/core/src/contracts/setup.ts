import type { DocumentCategory } from './domain.ts';

/** What a person does once to make Deskfolk theirs, in the order that helps most. */
export const SETUP_STEPS = ['profile', 'ai', 'clients', 'data', 'gmail', 'chat', 'first-reply'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

export interface SetupStep {
  id: SetupStepId;
  /** "waiting" needs someone else first; "problem" worked before or was started, and needs a look. */
  state: 'done' | 'todo' | 'waiting' | 'problem';
  /** The employee said they do not need it. */
  skipped: boolean;
}

export interface SetupState {
  steps: SetupStep[];
  /** The first step the employee can do now. */
  next: SetupStepId | null;
  /** Steps neither done nor skipped. */
  left: number;
  hidden: boolean;
  clients: { total: number; withEmail: number };
  lists: {
    count: number;
    /** Lists this role usually needs that nothing can be looked up in yet. */
    missing: DocumentCategory[];
    /** Files whose columns the employee still has to explain. */
    unclear: number;
  };
  chosenChats: number;
  /** Google Chat works, but no chat is chosen yet. */
  chooseChats: boolean;
  /** The case with the made-up example, while there is one. */
  example: string | null;
}
