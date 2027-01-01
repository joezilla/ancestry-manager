import path from 'node:path';
import { branchOfRoot } from '../config/branch-roots.js';
import type { EntityType } from '../types/id.js';
import type { Provenance } from '../types/frontmatter.js';

/**
 * Story 21.1 — one signal after every successful canonical-store write.
 *
 * `withTransaction` calls the listeners registered for its data repo once
 * the files, the index and (unless deferred) the git commit have all
 * succeeded. The server subscribes once and turns this into a `changed`
 * event on its hub, so the UI can refresh whatever is affected, whichever
 * path made the write: MCP tool, HTTP route, approval, bulk approval,
 * background extraction. Not fired on failure or on an idempotent replay.
 */

export interface CommittedEntityChange {
  type: EntityType;
  id: string;
  op: 'upsert' | 'delete';
}

export interface CommittedStagedWrite {
  request_id: string;
  /** 'deleted' when the staging row was removed. */
  status: string;
  target_entity: string | null;
  operation: string | null;
}

export interface CommitInfo {
  changes: CommittedEntityChange[];
  stagedWrites: CommittedStagedWrite[];
  /** The transaction's operation name (commit meta), e.g. 'approve', 'staged'. */
  operation: string;
  requestId: string;
  provenance: Provenance;
  commitSha?: string;
  /** Story 29.4 — the branch the write landed on; absent means main. */
  branch?: string;
}

export type CommitListener = (info: CommitInfo) => void;

const listeners = new Map<string, Set<CommitListener>>();

const keyOf = (dataRepoRoot: string) => path.resolve(dataRepoRoot);

/** Listen for committed writes to one data repo. Returns an unsubscribe function. */
export function onCommitted(dataRepoRoot: string, listener: CommitListener): () => void {
  const key = keyOf(dataRepoRoot);
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const s = listeners.get(key);
    if (!s) return;
    s.delete(listener);
    if (s.size === 0) listeners.delete(key);
  };
}

/**
 * Tell the listeners about a committed write. A throwing listener never
 * affects the write or the other listeners. Exported for the rare write that
 * doesn't go through `withTransaction` (e.g. editing a staged payload).
 */
export function notifyCommitted(dataRepoRoot: string, info: CommitInfo): void {
  const branchOf = branchOfRoot(dataRepoRoot);
  if (branchOf) info = { ...info, branch: branchOf.branch };
  const set = listeners.get(branchOf ? branchOf.mainRoot : keyOf(dataRepoRoot));
  if (!set || set.size === 0) return;
  for (const l of [...set]) {
    try {
      l(info);
    } catch {
      // Observability must never break a write.
    }
  }
}

/**
 * Review 29.10 — a signal that branches or tags changed without a
 * transaction commit (a branch opened, created or discarded, a review asked
 * on a branch, a snapshot taken), so the sync scheduler backs them up soon.
 * Separate from `onCommitted`: no entity changed, so nothing is refreshed.
 */
export type RefsListener = () => void;

const refsListeners = new Map<string, Set<RefsListener>>();

export function onRefsChanged(dataRepoRoot: string, listener: RefsListener): () => void {
  const key = keyOf(dataRepoRoot);
  let set = refsListeners.get(key);
  if (!set) {
    set = new Set();
    refsListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const s = refsListeners.get(key);
    if (!s) return;
    s.delete(listener);
    if (s.size === 0) refsListeners.delete(key);
  };
}

/** Tell the listeners of the data repo (main's root, also when given a branch worktree) that refs changed. Never throws. */
export function notifyRefsChanged(dataRepoRoot: string): void {
  const branchOf = branchOfRoot(dataRepoRoot);
  const set = refsListeners.get(branchOf ? branchOf.mainRoot : keyOf(dataRepoRoot));
  if (!set || set.size === 0) return;
  for (const l of [...set]) {
    try {
      l();
    } catch {
      // Observability must never break a write.
    }
  }
}

export { registerBranchRoot, unregisterBranchRoot } from '../config/branch-roots.js';
