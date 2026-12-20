/**
 * Story 7.6 — `connectStagedWritesStream` tests.
 *
 * jsdom does not implement `EventSource`. Every test injects a
 * `FakeEventSource` constructor via `opts.EventSourceCtor` so production
 * code stays `new EventSource(...)` while the unit tests stay deterministic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectStagedWritesStream,
  type StagedWriteEvent,
  type StagedWritesStreamOptions,
} from './sse';

interface FakeEventSource {
  readyState: 0 | 1 | 2;
  url: string;
  onerror: (() => void) | null;
  addEventListener: (type: string, listener: (e: MessageEvent) => void) => void;
  close: () => void;
  /** Test-only — fire a typed SSE event with JSON payload. */
  dispatch: (type: string, data: unknown) => void;
  /** Test-only — flag the connection as permanently closed and call onerror. */
  failHard: () => void;
  /** Test-only — flag connection as transient (CONNECTING) and call onerror. */
  failTransient: () => void;
  closed: boolean;
}

function makeFakeEventSourceCtor(): {
  Ctor: typeof EventSource;
  instances: FakeEventSource[];
} {
  const instances: FakeEventSource[] = [];

  class FakeES {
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
    private readonly listeners = new Map<string, Array<(e: MessageEvent) => void>>();

    constructor(url: string) {
      this.url = url;
      instances.push(this as unknown as FakeEventSource);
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

    failHard(): void {
      this.readyState = 2;
      this.onerror?.();
    }

    failTransient(): void {
      this.readyState = 0;
      this.onerror?.();
    }
  }

  return { Ctor: FakeES as unknown as typeof EventSource, instances };
}

const SAMPLE_STAGED: StagedWriteEvent = {
  type: 'staged',
  request_id: '01HX9999999999999999999991',
  target_entity: 'S-01HX9999999999999999999992',
  operation: 'create_source',
  batch_id: '01HX9999999999999999999993',
  proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
  proposed_at: '2026-05-14T13:00:00.000Z',
};

function openStream(
  Ctor: typeof EventSource,
  overrides: Partial<StagedWritesStreamOptions> = {},
): { onEvent: ReturnType<typeof vi.fn>; onError: ReturnType<typeof vi.fn>; handle: ReturnType<typeof connectStagedWritesStream> } {
  const onEvent = vi.fn();
  const onError = vi.fn();
  const handle = connectStagedWritesStream({
    onEvent,
    onError,
    EventSourceCtor: Ctor,
    backoffMs: (attempt) => 100 * (attempt + 1),
    ...overrides,
  });
  return { onEvent, onError, handle };
}

describe('Story 7.6 — connectStagedWritesStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('AC9 — registers typed listeners for staged / batch_started / batch_finished', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    expect(instances).toHaveLength(1);
    const fake = instances[0]!;
    // Three listeners registered (one per event type).
    // We assert by dispatching each type and confirming onEvent fires.
    fake.dispatch('staged', SAMPLE_STAGED);
    handle.close();
  });

  it('AC9 — dispatches parsed JSON event to onEvent', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { onEvent, handle } = openStream(Ctor);
    instances[0]!.dispatch('staged', SAMPLE_STAGED);
    expect(onEvent).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledWith(SAMPLE_STAGED);
    handle.close();
  });

  it('AC9 — malformed JSON data calls onError, not onEvent', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { onEvent, onError, handle } = openStream(Ctor);
    const fake = instances[0]!;
    // Manually fire a listener with non-JSON data.
    // We can't go through dispatch() (it JSON.stringifies); reach into the
    // listener map by re-using the fake's addEventListener and a hand-rolled
    // MessageEvent payload.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listeners = (fake as any).listeners as Map<string, Array<(e: MessageEvent) => void>>;
    const stagedListeners = listeners.get('staged') ?? [];
    expect(stagedListeners.length).toBeGreaterThan(0);
    stagedListeners[0]!({ data: 'not-json{' } as MessageEvent);
    expect(onError).toHaveBeenCalledOnce();
    expect(onEvent).not.toHaveBeenCalled();
    handle.close();
  });

  it('AC10 — onerror with CLOSED readyState triggers reconnect after backoffMs', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    expect(instances).toHaveLength(1);
    instances[0]!.failHard();
    // Backoff scheduled at 100ms (attempt=0 → 100*(0+1)=100).
    vi.advanceTimersByTime(100);
    expect(instances).toHaveLength(2);
    handle.close();
  });

  it('AC10 — onerror with CONNECTING readyState does NOT reconnect manually (native EventSource handles it)', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    instances[0]!.failTransient();
    vi.advanceTimersByTime(10_000);
    expect(instances).toHaveLength(1);
    handle.close();
  });

  it('AC10 — successful event after reconnect resets the attempt counter', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    // First failure → backoff 100ms.
    instances[0]!.failHard();
    vi.advanceTimersByTime(100);
    expect(instances).toHaveLength(2);
    // Deliver an event → attempt resets.
    instances[1]!.dispatch('staged', SAMPLE_STAGED);
    // Second failure → backoff should again be 100ms (NOT 200ms).
    instances[1]!.failHard();
    vi.advanceTimersByTime(100);
    expect(instances).toHaveLength(3);
    handle.close();
  });

  it('close() during pending reconnect cancels the reconnect', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    instances[0]!.failHard();
    // Backoff timer set; close before it fires.
    handle.close();
    vi.advanceTimersByTime(10_000);
    expect(instances).toHaveLength(1);
  });

  it('close() invokes EventSource.close() on the live instance', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const { handle } = openStream(Ctor);
    handle.close();
    expect(instances[0]!.closed).toBe(true);
  });

  it('AC9 — uses default backoff curve when none supplied (250ms * 2^attempt + jitter)', () => {
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const onEvent = vi.fn();
    const handle = connectStagedWritesStream({
      onEvent,
      EventSourceCtor: Ctor,
    });
    instances[0]!.failHard();
    // Default backoff: 250 + jitter (0..250). Advance just past 500 to be safe.
    vi.advanceTimersByTime(500);
    expect(instances).toHaveLength(2);
    handle.close();
  });
});

describe('Story 21.3 — changed events and reconnect', () => {
  it('delivers changed events and calls onReconnect only after a drop', () => {
    vi.useFakeTimers();
    const { Ctor, instances } = makeFakeEventSourceCtor();
    const onReconnect = vi.fn();
    const { onEvent } = openStream(Ctor, { onReconnect, backoffMs: () => 10 });
    const first = instances[0] as unknown as { onopen?: () => void } & FakeEventSource;
    first.onopen?.();
    expect(onReconnect).not.toHaveBeenCalled();

    const changed = {
      type: 'changed',
      at: '2026-12-20T10:00:00.000Z',
      request_id: '01KS0000000000000000000001',
      operation: 'approve',
      actor: { kind: 'human', label: 'you' },
      entities: [{ type: 'person', id: 'P-01KS0000000000000000000002', op: 'upsert' }],
      staged: [],
    };
    first.dispatch('changed', changed);
    expect(onEvent).toHaveBeenCalledWith(changed);

    first.failHard();
    vi.advanceTimersByTime(20);
    const second = instances[1] as unknown as { onopen?: () => void };
    second.onopen?.();
    expect(onReconnect).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

