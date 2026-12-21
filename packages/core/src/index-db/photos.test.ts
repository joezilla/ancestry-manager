import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { upsertEntity, deleteEntity } from './upsert.js';
import { albumPhotos, findPhotos, isAlbumWithin, listAlbumTree, photoAlbums } from './photos.js';
import type { EntityFile } from '../types/frontmatter.js';

const U = (n: number) => `01KS${String(n).padStart(22, '0')}`;
const base = (id: string, type: string) => ({
  id,
  type,
  schema_version: 1,
  created: '2026-12-21T00:00:00.000Z',
  created_by: { kind: 'human' },
  updated: '2026-12-21T00:00:00.000Z',
  updated_by: { kind: 'human' },
  visibility: 'private',
});

describe('Story 24.1 — album and photo index', () => {
  let idx: IndexDatabase;
  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });
  afterEach(() => idx.close());

  const put = (type: 'album' | 'photo', fm: Record<string, unknown>, body = '') =>
    upsertEntity(idx, { type, filePath: `${type}s/${fm.id}.md`, file: { frontmatter: fm, body } as unknown as EntityFile });

  it('albums nest, keep their order, and know their photos', () => {
    put('album', { ...base(`AL-${U(1)}`, 'album'), title: 'Family', items: [] });
    put('album', { ...base(`AL-${U(2)}`, 'album'), title: 'Wedding 1921', parent_id: `AL-${U(1)}`, items: [`PH-${U(2)}`, `PH-${U(1)}`] });
    put('photo', { ...base(`PH-${U(1)}`, 'photo'), front: { attachment_id: `AT-${U(1)}` } });
    put('photo', { ...base(`PH-${U(2)}`, 'photo'), front: { attachment_id: `AT-${U(2)}` }, date: '12 May 1921' });
    expect(listAlbumTree(idx).map((a) => [a.title, a.photo_count])).toEqual([
      ['Family', 0],
      ['Wedding 1921', 2],
    ]);
    expect(albumPhotos(idx, `AL-${U(2)}`).map((p) => p.photo_id)).toEqual([`PH-${U(2)}`, `PH-${U(1)}`]);
    expect(photoAlbums(idx, `PH-${U(1)}`)).toEqual([{ album_id: `AL-${U(2)}`, title: 'Wedding 1921' }]);
    expect(isAlbumWithin(idx, `AL-${U(2)}`, `AL-${U(1)}`)).toBe(true);
    expect(isAlbumWithin(idx, `AL-${U(1)}`, `AL-${U(2)}`)).toBe(false);
    // An untitled photo is named by its date.
    const row = idx.db.prepare('SELECT display_name FROM entities WHERE id = ?').get(`PH-${U(2)}`) as { display_name: string };
    expect(row.display_name).toBe('Photo, 12 May 1921');
  });

  it('finds photos by person, event, untagged and untranscribed backs; search covers the back text', () => {
    const P = `P-${U(9)}`;
    put('photo', {
      ...base(`PH-${U(1)}`, 'photo'),
      front: { attachment_id: `AT-${U(1)}` },
      back: { attachment_id: `AT-${U(2)}` },
      people: [{ id: `FACE-${U(1)}`, person_id: P, region: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }, { id: `FACE-${U(2)}`, label: 'man with hat' }],
      events: [`${P}#CO-${U(5)}`],
    });
    put('photo', {
      ...base(`PH-${U(2)}`, 'photo'),
      front: { attachment_id: `AT-${U(3)}` },
      back: { attachment_id: `AT-${U(4)}` },
      back_text: { text: 'Hochzeit Otto und Anna, Danzig 1921' },
    });
    expect(findPhotos(idx, { person_id: P }).rows.map((r) => r.photo_id)).toEqual([`PH-${U(1)}`]);
    expect(findPhotos(idx, { event: P }).total).toBe(1);
    expect(findPhotos(idx, { event: `${P}#CO-${U(5)}` }).total).toBe(1);
    expect(findPhotos(idx, { untagged: true }).rows.map((r) => r.photo_id)).toEqual([`PH-${U(2)}`]);
    expect(findPhotos(idx, { back_untranscribed: true }).rows.map((r) => r.photo_id)).toEqual([`PH-${U(1)}`]);
    const hits = idx.db.prepare("SELECT id FROM entity_fts WHERE entity_fts MATCH 'Hochzeit'").all() as Array<{ id: string }>;
    expect(hits.map((h) => h.id)).toEqual([`PH-${U(2)}`]);
    // Backlinks: the person sees the photo.
    const bl = idx.db.prepare('SELECT source_id FROM entity_backlinks WHERE target_id = ?').all(P) as Array<{ source_id: string }>;
    expect(bl.map((b) => b.source_id)).toEqual([`PH-${U(1)}`]);
    deleteEntity(idx, `PH-${U(1)}`);
    expect(findPhotos(idx, { person_id: P }).total).toBe(0);
  });
});
