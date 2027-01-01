import { MAIN_BRANCH, viewedBranch } from '../../branch/branch-store';
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  connectStagedWritesStream,
  type StagedWriteEvent,
  type StagedWritesStreamOptions,
} from '../../api/sse';
import { useLiveUpdates } from '../../live/LiveUpdatesProvider';

/**
 * Story 7.6 — Hook that subscribes to `/api/staged-writes/stream` for the
 * lifetime of the calling component and invalidates the relevant TanStack
 * Query caches on each delivered event.
 *
 * Returns `void` — the hook has no caller-visible state. Connection lifetime
 * is bound to the consumer component's mount; navigating away closes the
 * stream. Multiple browser tabs each open their own stream (acceptable for
 * v0.5 single-user MVP).
 *
 * Cache invalidation policy (AC11):
 *   - `staged`           → invalidate `['review-queue']` (table) + the
 *                          batch-header keys + `['review-queue-spotcheck']`
 *   - `batch_started`    → invalidate the batch-header keys + review-queue
 *   - `batch_finished`   → invalidate the batch-header keys + review-queue
 *                          (final `total_writes` lands here)
 *
 * Both batch lifecycle events also invalidate the review queue because
 * `batch_finished` may bump the final `total_writes` rendered by
 * `BatchHeader` and the user may be filtering on that exact batch_id.
 */

/**
 * Test-only options. Production callers always use the no-arg form.
 *
 * IMPORTANT: these knobs are captured by ref ONCE on mount; subsequent
 * renders with different function identities are intentionally ignored so
 * a caller mistakenly passing inline `backoffMs={(a) => ...}` cannot churn
 * the SSE connection on every render.
 */
export interface UseStagedWritesStreamTestOptions {
  EventSourceCtor?: StagedWritesStreamOptions['EventSourceCtor'];
  backoffMs?: StagedWritesStreamOptions['backoffMs'];
}

export function useStagedWritesStream(opts: UseStagedWritesStreamTestOptions = {}): void {
  const queryClient = useQueryClient();
  // F3 fix: snapshot the test knobs on first render. The effect intentionally
  // does NOT depend on these — re-rendering with new function references
  // does not tear down and re-open the SSE stream.
  const optsRef = useRef(opts);

  // Story 21.3: share the app-wide live connection when the provider is
  // mounted; open a private stream otherwise (tests, isolated renders).
  const live = useLiveUpdates();

  useEffect(() => {
    const onEvent = (event: StagedWriteEvent) => {
        // Story 29.4 — only the viewed branch's events (the shared stream filters already).
        if ((event.branch ?? MAIN_BRANCH) !== viewedBranch()) return;
        switch (event.type) {
          case 'staged':
            void queryClient.invalidateQueries({ queryKey: ['review-queue'] });
            // F15 fix: the spot-check modal uses its own ['review-queue-spotcheck',
            // filterArgs] query key — TanStack prefix matching does not reach it
            // from ['review-queue']. Invalidate so an open modal doesn't show a
            // stale sample when new writes arrive.
            void queryClient.invalidateQueries({ queryKey: ['review-queue-spotcheck'] });
            // BatchHeader uses its own ['batch-header-list', batchId, ...]
            // query keys (Story 7.5 P-WEB-15). Invalidate the prefix so a
            // newly-opened batch surfaces on the header chip.
            void queryClient.invalidateQueries({ queryKey: ['batch-header-list'] });
            void queryClient.invalidateQueries({ queryKey: ['batch-header-counts'] });
            break;
          case 'batch_started':
          case 'batch_finished':
            void queryClient.invalidateQueries({ queryKey: ['batch-header-list'] });
            void queryClient.invalidateQueries({ queryKey: ['batch-header-counts'] });
            // batch_finished may bump total_writes; invalidate review-queue
            // too in case the user is filtering on this batch_id.
            void queryClient.invalidateQueries({ queryKey: ['review-queue'] });
            void queryClient.invalidateQueries({ queryKey: ['review-queue-spotcheck'] });
            break;
        }
    };
    if (live) return live.subscribe(onEvent);
    const handle = connectStagedWritesStream({
      ...(optsRef.current.EventSourceCtor !== undefined
        ? { EventSourceCtor: optsRef.current.EventSourceCtor }
        : {}),
      ...(optsRef.current.backoffMs !== undefined
        ? { backoffMs: optsRef.current.backoffMs }
        : {}),
      onEvent,
    });
    return () => {
      handle.close();
    };
  }, [queryClient, live]);
}
