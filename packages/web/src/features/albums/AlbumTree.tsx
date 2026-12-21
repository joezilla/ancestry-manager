import { Box, ButtonBase, IconButton, Typography } from '@mui/material';
import { useMemo, useState, type DragEvent } from 'react';
import { Link } from 'react-router';
import { Icon } from '../../ui';
import type { AlbumNode } from '../../api/photos';

/**
 * Epic 24 — the album tree in the left rail. Albums nest; drag an album onto
 * another to move it inside, or onto "All albums" to make it top-level.
 */

export const ALBUM_DRAG_TYPE = 'application/x-rootline-album';

export function childrenOf(albums: AlbumNode[]): Map<string | null, AlbumNode[]> {
  const ids = new Set(albums.map((a) => a.album_id));
  const m = new Map<string | null, AlbumNode[]>();
  for (const a of albums) {
    const parent = a.parent_id && ids.has(a.parent_id) ? a.parent_id : null;
    if (!m.has(parent)) m.set(parent, []);
    m.get(parent)!.push(a);
  }
  for (const list of m.values()) list.sort((x, y) => x.title.localeCompare(y.title));
  return m;
}

/** Ids of an album and everything below it (to refuse drops that would make a cycle). */
export function descendants(kids: Map<string | null, AlbumNode[]>, id: string): Set<string> {
  const out = new Set<string>([id]);
  const stack = [id];
  while (stack.length) {
    for (const c of kids.get(stack.pop()!) ?? []) {
      if (out.has(c.album_id)) continue;
      out.add(c.album_id);
      stack.push(c.album_id);
    }
  }
  return out;
}

export function AlbumTree({
  albums,
  selected,
  onMove,
  onNew,
}: {
  albums: AlbumNode[];
  selected: string | null;
  onMove: (albumId: string, parentId: string | null) => void;
  onNew: () => void;
}) {
  const kids = useMemo(() => childrenOf(albums), [albums]);
  const ancestors = useMemo(() => {
    const parent = new Map(albums.map((a) => [a.album_id, a.parent_id]));
    const out = new Set<string>();
    let cur = selected ? parent.get(selected) : null;
    for (let g = 0; cur && g < 100; g++) {
      out.add(cur);
      cur = parent.get(cur) ?? null;
    }
    return out;
  }, [albums, selected]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const blocked = dragging ? descendants(kids, dragging) : new Set<string>();

  const drop = (e: DragEvent, parentId: string | null) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(ALBUM_DRAG_TYPE);
    setOver(null);
    setDragging(null);
    if (!id || (parentId && descendants(kids, id).has(parentId))) return;
    const current = albums.find((a) => a.album_id === id)?.parent_id ?? null;
    if (current !== parentId) onMove(id, parentId);
  };
  const allow = (e: DragEvent, target: string | null) => {
    if (!dragging || (target && blocked.has(target))) return;
    e.preventDefault();
    setOver(target ?? '__root');
  };

  const renderLevel = (parent: string | null, depth: number) =>
    (kids.get(parent) ?? []).map((a) => {
      const hasKids = (kids.get(a.album_id) ?? []).length > 0;
      const isOpen = open.has(a.album_id) || ancestors.has(a.album_id);
      const isSel = a.album_id === selected;
      return (
        <Box key={a.album_id} role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={isSel}>
          <Box
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(ALBUM_DRAG_TYPE, a.album_id);
              e.dataTransfer.effectAllowed = 'move';
              setDragging(a.album_id);
            }}
            onDragEnd={() => (setDragging(null), setOver(null))}
            onDragOver={(e) => allow(e, a.album_id)}
            onDragLeave={() => setOver((o) => (o === a.album_id ? null : o))}
            onDrop={(e) => drop(e, a.album_id)}
            data-testid={`album-node-${a.album_id}`}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              pl: 0.5 + depth * 1.75,
              pr: 1,
              height: 34,
              borderRadius: 'var(--radius-md)',
              backgroundColor: isSel ? 'var(--primary-95)' : over === a.album_id ? 'var(--secondary-95)' : 'transparent',
              outline: over === a.album_id ? '2px dashed var(--secondary-50)' : 'none',
              '&:hover': { backgroundColor: isSel ? 'var(--primary-95)' : 'var(--neutral-96)' },
            }}
          >
            {hasKids ? (
              <IconButton
                size="small"
                aria-label={isOpen ? `Collapse ${a.title}` : `Expand ${a.title}`}
                onClick={() =>
                  setOpen((s) => {
                    const n = new Set(s);
                    if (n.has(a.album_id)) n.delete(a.album_id);
                    else n.add(a.album_id);
                    return n;
                  })
                }
                sx={{ p: 0.25 }}
              >
                <Icon name={isOpen ? 'expand_more' : 'chevron_right'} style={{ fontSize: 18 }} />
              </IconButton>
            ) : (
              <Box sx={{ width: 26 }} />
            )}
            <ButtonBase
              component={Link}
              to={`/albums/${a.album_id}`}
              sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 1, height: '100%', borderRadius: 1 }}
            >
              <Icon name={isSel ? 'photo_album' : 'photo_library'} style={{ fontSize: 18, color: isSel ? 'var(--primary-40)' : 'var(--fg-3)' }} />
              <Typography variant="body2" noWrap sx={{ flex: 1, textAlign: 'left', fontWeight: isSel ? 600 : 400, color: isSel ? 'var(--primary-30)' : 'var(--fg-1)' }}>
                {a.title}
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {a.photo_count || ''}
              </Typography>
            </ButtonBase>
          </Box>
          {hasKids && isOpen && <Box role="group">{renderLevel(a.album_id, depth + 1)}</Box>}
        </Box>
      );
    });

  return (
    <Box component="nav" aria-label="Albums" sx={{ position: 'sticky', top: 16 }}>
      <Box
        onDragOver={(e) => allow(e, null)}
        onDragLeave={() => setOver((o) => (o === '__root' ? null : o))}
        onDrop={(e) => drop(e, null)}
        sx={{ borderRadius: 'var(--radius-md)', outline: over === '__root' ? '2px dashed var(--secondary-50)' : 'none' }}
      >
        <ButtonBase
          component={Link}
          to="/albums"
          sx={{
            width: '100%',
            justifyContent: 'flex-start',
            gap: 1,
            px: 1,
            height: 36,
            borderRadius: 'var(--radius-md)',
            backgroundColor: selected === null ? 'var(--primary-95)' : 'transparent',
          }}
        >
          <Icon name="collections" style={{ fontSize: 18, color: 'var(--fg-2)' }} />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            All albums
          </Typography>
        </ButtonBase>
      </Box>
      <Box role="tree" aria-label="Album tree" sx={{ mt: 0.5 }}>
        {renderLevel(null, 0)}
      </Box>
      <ButtonBase
        onClick={onNew}
        data-testid="album-new"
        sx={{ mt: 1, width: '100%', justifyContent: 'flex-start', gap: 1, px: 1, height: 34, borderRadius: 'var(--radius-md)', color: 'var(--primary-40)' }}
      >
        <Icon name="add" style={{ fontSize: 18 }} />
        <Typography variant="body2">New album</Typography>
      </ButtonBase>
      {dragging && (
        <Typography variant="caption" sx={{ display: 'block', color: 'var(--fg-3)', mt: 1, px: 1 }}>
          Drop on an album to move it inside, or on “All albums” to make it top-level.
        </Typography>
      )}
    </Box>
  );
}
