import { useCallback } from 'react';
import { useLocation } from 'react-router';
import { useNavigate } from '../ui/useAppNavigate';
import { BRANCH_PARAM, MAIN_BRANCH, defaultBranch } from './branch-store';
import { useWorkspaceStatus } from './workspace-default';

/**
 * Story 29.4 — view another branch: the same page with `?branch=` (push, so
 * Back returns to the branch before; ui-rules §2.3). The default branch (main,
 * or since Story 29.9 the user's workspace) removes the param.
 */
export function useGoToBranch(): (branch: string, path?: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (branch: string, path?: string) => {
      // Story 29.8 — a path may carry its own query (`/history?abandoned=…`).
      // Review 29.8 — and a `#hash`; an empty path means "this page", as none does.
      const given = path || undefined;
      const hashAt = given?.indexOf('#') ?? -1;
      const hash = given === undefined ? '' : hashAt >= 0 ? given.slice(hashAt) : '';
      const rest = given !== undefined && hashAt >= 0 ? given.slice(0, hashAt) : given;
      const at = rest?.indexOf('?') ?? -1;
      const pathname = rest === undefined ? location.pathname : (at >= 0 ? rest.slice(0, at) : rest) || location.pathname;
      const params = new URLSearchParams(rest === undefined ? location.search : at >= 0 ? rest.slice(at + 1) : '');
      // Story 29.9 — the default branch (main, or the user's workspace) has no parameter; main is then `branch=main`.
      // Review 29.9 — main chosen while the workspace is still being opened is written out, so it holds once the workspace is the default.
      const pendingWorkspace = branch === MAIN_BRANCH && useWorkspaceStatus.getState().opening !== null;
      if (branch === defaultBranch() && !pendingWorkspace) params.delete(BRANCH_PARAM);
      else params.set(BRANCH_PARAM, branch);
      const search = params.toString();
      void navigate({ pathname, search: search ? `?${search}` : '', ...(hash && hash !== '#' ? { hash } : {}) }, { keepBranch: false });
    },
    [navigate, location.pathname, location.search],
  );
}
