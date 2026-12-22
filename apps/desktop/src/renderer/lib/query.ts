import type { AnyCommand, CommandInput, CommandOutput, Topic } from '@deskfolk/core/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, messageOf } from './api';
import { useUi } from './store';

export interface QueryState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  refetch: () => void;
}

/**
 * Reads one projection from the core and keeps it fresh: it refetches when
 * any of the watched topics is announced as changed. No polling.
 * Previous data stays on screen while a refetch is in flight.
 */
export function useQuery<K extends AnyCommand>(
  name: K,
  input: CommandInput<K>,
  topics: Topic[],
  options: { enabled?: boolean } = {},
): QueryState<CommandOutput<K>> {
  const enabled = options.enabled ?? true;
  const key = `${name}:${JSON.stringify(input)}`;
  const stamp = useUi((state) => topics.map((t) => state.versions[t]).join('.'));
  const [state, setState] = useState<{ key: string; data: CommandOutput<K> | undefined; error: string | null; loading: boolean }>({
    key,
    data: undefined,
    error: null,
    loading: enabled,
  });
  const [manual, setManual] = useState(0);
  const inputRef = useRef(input);
  inputRef.current = input;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState((prev) => (prev.key === key ? { ...prev, loading: true } : { key, data: undefined, error: null, loading: true }));
    (call as (n: K, i: CommandInput<K>) => Promise<CommandOutput<K>>)(name, inputRef.current)
      .then((data) => {
        if (!cancelled) setState({ key, data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState((prev) => ({ key, data: prev.key === key ? prev.data : undefined, error: messageOf(error), loading: false }));
      });
    return () => {
      cancelled = true;
    };
  }, [name, key, stamp, manual, enabled]);

  const refetch = useCallback(() => setManual((n) => n + 1), []);
  return { data: state.key === key ? state.data : undefined, error: state.error, loading: state.loading, refetch };
}

/** Runs a command from an event handler, reporting failures as a toast. Returns undefined on failure. */
export function useAction() {
  const toast = useUi((state) => state.toast);
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(
    async <K extends AnyCommand>(name: K, input: CommandInput<K>, done?: string): Promise<CommandOutput<K> | undefined> => {
      setBusy(name);
      try {
        const result = await (call as (n: K, i: CommandInput<K>) => Promise<CommandOutput<K>>)(name, input);
        if (done) toast('ok', done);
        return result;
      } catch (error) {
        toast('error', messageOf(error));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { run, busy };
}
