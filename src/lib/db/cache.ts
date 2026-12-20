// A thin read cache for the screens that load the same thing at once (the layout badges, the dashboard and the page
// each ask for the transactions, the roster, the bank rows). Two readers that overlap share one request, and a result
// is reused for a few seconds. Every write, a sign-in or sign-out and the context's reload clear it, so nothing read
// after a change of ours is stale; other people's changes show after the TTL, as they would on the next load anyway.
// A failed read is never kept. The keys carry the ids of the organization or year, so another one never shares a result.

const TTL_MS = 3000;

interface Entry {
  promise: Promise<unknown>;
  settledAt: number | null; // null while the request is still running
}

const entries = new Map<string, Entry>();

export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = entries.get(key);
  if (hit && (hit.settledAt == null || Date.now() - hit.settledAt < TTL_MS)) return hit.promise as Promise<T>;
  const entry: Entry = { promise: load(), settledAt: null };
  entries.set(key, entry);
  entry.promise.then(
    () => {
      entry.settledAt = Date.now();
    },
    () => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  );
  return entry.promise as Promise<T>;
}

/** Forget everything: after a write, on sign-in or sign-out, on reload, and between tests. */
export function clearDbCache(): void {
  entries.clear();
}
