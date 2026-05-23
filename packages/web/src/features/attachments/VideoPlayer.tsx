import { useState } from 'react';
import { Alert, Box, Skeleton, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { getServeAttachmentUrl } from '../../api/entities';
import { useAttachmentDetail } from './use-attachment-detail';

export interface VideoPlayerProps {
  readonly attachment_id: string;
}

function mediaErrorMessage(code: number | undefined): string {
  switch (code) {
    case 1: return 'Playback aborted before the bytes finished loading (MEDIA_ERR_ABORTED).';
    case 2: return 'Network failed while fetching the video (MEDIA_ERR_NETWORK).';
    case 3: return 'Video decoder failed — the bytes are corrupt or the codec is unsupported (MEDIA_ERR_DECODE).';
    case 4: return 'This browser does not support the video codec (MEDIA_ERR_SRC_NOT_SUPPORTED).';
    default: return 'Video playback failed for an unknown reason.';
  }
}

/**
 * Story 14.2 — Inline HTML5 video player for Attachments with `kind === 'video'`.
 *
 * Resolves the Attachment entity via `useAttachmentDetail`, then renders a
 * native `<video controls preload="metadata">` pointed at the ID-based serve
 * route. The wrapper applies CSS `aspect-ratio` driven by the entity's
 * `width_px` / `height_px` so the video element reserves space before
 * metadata loads (no layout shift). When those fields are missing (e.g.,
 * pre-Story-14.4 uploads that didn't run ffprobe), falls back to 16:9.
 *
 * No poster in v0.5 — Story 14.4 ships ffprobe + poster extraction.
 */
export function VideoPlayer({ attachment_id }: VideoPlayerProps) {
  const detail = useAttachmentDetail(attachment_id);
  const [mediaError, setMediaError] = useState<string | null>(null);

  if (detail.isError) {
    return (
      <Box data-testid="video-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={detail.error} />
      </Box>
    );
  }

  if (detail.isLoading || !detail.data) {
    return (
      <Box data-testid="video-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={360} />
      </Box>
    );
  }

  const fm = detail.data.data.frontmatter;
  const src = getServeAttachmentUrl(attachment_id);
  const ariaLabel = fm.original_filename ?? attachment_id;

  // Compute aspect ratio. Use width/height when both > 0; fall back to 16:9.
  const hasNaturalDims =
    typeof fm.width_px === 'number' &&
    fm.width_px > 0 &&
    typeof fm.height_px === 'number' &&
    fm.height_px > 0;
  const aspectRatio = hasNaturalDims ? `${fm.width_px} / ${fm.height_px}` : '16 / 9';

  return (
    <Box data-testid="video-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
      <Box
        data-aspect-ratio={aspectRatio}
        sx={{
          aspectRatio,
          width: '100%',
          maxWidth: 800,
          backgroundColor: 'var(--neutral-95, #f5f5f5)',
        }}
      >
        <Box
          component="video"
          controls
          preload="metadata"
          src={src}
          aria-label={ariaLabel}
          sx={{ width: '100%', height: '100%' }}
          onError={(e: React.SyntheticEvent<HTMLVideoElement>) => {
            setMediaError(mediaErrorMessage(e.currentTarget.error?.code));
          }}
        />
      </Box>
      {mediaError && (
        <Alert severity="error" sx={{ mt: 1 }} data-testid="video-player-error">
          {mediaError}
        </Alert>
      )}
      {fm.original_filename && (
        <Typography
          variant="caption"
          sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)', display: 'block', mt: 0.5 }}
        >
          {fm.original_filename}
        </Typography>
      )}
    </Box>
  );
}
