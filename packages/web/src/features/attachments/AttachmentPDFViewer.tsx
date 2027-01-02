import { useMemo } from 'react';
import { Box, Skeleton } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { attachmentFileUrl } from '../../api/entities';
import { useAttachmentDetail } from './use-attachment-detail';
import { LazyPDFViewer as PDFViewer } from './LazyPDFViewer';

export interface AttachmentPDFViewerProps {
  /** AT-<ULID> — fetched via `useAttachmentDetail`. */
  readonly attachment_id: string;
  /** Forwarded to `<PDFViewer>` — default 'fit-width'. */
  readonly initialZoom?: 'fit-width' | '50' | '100';
  /** Forwarded to `<PDFViewer>` — caps viewer height (e.g., modal preview). */
  readonly maxHeight?: number | string;
  /**
   * Story 14.6 — initial page-number to display. Defaults to 1. Used by
   * SourceView / ArtifactView when the URL carries
   * `?attachment_id=AT-...&page=N` (from a search-result deep-link).
   * Clamped to numPages once the document loads.
   */
  readonly initialPage?: number;
}

/**
 * Story 14.1 — entity-resolving wrapper around `<PDFViewer>`.
 *
 * Fetches the Attachment entity, constructs the bytes URL via the existing
 * `/api/attachment` route, then delegates rendering to `<PDFViewer>`. Use
 * this surface when you have an `attachment_id` (e.g., from a Source's
 * `attachments[]` ref). When you have the File/Blob in memory (e.g., in the
 * SourceUploadModal pre-upload), pass it to `<PDFViewer file={...}>`
 * directly — no need to upload first.
 */
export function AttachmentPDFViewer({
  attachment_id,
  initialZoom,
  maxHeight,
  initialPage,
}: AttachmentPDFViewerProps) {
  const detail = useAttachmentDetail(attachment_id);

  // Story 14.1 pitfall #4: stabilize the URL string reference so PDFViewer's
  // `useMemo(stableFile)` doesn't see a new reference each render.
  // Story 26.4b: by id once the record is loaded — blob records have no
  // local_path (the path-based URL left the Skeleton up forever for them).
  const loaded = detail.data !== undefined;
  const fileUrl = useMemo<string | null>(() => (loaded ? attachmentFileUrl({ attachment_id: attachment_id }) : null), [loaded, attachment_id]);

  if (detail.isError) {
    return (
      <Box data-testid="pdf-viewer" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={detail.error} />
      </Box>
    );
  }

  if (detail.isLoading || fileUrl === null || !detail.data) {
    return (
      <Box data-testid="pdf-viewer" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={600} />
      </Box>
    );
  }

  // Review patch P9: pass the server-known page_count when available so
  // PDFViewer's toolbar / Next-button enable/disable resolve on first paint
  // instead of waiting for the worker's onLoadSuccess.
  const initialNumPages = detail.data.data.frontmatter.page_count;

  return (
    <PDFViewer
      file={fileUrl}
      {...(initialZoom !== undefined ? { initialZoom } : {})}
      {...(maxHeight !== undefined ? { maxHeight } : {})}
      {...(initialNumPages !== undefined ? { initialNumPages } : {})}
      {...(initialPage !== undefined ? { initialPage } : {})}
      data-attachment-id={attachment_id}
    />
  );
}
