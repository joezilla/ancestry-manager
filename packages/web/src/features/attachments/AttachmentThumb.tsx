import { useState } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import { attachmentFileUrl, getAttachmentThumbnailUrl } from '../../api/entities';
import { BRANCH_PARAM } from '../../branch/branch-store';

/** A server URL read on main, whatever branch is viewed (a record the viewed branch deleted). */
function onMain(url: string): string {
  const u = new URL(url, 'http://local');
  u.searchParams.delete(BRANCH_PARAM);
  return u.pathname + u.search;
}

/**
 * A tile-sized image for an Attachment: its server thumbnail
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
  fromMain = false,
}: {
  attachmentId: string;
  /** Read main's copy (a photo the viewed branch deleted). */
  fromMain?: boolean;
  alt: string;
  sx?: SxProps<Theme>;
  fallback?: React.ReactNode;
  testId?: string;
}) {
  // The stage belongs to one attachment: a tile reused for another one starts again at its thumbnail.
  const [state, setState] = useState<{ id: string; stage: 'thumb' | 'full' | 'failed' }>({ id: attachmentId, stage: 'thumb' });
  const stage = state.id === attachmentId ? state.stage : 'thumb';
  const setStage = (next: (s: 'thumb' | 'full' | 'failed') => 'thumb' | 'full' | 'failed') => setState({ id: attachmentId, stage: next(stage) });
  if (stage === 'failed') return <>{fallback}</>;
  const url = stage === 'thumb' ? getAttachmentThumbnailUrl(attachmentId) : attachmentFileUrl({ attachment_id: attachmentId });
  const src = fromMain ? onMain(url) : url;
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
