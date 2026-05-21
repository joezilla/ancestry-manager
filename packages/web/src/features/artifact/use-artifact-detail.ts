import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getArtifactById, getBacklinks } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { BacklinksResponse } from '../backlinks/types';
import type { ArtifactResponse } from '../person/types';
import { ARTIFACT_QUERY_KEYS } from './artifact-query-keys';

export interface UseArtifactDetailResult {
  entityQuery: UseQueryResult<ApiResult<ArtifactResponse>>;
  backlinksQuery: UseQueryResult<ApiResult<BacklinksResponse>>;
}

/**
 * Story 8.4 — Artifact detail page data.
 *
 * Two parallel queries (mirrors useSourceDetail + usePersonDetail):
 *   - `get_entity` for the Artifact frontmatter + body. The title + metadata
 *     render the moment this resolves.
 *   - `get_backlinks` for any entity that references this Artifact via
 *     `[[artifact:AR-…]]` or via tag-match. Independent loading state.
 *
 * Both queries are gated on a present id string so the hook is safe to call
 * before useParams has populated.
 */
export function useArtifactDetail(id: string | undefined): UseArtifactDetailResult {
  // One id, one gate: `enabled` derives from `safeId.length` so both queries
  // see the same view of whether the id is present.
  const safeId = id ?? '';
  const enabled = safeId.length > 0;
  const entityQuery = useQuery({
    queryKey: ARTIFACT_QUERY_KEYS.detail(safeId),
    queryFn: () => getArtifactById(safeId),
    enabled,
  });
  const backlinksQuery = useQuery({
    queryKey: ARTIFACT_QUERY_KEYS.backlinks(safeId),
    queryFn: () => getBacklinks(safeId),
    enabled,
  });
  return { entityQuery, backlinksQuery };
}
