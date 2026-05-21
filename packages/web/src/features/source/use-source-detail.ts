import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getBacklinks, getSourceById } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { BacklinksResponse } from '../backlinks/types';
import type { SourceResponse } from '../person/types';

export interface UseSourceDetailResult {
  entityQuery: UseQueryResult<ApiResult<SourceResponse>>;
  backlinksQuery: UseQueryResult<ApiResult<BacklinksResponse>>;
}

/**
 * Story 3.1 — Source detail page data.
 *
 * Two parallel queries (mirrors usePersonDetail):
 *   - `get_entity` for the Source frontmatter + body. The image renders the
 *     moment this resolves; metadata + regions paint right after.
 *   - `get_backlinks` for Persons whose evidence_refs cite this Source.
 *     Independent loading state — backlinks don't block the title/image.
 *
 * Both queries are gated on a present id string so the hook is safe to call
 * before useParams has populated.
 */
export function useSourceDetail(id: string | undefined): UseSourceDetailResult {
  const entityQuery = useQuery({
    queryKey: ['source', id] as const,
    queryFn: () => getSourceById(id!),
    enabled: typeof id === 'string' && id.length > 0,
  });
  const backlinksQuery = useQuery({
    queryKey: ['source-backlinks', id] as const,
    queryFn: () => getBacklinks(id!),
    enabled: typeof id === 'string' && id.length > 0,
  });
  return { entityQuery, backlinksQuery };
}
