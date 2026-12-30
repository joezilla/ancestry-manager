import type { EntityType } from '@ancestry-manager/core';

/**
 * Canonical entity-ID regex shared across HTTP routes. A change to the
 * project's stable-ID grammar (e.g., adding a new entity prefix) updates
 * here once, not in every route file.
 *
 * Format: `<TYPE_PREFIX>-<ULID>` per Top-10 Rule 3.
 */
export const ENTITY_ID_PATTERN = /^(P|S|A|AR|E|PL|AT)-[0-9A-HJKMNP-TV-Z]{26}$/;

/** User-facing label for the validation error message. */
export const ENTITY_ID_PREFIX_HELP = 'P-, S-, AR- (or legacy A-), E-, PL-, AT- prefix';

/** Map an entity-ID prefix string to its EntityType. */
export const PREFIX_TO_TYPE: Record<string, EntityType> = {
  P: 'person',
  S: 'source',
  A: 'artifact',
  /** Story 13.2: artifacts are written as AR- (A- is the legacy prefix). */
  AR: 'artifact',
  E: 'event',
  PL: 'place',
  /** Story 13.1: first-class file-attachment entity. */
  AT: 'attachment',
};

/**
 * Extract the EntityType from an entity ID. Returns undefined if the ID
 * doesn't start with a known prefix (caller should validate against
 * `ENTITY_ID_PATTERN` first).
 */
export function entityTypeFromId(id: string): EntityType | undefined {
  // Multi-char prefix (PL-) must be checked before single-char (P-).
  if (id.startsWith('PL-')) return PREFIX_TO_TYPE.PL;
  const prefix = id.split('-', 1)[0];
  return prefix !== undefined ? PREFIX_TO_TYPE[prefix] : undefined;
}
