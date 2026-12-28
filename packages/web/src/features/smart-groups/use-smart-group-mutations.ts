import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import {
  createSmartGroup,
  deleteSmartGroup,
  updateSmartGroup,
  type CreateSmartGroupArgs,
  type CreateSmartGroupResponse,
  type DeleteSmartGroupResponse,
  type UpdateSmartGroupArgs,
  type UpdateSmartGroupResponse,
} from '../../api/smart-groups';
import type { ApiError } from '../../api';

/**
 * Story 8.2 — TanStack mutations for create/update/delete Smart Group.
 *
 * Each mutation invalidates the `['smart-groups']` key tree so the sidebar
 * list + any open list page refresh. Update + delete additionally invalidate
 * the per-id detail key so an open `/smart-groups/<id>` page reloads.
 *
 * Per project-context.md Framework Rules: optimistic updates are NOT used
 * (Smart Group writes don't fall under the surety / approve-reject exception).
 */

export function useCreateSmartGroup(): UseMutationResult<
  CreateSmartGroupResponse,
  ApiError,
  CreateSmartGroupArgs
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args) => {
      const r = await createSmartGroup(args);
      return r.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['smart-groups'], exact: false });
      // Story 8.5: invalidate inline embeds so newly-created Smart Groups
      // resolve in any embed directive that references their (newly-derived)
      // slug.
      qc.invalidateQueries({ queryKey: ['smart-group-embed'], exact: false });
    },
  });
}

export function useUpdateSmartGroup(
  id: string,
): UseMutationResult<UpdateSmartGroupResponse, ApiError, UpdateSmartGroupArgs> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args) => {
      const r = await updateSmartGroup(id, args);
      return r.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['smart-groups'], exact: false });
      qc.invalidateQueries({ queryKey: ['smart-groups', 'detail', id] });
      // Story 8.5: a rename changes the SG's derived slug; invalidate all
      // embeds so the new slug resolves and the old slug starts surfacing
      // "not_found" (if it has no other SG matching it).
      qc.invalidateQueries({ queryKey: ['smart-group-embed'], exact: false });
    },
  });
}

export function useDeleteSmartGroup(
  id: string,
): UseMutationResult<DeleteSmartGroupResponse, ApiError, void> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const r = await deleteSmartGroup(id);
      return r.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['smart-groups'], exact: false });
      qc.invalidateQueries({ queryKey: ['smart-groups', 'detail', id] });
      // Story 8.5: a delete should flip any matching embed from `found` to
      // `not_found` on the next render.
      qc.invalidateQueries({ queryKey: ['smart-group-embed'], exact: false });
    },
  });
}
