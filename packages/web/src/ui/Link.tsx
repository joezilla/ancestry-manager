import type { ComponentProps } from 'react';
import {
  Link as RouterLink,
  NavLink as RouterNavLink,
  Navigate as RouterNavigate,
  type NavigateProps,
  type To,
} from 'react-router';
import { defaultBranch, useDefaultBranch, useViewedBranch, withViewParam, BRANCH_PARAM } from '../branch/branch-store';

/**
 * Story 29.4 — links that keep the viewed branch: every in-app `to` carries
 * `?branch=` unless it names one itself (an explicit `branch=` — or none, for
 * "back to main" — is left alone by passing `keepBranch={false}`). ESLint bans
 * react-router's Link, NavLink, Navigate and useNavigate outside src/ui/.
 */
export function toWithBranch(to: To, branch: string, fallback: string = defaultBranch()): To {
  // Story 29.9 — the default branch (main, or the user's workspace) needs no parameter.
  if (branch === fallback) return to;
  if (typeof to === 'string') {
    // relative links ('..', 'edit') drop the current query too: add it to every path
    return to.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(to) || to.startsWith('//') ? to : withViewParam(to, branch, fallback);
  }
  const search = to.search ?? '';
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.has(BRANCH_PARAM)) return to;
  params.set(BRANCH_PARAM, branch);
  return { ...to, search: `?${params.toString()}` };
}

type KeepBranch = { keepBranch?: boolean };

export function Link({ to, keepBranch = true, ...rest }: ComponentProps<typeof RouterLink> & KeepBranch) {
  const branch = useViewedBranch();
  // Review 29.9 — re-rendered when the default changes (the session applied a workspace, or signed out).
  const fallback = useDefaultBranch();
  return <RouterLink to={keepBranch ? toWithBranch(to, branch, fallback) : to} {...rest} />;
}

export function NavLink({ to, keepBranch = true, ...rest }: ComponentProps<typeof RouterNavLink> & KeepBranch) {
  const branch = useViewedBranch();
  const fallback = useDefaultBranch();
  return <RouterNavLink to={keepBranch ? toWithBranch(to, branch, fallback) : to} {...rest} />;
}

export function Navigate({ to, keepBranch = true, ...rest }: NavigateProps & KeepBranch) {
  const branch = useViewedBranch();
  const fallback = useDefaultBranch();
  return <RouterNavigate to={keepBranch ? toWithBranch(to, branch, fallback) : to} {...rest} />;
}
