/**
 * Story 25.3 — run `fn` over `items` with at most `limit` in flight, keeping
 * result order. File I/O done one await at a time is slow under concurrent
 * request load (each await waits for its turn on the event loop); a bounded
 * pool keeps it fast without opening thousands of files at once.
 *
 * Failure semantics (25.3 review): after the first error no new item is
 * started, and the call only rejects once every item already in flight has
 * settled — so a caller that rolls back on error never races with writes
 * that are still running. It rejects with the first error.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  let firstError: unknown;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i] as T, i);
      } catch (err) {
        if (!failed) {
          failed = true;
          firstError = err;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()));
  if (failed) throw firstError;
  return results;
}
