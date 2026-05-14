/**
 * Story 7.6 — `useStagedWritesStream` hook tests.
 *
 * Uses a FakeEventSource constructor injected via the hook's
 * `EventSourceCtor` option. Verifies:
 *
 *   - Connection opens on mount
 *   - staged events invalidate ['review-queue'] + ['batches']
 *   - batch_started / batch_finished events invalidate both
 *   - User selection state is preserved across an auto-refresh (AC13)
 *   - Unmount closes the connection
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useStagedWritesStream } from './use-staged-writes-stream';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';

interface FakeES {
  url: string;
  readyState: 0 | 1 | 2;
  closed: boolean;
  onerror: (() => void) | null;
  listeners: Map<string, Array<(e: MessageEvent) => void>>;
  dispatch: (type: string, data: unknown) => void;
}

function makeFakeEventSourceCtor(): { Ctor: typeof EventSource; instances: FakeES[] } {
  const instances: FakeES[] = [];

  class FakeEventSource {
    static CONNECTING = 0 as const;
    static OPEN = 1 as const;
    static CLOSED = 2 as const;
    readonly CONNECTING = 0 as const;
    readonly OPEN = 1 as const;
    readonly CLOSED = 2 as const;
    url: string;
    readyState: 0 | 1 | 2 = 1;
    closed = false;
    onerror: (() => void) | null = null;
    listeners = new Map<string, Array<(e: MessageEvent) => void>>();

    constructor(url: string) {
      this.url = url;
      instances.push(this as unknown as FakeES);
    }

    addEventListener(type: string, listener: (e: MessageEvent) => void): void {
      const arr = this.listeners.get(type) ?? [];
      arr.push(listener);
      this.listeners.set(type, arr);
    }

    close(): void {
      this.closed = true;
      this.readyState = 2;
    }

    dispatch(type: string, data: unknown): void {
      const arr = this.listeners.get(type) ?? [];
      const ev = { data: JSON.stringify(data) } as MessageEvent;
      for (const listener of arr) listener(ev);
    }
  }

  return { Ctor: FakeEventSource as unknown as typeof EventSource, instances };
}

function wrapper(queryClient: QueryClient): (props: { children: ReactNode }) => JSX.Element {
  return ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('Story 7.6 — useStagedWritesStream', () => {
  let queryClient: QueryClient;
  let invalidateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    // Selection store is module-singleton; reset to avoid cross-test leakage.
    useReviewQueueSelectionStore.getState().clear();
  });

  afterEach(() => {
    queryClient.clear();
    useReviewQueueSelectionStore.getState().clear();
  });

  it('AC11 — opens a stream on mount', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    expect(instances).toHaveLength(1);
    expect(instances[0]!.url).toBe('/api/staged-writes/stream');
    unmount();
  });

  it('AC11 — staged event invalidates [review-queue] + batch-header keys + spotcheck', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      instances[0]!.dispatch('staged', {
        type: 'staged',
        request_id: '01HX9999999999999999999991',
        target_entity: 'S-01HX9999999999999999999992',
        operation: 'create_source',
        batch_id: '01HX9999999999999999999993',
        proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
        proposed_at: '2026-05-14T13:00:00.000Z',
      });
    });
    const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]);
    expect(keys).toContain('review-queue');
    expect(keys).toContain('review-queue-spotcheck');
    expect(keys).toContain('batch-header-list');
    expect(keys).toContain('batch-header-counts');
    // F4: ['batches'] key has no observer in the codebase and is NOT invalidated.
    expect(keys).not.toContain('batches');
    unmount();
  });

  it('AC11 — batch_finished event invalidates batch-header keys + review-queue', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      instances[0]!.dispatch('batch_finished', {
        type: 'batch_finished',
        batch_id: '01HX9999999999999999999993',
        finished_at: '2026-05-14T13:00:01.000Z',
        total_writes: 42,
      });
    });
    const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]);
    expect(keys).toContain('batch-header-list');
    expect(keys).toContain('batch-header-counts');
    expect(keys).toContain('review-queue');
    expect(keys).not.toContain('batches');
    unmount();
  });

  it('AC11 — batch_started event invalidates batch-header keys + review-queue', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      instances[0]!.dispatch('batch_started', {
        type: 'batch_started',
        batch_id: '01HX9999999999999999999993',
        started_at: '2026-05-14T13:00:00.000Z',
        started_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
        description: 'big run',
      });
    });
    const keys = invalidateSpy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]);
    expect(keys).toContain('batch-header-list');
    expect(keys).toContain('batch-header-counts');
    expect(keys).toContain('review-queue');
    expect(keys).not.toContain('batches');
    unmount();
  });

  it('AC13 — selection store is preserved across a staged-event-driven refetch', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    // Pre-seed selection.
    useReviewQueueSelectionStore.getState().setMany(['01HX9999999999999999999990'], true);
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(1);

    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      instances[0]!.dispatch('staged', {
        type: 'staged',
        request_id: '01HX9999999999999999999991',
        target_entity: 'S-01HX9999999999999999999992',
        operation: 'create_source',
        batch_id: '01HX9999999999999999999993',
        proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
        proposed_at: '2026-05-14T13:00:00.000Z',
      });
    });
    // Hook does NOT touch the selection store.
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(1);
    expect(
      useReviewQueueSelectionStore.getState().selectedIds.has('01HX9999999999999999999990'),
    ).toBe(true);
    unmount();
  });

  it('AC11 — unmount closes the EventSource', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    expect(instances[0]!.closed).toBe(false);
    unmount();
    expect(instances[0]!.closed).toBe(true);
  });

  it('AC18 — a staged event refetches a query that is still within its staleTime', async () => {
    // F9 fix: AC18 demands proof that `invalidateQueries` bypasses staleTime.
    // Configure a query at 30 s staleTime, fetch once, dispatch a `staged`
    // event well within the freshness window, and assert a second fetch.
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const fetcher = vi.fn(() => Promise.resolve({ rows: [] }));
    queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } });

    // Prime the cache via a fetchQuery on the same key the hook invalidates.
    await queryClient.fetchQuery({ queryKey: ['review-queue'], queryFn: fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const { unmount } = renderHook(() => useStagedWritesStream({ EventSourceCtor: Ctor }), {
      wrapper: wrapper(queryClient),
    });
    act(() => {
      instances[0]!.dispatch('staged', {
        type: 'staged',
        request_id: '01HX9999999999999999999991',
        target_entity: 'S-01HX9999999999999999999992',
        operation: 'create_source',
        batch_id: '01HX9999999999999999999993',
        proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
        proposed_at: '2026-05-14T13:00:00.000Z',
      });
    });
    // invalidateQueries marks the cached query stale, but since no observer
    // is mounted in this test, no auto-refetch occurs. Manually re-issue
    // a fetchQuery to assert the query left the fresh state (re-runs the
    // queryFn instead of returning the cached value).
    await queryClient.fetchQuery({ queryKey: ['review-queue'], queryFn: fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('F3 — re-rendering with a new inline option function does NOT re-open the stream', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { rerender, unmount } = renderHook(
      ({ knob }: { knob: number }) =>
        // The closure captures a different `knob` each render, producing a
        // fresh function reference. The hook must ignore it.
        useStagedWritesStream({
          EventSourceCtor: Ctor,
          backoffMs: (a) => 100 * (a + 1) + knob,
        }),
      { wrapper: wrapper(queryClient), initialProps: { knob: 0 } },
    );
    expect(instances).toHaveLength(1);
    rerender({ knob: 1 });
    rerender({ knob: 2 });
    rerender({ knob: 3 });
    expect(instances).toHaveLength(1); // no churn
    unmount();
  });
});
