import { useState } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import { attachmentFileUrl, getAttachmentThumbnailUrl } from '../../api/entities';

/**
 * Story 26.5 — a tile-sized image for an Attachment: its server thumbnail
 * (320 px, rendered once), falling back to the full image (e.g. a HEIC the
 * thumbnailer can't read), then to `fallback` (the caller's icon) when even
 * that fails (store offline, not cached).
 */
export function AttachmentThumb({
  attachmentId,
  alt,
  sx,
  fallback = null,
  testId,
}: {
  attachmentId: string;
  alt: string;
  sx?: SxProps<Theme>;
  fallback?: React.ReactNode;
  testId?: string;
}) {
  const [stage, setStage] = useState<'thumb' | 'full' | 'failed'>('thumb');
  if (stage === 'failed') return <>{fallback}</>;
  const src = stage === 'thumb' ? getAttachmentThumbnailUrl(attachmentId) : attachmentFileUrl({ attachment_id: attachmentId });
  return (
    <Box
      component="img"
      src={src}
      alt={alt}
      loading="lazy"
      data-testid={testId}
      data-stage={stage}
      onError={() => setStage((s) => (s === 'thumb' ? 'full' : 'failed'))}
      sx={sx ?? {}}
    />
  );
}
