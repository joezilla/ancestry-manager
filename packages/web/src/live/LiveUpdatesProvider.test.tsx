import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { LiveUpdatesProvider, useLiveUpdates } from './LiveUpdatesProvider';
import type { StagedWriteEvent, StagedWritesStreamOptions } from '../api/sse';
import { useSession } from '../auth/session-store';

// Story 27.7: the stream starts once the mode is known (local here).
beforeEach(() => {
  useSession.setState({ mode: 'local' });
});

const changed = (id: string): StagedWriteEvent => ({
  type: 'changed',
  at: '2026-12-20T10:00:00.000Z',
  request_id: `01KS00000000000000000000${id}`,
  operation: 'approve',
  actor: { kind: 'human', label: 'you' },
  entities: [{ type: 'person', id: `P-01KS0000000000000000000${id}`, op: 'upsert' }],
  staged: [],
});

function setup() {
  let opts!: StagedWritesStreamOptions;
  const close = vi.fn();
  const connect = (o: StagedWritesStreamOptions) => {
    opts = o;
    return { close };
  };
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries');
  const received: StagedWriteEvent[] = [];
  function Subscriber() {
    const live = useLiveUpdates();
    useEffect(() => live?.subscribe((e) => received.push(e)), [live]);
    return null;
  }
  const view = render(
    <QueryClientProvider client={qc}>
      <LiveUpdatesProvider connect={connect} coalesceMs={50}>
        <Subscriber />
      </LiveUpdatesProvider>
    </QueryClientProvider>,
  );
  return { emit: (e: StagedWriteEvent) => opts.onEvent(e), opts: () => opts, spy, close, received, view };
}

describe('LiveUpdatesProvider', () => {
  it('opens one stream on /api/events and closes it on unmount', () => {
    const s = setup();
    expect(s.opts().url).toBe('/api/events');
    s.view.unmount();
    expect(s.close).toHaveBeenCalled();
  });

  it('coalesces a burst of changes into one refresh pass, and fans events out', () => {
    vi.useFakeTimers();
    const s = setup();
    act(() => {
      s.emit(changed('11'));
      s.emit(changed('12'));
    });
    expect(s.received).toHaveLength(2);
    expect(s.spy).not.toHaveBeenCalled(); // still inside the batch window
    act(() => {
      vi.advanceTimersByTime(60);
    });
    const keys = s.spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey));
    expect(keys).toContain(JSON.stringify(['person', 'P-01KS000000000000000000011']));
    expect(keys).toContain(JSON.stringify(['person', 'P-01KS000000000000000000012']));
    vi.useRealTimers();
  });

  it('refetches everything on screen after a reconnect', () => {
    const s = setup();
    act(() => s.opts().onReconnect?.());
    expect(s.spy).toHaveBeenCalledWith({ type: 'active' });
  });
});
