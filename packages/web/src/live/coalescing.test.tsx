import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { LiveUpdatesProvider } from './LiveUpdatesProvider';
import { collectInvalidations, invalidateForChange } from './live-invalidation';
import { PERSON_QUERY_KEYS } from '../features/person/person-query-keys';
import type { ChangedEvent, StagedWriteEvent, StagedWritesStreamOptions } from '../api/sse';

/**
 * Story 25.4 — coalescing live events: one invalidation per key per flush,
 * at most one flush per second during a burst, and a measurement of actual
 * refetches for a person page during a 200-event AI batch (old vs new).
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

describe('collectInvalidations (Story 25.4)', () => {
  it('deduplicates the filters of many events', () => {
    const one = collectInvalidations([event(1, OPEN)]);
    const many = collectInvalidations([event(1, OPEN), event(2, OPEN), event(3, OPEN)]);
    // Same person three times: only the per-write staged keys differ.
    const keys = many.map((f) => JSON.stringify(f));
    expect(new Set(keys).size).toBe(keys.length);
    expect(many.filter((f) => JSON.stringify(f.queryKey) === JSON.stringify(['person', OPEN]))).toHaveLength(1);
    expect(many.length).toBeLessThan(one.length * 3);
  });
});

function mount(qc: QueryClient, props: { coalesceMs?: number; maxFlushIntervalMs?: number } = {}) {
  let opts!: StagedWritesStreamOptions;
  render(
    <QueryClientProvider client={qc}>
      <LiveUpdatesProvider connect={(o) => ((opts = o), { close: () => undefined })} {...props}>
        {null}
      </LiveUpdatesProvider>
    </QueryClientProvider>,
  );
  return (e: StagedWriteEvent) => opts.onEvent(e);
}

describe('LiveUpdatesProvider coalescing (Story 25.4)', () => {
  it('invalidates each key once per flush, without restarting fetches in flight', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const emit = mount(qc);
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

  it('flushes at most once per second during a burst, and once more after the last event', () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const flushes: number[] = [];
    vi.spyOn(qc, 'invalidateQueries').mockImplementation((f) => {
      if (JSON.stringify(f?.queryKey) === JSON.stringify(['search'])) flushes.push(Date.now());
      return Promise.resolve();
    });
    const emit = mount(qc);
    const start = Date.now();
    for (let i = 0; i < 200; i++) {
      act(() => {
        emit(event(i));
        vi.advanceTimersByTime(15);
      });
    }
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // 3 s burst: first flush at 250 ms, then ≥ 1 s apart, plus the trailing one.
    expect(flushes.length).toBeGreaterThanOrEqual(3);
    expect(flushes.length).toBeLessThanOrEqual(5);
    expect(flushes[0]! - start).toBeGreaterThanOrEqual(250);
    for (let i = 1; i < flushes.length; i++) expect(flushes[i]! - flushes[i - 1]!).toBeGreaterThanOrEqual(1000);
    expect(flushes[flushes.length - 1]!).toBeGreaterThanOrEqual(start + 200 * 15);
  });
});

describe('refetches for an open person page during a 200-event AI batch (Story 25.4 measurement)', () => {
  const PAGE_KEYS = [
    PERSON_QUERY_KEYS.detail(OPEN),
    PERSON_QUERY_KEYS.backlinks(OPEN),
    PERSON_QUERY_KEYS.gallery(OPEN),
    ['quality', 'person', OPEN],
    ['search', 'Reppot'],
  ];

  async function measure(policy: 'old' | 'new'): Promise<Map<string, number>> {
    vi.useFakeTimers();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
    const fetches = new Map<string, number>();
    const unsubs = PAGE_KEYS.map((key) =>
      new QueryObserver(qc, {
        queryKey: key,
        queryFn: () => {
          fetches.set(JSON.stringify(key), (fetches.get(JSON.stringify(key)) ?? 0) + 1);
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
      emit = mount(qc);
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
    for (let i = 0; i < 200; i++) {
      await act(async () => {
        emit(event(i, i % 25 === 0 ? OPEN : undefined));
        await vi.advanceTimersByTimeAsync(15);
      });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    for (const u of unsubs) u();
    return fetches;
  }

  it('the new policy needs at most 5 fetches per page query (vs one per event before)', async () => {
    const before = await measure('old');
    const after = await measure('new');
    const fmt = (m: Map<string, number>) => [...m.entries()].map(([k, v]) => `${k}=${v}`).join(', ');
    // Reported for the story record.
    process.stdout.write(`[25.4 measurement] old: ${fmt(before)}\n[25.4 measurement] new: ${fmt(after)}\n`);
    for (const key of PAGE_KEYS) {
      const k = JSON.stringify(key);
      expect(after.get(k) ?? 0, k).toBeLessThanOrEqual(5);
      expect(after.get(k) ?? 0, k).toBeGreaterThanOrEqual(1); // the final state is refreshed
      expect(before.get(k) ?? 0, k).toBeGreaterThan(after.get(k) ?? 0);
    }
  });
});
