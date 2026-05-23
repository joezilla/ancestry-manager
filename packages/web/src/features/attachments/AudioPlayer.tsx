import { useState } from 'react';
import { Alert, Box, Skeleton, Typography } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { getServeAttachmentUrl } from '../../api/entities';
import { useAttachmentDetail } from './use-attachment-detail';

export interface AudioPlayerProps {
  readonly attachment_id: string;
}

function mediaErrorMessage(code: number | undefined): string {
  switch (code) {
    case 1: return 'Playback aborted before the bytes finished loading (MEDIA_ERR_ABORTED).';
    case 2: return 'Network failed while fetching the audio (MEDIA_ERR_NETWORK).';
    case 3: return 'Audio decoder failed — the bytes are corrupt or the codec is unsupported (MEDIA_ERR_DECODE).';
    case 4: return 'This browser does not support the audio codec (MEDIA_ERR_SRC_NOT_SUPPORTED).';
    default: return 'Audio playback failed for an unknown reason.';
  }
}

/**
 * Story 14.2 — Inline HTML5 audio player for Attachments with `kind === 'audio'`.
 *
 * Resolves the Attachment entity via `useAttachmentDetail` (Story 14.1 hook
 * — `staleTime: Infinity`, AbortSignal threaded), then renders a native
 * `<audio controls preload="metadata">` pointed at the ID-based serve route.
 * No library — HTML5 controls cover play/pause/seek/volume natively and
 * respect the browser's accessibility surface.
 *
 * No silent dropout: entity-fetch errors surface via `<ProblemDetailsDisplay>`
 * (Rule 7). Skeleton during load.
 */
export function AudioPlayer({ attachment_id }: AudioPlayerProps) {
  const detail = useAttachmentDetail(attachment_id);
  const [mediaError, setMediaError] = useState<string | null>(null);

  if (detail.isError) {
    return (
      <Box data-testid="audio-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <ProblemDetailsDisplay error={detail.error} />
      </Box>
    );
  }

  if (detail.isLoading || !detail.data) {
    return (
      <Box data-testid="audio-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
        <Skeleton variant="rectangular" height={64} />
      </Box>
    );
  }

  const fm = detail.data.data.frontmatter;
  const src = getServeAttachmentUrl(attachment_id);
  const ariaLabel = fm.original_filename ?? attachment_id;

  return (
    <Box data-testid="audio-player" data-attachment-id={attachment_id} sx={{ my: 2 }}>
      <Box
        component="audio"
        controls
        preload="metadata"
        src={src}
        aria-label={ariaLabel}
        sx={{ width: '100%' }}
        onError={(e: React.SyntheticEvent<HTMLAudioElement>) => {
          // Codec-unsupported / network / decode failures otherwise render a
          // non-functional widget with no diagnostic (Rule 7 violation).
          setMediaError(mediaErrorMessage(e.currentTarget.error?.code));
        }}
      />
      {mediaError && (
        <Alert severity="error" sx={{ mt: 1 }} data-testid="audio-player-error">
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
