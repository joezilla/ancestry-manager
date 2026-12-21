import { Box, Dialog, DialogContent, DialogTitle, IconButton, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Icon } from '../../ui';
import { getAttachmentUrl } from '../../api/entities';
import { AttachmentSlot } from './AttachmentSlot';
import { useAttachmentDetail } from './use-attachment-detail';

/**
 * Story 21.5/21.6 — the media viewer shared by fact cards and the person
 * Gallery: images full size, other kinds in the attachment viewer (PDF,
 * audio, video, transcript). Previous/next with buttons or ← →. An optional
 * side panel shows details and actions for the item on screen.
 */
export interface MediaViewerDialogProps {
  ids: readonly string[];
  /** The id on screen, or null when closed. */
  current: string | null;
  onNavigate: (id: string) => void;
  onClose: () => void;
  /** Title override (e.g. the caption); defaults to the file name. */
  titleFor?: ((id: string) => string | undefined) | undefined;
  side?: ((id: string) => ReactNode) | undefined;
}

export function MediaViewerDialog({ ids, current, onNavigate, onClose, titleFor, side }: MediaViewerDialogProps) {
  return (
    <Dialog
      open={current !== null}
      onClose={onClose}
      maxWidth={side ? 'lg' : 'md'}
      fullWidth
      onKeyDown={(e) => {
        if (current === null || ids.length < 2) return;
        const target = e.target as HTMLElement;
        if (target.closest('input, textarea, [contenteditable="true"]')) return;
        const i = ids.indexOf(current);
        if (e.key === 'ArrowLeft') onNavigate(ids[(i - 1 + ids.length) % ids.length]!);
        if (e.key === 'ArrowRight') onNavigate(ids[(i + 1) % ids.length]!);
      }}
    >
      {current !== null && (
        <Viewer ids={ids} current={current} onNavigate={onNavigate} onClose={onClose} titleFor={titleFor} side={side} />
      )}
    </Dialog>
  );
}

function Viewer({
  ids,
  current,
  onNavigate,
  onClose,
  titleFor,
  side,
}: Omit<MediaViewerDialogProps, 'current'> & { current: string }) {
  const detail = useAttachmentDetail(current);
  const fm = detail.data?.data.frontmatter;
  const i = ids.indexOf(current);
  const title = titleFor?.(current) ?? fm?.original_filename ?? current;
  return (
    <>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <Typography variant="h6" component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        {ids.length > 1 && (
          <>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontVariantNumeric: 'tabular-nums' }}>
              {i + 1} of {ids.length}
            </Typography>
            <IconButton aria-label="Previous media" onClick={() => onNavigate(ids[(i - 1 + ids.length) % ids.length]!)}>
              <Icon name="chevron_left" />
            </IconButton>
            <IconButton aria-label="Next media" onClick={() => onNavigate(ids[(i + 1) % ids.length]!)}>
              <Icon name="chevron_right" />
            </IconButton>
          </>
        )}
        <IconButton aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </IconButton>
      </DialogTitle>
      <DialogContent sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: side ? 'minmax(0,1fr) 300px' : 'minmax(0,1fr)' }, gap: 3 }}>
        <Box sx={{ minWidth: 0 }}>
          {fm?.kind === 'img' && typeof fm.local_path === 'string' ? (
            <Box
              component="img"
              src={getAttachmentUrl(fm.local_path)}
              alt={title}
              data-testid="media-viewer-image"
              sx={{ display: 'block', maxWidth: '100%', maxHeight: '75vh', mx: 'auto', objectFit: 'contain' }}
            />
          ) : (
            <AttachmentSlot attachment_id={current} />
          )}
        </Box>
        {side && <Box sx={{ minWidth: 0 }}>{side(current)}</Box>}
      </DialogContent>
    </>
  );
}
