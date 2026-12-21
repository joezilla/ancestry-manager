import path from 'node:path';
import type { EntityType } from '../types/id.js';

/**
 * Directory-per-entity-type layout. See SPEC.md §2.
 */
export const ENTITY_DIRECTORIES: Record<EntityType, string> = {
  person: 'people',
  source: 'sources',
  artifact: 'artifacts',
  place: 'places',
  event: 'events',
  smart_group: 'smart-groups',
  /** Story 13.1: first-class Attachment entity files (`AT-<ULID>.md`). */
  attachment: 'attachment-records',
  /** Story 18.1: saved tree-explorer views (`TV-<ULID>.md`). */
  saved_view: 'saved-views',
  /** Story 22.1: research to-dos (`TD-<ULID>.md`). */
  todo: 'todos',
  /** Story 24.1: photo albums and photos. */
  album: 'albums',
  photo: 'photos',
};

/**
 * Compute the canonical-store relative path to an entity file.
 *
 * Example: `entityFilePath('/data', 'person', 'P-01HX...')`
 *   → '/data/people/P-01HX...md'
 */
export function entityFilePath(
  dataRepoRoot: string,
  type: EntityType,
  id: string,
): string {
  return path.join(dataRepoRoot, ENTITY_DIRECTORIES[type], `${id}.md`);
}

/** Inverse of entityFilePath — derive the entity type from a file path. */
export function entityTypeFromPath(filePath: string): EntityType | null {
  const parts = filePath.split(path.sep);
  for (const [type, dir] of Object.entries(ENTITY_DIRECTORIES) as [EntityType, string][]) {
    if (parts.includes(dir)) {
      return type;
    }
  }
  return null;
}
