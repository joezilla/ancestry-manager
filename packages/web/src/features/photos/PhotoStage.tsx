import { Box, Button, Popover, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Icon, PersonPicker } from '../../ui';
import { getAttachmentUrl } from '../../api/entities';
import type { PhotoDetail, PhotoPerson, Region } from '../../api/photos';

/**
 * Epic 24 — the picture: flip the print over (button or F) to read the
 * back, or show both side by side; face boxes with names on hover; in
 * "Tag people" mode drag a box around a face and say who it is.
 */

const MIN = 0.02; // smallest box, as a fraction of the picture

export type Side = 'front' | 'back';

export interface PhotoStageProps {
  photo: PhotoDetail['photo'];
  side: Side;
  sideBySide: boolean;
  tagging: boolean;
  highlight: string | null;
  onHighlight: (faceId: string | null) => void;
  onTag: (face: { region: Region; person_id?: string; label?: string }) => Promise<void>;
  onEditFace: (faceId: string, change: { person_id?: string | null; label?: string | null } | 'remove') => Promise<void>;
}

const pct = (n: number) => `${n * 100}%`;
export const faceName = (f: PhotoPerson) => f.person_name ?? f.label ?? 'Unknown';

export function PhotoStage(props: PhotoStageProps) {
  const { photo, side, sideBySide } = props;
  const front = photo.front?.local_path ? getAttachmentUrl(photo.front.local_path) : null;
  const back = photo.back?.local_path ? getAttachmentUrl(photo.back.local_path) : null;

  if (sideBySide && back) {
    return (
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, alignItems: 'center', height: '100%' }} data-testid="photo-side-by-side">
        <Box sx={{ display: 'grid', placeItems: 'center', minWidth: 0 }}>
          <FrontWithFaces {...props} src={front} />
        </Box>
        <Box sx={{ display: 'grid', placeItems: 'center', minWidth: 0 }}>
          <Box component="img" src={back} alt={`Back of ${photo.display_name}`} sx={{ maxWidth: '100%', maxHeight: 'calc(100vh - 220px)', boxShadow: '0 4px 24px rgba(0,0,0,0.35)', display: 'block' }} />
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ perspective: '2000px', display: 'grid', placeItems: 'center', height: '100%' }}>
      <Box
        data-testid="photo-flip"
        data-side={side}
        sx={{
          position: 'relative',
          transformStyle: 'preserve-3d',
          transition: 'transform 600ms cubic-bezier(.2,.7,.2,1)',
          transform: side === 'back' ? 'rotateY(180deg)' : 'none',
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}
      >
        <Box sx={{ backfaceVisibility: 'hidden' }} aria-hidden={side === 'back'}>
          <FrontWithFaces {...props} src={front} />
        </Box>
        <Box
          aria-hidden={side === 'front'}
          sx={{ position: 'absolute', inset: 0, backfaceVisibility: 'hidden', transform: 'rotateY(180deg)', display: 'grid', placeItems: 'center', backgroundColor: '#efe9dc', boxShadow: '0 4px 24px rgba(0,0,0,0.35)' }}
        >
          {back ? (
            <Box component="img" src={back} alt={`Back of ${photo.display_name}`} sx={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
          ) : (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)', p: 3, textAlign: 'center' }}>
              No back scanned yet. Add it in the panel on the right.
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
}

function FrontWithFaces({ photo, tagging, highlight, onHighlight, onTag, onEditFace, src }: PhotoStageProps & { src: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Region | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [pending, setPending] = useState<Region | null>(null);
  const [editing, setEditing] = useState<PhotoPerson | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const faces = photo.people.filter((f) => f.region);

  const point = (e: RPointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1), y: Math.min(Math.max((e.clientY - r.top) / r.height, 0), 1) };
  };
  const r4 = (n: number) => Math.round(n * 10000) / 10000;
  const rectFrom = (a: { x: number; y: number }, b: { x: number; y: number }): Region => ({
    x: r4(Math.min(a.x, b.x)),
    y: r4(Math.min(a.y, b.y)),
    w: r4(Math.abs(a.x - b.x)),
    h: r4(Math.abs(a.y - b.y)),
  });

  return (
    <Box
      ref={box}
      data-testid="photo-front"
      onPointerDown={(e) => {
        if (!tagging || e.button !== 0 || (e.target as HTMLElement).closest('[data-face]')) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = point(e);
        setDraft({ ...start.current, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (start.current) setDraft(rectFrom(start.current, point(e)));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const r = rectFrom(start.current, point(e));
        start.current = null;
        setDraft(null);
        if (r.w >= MIN && r.h >= MIN) {
          setPending(r);
          setAnchor(box.current);
        }
      }}
      sx={{ position: 'relative', display: 'inline-block', lineHeight: 0, cursor: tagging ? 'crosshair' : 'default', touchAction: tagging ? 'none' : 'auto', userSelect: 'none', '&:hover [data-face]': { opacity: 1 } }}
    >
      {src ? (
        <Box component="img" src={src} alt={photo.display_name} draggable={false} sx={{ maxWidth: '100%', maxHeight: 'calc(100vh - 220px)', display: 'block', boxShadow: '0 4px 24px rgba(0,0,0,0.35)' }} />
      ) : (
        <Box sx={{ width: 480, height: 360, display: 'grid', placeItems: 'center', backgroundColor: 'var(--neutral-90)' }}>
          <Icon name="broken_image" />
        </Box>
      )}
      {faces.map((f) => {
        const r = f.region!;
        const on = highlight === f.id;
        return (
          <Box
            key={f.id}
            data-face={f.id}
            data-testid={`face-${f.id}`}
            role="button"
            tabIndex={0}
            aria-label={faceName(f)}
            onPointerEnter={() => onHighlight(f.id)}
            onPointerLeave={() => onHighlight(null)}
            onFocus={() => onHighlight(f.id)}
            onBlur={() => onHighlight(null)}
            onClick={(e) => {
              if (!tagging) return;
              setEditing(f);
              setAnchor(e.currentTarget as HTMLElement);
            }}
            sx={{
              position: 'absolute',
              left: pct(r.x),
              top: pct(r.y),
              width: pct(r.w),
              height: pct(r.h),
              border: `2px solid ${on ? '#fff' : 'rgba(255,255,255,0.75)'}`,
              boxShadow: on ? '0 0 0 2px var(--primary-50)' : '0 0 0 1px rgba(0,0,0,0.35)',
              borderRadius: '4px',
              opacity: tagging || on ? 1 : 0,
              transition: 'opacity 120ms',
              cursor: tagging ? 'pointer' : 'default',
            }}
          >
            {(on || tagging) && (
              <Box
                sx={{
                  position: 'absolute',
                  top: '100%',
                  left: '50%',
                  transform: 'translate(-50%, 6px)',
                  whiteSpace: 'nowrap',
                  px: 1,
                  py: 0.25,
                  borderRadius: 1,
                  backgroundColor: 'rgba(20,20,20,0.85)',
                  color: '#fff',
                  fontSize: 12,
                  lineHeight: 1.6,
                  pointerEvents: 'none',
                  zIndex: 2,
                }}
              >
                {faceName(f)}
              </Box>
            )}
          </Box>
        );
      })}
      {draft && (
        <Box sx={{ position: 'absolute', left: pct(draft.x), top: pct(draft.y), width: pct(draft.w), height: pct(draft.h), border: '2px dashed #fff', boxShadow: '0 0 0 1px rgba(0,0,0,0.4)', pointerEvents: 'none' }} />
      )}
      {pending && (
        <Box sx={{ position: 'absolute', left: pct(pending.x), top: pct(pending.y), width: pct(pending.w), height: pct(pending.h), border: '2px solid var(--secondary-60)', pointerEvents: 'none' }} />
      )}
      <WhoPopover
        open={!!pending || !!editing}
        anchor={anchor}
        initial={editing}
        onClose={() => {
          setPending(null);
          setEditing(null);
        }}
        onSave={async (who) => {
          if (pending) await onTag({ region: pending, ...who });
          else if (editing) await onEditFace(editing.id, { person_id: who.person_id ?? null, label: who.person_id ? null : (who.label ?? null) });
          setPending(null);
          setEditing(null);
        }}
        {...(editing
          ? {
              onRemove: async () => {
                await onEditFace(editing.id, 'remove');
                setEditing(null);
              },
            }
          : {})}
      />
    </Box>
  );
}

export function WhoPopover({
  open,
  anchor,
  initial,
  onClose,
  onSave,
  onRemove,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  initial: PhotoPerson | null;
  onClose: () => void;
  onSave: (who: { person_id?: string; label?: string }) => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const [person, setPerson] = useState<string | null>(initial?.person_id ?? null);
  const [label, setLabel] = useState(initial?.label ?? '');
  const [busy, setBusy] = useState(false);
  const key = `${initial?.id ?? 'new'}-${open}`;
  return (
    <Popover
      key={key}
      open={open && !!anchor}
      anchorEl={anchor}
      onClose={onClose}
      anchorOrigin={{ vertical: 'center', horizontal: 'right' }}
      transformOrigin={{ vertical: 'center', horizontal: 'left' }}
      slotProps={{ paper: { sx: { p: 2, width: 320 } } }}
    >
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
        Who is this?
      </Typography>
      <Stack spacing={1.5} data-testid="who-popover">
        <PersonPicker value={person} onChange={setPerson} placeholder="Find a person…" />
        <TextField
          size="small"
          label="Or describe (not yet identified)"
          placeholder="man with hat"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          disabled={!!person}
          slotProps={{ htmlInput: { maxLength: 200 } }}
        />
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
          {onRemove && (
            <Button color="error" size="small" onClick={() => void onRemove()} sx={{ mr: 'auto' }}>
              Remove
            </Button>
          )}
          <Button size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={busy || (!person && !label.trim())}
            data-testid="who-save"
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(person ? { person_id: person } : { label: label.trim() });
              } finally {
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </Stack>
      </Stack>
    </Popover>
  );
}
