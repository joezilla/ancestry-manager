import type { AlbumNode } from '../../api/photos';

/** Epic 24 — albums nest through parent_id. Drag an album onto another to move it inside. */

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
