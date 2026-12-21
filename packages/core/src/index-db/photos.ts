import type { IndexDatabase } from './database.js';

/** Story 24.1 — read helpers over the derived album/photo tables. */

export interface AlbumTreeRow {
  album_id: string;
  parent_id: string | null;
  title: string;
  cover_photo_id: string | null;
  kind: string | null;
  photo_count: number;
}

export interface PhotoRow {
  photo_id: string;
  title: string | null;
  date_text: string | null;
  front_attachment_id: string;
  back_attachment_id: string | null;
  has_back_text: number;
  place_ref: string | null;
  people_count: number;
  updated: string | null;
}

/** Every album with its photo count (the client builds the tree from parent_id). */
export function listAlbumTree(idx: IndexDatabase): AlbumTreeRow[] {
  return idx.db
    .prepare(
      `SELECT t.album_id, t.parent_id, t.title, t.cover_photo_id, t.kind,
              (SELECT COUNT(*) FROM album_items i WHERE i.album_id = t.album_id) AS photo_count
       FROM album_tree t ORDER BY t.title COLLATE NOCASE`,
    )
    .all() as AlbumTreeRow[];
}

export function getAlbumRow(idx: IndexDatabase, albumId: string): AlbumTreeRow | undefined {
  return listAlbumTree(idx).find((a) => a.album_id === albumId);
}

/** Photos of one album in display order. */
export function albumPhotos(idx: IndexDatabase, albumId: string): PhotoRow[] {
  return idx.db
    .prepare(
      `SELECT p.* FROM album_items i JOIN photos p ON p.photo_id = i.photo_id
       WHERE i.album_id = ? ORDER BY i.position`,
    )
    .all(albumId) as PhotoRow[];
}

export function getPhotoRow(idx: IndexDatabase, photoId: string): PhotoRow | undefined {
  return idx.db.prepare('SELECT * FROM photos WHERE photo_id = ?').get(photoId) as PhotoRow | undefined;
}

/** Albums a photo is in. */
export function photoAlbums(idx: IndexDatabase, photoId: string): Array<{ album_id: string; title: string }> {
  return idx.db
    .prepare(
      `SELECT t.album_id, t.title FROM album_items i JOIN album_tree t ON t.album_id = i.album_id
       WHERE i.photo_id = ? ORDER BY t.title COLLATE NOCASE`,
    )
    .all(photoId) as Array<{ album_id: string; title: string }>;
}

/** True when `candidate` is `albumId` or sits somewhere below it. */
export function isAlbumWithin(idx: IndexDatabase, candidate: string, albumId: string): boolean {
  const parents = new Map(listAlbumTree(idx).map((a) => [a.album_id, a.parent_id]));
  let cur: string | null | undefined = candidate;
  for (let guard = 0; cur && guard < 10_000; guard++) {
    if (cur === albumId) return true;
    cur = parents.get(cur);
  }
  return false;
}

export interface FindPhotosFilter {
  person_id?: string;
  place_ref?: string;
  /** A fact (P-…#CO-…) or Event (E-…) ref; a bare P- id matches any of that person's facts. */
  event?: string;
  album_id?: string;
  /** Photos with nobody tagged. */
  untagged?: boolean;
  /** Photos with a back image but no transcription. */
  back_untranscribed?: boolean;
  limit?: number;
  offset?: number;
}

export function findPhotos(idx: IndexDatabase, f: FindPhotosFilter = {}): { rows: PhotoRow[]; total: number } {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.person_id) {
    where.push('p.photo_id IN (SELECT photo_id FROM photo_people WHERE person_id = ?)');
    args.push(f.person_id);
  }
  if (f.place_ref) {
    where.push('p.place_ref = ?');
    args.push(f.place_ref);
  }
  if (f.event) {
    if (f.event.includes('#') || f.event.startsWith('E-')) {
      where.push('p.photo_id IN (SELECT photo_id FROM photo_events WHERE ref = ?)');
      args.push(f.event);
    } else {
      where.push("p.photo_id IN (SELECT photo_id FROM photo_events WHERE ref LIKE ? || '#%')");
      args.push(f.event);
    }
  }
  if (f.album_id) {
    where.push('p.photo_id IN (SELECT photo_id FROM album_items WHERE album_id = ?)');
    args.push(f.album_id);
  }
  if (f.untagged) where.push('p.people_count = 0');
  if (f.back_untranscribed) where.push('p.back_attachment_id IS NOT NULL AND p.has_back_text = 0');
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (idx.db.prepare(`SELECT COUNT(*) AS n FROM photos p ${clause}`).get(...args) as { n: number }).n;
  const rows = idx.db
    .prepare(`SELECT p.* FROM photos p ${clause} ORDER BY COALESCE(p.date_text, ''), p.photo_id LIMIT ? OFFSET ?`)
    .all(...args, Math.min(Math.max(f.limit ?? 100, 1), 500), Math.max(f.offset ?? 0, 0)) as PhotoRow[];
  return { rows, total };
}
