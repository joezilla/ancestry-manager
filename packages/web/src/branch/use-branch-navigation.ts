import { useCallback } from 'react';
import { useLocation } from 'react-router';
import { useNavigate } from '../ui/useAppNavigate';
import { BRANCH_PARAM, MAIN_BRANCH } from './branch-store';

/**
 * Story 29.4 — view another branch: the same page with `?branch=` (push, so
 * Back returns to the branch before; ui-rules §2.3). main removes the param.
 */
export function useGoToBranch(): (branch: string, path?: string) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (branch: string, path?: string) => {
      // Story 29.8 — a path may carry its own query (`/history?abandoned=…`).
      const at = path?.indexOf('?') ?? -1;
      const pathname = path === undefined ? location.pathname : at >= 0 ? path.slice(0, at) : path;
      const params = new URLSearchParams(path === undefined ? location.search : at >= 0 ? path.slice(at + 1) : '');
      if (branch === MAIN_BRANCH) params.delete(BRANCH_PARAM);
      else params.set(BRANCH_PARAM, branch);
      const search = params.toString();
      void navigate({ pathname, search: search ? `?${search}` : '' }, { keepBranch: false });
    },
    [navigate, location.pathname, location.search],
  );
}
