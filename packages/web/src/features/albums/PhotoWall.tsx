import { Box, Button, Checkbox, Tooltip, Typography } from '@mui/material';
import { useState, type ReactNode } from 'react';
import { Link } from '../../ui/Link';
import { Icon, formatDateText } from '../../ui';
import { imageRefUrl, type LibraryPhoto } from '../../api/photos';
import { AttachmentThumb } from '../attachments/AttachmentThumb';
import { UploadPendingBadge } from '../attachments/UploadPendingBadge';
import { aspect } from './library';
import { CHANGE_MARK_STYLES, phraseInLabel, useChangeMarker } from '../../ui/ChangeMark';
import type { ChangeStatus } from '../../api/diff';

/**
 * Albums redesign — photos edge to edge in rows of even height, each at its
 * own shape (a justified grid). Optional: select photos, drag to reorder.
 */

const STEP = 240;

export function PhotoWall({
  photos,
  hrefOf,
  coverId,
  selected,
  onToggle,
  onReorder,
  forceMarks = false,
}: {
  photos: LibraryPhoto[];
  /** Show the branch badges whatever the preference says (the Changed view). */
  forceMarks?: boolean;
  hrefOf: (p: LibraryPhoto) => string;
  coverId?: string | null;
  /** With these two, photos can be selected (a check box on each). */
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  /** With this, photos can be dragged into a new order. */
  onReorder?: (ids: string[]) => void;
}) {
  const [limit, setLimit] = useState(STEP);
  const [dragId, setDragId] = useState<string | null>(null);
  const shown = photos.slice(0, limit);
  const selecting = !!selected && selected.size > 0;

  const dropOn = (targetId: string) => {
    if (!onReorder || !dragId || dragId === targetId) return;
    const ids = photos.map((p) => p.id).filter((x) => x !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    setDragId(null);
    onReorder(ids);
  };

  return (
    <Box>
      <Box
        data-testid="photo-grid"
        sx={{ '--row': { xs: '112px', sm: '150px', lg: '180px' }, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '4px' } as object}
      >
        {shown.map((p) => {
          const r = aspect(p);
          const isSel = !!selected?.has(p.id);
          return (
            <Box
              key={p.id}
              data-testid={`photo-tile-${p.id}`}
              draggable={!!onReorder}
              onDragStart={(e) => {
                if (!onReorder) return;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', p.id);
                setDragId(p.id);
              }}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => {
                if (onReorder && dragId) e.preventDefault();
              }}
              onDrop={(e) => {
                if (!onReorder || e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                e.stopPropagation();
                dropOn(p.id);
              }}
              sx={{
                position: 'relative',
                flex: `${r} 1 calc(var(--row) * ${r})`,
                aspectRatio: String(r),
                minWidth: 0,
                overflow: 'hidden',
                // The badges read the tile's width (a narrow portrait tile shows icons only).
                containerType: 'inline-size',
                backgroundColor: 'var(--surface-variant)',
                opacity: dragId === p.id ? 0.4 : 1,
                outline: isSel ? '3px solid var(--primary-50)' : 'none',
                outlineOffset: -3,
                '&:hover .tile-check, &:focus-within .tile-check': { opacity: 1 },
                '@media (hover: none)': { '& .tile-check': { opacity: 1 } },
              }}
            >
              <TileLink id={p.id} to={hrefOf(p)} name={p.display_name} force={forceMarks}>
                <UploadPendingBadge sha256={p.front.sha256} overlay />
                {imageRefUrl(p.front) ? (
                  <AttachmentThumb attachmentId={p.front.attachment_id} alt={p.display_name} fallback={<Fallback />} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                ) : (
                  <Fallback />
                )}
              </TileLink>
              {selected && onToggle && (
                <Checkbox
                  className="tile-check"
                  checked={isSel}
                  onChange={() => onToggle(p.id)}
                  size="small"
                  slotProps={{ input: { 'aria-label': `Select ${p.display_name}` } }}
                  sx={{ position: 'absolute', top: 6, left: 6, opacity: selecting ? 1 : 0, p: 0.5, borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--surface)', '&:hover': { backgroundColor: 'var(--surface)' } }}
                />
              )}
              {/* Kept clear of the check box (top left): on a narrow tile the badges wrap, and never spill over it. */}
              <Box sx={{ position: 'absolute', top: 6, right: 6, left: selected && onToggle ? 40 : 6, display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 0.5, overflow: 'hidden', pointerEvents: 'none' }}>
                <ChangeBadge id={p.id} force={forceMarks} />
                {coverId === p.id && <Badge icon="star" title="Album cover" />}
                {p.has_back && <Badge icon="flip" title={p.has_back_text ? 'Back scanned and transcribed' : 'Back scanned, not transcribed'} warn={!p.has_back_text} />}
                {p.people_count > 0 && <Badge icon="face" title={`${p.people_count} ${p.people_count === 1 ? 'person' : 'people'} tagged`} text={String(p.people_count)} />}
              </Box>
              {p.date ? (
                <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, px: 1, py: 0.5, background: 'linear-gradient(transparent, rgba(0,0,0,0.6))', pointerEvents: 'none' }}>
                  <Typography variant="caption" noWrap sx={{ color: 'var(--neutral-100)', display: 'block' }}>
                    {formatDateText(p.date)}
                  </Typography>
                </Box>
              ) : (
                <Box sx={{ position: 'absolute', right: 6, bottom: 6, pointerEvents: 'none' }}>
                  <Badge icon="event_busy" title="No date" warn />
                </Box>
              )}
            </Box>
          );
        })}
        {/* Keeps the last row at the row height instead of stretching it. */}
        <Box aria-hidden sx={{ flex: '1000 1 0px', height: 0 }} />
      </Box>
      {photos.length > shown.length && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
          <Button variant="outlined" onClick={() => setLimit((l) => l + STEP)}>
            Show more ({photos.length - shown.length} left)
          </Button>
        </Box>
      )}
    </Box>
  );
}

