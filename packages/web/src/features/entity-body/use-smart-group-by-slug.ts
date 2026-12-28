import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  getSmartGroupBySlug,
  type SmartGroupDetail,
} from '../../api/smart-groups';
import type { ApiError } from '../../api';

const STALE_TIME_MS = 30_000;

/**
 * Story 8.5 — discriminated-union result of resolving an embed slug to a
 * Smart Group. The kinds map 1:1 to AC #6's three broken-reference cases plus
 * the happy path:
 *   - `found`     → render the SG's results inline (success path)
 *   - `not_found` → render "Embed not found: <slug>" Alert (AC #6)
 *   - `ambiguous` → render "Embed ambiguous: <slug> matches N Smart Groups"
 *                   Alert (AC #6). Carries `count` so the Alert can show N.
 *
 * Network/5xx errors are NOT collapsed into `not_found`; they bubble up via
 * TanStack Query's `error` state so the embed component can show a separate
 * ProblemDetailsDisplay. This preserves Rule 7 — no silent autocorrect.
 */
export type SmartGroupBySlugResult =
  | { kind: 'found'; detail: SmartGroupDetail }
  | { kind: 'not_found' }
  | { kind: 'ambiguous'; count: number };

/**
 * Story 8.5 — fetch the Smart Group(s) matching a slug.
 *
 * Query key `['smart-group-embed', slug]` — invalidated by Smart Group
 * mutations (Task 4) and shared across multiple `<SmartGroupEmbed>` instances
 * that reference the same slug (TanStack Query deduplication).
 *
 * `staleTime: 30s` mirrors `useSmartGroupDetail`. Corpus-change invalidation
 * passes through the staleTime path — tighter invalidation (SSE / explicit
 * cache busting on entity writes) is a future story.
 */
export function useSmartGroupBySlug(
  slug: string | undefined,
): UseQueryResult<SmartGroupBySlugResult, ApiError> {
  return useQuery<SmartGroupBySlugResult, ApiError>({
    queryKey: ['smart-group-embed', slug ?? ''] as const,
    queryFn: async ({ signal }) => {
      if (!slug || slug.length === 0) {
        throw new Error('useSmartGroupBySlug: slug is required');
      }
      const r = await getSmartGroupBySlug(slug, { signal });
      const { rows, match_count } = r.data;
      if (match_count === 0) return { kind: 'not_found' };
      if (match_count === 1) {
        // Story 8.5 review patch P4: defensive — match_count says one match,
        // but rows[0] is empty (malformed/desynced server response). Treat as
        // not_found rather than silently falling into the ambiguous branch
        // (which would render "matches 1 Smart Groups", a confusing message).
        if (rows[0] === undefined) return { kind: 'not_found' };
        return { kind: 'found', detail: rows[0] };
      }
      return { kind: 'ambiguous', count: match_count };
    },
    enabled: typeof slug === 'string' && slug.length > 0,
    staleTime: STALE_TIME_MS,
  });
}
