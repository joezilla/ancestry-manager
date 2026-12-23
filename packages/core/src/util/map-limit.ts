/**
 * Story 25.3 — run `fn` over `items` with at most `limit` in flight, keeping
 * result order. File I/O done one await at a time is slow under concurrent
 * request load (each await waits for its turn on the event loop); a bounded
 * pool keeps it fast without opening thousands of files at once.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()));
  return results;
}
