import { create } from 'zustand';
import { ensureWorkspace, branchesKey } from '../api/branches';
import { allQueryClients } from '../api/query-client';
import { ApiError } from '../api/types';
import { authHooks } from '../api/auth-hooks';
import { effectiveWorkspace } from '../auth/use-can';
import { useSession } from '../auth/session-store';
import { useBranchStore, useDefaultBranch, useViewedBranch } from './branch-store';

/**
 * git-refs-spec §11: a signed-in user with a workspace views it
 * by default: the browser opens it on the server if it is missing (after a
 * merge closed it, a fresh one starts from main), then makes it the branch a
 * URL without `branch` views. Without a workspace nothing changes.
 *
 * The workspace becomes the default only once the server said
 * it is there (`opened` or `exists`): a failure keeps main (read only) and
 * says why, with a way to try again; `no_workspace` (the owner turned it off
 * meanwhile) re-reads the session. The branch list is refetched before the
 * switch, so the banner never takes a fresh workspace for a closed one.
 */
export interface WorkspaceStatus {
  /** The workspace being opened, else null. */
  opening: string | null;
  /** Why the last open failed, else null. */
  error: string | null;
}

export const useWorkspaceStatus = create<WorkspaceStatus>(() => ({ opening: null, error: null }));

let applied: string | null | undefined;

function reason(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.problem.status === 0) return 'Can’t reach the server.';
    const d = err.problem.detail?.trim();
    if (d) return d.replace(/^[a-z_]+: /, '');
  }
  return 'Something went wrong.';
}

function codeOf(err: unknown): string | undefined {
  return err instanceof ApiError ? ((err.problem as { code?: unknown }).code as string | undefined) : undefined;
}

/** Open `ws` on the server; true once it is there. */
async function openWorkspace(ws: string, refreshAll = false): Promise<boolean> {
  useWorkspaceStatus.setState({ opening: ws, error: null });
  try {
    await ensureWorkspace();
  } catch (err) {
    if (codeOf(err) === 'no_workspace') {
      // The owner turned it off meanwhile: the session says what holds now.
      useWorkspaceStatus.setState({ opening: null, error: null });
      void authHooks().refreshSession();
      return false;
    }
    useWorkspaceStatus.setState({ opening: null, error: reason(err) });
    return false;
  }
  // Every cached branch list (one per branch's query client), the inactive ones too;
  // after a reopen, every query (those that failed while it was missing don't retry).
  await Promise.all(
    allQueryClients().map((c) => (refreshAll ? c.invalidateQueries({ refetchType: 'active' }) : c.invalidateQueries({ queryKey: branchesKey, refetchType: 'all' }))),
  ).catch(() => undefined);
  useWorkspaceStatus.setState({ opening: null, error: null });
  return true;
}

function apply(ws: string | null): void {
  if (ws === applied) return;
  applied = ws;
  if (!ws) {
    useWorkspaceStatus.setState({ opening: null, error: null });
    useBranchStore.getState().setDefault(null);
    return;
  }
  void openWorkspace(ws).then((ok) => {
    if (applied === ws) useBranchStore.getState().setDefault(ok ? ws : null);
  });
}

/**
 * Is the viewed branch the one the tab will stay on? False only while a
 * workspace user's default is still being opened and the URL names no other
 * branch (the tab shows main meanwhile): a screen that drops branch-only URL
 * state (a Changed view) or says a record is missing waits for it.
 */
export function useViewedBranchSettled(): boolean {
  const ws = useSession((s) => (s.mode === 'auth' ? effectiveWorkspace(s.user) : null));
  const def = useDefaultBranch();
  const viewed = useViewedBranch();
  const failed = useWorkspaceStatus((s) => s.error !== null);
  return !ws || def === ws || viewed !== def || failed;
}

/** Follow the session: call once at start (main.tsx). */
export function installWorkspaceDefault(): () => void {
  const s = useSession.getState();
  apply(s.mode === 'auth' ? effectiveWorkspace(s.user) : null);
  return useSession.subscribe((st) => apply(st.mode === 'auth' ? effectiveWorkspace(st.user) : null));
}

/**
 * The workspace is gone from the branch list (merged or discarded), or opening
 * it failed: open it (afresh), then read every query again.
 */
let reopening: Promise<void> | null = null;
export function reopenWorkspace(): Promise<void> {
  const ws = applied;
  if (!ws) return Promise.resolve();
  reopening ??= openWorkspace(ws, true)
    .then((ok) => {
      if (applied === ws) useBranchStore.getState().setDefault(ok ? ws : null);
    })
    .finally(() => {
      reopening = null;
    });
  return reopening;
}

/** Tests: forget what was applied. */
export function resetWorkspaceDefaultForTests(): void {
  applied = undefined;
  reopening = null;
  useWorkspaceStatus.setState({ opening: null, error: null });
}
