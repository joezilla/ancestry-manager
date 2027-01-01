import { useCallback } from 'react';
import { useNavigate as useRouterNavigate, type NavigateOptions, type To } from 'react-router';
import { useViewedBranch } from '../branch/branch-store';
import { toWithBranch } from './Link';

export interface AppNavigate {
  (to: To, options?: NavigateOptions & { keepBranch?: boolean }): void | Promise<void>;
  (delta: number): void | Promise<void>;
}

/**
 * Story 29.4 — `navigate()` that keeps the viewed branch on in-app paths
 * (pass `keepBranch: false` to leave it, e.g. "back to main").
 */
export function useNavigate(): AppNavigate {
  const navigate = useRouterNavigate();
  const branch = useViewedBranch();
  return useCallback(
    ((to: To | number, options?: NavigateOptions & { keepBranch?: boolean }) => {
      if (typeof to === 'number') return navigate(to);
      if (options === undefined) return navigate(toWithBranch(to, branch));
      const { keepBranch = true, ...opts } = options;
      return navigate(keepBranch ? toWithBranch(to, branch) : to, opts);
    }) as AppNavigate,
    [navigate, branch],
  );
}

export const useAppNavigate = useNavigate;
