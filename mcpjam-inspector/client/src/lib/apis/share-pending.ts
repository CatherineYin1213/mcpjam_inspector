/**
 * Lets callers asking for the same thing at the same time share one request.
 * Only a pending request is shared: once it settles, the next call starts a
 * new one, so nothing here outlives the request as a cache.
 */
export function createPendingShare<T>() {
  const pending = new Map<string, Promise<T>>();
  return (key: string, start: () => Promise<T>): Promise<T> => {
    const current = pending.get(key);
    if (current) return current;
    const request = start().finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}
