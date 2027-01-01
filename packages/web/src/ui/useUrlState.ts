/**
 * Rootline 2.0, Story 32.3 — the only way to read and write URL state
 * (docs/ui/ui-rules.md §2; lint warns on `useSearchParams` anywhere else).
 *
 * Every change says how it relates to history:
 *   - 'push'    the user moves to a different thing (another tab, view,
 *               record, collection…): Back returns to where they were.
 *   - 'replace' a refinement of the same thing (typing in a filter, fixing
 *               a page number, a redirect): Back skips it.
 *
 * Defaults are left out of the URL so links stay short: setting a key to
 * null, undefined, '' or its declared default removes it.
 */
import { useCallback, useMemo, useState } from 'react';
import { useInRouterContext, useSearchParams } from 'react-router';

export type HistoryMode = 'push' | 'replace';
export type UrlValue = string | number | boolean | null | undefined;
export interface UrlSetOptions {
  /** Keep the scroll position (tabs and filters inside a page). Default true. */
  preventScrollReset?: boolean;
}

/** Apply a patch to a copy of `base`: null/undefined/''/false remove a key. */
export function patchParams(
  base: URLSearchParams,
  patch: Record<string, UrlValue>,
): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '' || v === false) next.delete(k);
    else next.set(k, v === true ? '1' : String(v));
  }
  return next;
}

/** Story 29.4 — replacing the whole query keeps the viewed branch (unless `next` names one). */
function keepBranch(prev: URLSearchParams, next: URLSearchParams): URLSearchParams {
  const branch = prev.get('branch');
  if (!branch || next.has('branch')) return next;
  const out = new URLSearchParams(next);
  out.set('branch', branch);
  return out;
}

export interface UrlParams {
  params: URLSearchParams;
  get: (key: string) => string | null;
  /** Change some keys, keep the rest. */
  set: (patch: Record<string, UrlValue>, history: HistoryMode, opts?: UrlSetOptions) => void;
  /** Replace every parameter at once (stores that own the whole query, e.g. the review queue). */
  setAll: (next: URLSearchParams, history: HistoryMode, opts?: UrlSetOptions) => void;
}

/**
 * The URL's query parameters. Outside a router (some component tests) it
 * keeps the same state in memory, so components work in both places.
 */
export function useUrlParams(): UrlParams {
  const inRouter = useInRouterContext();
  // The router context can't appear or disappear while a component is mounted,
  // so this branch is stable across renders.
  return inRouter ? useRouterParams() : useMemoryParams();
}

function useRouterParams(): UrlParams {
  const [params, setSearchParams] = useSearchParams();
  const setAll = useCallback(
    (next: URLSearchParams, history: HistoryMode, opts?: UrlSetOptions) =>
      setSearchParams((prev) => keepBranch(prev, next), {
        replace: history === 'replace',
        preventScrollReset: opts?.preventScrollReset ?? true,
      }),
    [setSearchParams],
  );
  const set = useCallback(
    (patch: Record<string, UrlValue>, history: HistoryMode, opts?: UrlSetOptions) =>
      setSearchParams((prev) => patchParams(prev, patch), {
        replace: history === 'replace',
        preventScrollReset: opts?.preventScrollReset ?? true,
      }),
    [setSearchParams],
  );
  return useMemo(
    () => ({ params, get: (k: string) => params.get(k), set, setAll }),
    [params, set, setAll],
  );
}

function useMemoryParams(): UrlParams {
  const [params, setParams] = useState(() => new URLSearchParams());
  const set = useCallback(
    (patch: Record<string, UrlValue>) => setParams((prev) => patchParams(prev, patch)),
    [],
  );
  const setAll = useCallback((next: URLSearchParams) => setParams(new URLSearchParams(next)), []);
  return useMemo(
    () => ({ params, get: (k: string) => params.get(k), set, setAll }),
    [params, set, setAll],
  );
}

/**
 * One parameter with a default and an allowed set of values.
 *
 *   const [tab, setTab] = useUrlState('tab', { defaultValue: 'overview', values: TABS, history: 'push' });
 */
export function useUrlState<T extends string>(
  key: string,
  opts: {
    defaultValue: T;
    values?: readonly T[];
    history: HistoryMode;
    preventScrollReset?: boolean;
  },
): [T, (value: T | null) => void] {
  const { get, set } = useUrlParams();
  const raw = get(key);
  const value =
    raw !== null && (!opts.values || (opts.values as readonly string[]).includes(raw))
      ? (raw as T)
      : opts.defaultValue;
  const { defaultValue, history, preventScrollReset } = opts;
  const setValue = useCallback(
    (v: T | null) =>
      set({ [key]: v === defaultValue ? null : v }, history, {
        preventScrollReset: preventScrollReset ?? true,
      }),
    [set, key, defaultValue, history, preventScrollReset],
  );
  return [value, setValue];
}
