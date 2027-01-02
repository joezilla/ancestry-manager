/**
 * Story 35.15 — a positive signal for "nothing happened" checks: wait until
 * every query the screen started has answered (or failed) and the screen has
 * rendered the answer, then assert what is absent. A fixed sleep instead
 * passes without proving anything when the machine is slow.
 *
 * Review: a dependent query (enabled once its parent answered) only exists
 * after the screen re-rendered with the parent's data, so one quiet moment is
 * not enough. The helper yields and checks again until a round adds no query
 * and starts no fetch.
 */
import { act, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';

const MAX_ROUNDS = 20;

export async function whenQueriesSettle(client: QueryClient, opts: { timeout?: number } = {}): Promise<void> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    await waitFor(
      () => {
        const queries = client.getQueryCache().findAll();
        // At least one query answered, and none is fetching (a disabled query stays pending and idle: fine).
        expect(queries.some((q) => q.state.dataUpdatedAt > 0 || q.state.errorUpdatedAt > 0)).toBe(true);
        expect(client.isFetching()).toBe(0);
      },
      { timeout: opts.timeout ?? 5_000 },
    );
    const before = client.getQueryCache().findAll().length;
    // React Query hands results to subscribed components on its next tick
    // (notifyManager schedules with setTimeout 0): a zero-delay yield lets that render,
    // and lets a query that render enabled start.
    await act(() => new Promise<void>((r) => setTimeout(r, 0)));
    if (client.isFetching() === 0 && client.getQueryCache().findAll().length === before) return;
  }
  throw new Error(`whenQueriesSettle: queries kept starting for ${MAX_ROUNDS} rounds`);
}