/** The tile's link, named with its branch marker's phrase ("Open Harbour, new on this branch"), so the keyboard hears it. */
function TileLink({ id, to, name, force = false, children }: { id: string; to: string; name: string; force?: boolean; children: ReactNode }) {
  const marker = useChangeMarker(id, undefined, { force });
  return (
    <Link to={to} aria-label={`Open ${name}${marker ? `, ${phraseInLabel(marker.phrase)}` : ''}`} style={{ position: 'absolute', inset: 0, display: 'block' }}>
      {children}
    </Link>
  );
}

function Fallback() {
  return (
    <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--fg-3)' }}>
      <Icon name="image" />
    </Box>
  );
}

function Badge({ icon, title, text, warn }: { icon: string; title: string; text?: string; warn?: boolean }) {
  return (
    <Tooltip title={title}>
      <Box sx={{ pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.625, height: 24, borderRadius: 999, backgroundColor: 'var(--surface)', color: warn ? 'var(--warning)' : 'var(--fg-2)', fontSize: 11, fontWeight: 600 }}>
        <Icon name={icon} style={{ fontSize: 15 }} aria-label={title} />
        {text}
      </Box>
    </Tooltip>
  );
}

/**
 * A tile's branch marker, first in the badge row: the Badge look (24 px,
 * surface ground) in the kind's ink, with its filled icon and word; on phones
 * the icon alone, named by the phrase ("New on this branch"). Not a tab stop:
 * the tile's link carries the phrase in its name.
 */
export function ChangeBadge({ id, kind, force = false }: { id: string; kind?: ChangeStatus; force?: boolean }) {
  const marker = useChangeMarker(id, kind, { force });
  if (!marker) return null;
  const s = CHANGE_MARK_STYLES[marker.status];
  return (
    <Tooltip title={marker.phrase} enterTouchDelay={0}>
      <Box
        role="img"
        aria-label={marker.phrase}
        data-testid={`change-badge-${id}`}
        data-kind={marker.status}
        sx={{ pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: 0.25, px: 0.625, height: 24, borderRadius: 999, backgroundColor: 'var(--surface)', color: `var(${s.ink})`, fontSize: 11, fontWeight: 600 }}
      >
        <Icon name={s.icon} filled style={{ fontSize: 15, color: 'inherit' }} />
        <Box component="span" aria-hidden sx={{ display: { xs: 'none', sm: 'inline' }, pr: 0.25, '@container (max-width: 159px)': { display: 'none' } }}>
          {s.word}
        </Box>
      </Box>
    </Tooltip>
  );
}
