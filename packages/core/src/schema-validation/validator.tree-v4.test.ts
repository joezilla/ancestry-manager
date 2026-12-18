/**
 * Story 18.1 — schema additions for the tree explorer v4:
 *   - optional `pedigree` on Person relations
 *   - the `saved_view` entity type (TV- prefix, `saved-views/` directory)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { newFrontmatterBase } from '../canonical-store/write.js';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { entityTypeFromPrefix, newPersonId, newSavedViewId, newEntityId } from '../ids/index.js';
import type { FrontmatterBase } from '../types/frontmatter.js';
import { SchemaValidator } from './validator.js';

const NOW = '2026-12-18T10:00:00.000Z';

function person(relations: unknown[]): FrontmatterBase {
  return {
    ...newFrontmatterBase({ id: newPersonId(), type: 'person', schemaVersion: 2, now: NOW, by: { kind: 'human' } }),
    display_name: 'Walsh, Patrick (1832–1908)',
    relations,
  } as FrontmatterBase;
}

function savedView(view: Record<string, unknown>, extra: Record<string, unknown> = {}): FrontmatterBase {
  return {
    ...newFrontmatterBase({ id: newSavedViewId(), type: 'saved_view', schemaVersion: 2, now: NOW, by: { kind: 'human' } }),
    name: "Who were Patrick Walsh's parents?",
    view,
    ...extra,
  } as FrontmatterBase;
}

describe('tree v4 schema additions', () => {
  let validator: SchemaValidator;
  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  describe('relation pedigree', () => {
    it.each(['birth', 'adoptive', 'candidate'])('accepts pedigree %s on a parent relation', (pedigree) => {
      const r = validator.validate(
        'person',
        person([{ kind: 'parent', other_id: newPersonId(), surety: 'low', pedigree, reasoning: 'Kilmurry baptism, 1832' }]),
      );
      expect(r.errors).toBeUndefined();
      expect(r.ok).toBe(true);
    });

    it('accepts relations without pedigree (existing data reads as birth)', () => {
      expect(validator.validate('person', person([{ kind: 'parent', other_id: newPersonId(), surety: 'high' }])).ok).toBe(true);
    });

    it('rejects an unknown pedigree value', () => {
      const r = validator.validate(
        'person',
        person([{ kind: 'parent', other_id: newPersonId(), surety: 'high', pedigree: 'foster' }]),
      );
      expect(r.ok).toBe(false);
    });
  });

  describe('saved_view entity', () => {
    const center = newPersonId();
    const other = newPersonId();
    const validView = {
      center,
      visible: [center, other],
      parent_choice: { [center]: `${center}>U:${other}|_` },
      pinned: { [other]: 412 },
      zoom: 0.9,
    };

    it('is wired through ids, directories and the validator', () => {
      const id = newSavedViewId();
      expect(id).toMatch(/^TV-[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(entityTypeFromPrefix('TV')).toBe('saved_view');
      expect(newEntityId('saved_view')).toMatch(/^TV-/);
      expect(ENTITY_DIRECTORIES.saved_view).toBe('saved-views');
    });

    it('accepts a valid saved view', () => {
      const r = validator.validate('saved_view', savedView(validView));
      expect(r.errors).toBeUndefined();
      expect(r.ok).toBe(true);
    });

    it('rejects a missing name', () => {
      const fm = savedView(validView) as unknown as Record<string, unknown>;
      delete fm.name;
      expect(validator.validate('saved_view', fm as unknown as FrontmatterBase).ok).toBe(false);
    });

    it('rejects stored coordinates or other unknown view fields', () => {
      expect(validator.validate('saved_view', savedView({ ...validView, positions: { [center]: { x: 0, y: 0 } } })).ok).toBe(false);
    });

    it('rejects zoom outside 40%–140%', () => {
      expect(validator.validate('saved_view', savedView({ ...validView, zoom: 2 })).ok).toBe(false);
      expect(validator.validate('saved_view', savedView({ ...validView, zoom: 0.2 })).ok).toBe(false);
    });

    it('rejects non-person ids in visible', () => {
      expect(validator.validate('saved_view', savedView({ ...validView, visible: ['S-01HXAAAAAAAAAAAAAAAAAAAAAA'] })).ok).toBe(false);
    });
  });
});
