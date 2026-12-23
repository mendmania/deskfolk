import type { AnyCommand, CommandInput, CommandOutput, CommandResult, Topic } from '@deskfolk/core/contracts';

/** IPC channel names. One request channel, one event channel: nothing else crosses the boundary. */
export const CHANNEL_INVOKE = 'deskfolk:invoke';
export const CHANNEL_CHANGED = 'deskfolk:changed';
export const CHANNEL_NAVIGATE = 'deskfolk:navigate';

/** "new-work": a message the employee copied elsewhere waits to be taken. */
export const NAVIGATION_SCREENS = ['inbox', 'new-work'] as const;
export interface NavigationTarget {
  caseId: string | null;
  screen?: (typeof NAVIGATION_SCREENS)[number];
}

/** The only object the renderer receives from the trusted side. */
export interface DeskfolkBridge {
  invoke<K extends AnyCommand>(name: K, input: CommandInput<K>): Promise<CommandResult<CommandOutput<K>>>;
  /** Subscribes to "these projections changed" notices. Returns an unsubscribe function. */
  onChanged(listener: (topics: Topic[]) => void): () => void;
  /** The trusted side asks the interface to open something (e.g. from a notification click). */
  onNavigate(listener: (target: NavigationTarget) => void): () => void;
  readonly platform: 'darwin' | 'win32' | 'linux';
}
