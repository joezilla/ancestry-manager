import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { LiveUpdatesProvider } from './LiveUpdatesProvider';
import { collectInvalidations, invalidateForChange, mergeFilters } from './live-invalidation';
import { PERSON_QUERY_KEYS } from '../features/person/person-query-keys';
import type { ChangedEvent, StagedWriteEvent, StagedWritesStreamOptions } from '../api/sse';
import { useSession } from '../auth/session-store';

// Story 27.7: the stream starts once the mode is known (local here).
beforeEach(() => {
  useSession.setState({ mode: 'local' });
});

/**
 * Story 25.4 — coalescing live events in the web client: one invalidation per
 * filter per flush, a throttle with a quiet-period reset, one more refresh
 * for queries that were mid-fetch, no loss on unmount, and a measurement of
 * actual refetches for an open person page during a 200-event AI batch.
 */

const OPEN = 'P-01KS00000000000000000000AA';
const event = (i: number, personId = `P-01KS000000000000000000${String(i).padStart(4, '0')}`): ChangedEvent => ({
  type: 'changed',
  at: '2026-12-23T10:00:00.000Z',
  request_id: `01KS0000000000000000${String(i).padStart(6, '0')}`,
  operation: 'approve',
  actor: { kind: 'agent', label: 'claude-test' },
  entities: [{ type: 'person', id: personId, op: 'upsert' }],
  staged: [{ request_id: `01KT0000000000000000${String(i).padStart(6, '0')}`, status: 'approved', target_entity: personId, operation: 'create_note' }],
});

afterEach(() => {
  vi.useRealTimers();
});

describe('collectInvalidations / mergeFilters (Story 25.4)', () => {
  it('deduplicates: repeated events on one person add only their per-write keys', () => {
    const one = collectInvalidations([event(1, OPEN)]);
    const three = collectInvalidations([event(1, OPEN), event(2, OPEN), event(3, OPEN)]);
    // Each extra event on the same person adds exactly its staged-write key.
    expect(three.length).toBe(one.length + 2);
    expect(three.filter((f) => JSON.stringify(f.queryKey) === JSON.stringify(['person', OPEN]))).toHaveLength(1);
  });

  it('never merges filters that hold a function, and merges equivalent ones', () => {
    const p1 = () => true;
    const p2 = () => false;
    const merged = mergeFilters(
      [{ queryKey: ['x'], predicate: p1 }, { queryKey: ['x'], predicate: p2 }],
      [{ queryKey: ['categories'] }, { queryKey: ['categories'], exact: false }],
    );
    expect(merged.filter((f) => f.predicate)).toHaveLength(2);
    expect(merged.filter((f) => JSON.stringify(f.queryKey) === JSON.stringify(['categories']))).toHaveLength(1);
  });

  it('a malformed event is skipped; the rest of the batch still counts', () => {
    const broken = { ...event(9, OPEN), entities: undefined } as unknown as ChangedEvent;
    const filters = collectInvalidations([broken, event(1, OPEN)]);
    expect(filters.some((f) => JSON.stringify(f.queryKey) === JSON.stringify(['person', OPEN]))).toBe(true);
  });
});

function mount(qc: QueryClient, props: { coalesceMs?: number; maxFlushIntervalMs?: number } = {}) {
  let opts!: StagedWritesStreamOptions;
  const view = render(
    <QueryClientProvider client={qc}>
      <LiveUpdatesProvider connect={(o) => ((opts = o), { close: () => undefined })} {...props}>
        {null}
      </LiveUpdatesProvider>
    </QueryClientProvider>,
  );
  return { emit: (e: StagedWriteEvent) => opts.onEvent(e), view };
}

/** Times (ms since start) at which a flush invalidated the `['search']` prefix. */
function trackFlushes(qc: QueryClient, start: () => number): number[] {
  const flushes: number[] = [];
  vi.spyOn(qc, 'invalidateQueries').mockImplementation((f) => {
    if (JSON.stringify(f?.queryKey) === JSON.stringify(['search'])) flushes.push(performance.now() - start());
    return Promise.resolve();
  });
  return flushes;
}

