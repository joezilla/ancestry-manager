import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import { exportGedcom7, type ExportGedcom7Result } from '../../api/export-gedcom-7';
import type { ApiError} from '../../api';
import { type ApiResult } from '../../api';

/**
 * Story 7.7 — fire one GEDCOM 7 export.
 *
 * v0.5 contract: mutation function takes `void` (no args; body always `{}`).
 * Future stories that add a path-picker UI will widen the signature.
 *
 * On success, invalidates `['recent-edits']` so the Dashboard reflects the
 * new commit. Does NOT invalidate `['review-queue']` — exports do not stage.
 */
export function useExportGedcom7(): UseMutationResult<
  ApiResult<ExportGedcom7Result>,
  ApiError,
  void
> {
  const queryClient = useQueryClient();
  return useMutation<ApiResult<ExportGedcom7Result>, ApiError, void>({
    mutationFn: () => exportGedcom7(),
    onSuccess: (result) => {
      // A replayed export produced no new commit — skip the invalidation to
      // avoid a no-op `recent-edits` refetch on every retry.
      if (!result.data.replayed) {
        queryClient.invalidateQueries({ queryKey: ['recent-edits'] });
      }
    },
  });
}
