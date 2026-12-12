import { useMemo, useSyncExternalStore } from "react";

export type G2OQueryResult<T> = { data: T | null; error: string | null; loading: boolean };

/**
 * Loads `key` while a component is subscribed. When `follow` returns true for
 * the latest data, it loads again right away, passing that data back so the
 * server can hold the request until something changes (long polling): no
 * client timers. A new key starts a new request; responses for an old key are
 * dropped.
 */
export function useG2OQuery<T>(
  key: string | null,
  load: (key: string, signal: AbortSignal, previous: T | null) => Promise<T>,
  follow?: (data: T) => boolean,
): G2OQueryResult<T> {
  // Pass module-level `load` and `follow` so the store is rebuilt only when `key` changes.
  const store = useMemo(() => {
    let snapshot: G2OQueryResult<T> = { data: null, error: null, loading: key !== null };
    let controller: AbortController | undefined;
    const listeners = new Set<() => void>();
    const publish = (next: G2OQueryResult<T>) => {
      snapshot = next;
      for (const listener of listeners) listener();
    };
    const run = async (signal: AbortSignal) => {
      if (key === null) return;
      let failures = 0;
      for (;;) {
        try {
          const data = await load(key, signal, snapshot.data);
          if (signal.aborted) return;
          failures = 0;
          publish({ data, error: null, loading: false });
          if (!follow?.(data)) return;
        } catch (failure) {
          if (signal.aborted) return;
          failures += 1;
          if (failures >= 3 || !snapshot.data || !follow?.(snapshot.data)) {
            publish({
              data: snapshot.data,
              loading: false,
              error: failure instanceof Error ? failure.message : String(failure),
            });
            return;
          }
        }
      }
    };
    return {
      snapshot: () => snapshot,
      subscribe(listener: () => void) {
        listeners.add(listener);
        if (listeners.size === 1) {
          controller = new AbortController();
          void run(controller.signal);
        }
        return () => {
          listeners.delete(listener);
          if (!listeners.size) controller?.abort();
        };
      },
    };
  }, [key, load, follow]);
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
}
