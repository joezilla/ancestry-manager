import { describe, expect, it } from 'vitest';
import { updatePersonMetadataOperation } from './update-person-metadata.js';

/**
 * Story 12.4 Task 5 — boundary-validation tests on parseArgs for
 * update_person_metadata. Mirrors update-source-metadata's test surface.
 */

const REQ_ID = '01HXTEST00000000000000000000';
const VALID_PERSON_ID = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';

function parseArgs(args: unknown) {
  return updatePersonMetadataOperation.parseArgs(args, REQ_ID);
}

function isProblem(r: unknown): r is { status: number; detail: string } {
  return typeof r === 'object' && r !== null && 'status' in r && 'detail' in r;
}

describe('update_person_metadata.parseArgs', () => {
  it('accepts a minimal display_name patch', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { display_name: 'Reppot, Otto (revised)' },
    });
    expect(isProblem(r)).toBe(false);
  });

  it('accepts all editable fields together', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: {
        display_name: 'Otto Reppot',
        sex: 'male',
        ancestry_record_id: '@I1234@',
        visibility: 'family_only',
        tags: ['imported-2026'],
        living: false,
      },
    });
    expect(isProblem(r)).toBe(false);
  });

  it('rejects entity_id with wrong prefix', () => {
    const r = parseArgs({
      entity_id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      frontmatter: { display_name: 'X' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('entity_id');
  });

  it('rejects non-editable field in frontmatter', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { conclusions: [] },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('conclusions');
  });

  it('rejects portrait_attachment_id (use attach_portrait_to_person)', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { portrait_attachment_id: 'something.jpg' },
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('portrait_attachment_id');
  });

  it('rejects empty patch', () => {
    const r = parseArgs({ entity_id: VALID_PERSON_ID, frontmatter: {} });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('empty');
  });

  it('rejects whitespace-only display_name', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { display_name: '   ' },
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects sex outside the enum', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { sex: 'unknown_value' },
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects non-boolean living', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { living: 'yes' },
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects tags with control characters', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { tags: ['ok', 'bad\x00tag'] },
    });
    expect(isProblem(r)).toBe(true);
  });

  it('rejects extra top-level properties', () => {
    const r = parseArgs({
      entity_id: VALID_PERSON_ID,
      frontmatter: { display_name: 'X' },
      sneaky: true,
    });
    expect(isProblem(r)).toBe(true);
    if (isProblem(r)) expect(r.detail).toContain('sneaky');
  });
});
