import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getAttachmentEntity } from '../../api/entities';
import type { ApiResult } from '../../api';
import type { AttachmentResponse } from './types';

/**
 * Story 14.1 — fetch one Attachment entity by AT-<ULID>.
 *
 * Powers `<PDFViewer>`, `<AttachmentSlot>`, and (future Story 14.2) audio /
 * video / transcript renderers. The Attachment entity carries `kind`,
 * `mime`, `size_bytes` (and `local_path` for git records) — the renderer
 * dispatches on kind and builds the bytes URL from the id
 * (`getServeAttachmentUrl`, Story 26.4b: blob records have no path).
 *
 * No `staleTime` configured: Attachment entities are **immutable** after
 * upload — once created, their `kind` / `mime` / bytes never change
 * (the only mutating operation is delete, and a deleted Attachment surfaces
 * as a 404 on the next fetch, which TanStack surfaces via `isError`).
 *
 * `enabled` gate: empty/undefined `id` skips the fetch so the hook is safe
 * to call before a route param has populated (mirrors `useArtifactDetail`).
 */
export function useAttachmentDetail(
  id: string | undefined,
): UseQueryResult<ApiResult<AttachmentResponse>> {
  const safeId = id ?? '';
  const enabled = safeId.length > 0;
  return useQuery({
    queryKey: ['attachment', safeId] as const,
    // Review patch P5: thread TanStack's AbortSignal into the fetch so
    // in-flight Attachment fetches abort on unmount / query cancellation.
    queryFn: ({ signal }) => getAttachmentEntity(safeId, { signal }),
    enabled,
    // Review patch P4: Attachment entities are immutable after upload
    // (`local_path` / `kind` / `mime` never change; only delete mutates,
    // which surfaces as a 404 on next fetch via `isError`). Infinity
    // staleTime avoids needless refetches on mount/focus/reconnect.
    staleTime: Infinity,
  });
}
