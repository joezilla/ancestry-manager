import { describe, expect, it, vi } from 'vitest';
import { StagedWritesEventHub, type StagedWriteEvent } from './staged-writes-hub.js';

/**
 * Story 7.1 — StagedWritesEventHub tests.
 *
 * The hub is the load-bearing pub/sub for Story 7.6's SSE wire. The
 * listener-throws-doesn't-stop-others property is critical — a slow or
 * broken SSE consumer must not block in-process writes.
 */

const SAMPLE_STAGED_EVENT: StagedWriteEvent = {
  type: 'staged',
  request_id: '01HX7_1REQ00000000000000001',
  target_entity: 'S-01HX7_1SRC0000000000000000',
  operation: 'create_source',
  batch_id: '01HX7_1BATCH0000000000000A',
  proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
  proposed_at: '2026-05-12T12:00:00.000Z',
};

describe('StagedWritesEventHub', () => {
  it('subscribe + publish: listener receives the event', () => {
    const hub = new StagedWritesEventHub();
    const listener = vi.fn();
    hub.subscribe(listener);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(SAMPLE_STAGED_EVENT);
  });

  it('returned unsubscribe thunk removes the listener', () => {
    const hub = new StagedWritesEventHub();
    const listener = vi.fn();
    const off = hub.subscribe(listener);
    off();
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(listener).not.toHaveBeenCalled();
  });

  it('double-unsubscribe is safe (idempotent)', () => {
    const hub = new StagedWritesEventHub();
    const listener = vi.fn();
    const off = hub.subscribe(listener);
    off();
    off(); // No throw.
    expect(hub.listenerCount()).toBe(0);
  });

  it('multiple listeners all receive the event', () => {
    const hub = new StagedWritesEventHub();
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    hub.subscribe(a);
    hub.subscribe(b);
    hub.subscribe(c);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
    expect(c).toHaveBeenCalledOnce();
  });

  it('listener throw does not stop other listeners and does not surface to publisher', () => {
    const onListenerError = vi.fn();
    const hub = new StagedWritesEventHub({ onListenerError });
    const a = vi.fn().mockImplementation(() => {
      throw new Error('boom');
    });
    const b = vi.fn();
    hub.subscribe(a);
    hub.subscribe(b);
    // publish must NOT throw.
    expect(() => hub.publish(SAMPLE_STAGED_EVENT)).not.toThrow();
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
    expect(onListenerError).toHaveBeenCalledOnce();
    const [err, event] = onListenerError.mock.calls[0]!;
    expect((err as Error).message).toBe('boom');
    expect(event).toBe(SAMPLE_STAGED_EVENT);
  });

  it('onListenerError that itself throws is swallowed (defense in depth)', () => {
    const hub = new StagedWritesEventHub({
      onListenerError: () => {
        throw new Error('error reporter also bad');
      },
    });
    hub.subscribe(() => {
      throw new Error('initial');
    });
    expect(() => hub.publish(SAMPLE_STAGED_EVENT)).not.toThrow();
  });

  it('close() drops all listeners and makes publish a no-op', () => {
    const hub = new StagedWritesEventHub();
    const listener = vi.fn();
    hub.subscribe(listener);
    hub.close();
    expect(hub.isClosed()).toBe(true);
    expect(hub.listenerCount()).toBe(0);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(listener).not.toHaveBeenCalled();
  });

  it('subscribe on a closed hub returns a no-op thunk; listener is never registered', () => {
    const hub = new StagedWritesEventHub();
    hub.close();
    const listener = vi.fn();
    const off = hub.subscribe(listener);
    // Thunk callable, listener count stays 0.
    off();
    expect(hub.listenerCount()).toBe(0);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(listener).not.toHaveBeenCalled();
  });

  // P10 review patch: subscribe/unsubscribe-during-publish snapshot semantics.
  it('P10: a listener that subscribes a new listener mid-publish does NOT deliver the in-flight event to the new one', () => {
    const hub = new StagedWritesEventHub();
    const late = vi.fn();
    const first = vi.fn().mockImplementation(() => {
      // Subscribe a NEW listener while the current publish is mid-flight.
      hub.subscribe(late);
    });
    hub.subscribe(first);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(first).toHaveBeenCalledOnce();
    // The late subscriber must NOT see the event that was already in flight.
    expect(late).not.toHaveBeenCalled();
    // But it sees subsequent events.
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(late).toHaveBeenCalledOnce();
  });

  it('P10: a listener that unsubscribes a peer mid-publish still delivers the in-flight event to that peer', () => {
    const hub = new StagedWritesEventHub();
    const a = vi.fn();
    const offA = hub.subscribe(a);
    const b = vi.fn().mockImplementation(() => {
      // Unsubscribe peer `a` mid-publish. Snapshot semantics: `a`
      // (already in the snapshot taken at the top of publish) STILL fires
      // for this event; subsequent events don't reach `a`.
      offA();
    });
    hub.subscribe(b);
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(b).toHaveBeenCalledOnce();
    expect(a).toHaveBeenCalledOnce(); // `a` saw the in-flight event
    // Second publish: `a` is gone.
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(a).toHaveBeenCalledOnce(); // unchanged
    expect(b).toHaveBeenCalledTimes(2);
  });

  it('handles all three event types via the discriminated union', () => {
    const hub = new StagedWritesEventHub();
    const received: StagedWriteEvent[] = [];
    hub.subscribe((e) => received.push(e));
    hub.publish({
      type: 'batch_started',
      batch_id: '01HX7_1BS000000000000000001',
      started_at: '2026-05-12T10:00:00.000Z',
      started_by_agent: 'agent',
      description: 'first batch',
    });
    hub.publish({
      type: 'batch_finished',
      batch_id: '01HX7_1BS000000000000000001',
      finished_at: '2026-05-12T11:00:00.000Z',
      total_writes: 42,
    });
    hub.publish(SAMPLE_STAGED_EVENT);
    expect(received).toHaveLength(3);
    expect(received[0]?.type).toBe('batch_started');
    expect(received[1]?.type).toBe('batch_finished');
    expect(received[2]?.type).toBe('staged');
  });
});
