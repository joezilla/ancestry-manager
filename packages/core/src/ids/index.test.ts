import { describe, expect, it } from 'vitest';
import {
  decodeIdTime,
  entityTypeFromPrefix,
  ARTIFACT_ID_PREFIXES,
  ID_PREFIXES,
  isArtifactId,
  isValidId,
  newAcquisitionRecordId,
  newArtifactId,
  newAttachmentId,
  newBatchId,
  newConclusionId,
  newEntityId,
  newEventId,
  newEvidenceId,
  newNoteId,
  newPersonId,
  newPlaceId,
  newRegionId,
  newRelationId,
  newRequestId,
  newSourceId,
  prefixOf,
  ulidBodyOf,
} from './index.js';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';

describe('ULID stable ID generation', () => {
  it('newPersonId produces P-prefixed ULID', () => {
    const id = newPersonId();
    expect(id).toMatch(/^P-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('newSourceId produces S-prefixed ULID', () => {
    const id = newSourceId();
    expect(id).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('newArtifactId produces AR-prefixed ULID (Story 35.5)', () => {
    const id = newArtifactId();
    expect(id).toMatch(/^AR-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newEntityId('artifact')).toMatch(/^AR-/);
  });

  it('Story 35.5: artifact ids with either prefix are artifacts; the legacy A- stays valid', () => {
    expect(ARTIFACT_ID_PREFIXES).toEqual(['AR', 'A']);
    expect(isArtifactId('AR-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBe(true);
    expect(isArtifactId('A-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBe(true);
    expect(isArtifactId('AT-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBe(false);
    expect(isArtifactId('AR-short')).toBe(false);
    expect(entityTypeFromPrefix('AR')).toBe('artifact');
    expect(entityTypeFromPrefix(prefixOf(newArtifactId()))).toBe('artifact');
  });

  it('Story 35.5 review: every record type maps back from its prefix; the minted artifact prefix is the first', () => {
    expect(ID_PREFIXES.artifact).toBe(ARTIFACT_ID_PREFIXES[0]);
    for (const type of Object.keys(ENTITY_DIRECTORIES) as Array<keyof typeof ENTITY_DIRECTORIES>) {
      expect(entityTypeFromPrefix(ID_PREFIXES[type]), type).toBe(type);
    }
    for (const p of ARTIFACT_ID_PREFIXES) expect(entityTypeFromPrefix(p)).toBe('artifact');
  });

  it('newPlaceId produces PL-prefixed ULID', () => {
    const id = newPlaceId();
    expect(id).toMatch(/^PL-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('newEventId produces E-prefixed ULID', () => {
    const id = newEventId();
    expect(id).toMatch(/^E-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('newAttachmentId produces AT-prefixed ULID (Story 13.1)', () => {
    const id = newAttachmentId();
    expect(id).toMatch(/^AT-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('newEntityId("attachment") produces AT-prefixed ULID (Story 13.1)', () => {
    const id = newEntityId('attachment');
    expect(id).toMatch(/^AT-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('entityTypeFromPrefix maps AT to attachment (Story 13.1)', () => {
    expect(entityTypeFromPrefix('AT')).toBe('attachment');
  });

  it('sub-entity ID prefixes are correct', () => {
    expect(newEvidenceId()).toMatch(/^EV-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newConclusionId()).toMatch(/^CO-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newRegionId()).toMatch(/^REG-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newNoteId()).toMatch(/^N-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newRelationId()).toMatch(/^REL-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newAcquisitionRecordId()).toMatch(/^ACQ-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('operation-scoped IDs are raw ULIDs (no prefix)', () => {
    expect(newRequestId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newBatchId()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('IDs are unique across many generations', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      ids.add(newPersonId());
    }
    expect(ids.size).toBe(1000);
  });

  it('IDs sort lexically by creation time within the same millisecond batch', () => {
    // ULIDs generated in sequence within one process should be monotonically
    // sortable (the ulid library uses a monotonic factory by default within a
    // single millisecond).
    const a = newPersonId();
    const b = newPersonId();
    const c = newPersonId();
    expect([a, b, c].sort()).toEqual([a, b, c]);
  });

  it('newEntityId routes to the correct generator by discriminator', () => {
    expect(newEntityId('person')).toMatch(/^P-/);
    expect(newEntityId('source')).toMatch(/^S-/);
    expect(newEntityId('artifact')).toMatch(/^AR-/);
    expect(newEntityId('place')).toMatch(/^PL-/);
    expect(newEntityId('event')).toMatch(/^E-/);
  });
});

describe('ID validation and parsing', () => {
  it('isValidId accepts valid IDs', () => {
    expect(isValidId(newPersonId(), 'P')).toBe(true);
    expect(isValidId(newSourceId(), 'S')).toBe(true);
  });

  it('isValidId rejects mismatched prefix', () => {
    expect(isValidId(newPersonId(), 'S')).toBe(false);
  });

  it('isValidId rejects malformed ID (no dash)', () => {
    expect(isValidId('P01HX5K3J9P0E2VKQ8M2NWNZA0X', 'P')).toBe(false);
  });

  it('isValidId rejects malformed ID (bad ULID body)', () => {
    expect(isValidId('P-short', 'P')).toBe(false);
    expect(isValidId('P-01HX5K3J9P0E2VKQ8M2NWNZA0!', 'P')).toBe(false); // ! is not in base32
  });

  it('isValidId rejects lowercase ULID (Crockford-base32 is uppercase)', () => {
    expect(isValidId('P-01hx5k3j9p0e2vkq8m2nwnza0x', 'P')).toBe(false);
  });

  it('ulidBodyOf extracts the post-prefix portion', () => {
    const id = newPersonId();
    expect(ulidBodyOf(id)).toBe(id.slice('P-'.length));
  });

  it('ulidBodyOf throws on malformed input', () => {
    expect(() => ulidBodyOf('badid')).toThrow(/missing dash separator/);
  });

  it('prefixOf extracts the prefix portion', () => {
    expect(prefixOf('P-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBe('P');
    expect(prefixOf('PL-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBe('PL');
    expect(prefixOf('badid')).toBe('');
  });

  it('decodeIdTime recovers a plausible UNIX timestamp', () => {
    const before = Date.now();
    const id = newPersonId();
    const after = Date.now();
    const ts = decodeIdTime(id);
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});

describe('Prefix → EntityType routing', () => {
  it('maps the 5 top-level prefixes correctly', () => {
    expect(entityTypeFromPrefix('P')).toBe('person');
    expect(entityTypeFromPrefix('S')).toBe('source');
    expect(entityTypeFromPrefix('A')).toBe('artifact');
    expect(entityTypeFromPrefix('PL')).toBe('place');
    expect(entityTypeFromPrefix('E')).toBe('event');
  });

  it('returns null for sub-entity prefixes (not top-level)', () => {
    expect(entityTypeFromPrefix('EV')).toBeNull();
    expect(entityTypeFromPrefix('CO')).toBeNull();
    expect(entityTypeFromPrefix('REG')).toBeNull();
  });

  it('returns null for unknown prefixes', () => {
    expect(entityTypeFromPrefix('XX')).toBeNull();
    expect(entityTypeFromPrefix('')).toBeNull();
  });
});
