import { countEvent, onCommitted, type ChangedEvent, type CommitInfo } from '@ancestry-manager/core';
import type { ServerContext } from './context.js';

/**
 * Story 21.2 — publish a `changed` event on the server's hub for every
 * committed write (see core `onCommitted`). One process serves the web API,
 * MCP over HTTP and stdio MCP, so this one subscription covers every write
 * the app makes. The SSE stream forwards it to open browser tabs.
 */
export function attachLiveEvents(ctx: ServerContext): () => void {
  // Main's root: a branch's writes are announced here too, tagged with the branch.
  return onCommitted(ctx.main?.root ?? ctx.dataRepoRoot, (info) => {
    ctx.eventHub.publish(toChangedEvent(info, ctx.now()));
    // Story 25.1 — live-event fan-out (perf mode only).
    countEvent('live.changed_events');
  });
}

export function toChangedEvent(info: CommitInfo, at: string): ChangedEvent {
  const p = info.provenance;
  return {
    type: 'changed',
    at,
    request_id: info.requestId,
    operation: info.operation,
    actor: p.kind === 'agent' ? { kind: 'agent', label: p.model } : { kind: 'human', label: 'you' },
    entities: info.changes.map((c) => ({ type: c.type, id: c.id, op: c.op })),
    staged: info.stagedWrites,
    ...(info.branch !== undefined && info.branch !== 'main' ? { branch: info.branch } : {}),
  };
}
