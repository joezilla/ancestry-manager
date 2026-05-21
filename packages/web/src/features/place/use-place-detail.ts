import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getBacklinks, getPlaceById } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { BacklinksResponse } from '../backlinks/types';
import type { PlaceResponse } from '../person/types';
import { PLACE_QUERY_KEYS } from './place-query-keys';

export interface UsePlaceDetailResult {
  entityQuery: UseQueryResult<ApiResult<PlaceResponse>>;
  backlinksQuery: UseQueryResult<ApiResult<BacklinksResponse>>;
}

/**
 * Story 8.4 — Place detail page data.
 *
 * Two parallel queries (mirrors useSourceDetail + usePersonDetail):
 *   - `get_entity` for the Place frontmatter (name history, hierarchy,
 *     coordinates) + body.
 *   - `get_backlinks` for any entity that references this Place via
 *     `[[place:PL-…]]` or via tag-match. Independent loading state.
 *
 * Both queries are gated on a present id string so the hook is safe to call
 * before useParams has populated.
 */
export function usePlaceDetail(id: string | undefined): UsePlaceDetailResult {
  // One id, one gate: `enabled` derives from `safeId.length` so both queries
  // see the same view of whether the id is present.
  const safeId = id ?? '';
  const enabled = safeId.length > 0;
  const entityQuery = useQuery({
    queryKey: PLACE_QUERY_KEYS.detail(safeId),
    queryFn: () => getPlaceById(safeId),
    enabled,
  });
  const backlinksQuery = useQuery({
    queryKey: PLACE_QUERY_KEYS.backlinks(safeId),
    queryFn: () => getBacklinks(safeId),
    enabled,
  });
  return { entityQuery, backlinksQuery };
}
