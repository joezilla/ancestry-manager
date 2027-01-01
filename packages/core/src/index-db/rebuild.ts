import path from 'node:path';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { ENTITY_DIRECTORIES, scanEntityFiles } from '../canonical-store/paths.js';
import { readFile } from 'node:fs/promises';
import type { EntityType } from '../types/id.js';
import type { IndexDatabase } from './database.js';
import { deleteEntity, upsertEntity } from './upsert.js';
import { clearAllCollectionTables, markCollectionBackfillDone } from './collections.js';
import { markAttachmentNamesBackfillDone } from './attachment-names.js';
import { markAttachmentTextSourcesBackfillDone, restoreAttachmentText, seedAttachmentTextCache, type MissingAttachmentText } from './attachment-text.js';

/** Story 35.8 — what the rebuild did with the PDF text (counts; the ids are for the server, never logged). */
export interface RebuildAttachmentTextSummary {
  kept: number;
  restored: number;
  pruned: number;
  missing: number;
  /** Missing texts the server already failed to read again (retried after this rebuild). */
  failed_before: number;
  missingIds: MissingAttachmentText[];
}

/**
 * Walk the canonical store and rebuild the index from scratch.
 *
 * Strategy:
 *   0. Story 35.8 — save present PDF text rows to the text cache.
 *   1. Clear all entities (and CASCADE clears tags + backlinks + FTS).
 *   2. For each entity type, read every entity file (both folder layouts,
 *      Story 26.6 — `scanEntityFiles`, the same rule `countAtRev` counts by).
 *   3. parseFrontmatter + upsertEntity per file.
 *   4. Story 35.8 — restore `attachment_text` (see attachment-text.ts).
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
): Promise<{ indexed: number; errors: Array<{ file: string; error: string }>; warnings: Array<{ file: string; warning: string }>; attachment_text: RebuildAttachmentTextSummary }> {
  // Story 35.8 — save the PDF text the index holds to the text cache before
  // anything changes (an index read before 35.8 has it only in its rows).
  await seedAttachmentTextCache(idx);
  // Wipe everything in one transaction. `attachment_text` is NOT wiped: rows
  // of attachments still on disk are kept; the restore below drops the rest.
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
    clearAllCollectionTables(idx);
    idx.db.exec('DELETE FROM entities');
    // The rebuild fills the collection tables itself: the one-time backfill is not needed.
    markCollectionBackfillDone(idx);
    // Story 32.7 — the rebuild names attachments itself.
    markAttachmentNamesBackfillDone(idx);
    // Story 35.8 — the rebuild refills the list of attachments that should have text.
    idx.db.exec('DELETE FROM attachment_text_sources');
    markAttachmentTextSourcesBackfillDone(idx);
  });

  let indexed = 0;
  const errors: Array<{ file: string; error: string }> = [];
  const warnings: Array<{ file: string; warning: string }> = [];

  for (const [type, dir] of Object.entries(ENTITY_DIRECTORIES) as [EntityType, string][]) {
    // Story 26.6: both layouts, by THE counting rule (`countAtRev` counts the same files).
    const scan = await scanEntityFiles(dataRepoRoot, type);
    // 26.6 review (owner): duplicates and misplaced files are warnings, not
    // errors — the index and countAtRev still agree, and a backup of a
    // slightly messy repo must still restore. Repo-relative paths.
    for (const d of scan.duplicates) {
      warnings.push({ file: d.ignored, warning: `duplicate of ${d.kept} (the same id in both folder layouts); indexed ${d.kept}, ignored this copy` });
    }
    for (const rel of scan.misplaced) {
      warnings.push({ file: rel, warning: 'in the wrong bucket folder for its id; not indexed (move it to the folder named by the last character of its id)' });
    }
    for (const f of scan.files) {
      const fullPath = f.absPath;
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

  // Story 35.8 — PDF text: keep, prune, restore from the cache; the rest is
  // for the server to read again (only those).
  const text = await restoreAttachmentText(idx);
  const attachment_text: RebuildAttachmentTextSummary = {
    kept: text.kept,
    restored: text.restored,
    pruned: text.pruned,
    missing: text.missing.length,
    failed_before: text.failed_before,
    missingIds: text.missing,
  };

  return { indexed, errors, warnings, attachment_text };
}

/** Remove a specific entity from the index (used when canonical file is deleted). */
export function removeEntity(idx: IndexDatabase, entityId: string): void {
  deleteEntity(idx, entityId);
}
