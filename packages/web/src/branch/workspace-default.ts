import { ensureWorkspace, branchesKey } from '../api/branches';
import { allQueryClients } from '../api/query-client';
import { effectiveWorkspace } from '../auth/use-can';
import { useSession } from '../auth/session-store';
import { useBranchStore } from './branch-store';

/**
 * Story 29.9 (git-refs-spec §11) — a signed-in user with a workspace views it
 * by default: the browser opens it on the server if it is missing (after a
 * merge closed it, a fresh one starts from main), then makes it the branch a
 * URL without `branch` views. Without a workspace nothing changes.
 */
let applied: string | null | undefined;

async function openAndRefresh(): Promise<void> {
  try {
    await ensureWorkspace();
  } catch {
    // the server says why on the next request (e.g. the owner turned it off)
  }
  for (const c of allQueryClients()) void c.invalidateQueries({ queryKey: branchesKey });
}

function apply(ws: string | null): void {
  if (ws === applied) return;
  applied = ws;
  if (!ws) {
    useBranchStore.getState().setDefault(null);
    return;
  }
  void openAndRefresh().finally(() => {
    if (applied === ws) useBranchStore.getState().setDefault(ws);
  });
}

/** Follow the session: call once at start (main.tsx). */
export function installWorkspaceDefault(): () => void {
  apply(effectiveWorkspace(useSession.getState().user));
  return useSession.subscribe((s) => apply(s.mode === 'auth' ? effectiveWorkspace(s.user) : null));
}

/** The workspace is gone from the branch list (merged or discarded): open a fresh one. */
let reopening: Promise<void> | null = null;
export function reopenWorkspace(): Promise<void> {
  reopening ??= openAndRefresh().finally(() => {
    reopening = null;
  });
  return reopening;
}

/** Tests: forget what was applied. */
export function resetWorkspaceDefaultForTests(): void {
  applied = undefined;
  reopening = null;
}
