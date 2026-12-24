import { useState } from 'react';
import { Box, ButtonBase, Skeleton, Stack, Typography } from '@mui/material';
import { attachmentFileUrl } from '../../api/entities';
import { UploadPendingBadge } from './UploadPendingBadge';
import { Icon, ProblemDetailsDisplay } from '../../ui';
import { useAttachmentDetail } from './use-attachment-detail';
import { AttachmentPDFViewer } from './AttachmentPDFViewer';
import { AudioPlayer } from './AudioPlayer';
import { VideoPlayer } from './VideoPlayer';
import { TranscriptViewer } from './TranscriptViewer';

export interface AttachmentSlotProps {
  /** AT-<ULID>. */
  readonly attachment_id: string;
  /**
   * Story 14.6 — passed through to `<AttachmentPDFViewer>` for the `doc`
   * branch. Source/Artifact views read `?attachment_id=AT-...&page=N` from
   * the URL and forward the page only to the matching slot.
   */
  readonly initialPage?: number;
  /** The parent's caption for this attachment (shown under image thumbnails). */
  readonly caption?: string;
  /**
   * Image attachments: show this one in the parent's main viewer. Without
   * it, the thumbnail opens the full image in a new tab.
   */
  readonly onShowImage?: (attachmentId: string) => void;
  /**
   * Render nothing for an image: the parent already shows it (the Source
   * page's viewer and filmstrip).
   */
  readonly hideImage?: boolean;
}

/**
 * Story 14.1 — kind-dispatching renderer for an Attachment reference.
 *
 * A Source's `attachments[]` carries only `{attachment_id, role?, caption?}`
 * — no `kind` discriminator on the ref (the kind lives on the Attachment
 * entity itself). This dispatcher fetches the Attachment, then routes:
 *
 *   - `doc`   → `<AttachmentPDFViewer>` (Story 14.1 — react-pdf)
 *   - `audio` → `<AudioPlayer>` (Story 14.2 — HTML5 native)
 *   - `video` → `<VideoPlayer>` (Story 14.2 — HTML5 native, no poster yet)
 *   - `text`  → `<TranscriptViewer>` (Story 14.2 — paginated <pre>)
 *   - `img` | `gedcom` | `bin`
 *             → icon + filename fallback row. (`img` rendering happens
 *               via the legacy `image_local_path` on the parent entity to
 *               avoid double-render; `gedcom`/`bin` are download-only.)
 *
 * Renders nothing visible on the loading path's first paint (small Skeleton)
 * so multi-attachment Sources don't flash empty space.
 */
