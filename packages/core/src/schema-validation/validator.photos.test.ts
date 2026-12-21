/** Story 24.1 — album and photo records. */
import { beforeAll, describe, expect, it } from 'vitest';
import { newFrontmatterBase } from '../canonical-store/write.js';
import { entityTypeFromPrefix, newAlbumId, newPhotoId } from '../ids/index.js';
import { SchemaValidator } from './validator.js';

const NOW = '2026-12-21T10:00:00.000Z';
const U = (n: number) => `01KS${String(n).padStart(22, '0')}`;
const photo = (extra: Record<string, unknown>) => ({
  ...newFrontmatterBase({ id: newPhotoId(), type: 'photo', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
  front: { attachment_id: `AT-${U(1)}` },
  ...extra,
});

describe('album and photo schema', () => {
  let v: SchemaValidator;
  beforeAll(async () => {
    v = new SchemaValidator();
    await v.init();
  });

  it('ids map to their types', () => {
    expect(entityTypeFromPrefix('AL')).toBe('album');
    expect(entityTypeFromPrefix('PH')).toBe('photo');
  });

  it('accepts a nested album with ordered photos', () => {
    const album = {
      ...newFrontmatterBase({ id: newAlbumId(), type: 'album', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
      title: 'Hochzeit 1921',
      parent_id: `AL-${U(1)}`,
      kind: 'family-history',
      items: [`PH-${U(1)}`, `PH-${U(2)}`],
    };
    expect(v.validate('album', album).ok).toBe(true);
    expect(v.validate('album', { ...album, items: [`PH-${U(1)}`, `PH-${U(1)}`] }).ok).toBe(false);
  });

  it('accepts a photo with front, back, people, events and back text', () => {
    const r = v.validate(
      'photo',
      photo({
        back: { attachment_id: `AT-${U(2)}` },
        date: '12 May 1921',
        place_text: 'Danzig',
        people: [
          { id: `FACE-${U(1)}`, person_id: `P-${U(1)}`, region: { x: 0.1, y: 0.2, w: 0.15, h: 0.2 } },
          { id: `FACE-${U(2)}`, label: 'man with hat' },
        ],
        events: [`P-${U(1)}#CO-${U(3)}`, `E-${U(4)}`],
        back_text: { text: 'Hochzeit Otto u. Anna', language: 'de', translation: 'Wedding of Otto and Anna' },
      }),
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it('rejects a face box outside the picture, a face with neither person nor label, and a photo without a front', () => {
    expect(v.validate('photo', photo({ people: [{ id: `FACE-${U(1)}`, person_id: `P-${U(1)}`, region: { x: 0.5, y: 0, w: 1.5, h: 0.2 } }] })).ok).toBe(false);
    expect(v.validate('photo', photo({ people: [{ id: `FACE-${U(1)}` }] })).ok).toBe(false);
    const noFront = photo({}) as Record<string, unknown>;
    delete noFront.front;
    expect(v.validate('photo', noFront).ok).toBe(false);
  });
});
