import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  listSmartGroups,
  type ListSmartGroupsArgs,
  type ListSmartGroupsResponse,
} from '../../api/smart-groups';
import type { ApiError } from '../../api';

const STALE_TIME_MS = 30_000;

/**
 * Fetch the saved-Smart-Groups list.
 *
 * Powers both the left-rail sidebar (`<SmartGroupSidebar>`) and the
 * `/smart-groups` list page. `staleTime: 30s` matches the discipline.
 * Mutations (create/update/delete) invalidate the `['smart-groups']` key
 * tree, so the sidebar refreshes immediately after a save.
 */
export function useSmartGroupList(
  args: ListSmartGroupsArgs = {},
): UseQueryResult<ListSmartGroupsResponse, ApiError> {
  return useQuery<ListSmartGroupsResponse, ApiError>({
    queryKey: ['smart-groups', 'list', args],
    queryFn: async ({ signal }) => {
      const r = await listSmartGroups(args, { signal });
      return r.data;
    },
    staleTime: STALE_TIME_MS,
  });
}
