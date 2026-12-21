import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { ENTITY_DIRECTORIES } from '../canonical-store/paths.js';
import { readFile } from 'node:fs/promises';
import type { EntityType } from '../types/id.js';
import type { IndexDatabase } from './database.js';
import { deleteEntity, upsertEntity } from './upsert.js';

/**
 * Walk the canonical store and rebuild the index from scratch.
 *
 * Strategy:
 *   1. Clear all entities (and CASCADE clears tags + backlinks + FTS).
 *   2. For each entity-type directory, read every .md file.
 *   3. parseFrontmatter + upsertEntity per file.
 *
 * Used when:
 *   - The index file is lost / corrupted (operator runs rebuild)
 *   - After a manual file edit outside the application
 *   - On schema migration (entity files may have changed)
 *
 * Returns the count of entities indexed.
 */
export async function rebuildIndex(
  idx: IndexDatabase,
  dataRepoRoot: string,
): Promise<{ indexed: number; errors: Array<{ file: string; error: string }> }> {
  // Wipe everything in one transaction.
  idx.transaction(() => {
    idx.db.exec('DELETE FROM entity_fts');
    idx.db.exec('DELETE FROM entity_backlinks');
    idx.db.exec('DELETE FROM entity_tags');
    // Story 14.6 review patch — wipe `entity_attachment_refs` too.
    // Without this, refs for entities deleted between builds linger as
    // orphans (LEFT JOIN surfaces them as `entity_type: null` in
    // `findAttachmentParents`). upsertEntity per-entity DELETE only
    // refreshes refs for entities STILL on disk; it can't clean rows
    // whose owning entity is gone.
    idx.db.exec('DELETE FROM entity_attachment_refs');
    idx.db.exec('DELETE FROM todos');
    idx.db.exec('DELETE FROM album_items; DELETE FROM album_tree; DELETE FROM photos; DELETE FROM photo_people; DELETE FROM photo_events');
    idx.db.exec('DELETE FROM entities');
  });

  let indexed = 0;
  const errors: Array<{ file: string; error: string }> = [];

  for (const [type, dir] of Object.entries(ENTITY_DIRECTORIES) as [EntityType, string][]) {
    const dirPath = path.join(dataRepoRoot, dir);
    let entries: string[];
    try {
      entries = await readdir(dirPath);
    } catch {
      // Directory missing is fine — empty canonical stores skip the entity type.
      continue;
    }

    for (const filename of entries) {
      if (!filename.endsWith('.md')) continue;
      const fullPath = path.join(dirPath, filename);
      try {
        const raw = await readFile(fullPath, 'utf8');
        const file = parseFrontmatter(raw);

        // Validate file type matches its directory.
        if (file.frontmatter.type !== type) {
          errors.push({
            file: fullPath,
            error: `Frontmatter type "${file.frontmatter.type}" does not match directory "${dir}"`,
          });
          continue;
        }

        const relPath = path.relative(dataRepoRoot, fullPath);
        upsertEntity(idx, { type, filePath: relPath, file });
        indexed++;
      } catch (err) {
        const e = err as Error;
        errors.push({ file: fullPath, error: e.message });
      }
    }
  }

  return { indexed, errors };
}

/** Remove a specific entity from the index (used when canonical file is deleted). */
export function removeEntity(idx: IndexDatabase, entityId: string): void {
  deleteEntity(idx, entityId);
}
