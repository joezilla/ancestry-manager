import { create } from 'zustand';

/**
 * Story 29.4 (ADR-P6) — the branch the browser is viewing. The URL's `branch`
 * parameter is the source (ui-rules §2.1): the router keeps this store in
 * step on every navigation (router.tsx), and the API client sends it with each
 * request (`X-Rootline-Branch`) or as `?branch=` on URLs the browser loads
 * itself. Absent means main.
 *
 * Why not `useUrlState` (ui-rules §2.6, written reason): the API client and
 * the query-client choice read the branch outside React, before any component
 * renders, so the value lives in a store fed by the router; it is still only
 * ever written through navigation (`useGoToBranch`, push), never set directly.
 */
export const MAIN_BRANCH = 'main';
export const BRANCH_PARAM = 'branch';

export function branchFromSearch(search: string): string {
  let v = new URLSearchParams(search).get(BRANCH_PARAM)?.trim() ?? '';
  if (v.startsWith('refs/heads/')) v = v.slice('refs/heads/'.length); // as the server reads it
  return v ? v : MAIN_BRANCH;
}

interface BranchState {
  viewed: string;
  setViewed: (branch: string) => void;
}

export const useBranchStore = create<BranchState>((set) => ({
  viewed: typeof window === 'undefined' ? MAIN_BRANCH : branchFromSearch(window.location.search),
  setViewed: (branch) => set((s) => (s.viewed === (branch || MAIN_BRANCH) ? s : { viewed: branch || MAIN_BRANCH })),
}));

/** The viewed branch now (outside React). */
export const viewedBranch = (): string => useBranchStore.getState().viewed;

/** The viewed branch (in React). */
export const useViewedBranch = (): string => useBranchStore((s) => s.viewed);

/** `url` with `branch=<viewed>` added when not on main and the URL names none. */
export function withBranchParam(url: string, branch: string = viewedBranch()): string {
  if (branch === MAIN_BRANCH) return url;
  const hash = url.indexOf('#');
  const base = hash === -1 ? url : url.slice(0, hash);
  const frag = hash === -1 ? '' : url.slice(hash);
  const q = base.indexOf('?');
  const params = new URLSearchParams(q === -1 ? '' : base.slice(q + 1));
  if (params.has(BRANCH_PARAM)) return url;
  params.set(BRANCH_PARAM, branch);
  return `${q === -1 ? base : base.slice(0, q)}?${params.toString()}${frag}`;
}

/** An in-app href (starting with '/') that keeps the viewed branch. */
export function hrefWithBranch(href: string, branch: string = viewedBranch()): string {
  return href.startsWith('/') && !href.startsWith('//') ? withBranchParam(href, branch) : href;
}
