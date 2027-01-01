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
      const params = new URLSearchParams(path ? '' : location.search);
      if (branch === MAIN_BRANCH) params.delete(BRANCH_PARAM);
      else params.set(BRANCH_PARAM, branch);
      const search = params.toString();
      void navigate({ pathname: path ?? location.pathname, search: search ? `?${search}` : '' }, { keepBranch: false });
    },
    [navigate, location.pathname, location.search],
  );
}
