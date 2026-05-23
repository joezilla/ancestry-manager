import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getAttachmentTextContent } from '../../api/entities';

/**
 * Story 14.2 — fetch the text body of an Attachment (kind === 'text') for
 * `<TranscriptViewer>`. Mirrors `useAttachmentDetail`'s `staleTime: Infinity`
 * + AbortSignal threading: Attachment binaries are immutable after upload
 * (modification → new AT-ULID), so the response cache lives forever.
 *
 * Returns the text content as a string, or an Error in `isError`. Caller
 * surfaces via `<ProblemDetailsDisplay>` (the Error shape is normalized
 * upstream by that component).
 */
export function useTranscriptText(
  attachment_id: string | undefined,
): UseQueryResult<string> {
  const safeId = attachment_id ?? '';
  const enabled = safeId.length > 0;
  return useQuery({
    queryKey: ['attachment-text', safeId] as const,
    queryFn: ({ signal }) => getAttachmentTextContent(safeId, { signal }),
    enabled,
    staleTime: Infinity,
  });
}
