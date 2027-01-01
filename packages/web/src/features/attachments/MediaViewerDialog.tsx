import { Badge, Box, Button, DialogContent, DialogTitle, IconButton, Typography } from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useState, type ReactNode } from 'react';
import { Icon } from '../../ui';
import { attachmentFileUrl } from '../../api/entities';
import { AttachmentSlot } from './AttachmentSlot';
import { useAttachmentDetail } from './use-attachment-detail';
import { TranscriptionPane } from './TranscriptionPane';
import { useCan } from '../../auth/use-can';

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
  // null: follow the document (open when it has a transcription); true/false: the user's choice.
  const [transcription, setTranscription] = useState<boolean | null>(null);
  const detail = useAttachmentDetail(current ?? undefined);
  const hasText = (detail.data?.data.body ?? '').trim().length > 0;
  const showText = transcription ?? hasText;
  return (
    <AppDialog
      open={current !== null}
      onClose={() => {
        setTranscription(null);
        onClose();
      }}
      maxWidth={showText ? 'xl' : side ? 'lg' : 'md'}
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
        <Viewer
          ids={ids}
          current={current}
          onNavigate={onNavigate}
          onClose={() => {
            setTranscription(null);
            onClose();
          }}
          titleFor={titleFor}
          side={side}
          showText={showText}
          onToggleText={() => setTranscription(!showText)}
        />
      )}
    </AppDialog>
  );
}

function Viewer({
  ids,
  current,
  onNavigate,
  onClose,
  titleFor,
  side,
  showText,
  onToggleText,
}: Omit<MediaViewerDialogProps, 'current'> & { current: string; showText: boolean; onToggleText: () => void }) {
  const detail = useAttachmentDetail(current);
  const canWrite = useCan('write');
  // Story 26.4b review: an image that can't load falls back to the file row.
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const fm = detail.data?.data.frontmatter;
  const body = detail.data?.data.body ?? '';
  const hasText = body.trim().length > 0;
  const i = ids.indexOf(current);
  const title = titleFor?.(current) ?? fm?.original_filename ?? current;
  return (
    <>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <Typography variant="h6" component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        {fm && (hasText || canWrite) && (
          <Button
            size="small"
            variant={showText ? 'contained' : 'text'}
            onClick={onToggleText}
            aria-pressed={showText}
            data-testid="media-viewer-transcription-toggle"
            startIcon={
              <Badge variant="dot" color="secondary" invisible={!hasText || showText}>
                <Icon name="subject" />
              </Badge>
            }
            sx={{ whiteSpace: 'nowrap' }}
          >
            {hasText ? 'Transcription' : 'Add transcription'}
          </Button>
        )}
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
      <DialogContent
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: 'minmax(0,1fr)',
            md: showText ? 'minmax(0,1.15fr) minmax(0,1fr)' : side ? 'minmax(0,1fr) 300px' : 'minmax(0,1fr)',
          },
          gap: 3,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          {fm?.kind === 'img' && current && failedImage !== current ? (
            <Box
              component="img"
              src={attachmentFileUrl({ attachment_id: current })}
              alt={title}
              onError={() => setFailedImage(current)}
              data-testid="media-viewer-image"
              sx={{ display: 'block', maxWidth: '100%', maxHeight: '75dvh', mx: 'auto', objectFit: 'contain' }}
            />
          ) : (
            <AttachmentSlot attachment_id={current} />
          )}
        </Box>
        {showText ? (
          <Box sx={{ minWidth: 0, borderLeft: { md: '1px solid var(--border-1)' }, pl: { md: 3 } }}>
            <TranscriptionPane key={current} attachmentId={current} text={body} language={fm?.transcription_language ?? null} translations={fm?.translations ?? []} />
          </Box>
        ) : (
          side && <Box sx={{ minWidth: 0 }}>{side(current)}</Box>
        )}
      </DialogContent>
    </>
  );
}