describe('LiveUpdatesProvider coalescing (Story 25.4)', () => {
  it('invalidates each filter once per flush, reusing fetches in flight', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const { emit } = mount(qc);
    act(() => {
      for (let i = 0; i < 10; i++) emit(event(i, OPEN));
    });
    act(() => {
      vi.advanceTimersByTime(260);
    });
    const personCalls = spy.mock.calls.filter((c) => JSON.stringify(c[0]?.queryKey) === JSON.stringify(['person', OPEN]));
    expect(personCalls).toHaveLength(1);
    expect(personCalls[0]?.[1]).toEqual({ cancelRefetch: false });
  });

  it('flushes at 250 ms, then once per second during a burst, plus a final flush', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const t0 = performance.now();
    const flushes = trackFlushes(qc, () => t0);
    const { emit } = mount(qc);
    for (let i = 0; i < 200; i++) {
      act(() => {
        emit(event(i));
        vi.advanceTimersByTime(15);
      });
    }
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // Events every 15 ms from 0 to 2985 ms.
    expect(flushes.map((t) => Math.round(t))).toEqual([250, 1250, 2250, 3250]);
  });

  it('after a quiet period (≥ 1 s without events) the first flush comes 250 ms after the event', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const t0 = performance.now();
    const flushes = trackFlushes(qc, () => t0);
    const { emit } = mount(qc);
    act(() => emit(event(1))); // t=0, quiet → 250
    act(() => vi.advanceTimersByTime(550));
    act(() => emit(event(2))); // t=550, 550 ms gap: not quiet → throttled to 1250
    act(() => vi.advanceTimersByTime(1950));
    act(() => emit(event(3))); // t=2500, 1950 ms gap: quiet → 2750
    act(() => vi.advanceTimersByTime(1000));
    expect(flushes.map((t) => Math.round(t))).toEqual([250, 1250, 2750]);
  });

  it('a query that was mid-fetch at the last flush is refreshed once more after that fetch', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const t0 = performance.now();
    const fetchStarts: number[] = [];
    const unsub = new QueryObserver(qc, {
      queryKey: PERSON_QUERY_KEYS.detail(OPEN),
      queryFn: () => {
        fetchStarts.push(performance.now() - t0);
        return new Promise((resolve) => setTimeout(() => resolve(fetchStarts.length), 1500)); // slow request
      },
    }).subscribe(() => undefined);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600); // initial load done
    });
    const { emit } = mount(qc);
    await act(async () => {
      emit(event(1, OPEN)); // flush at +250: refetch starts (ends +1500)
      await vi.advanceTimersByTimeAsync(300);
    });
    const lastEventAt = performance.now() - t0;
    await act(async () => {
      emit(event(2, OPEN)); // arrives while that fetch is in flight
      await vi.advanceTimersByTimeAsync(5000);
    });
    unsub();
    // Some fetch must have STARTED after the last event (a fetch started
    // earlier may have read pre-change data).
    expect(fetchStarts.some((t) => t >= lastEventAt)).toBe(true);
  });

  it('pending events are applied when the provider unmounts', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const { emit, view } = mount(qc);
    act(() => emit(event(1, OPEN)));
    expect(spy).not.toHaveBeenCalled();
    view.unmount();
    expect(spy.mock.calls.some((c) => JSON.stringify(c[0]?.queryKey) === JSON.stringify(['person', OPEN]))).toBe(true);
  });
});

describe('refetches for an open person page during a 200-event AI batch (Story 25.4 measurement)', () => {
  const PAGE_KEYS = [
    PERSON_QUERY_KEYS.detail(OPEN),
    PERSON_QUERY_KEYS.backlinks(OPEN),
    PERSON_QUERY_KEYS.gallery(OPEN),
    ['quality', 'person', OPEN],
    ['search', 'Testperson'],
  ];

  async function measure(policy: 'old' | 'new'): Promise<{ fetches: Map<string, number>; lastStart: Map<string, number>; lastEventAt: number }> {
    vi.useFakeTimers();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
    const t0 = performance.now();
    const fetches = new Map<string, number>();
    const lastStart = new Map<string, number>();
    const unsubs = PAGE_KEYS.map((key) =>
      new QueryObserver(qc, {
        queryKey: key,
        queryFn: () => {
          const k = JSON.stringify(key);
          fetches.set(k, (fetches.get(k) ?? 0) + 1);
          lastStart.set(k, performance.now() - t0);
          return new Promise((resolve) => setTimeout(() => resolve(1), 40)); // a 40 ms request
        },
      }).subscribe(() => undefined),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100); // initial load
    });
    fetches.clear();

    let emit: (e: StagedWriteEvent) => void;
    if (policy === 'new') {
      emit = mount(qc).emit;
    } else {
      // The pre-25.4 provider: every event of a 250 ms window invalidated
      // separately (default cancelRefetch: restarts fetches in flight).
      let pending: ChangedEvent[] = [];
      let timer: ReturnType<typeof setTimeout> | null = null;
      emit = (e) => {
        if (e.type !== 'changed') return;
        pending.push(e);
        timer ??= setTimeout(() => {
          timer = null;
          const batch = pending;
          pending = [];
          for (const ev of batch) invalidateForChange(qc, ev);
        }, 250);
      };
    }
    let lastEventAt = 0;
    for (let i = 0; i < 200; i++) {
      await act(async () => {
        emit(event(i, i % 25 === 0 ? OPEN : undefined));
        lastEventAt = performance.now() - t0;
        await vi.advanceTimersByTimeAsync(15);
      });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    for (const u of unsubs) u();
    qc.clear();
    return { fetches, lastStart, lastEventAt };
  }

  it('the new policy needs at most 5 fetches per page query and still refreshes after the last event', async () => {
    const before = await measure('old');
    const after = await measure('new');
    for (const key of PAGE_KEYS) {
      const k = JSON.stringify(key);
      expect(after.fetches.get(k) ?? 0, k).toBeLessThanOrEqual(5);
      expect(before.fetches.get(k) ?? 0, k).toBeGreaterThan(after.fetches.get(k) ?? 0);
    }
    // The page's keys invalidated by every event got a fetch that started
    // after the last event (the final state is on screen).
    for (const key of [PERSON_QUERY_KEYS.backlinks(OPEN), ['quality', 'person', OPEN], ['search', 'Testperson']]) {
      expect(after.lastStart.get(JSON.stringify(key)) ?? 0).toBeGreaterThanOrEqual(after.lastEventAt);
    }
  });
});
