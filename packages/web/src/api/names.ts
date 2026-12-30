import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import { useContext } from 'react';
import { apiPost, type ApiResult } from './client';

/** Rootline 2.0, Story 32.4 — names for record IDs (POST /api/resolve_names, at most 200 per call). */
export const RESOLVE_NAMES_MAX = 200;

export const resolveNames = (
  ids: string[],
): Promise<ApiResult<{ names: Record<string, string> }>> =>
  apiPost<{ ids: string[] }, { names: Record<string, string> }>('/api/resolve_names', { ids });

/**
 * Names for the given IDs, fetched in batches (never one request per ID).
 * `known` (names the caller already has, e.g. from the server's answer) are
 * used as they are and not asked for again. IDs without a name stay absent.
 */
export function useEntityNames(
  ids: Array<string | null | undefined>,
  known: Record<string, string> = {},
): Record<string, string> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x && !(x in known)))].sort();
  const q = useQuery({
    queryKey: ['resolve-names', wanted],
    enabled: wanted.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const out: Record<string, string> = {};
      for (let i = 0; i < wanted.length; i += RESOLVE_NAMES_MAX) {
        Object.assign(out, (await resolveNames(wanted.slice(i, i + RESOLVE_NAMES_MAX))).data.names);
      }
      return out;
    },
  });
  return { ...(q.data ?? {}), ...known };
}

/**
 * One record's name, for components that show a single reference (EntityLink
 * without a name, citations in Markdown). Requests made in the same moment are
 * collected and sent as one resolve_names call, so a page of links costs one
 * request, not one each. Outside a QueryClientProvider (some component tests)
 * nothing is fetched.
 */
const pending = new Map<string, Array<(name: string | null) => void>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  flushTimer = null;
  const batch = [...pending.entries()];
  pending.clear();
  for (let i = 0; i < batch.length; i += RESOLVE_NAMES_MAX) {
    const part = batch.slice(i, i + RESOLVE_NAMES_MAX);
    resolveNames(part.map(([id]) => id))
      .then((r) => {
        const names = r.data?.names ?? {};
        for (const [id, waiters] of part) waiters.forEach((w) => w(names[id] ?? null));
      })
      .catch(() => {
        for (const [, waiters] of part) waiters.forEach((w) => w(null));
      });
  }
}

export function loadEntityName(id: string): Promise<string | null> {
  return new Promise((resolve) => {
    const waiters = pending.get(id) ?? [];
    waiters.push(resolve);
    pending.set(id, waiters);
    flushTimer ??= setTimeout(flush, 0);
  });
}

const NO_CLIENT = new QueryClient();

/** `{ name, loading }`: name null once known to be missing. Skipped when `id` is null or `enabled` is false. */
export function useEntityName(
  id: string | null | undefined,
  enabled = true,
): { name: string | null; loading: boolean } {
  const client = useContext(QueryClientContext);
  const q = useQuery(
    {
      queryKey: ['entity-name', id ?? ''],
      queryFn: () => loadEntityName(id!),
      enabled: !!client && !!id && enabled,
      staleTime: 60_000,
    },
    client ?? NO_CLIENT,
  );
  return { name: q.data ?? null, loading: !!client && !!id && enabled && q.isLoading };
}
