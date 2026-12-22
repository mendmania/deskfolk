import type { AnyCommand, CommandInput, CommandOutput } from '@deskfolk/core/contracts';
import type { DeskfolkBridge } from '../../shared/bridge';

declare global {
  interface Window {
    deskfolk: DeskfolkBridge;
  }
}

export class ApiError extends Error {
  constructor(
    readonly kind: 'validation' | 'rule' | 'policy' | 'not-found' | 'internal',
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Calls one command in the trusted process and unwraps its result. */
export async function call<K extends AnyCommand>(name: K, ...args: Record<string, never> extends CommandInput<K> ? [input?: CommandInput<K>] : [input: CommandInput<K>]): Promise<CommandOutput<K>> {
  const result = await window.deskfolk.invoke(name, (args[0] ?? {}) as CommandInput<K>);
  if (!result.ok) throw new ApiError(result.error.kind, result.error.message);
  return result.value;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