export function AttachmentSlot({ attachment_id, initialPage, caption, onShowImage, hideImage }: AttachmentSlotProps) {
  const detail = useAttachmentDetail(attachment_id);
  // Story 26.4b review: a thumbnail that can't load (store offline, not cached) shows the icon.
  const [thumbFailed, setThumbFailed] = useState(false);

  if (detail.isError) {
    return (
      <Box sx={{ my: 2 }} data-testid="attachment-slot" data-attachment-id={attachment_id}>
        <ProblemDetailsDisplay error={detail.error} />
      </Box>
    );
  }

  if (detail.isLoading || !detail.data) {
    return (
      <Box sx={{ my: 2 }} data-testid="attachment-slot" data-attachment-id={attachment_id}>
        <Skeleton variant="rectangular" height={120} />
      </Box>
    );
  }

  const fm = detail.data.data.frontmatter;

  if (fm.kind === 'doc') {
    return (
      <Box data-testid="attachment-slot" data-attachment-id={attachment_id} data-kind="doc">
        <UploadPendingBadge sha256={fm.sha256} />
        <AttachmentPDFViewer
          attachment_id={attachment_id}
          {...(initialPage !== undefined ? { initialPage } : {})}
        />
      </Box>
    );
  }

  // Story 14.2 — audio / video / text get native HTML5 renderers. img,
  // gedcom, bin fall through to the icon+filename row below.
  if (fm.kind === 'audio') {
    return (
      <Box data-testid="attachment-slot" data-attachment-id={attachment_id} data-kind="audio">
        <UploadPendingBadge sha256={fm.sha256} />
        <AudioPlayer attachment_id={attachment_id} />
      </Box>
    );
  }
  if (fm.kind === 'video') {
    return (
      <Box data-testid="attachment-slot" data-attachment-id={attachment_id} data-kind="video">
        <UploadPendingBadge sha256={fm.sha256} />
        <VideoPlayer attachment_id={attachment_id} />
      </Box>
    );
  }
  if (fm.kind === 'text') {
    return (
      <Box data-testid="attachment-slot" data-attachment-id={attachment_id} data-kind="text">
        <UploadPendingBadge sha256={fm.sha256} />
        <TranscriptViewer attachment_id={attachment_id} />
      </Box>
    );
  }

  // Image, gedcom, bin fall through to the icon-plus-filename fallback row.
  // (Note: img rendering on Sources is currently driven by the legacy
  // `image_local_path` path in SourceView — when Story 14.x retires that, the
  // img branch here gains an `<img>` element. For Story 14.1 it stays as the
  // fallback row so we don't double-render images.)
  // Story 20.5 follow-up: image attachments used to be a bare file row, so a
  // Source whose scans are attachments (no legacy image_local_path) had no
  // way to view them. Show a thumbnail that opens the image.
  // Story 26.4b: by id — blob records have no local_path.
  if (fm.kind === 'img') {
    if (hideImage) return null;
    const url = attachmentFileUrl({ attachment_id: attachment_id });
    const name = fm.original_filename ?? fm.id;
    const inner = (
      <>
        {thumbFailed ? (
          <Box sx={{ width: 96, height: 72, display: 'grid', placeItems: 'center', borderRadius: 'var(--radius-sm, 4px)', flexShrink: 0, backgroundColor: 'var(--neutral-94)', color: 'var(--fg-3)' }}>
            <Icon name="broken_image" aria-hidden />
          </Box>
        ) : (
          <Box
            component="img"
            src={url}
            alt={caption ?? name}
            loading="lazy"
            onError={() => setThumbFailed(true)}
            sx={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 'var(--radius-sm, 4px)', flexShrink: 0, backgroundColor: 'var(--neutral-94)' }}
          />
        )}
        <Stack sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          {caption && (
            <Typography variant="caption" sx={{ color: 'var(--fg-2)' }}>
              {caption}
            </Typography>
          )}
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>
            {formatSizeKB(fm.size_bytes)} · {labelForKind(fm.kind)} · {fm.mime}
          </Typography>
        </Stack>
        <UploadPendingBadge sha256={fm.sha256} />
      </>
    );
    const rowSx = {
      display: 'flex',
      alignItems: 'flex-start',
      gap: 1.5,
      width: '100%',
      my: 2,
      p: 1.5,
      border: '1px solid var(--border-1, rgba(0,0,0,0.12))',
      borderRadius: 'var(--radius-md, 8px)',
      color: 'inherit',
      textDecoration: 'none',
      '&:hover': { backgroundColor: 'var(--neutral-94)' },
      '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
    } as const;
    return onShowImage ? (
      <ButtonBase
        data-testid="attachment-slot"
        data-attachment-id={attachment_id}
        data-kind="img"
        aria-label={`Show ${caption ?? name} in the viewer`}
        onClick={() => onShowImage(attachment_id)}
        sx={rowSx}
      >
        {inner}
      </ButtonBase>
    ) : (
      <Box
        component="a"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="attachment-slot"
        data-attachment-id={attachment_id}
        data-kind="img"
        aria-label={`Open ${caption ?? name}`}
        sx={rowSx}
      >
        {inner}
      </Box>
    );
  }

  return (
    <Box
      data-testid="attachment-slot"
      data-attachment-id={attachment_id}
      data-kind={fm.kind}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        my: 2,
        p: 1.5,
        border: '1px solid var(--border-1, rgba(0,0,0,0.12))',
        borderRadius: 'var(--radius-md, 8px)',
      }}
    >
      <Icon name={iconForKind(fm.kind)} />
      <Stack sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {fm.original_filename ?? fm.id}
        </Typography>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>
          {formatSizeKB(fm.size_bytes)} · {labelForKind(fm.kind)} · {fm.mime}
        </Typography>
      </Stack>
      <UploadPendingBadge sha256={fm.sha256} />
    </Box>
  );
}

/**
 * Review patch P7: defensive size formatter. Server schema guarantees
 * `size_bytes >= 1` but a server bug / partial migration could yield
 * undefined / 0 / negative / NaN — rendering "NaN KB" silently is a Rule 7
 * violation. Fall back to "— KB" for non-finite values.
 */
function formatSizeKB(sizeBytes: unknown): string {
  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return '— KB';
  }
  return `${Math.round(sizeBytes / 1024).toLocaleString()} KB`;
}

function iconForKind(kind: string): string {
  switch (kind) {
    case 'img': return 'photo';
    case 'audio': return 'audiotrack';
    case 'video': return 'videocam';
    case 'text': return 'description';
    case 'gedcom': return 'style';
    case 'bin':
    default: return 'insert_drive_file';
  }
}

function labelForKind(kind: string): string {
  switch (kind) {
    case 'img': return 'image';
    case 'audio': return 'audio';
    case 'video': return 'video';
    case 'text': return 'text / transcript';
    case 'gedcom': return 'GEDCOM';
    case 'bin':
    default: return 'binary';
  }
}
