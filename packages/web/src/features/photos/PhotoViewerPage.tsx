import { Box, Button, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { ChangeMark } from '../../ui/ChangeMark';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Link } from '../../ui/Link';
import { useNavigate } from '../../ui/useAppNavigate';
import { Icon, ProblemDetailsDisplay } from '../../ui';
import { getAlbum, getPhoto, photoKeys, updatePhoto, type Region } from '../../api/photos';
import { useCan } from '../../auth/use-can';
import { PhotoStage, type Side } from './PhotoStage';
import { PhotoDetailsPanel } from './PhotoDetailsPanel';
import { MissingRecord, isNotFoundError } from '../../branch/MissingRecord';

/**
 * Epic 24 — one photo, full page: the picture on a dark stage (flip it with
 * F, ← → for the previous/next photo in the album, T to tag people, Esc
 * back to the album) and its details on the right.
 * Routes: /albums/:albumId/photos/:photoId and /photos/:photoId.
 */
export function PhotoViewerPage() {
  const { albumId, photoId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [side, setSide] = useState<Side>('front');
  const [sideBySide, setSideBySide] = useState(false);
  const [tagging, setTagging] = useState(false);
  const canWrite = useCan('write');
  const [highlight, setHighlight] = useState<string | null>(null);
  const q = useQuery({ queryKey: photoKeys.photo(photoId!), queryFn: ({ signal }) => getPhoto(photoId!, { signal }), enabled: !!photoId });
  const album = useQuery({ queryKey: photoKeys.album(albumId ?? ''), queryFn: ({ signal }) => getAlbum(albumId!, { signal }), enabled: !!albumId });

  const ids = album.data?.data.photos.map((p) => p.id) ?? [];
  const i = photoId ? ids.indexOf(photoId) : -1;
  const prev = i > 0 ? ids[i - 1] : undefined;
  const next = i >= 0 && i < ids.length - 1 ? ids[i + 1] : undefined;
  // Stepping through an album refines the same view: replace, so Back leaves the viewer
  // instead of walking back through every photo (docs/ui/ui-rules.md §2.4).
  const go = useCallback((id: string | undefined) => id && navigate(`/albums/${albumId}/photos/${id}`, { replace: true }), [albumId, navigate]);
  const hasBack = !!q.data?.data.photo.back;

  useEffect(() => {
    setSide('front');
    setTagging(false);
  }, [photoId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('input, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="dialog"], [role="presentation"]')) return;
      if (e.key === 'f' || e.key === 'F') setSide((s) => (s === 'front' ? 'back' : 'front'));
      else if ((e.key === 't' || e.key === 'T') && canWrite) {
        setTagging((x) => !x);
        setSide('front');
      }
      else if (e.key === 'ArrowLeft') go(prev);
      else if (e.key === 'ArrowRight') go(next);
      else if (e.key === 'Escape' && albumId) navigate(`/albums/${albumId}`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prev, next, go, albumId, navigate, canWrite]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: photoKeys.photo(photoId!) });
    await qc.invalidateQueries({ queryKey: ['albums'] });
  };
  const onTag = async (f: { region: Region; person_id?: string; label?: string }) => {
    await updatePhoto({ photo_id: photoId!, people_add: [f] });
    await refresh();
  };
  const onEditFace = async (faceId: string, change: { person_id?: string | null; label?: string | null } | 'remove') => {
    if (change === 'remove') await updatePhoto({ photo_id: photoId!, people_remove: [faceId] });
    else await updatePhoto({ photo_id: photoId!, people_update: [{ id: faceId, ...change }] });
    await refresh();
  };

  const d = q.data?.data;
  const viewer = (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 400px' }, minHeight: 'calc(100dvh - 60px)' }} data-testid="photo-viewer">
      <Box sx={{ backgroundColor: '#1d1c1a', color: '#eee', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <Button
            component={Link}
            to={albumId ? `/albums/${albumId}` : '/albums'}
            startIcon={<Icon name="arrow_back" />}
            sx={{ color: '#ddd', textTransform: 'none' }}
          >
            {album.data?.data.album.title ?? 'Albums'}
          </Button>
          {ids.length > 0 && i >= 0 && (
            <Typography variant="caption" sx={{ color: '#999' }}>
              {i + 1} of {ids.length}
            </Typography>
          )}
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={0.5}>
            {canWrite && <ToolButton icon="face" label={tagging ? 'Done tagging (T)' : 'Tag people (T)'} active={tagging} onClick={() => (setTagging((x) => !x), setSide('front'))} testId="photo-tag-toggle" />}
            <ToolButton icon="flip" label={side === 'front' ? 'Show the back (F)' : 'Show the front (F)'} active={side === 'back'} onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))} testId="photo-flip-button" disabled={sideBySide} />
            {hasBack && <ToolButton icon="view_column_2" label="Front and back side by side" active={sideBySide} onClick={() => setSideBySide((x) => !x)} testId="photo-side-by-side-toggle" />}
            <ToolButton icon="chevron_left" label="Previous (←)" onClick={() => go(prev)} disabled={!prev} />
            <ToolButton icon="chevron_right" label="Next (→)" onClick={() => go(next)} disabled={!next} />
          </Stack>
        </Box>
        <Box sx={{ flex: 1, p: { xs: 2, md: 4 }, display: 'grid', placeItems: 'center', minHeight: 0 }}>
          {q.isError ? (
            <ProblemDetailsDisplay error={q.error} />
          ) : !d ? (
            <Skeleton variant="rectangular" width={560} height={420} sx={{ bgcolor: 'rgba(255,255,255,0.08)' }} />
          ) : (
            <PhotoStage photo={d.photo} side={side} sideBySide={sideBySide} tagging={canWrite && tagging && side === 'front'} highlight={highlight} onHighlight={setHighlight} onTag={onTag} onEditFace={onEditFace} />
          )}
        </Box>
        {canWrite && tagging && (
          <Typography variant="caption" sx={{ textAlign: 'center', color: '#bbb', pb: 2 }}>
            Drag a box around a face, then say who it is. Click a box to change or remove it.
          </Typography>
        )}
      </Box>
      <Box sx={{ borderLeft: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)', p: 3, overflowY: 'auto', maxHeight: { lg: 'calc(100dvh - 60px)' } }}>
        {d ? (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1, rowGap: 0.5, mb: 2 }}>
              <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-title)', lineHeight: 1.2 }}>
                {d.photo.display_name}
              </Typography>
              <ChangeMark id={d.photo.id} focusable testId="record-change-mark" />
            </Box>
            <PhotoDetailsPanel detail={d} highlight={highlight} onHighlight={setHighlight} onShowBack={() => (setSideBySide(false), setSide('back'))} />
          </>
        ) : (
          <Skeleton variant="rectangular" height={400} />
        )}
      </Box>
    </Box>
  );
  // Off main, a photo the branch deleted (or main added later) says so instead of "not found".
  if (q.isError && isNotFoundError(q.error)) {
    // The viewer's way back stays above the deleted page.
    const chrome = (
      <Box sx={{ px: { xs: 1.5, sm: 2 }, pt: 1 }}>
        <Button component={Link} to={albumId ? `/albums/${albumId}` : '/albums'} startIcon={<Icon name="arrow_back" />} sx={{ textTransform: 'none', minHeight: 44 }} data-testid="photo-missing-back">
          {album.data?.data.album.title ?? 'Albums'}
        </Button>
      </Box>
    );
    return <MissingRecord id={photoId} fallback={viewer} chrome={chrome} />;
  }
  return viewer;
}

function ToolButton({ icon, label, onClick, active, disabled, testId }: { icon: string; label: string; onClick: () => void; active?: boolean; disabled?: boolean; testId?: string }) {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          disabled={disabled}
          data-testid={testId}
          sx={{ color: active ? '#1d1c1a' : '#ddd', backgroundColor: active ? '#e3f1ea' : 'transparent', '&:hover': { backgroundColor: active ? '#cce6da' : 'rgba(255,255,255,0.08)' }, '&.Mui-disabled': { color: '#555' } }}
        >
          <Icon name={icon} />
        </IconButton>
      </span>
    </Tooltip>
  );
}
