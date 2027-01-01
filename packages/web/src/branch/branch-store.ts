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

/**
 * The branch a URL's query names; absent means the default branch: main, or
 * (Story 29.9) the signed-in user's workspace.
 */
export function branchFromSearch(search: string, fallback: string = defaultBranch()): string {
  let v = new URLSearchParams(search).get(BRANCH_PARAM)?.trim() ?? '';
  if (v.startsWith('refs/heads/')) v = v.slice('refs/heads/'.length); // as the server reads it
  return v ? v : fallback || MAIN_BRANCH;
}

interface BranchState {
  viewed: string;
  /**
   * Story 29.9 — what a URL without `branch` views: main, or the signed-in
   * user's workspace (`work/<username>/main`, set by the session). The server
   * never reroutes: the browser sends the workspace like any branch.
   */
  defaultBranch: string;
  setViewed: (branch: string) => void;
  setDefault: (branch: string | null) => void;
  /**
   * Review 35.3 — which branches are the signed-in principal's own, as the
   * server answered in the branch list (`yours`, by the opener's id): the web
   * hides writes on someone else's `ai/` branch, which the server refuses.
   */
  yours: Readonly<Record<string, boolean>>;
  setYours: (branches: ReadonlyArray<{ name: string; yours?: boolean }>) => void;
}

export const useBranchStore = create<BranchState>((set) => ({
  viewed: typeof window === 'undefined' ? MAIN_BRANCH : branchFromSearch(window.location.search, MAIN_BRANCH),
  defaultBranch: MAIN_BRANCH,
  setViewed: (branch) => set((s) => (s.viewed === (branch || s.defaultBranch) ? s : { viewed: branch || s.defaultBranch })),
  setDefault: (branch) =>
    set((s) => {
      const d = branch || MAIN_BRANCH;
      if (d === s.defaultBranch) return s;
      const viewed = typeof window === 'undefined' ? d : branchFromSearch(window.location.search, d);
      return { defaultBranch: d, viewed };
    }),
  yours: {},
  setYours: (branches) => set({ yours: Object.fromEntries(branches.filter((b) => typeof b.yours === 'boolean').map((b) => [b.name, b.yours === true])) }),
}));

/** Review 35.3 — is `branch` the signed-in principal's own (null: not known yet)? */
export const useBranchIsYours = (branch: string): boolean | null => useBranchStore((s) => (Object.hasOwn(s.yours, branch) ? s.yours[branch]! : null));

/** The viewed branch now (outside React). */
export const viewedBranch = (): string => useBranchStore.getState().viewed;

/** Story 29.9 — the default branch now: main, or the signed-in user's workspace. */
export function defaultBranch(): string {
  return useBranchStore.getState().defaultBranch;
}

/** Story 29.9 — the default branch (in React). */
export const useDefaultBranch = (): string => useBranchStore((s) => s.defaultBranch);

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

/**
 * Story 29.9 — an in-app URL that views `branch`: no parameter for the default
 * branch, else `branch=<name>` (an explicit `branch=main` when a workspace is
 * the default). The URL's own `branch` wins. Server URLs use `withBranchParam`.
 */
export function withViewParam(url: string, branch: string = viewedBranch(), fallback: string = defaultBranch()): string {
  if (branch === fallback) return url;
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
  return href.startsWith('/') && !href.startsWith('//') ? withViewParam(href, branch) : href;
}
