import { Box, ButtonBase, Dialog, DialogContent, DialogTitle, IconButton, Typography } from '@mui/material';
import { useState } from 'react';
import { Icon } from '../../ui';
import { getAttachmentUrl } from '../../api/entities';
import { AttachmentSlot, useAttachmentDetail } from '../attachments';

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
      <Dialog open={open !== null} onClose={() => setOpen(null)} maxWidth="md" fullWidth>
        {open && <MediaViewer ids={ids} current={open} onNavigate={setOpen} onClose={() => setOpen(null)} />}
      </Dialog>
    </>
  );
}

function MediaThumb({ id, onOpen }: { id: string; onOpen: () => void }) {
  const detail = useAttachmentDetail(id);
  const fm = detail.data?.data.frontmatter;
  const name = fm?.original_filename ?? id;
  const isImg = fm?.kind === 'img' && typeof fm.local_path === 'string';
  return (
    <ButtonBase
      onClick={onOpen}
      aria-label={`Open ${name}`}
      title={name}
      data-testid={`fact-media-${id}`}
      sx={{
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
      {isImg ? (
        <Box component="img" src={getAttachmentUrl(fm!.local_path)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      ) : (
        <Icon name={fm?.kind === 'doc' ? 'description' : fm?.kind === 'audio' ? 'graphic_eq' : fm?.kind === 'video' ? 'movie' : 'attach_file'} aria-hidden />
      )}
    </ButtonBase>
  );
}

function MediaViewer({
  ids,
  current,
  onNavigate,
  onClose,
}: {
  ids: readonly string[];
  current: string;
  onNavigate: (id: string) => void;
  onClose: () => void;
}) {
  const detail = useAttachmentDetail(current);
  const fm = detail.data?.data.frontmatter;
  const i = ids.indexOf(current);
  return (
    <>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <Typography variant="h6" component="span" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {fm?.original_filename ?? current}
        </Typography>
        {ids.length > 1 && (
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            {i + 1} of {ids.length}
          </Typography>
        )}
        {ids.length > 1 && (
          <>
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
      <DialogContent>
        {fm?.kind === 'img' && typeof fm.local_path === 'string' ? (
          <Box
            component="img"
            src={getAttachmentUrl(fm.local_path)}
            alt={fm.original_filename ?? ''}
            sx={{ display: 'block', maxWidth: '100%', maxHeight: '75vh', mx: 'auto', objectFit: 'contain' }}
          />
        ) : (
          <AttachmentSlot attachment_id={current} />
        )}
      </DialogContent>
    </>
  );
}
