import { Box, ButtonBase, Typography } from '@mui/material';
import { useState } from 'react';
import { Icon } from '../../ui';
import { attachmentFileUrl } from '../../api/entities';
import { UploadPendingBadge } from '../attachments/UploadPendingBadge';
import { MediaViewerDialog, useAttachmentDetail } from '../attachments';

/**
 * Story 21.5 — media attached to a fact or event (conclusion.attachment_ids):
 * a "N media" badge with small thumbnails for images and an icon for other
 * kinds. Clicking opens a viewer: images full size, other kinds in the
 * existing attachment viewer (PDF, audio, video, transcript).
 */
export function FactMedia({ ids }: { ids: readonly string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (ids.length === 0) return null;
  return (
    <>
      <Box
        data-testid="fact-media"
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}
      >
        <Typography
          component="span"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, fontSize: 'var(--text-label)', color: 'var(--fg-3)', '& .material-symbols-rounded': { fontSize: 15 } }}
        >
          <Icon name="photo_library" aria-hidden />
          {ids.length} media
        </Typography>
        {ids.slice(0, 4).map((id) => (
          <MediaThumb key={id} id={id} onOpen={() => setOpen(id)} />
        ))}
        {ids.length > 4 && (
          <ButtonBase
            onClick={() => setOpen(ids[4]!)}
            sx={{ px: 0.75, borderRadius: 999, fontSize: 'var(--text-label)', color: 'var(--accent)' }}
          >
            +{ids.length - 4}
          </ButtonBase>
        )}
      </Box>
      <MediaViewerDialog ids={ids} current={open} onNavigate={setOpen} onClose={() => setOpen(null)} />
    </>
  );
}

function MediaThumb({ id, onOpen }: { id: string; onOpen: () => void }) {
  const detail = useAttachmentDetail(id);
  const fm = detail.data?.data.frontmatter;
  const name = fm?.original_filename ?? id;
  // Story 26.4b: by id — blob records have no local_path; an image that can't
  // load (store offline and not cached) falls back to the icon.
  const [imgFailed, setImgFailed] = useState(false);
  const isImg = fm?.kind === 'img' && !imgFailed;
  return (
    <ButtonBase
      onClick={onOpen}
      aria-label={`Open ${name}`}
      title={name}
      data-testid={`fact-media-${id}`}
      sx={{
        position: 'relative',
        width: 32,
        height: 32,
        borderRadius: 'var(--radius-sm, 4px)',
        overflow: 'hidden',
        backgroundColor: 'var(--neutral-94)',
        color: 'var(--fg-2)',
        '&:hover': { boxShadow: '0 0 0 2px var(--primary-80)' },
        '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
        '& .material-symbols-rounded': { fontSize: 18 },
      }}
    >
      <UploadPendingBadge sha256={fm?.sha256} overlay small />
      {isImg ? (
        <Box component="img" src={attachmentFileUrl({ attachment_id: id })} alt="" onError={() => setImgFailed(true)} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      ) : (
        <Icon name={fm?.kind === 'img' ? 'broken_image' : fm?.kind === 'doc' ? 'description' : fm?.kind === 'audio' ? 'graphic_eq' : fm?.kind === 'video' ? 'movie' : 'attach_file'} aria-hidden />
      )}
    </ButtonBase>
  );
}
