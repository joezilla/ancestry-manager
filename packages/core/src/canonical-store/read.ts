import { readFile } from 'node:fs/promises';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { entityFilePath } from './paths.js';
import { parseFrontmatter } from './parse-frontmatter.js';
import { pendingEntity } from '../transaction/pending-overlay.js';

/**
 * Read an entity file from the canonical store by stable ID.
 *
 * @param dataRepoRoot Absolute path to the user's data repo root.
 * @param type         Entity type discriminator.
 * @param id           Stable ID (with type prefix).
 * @returns The parsed {frontmatter, body}.
 *
 * Throws if the file does not exist or has no/invalid YAML frontmatter.
 * Does NOT validate the frontmatter against the JSON Schema — that is the
 * schema-validation layer's job (Story 1.4). Callers requiring validation
 * must call into withTransaction() which composes them.
 */
export async function readEntity(
  dataRepoRoot: string,
  type: EntityType,
  id: string,
): Promise<EntityFile> {
  const filePath = entityFilePath(dataRepoRoot, type, id);
  // Story 20.3: inside a transaction, see its own queued writes first.
  const pending = pendingEntity(dataRepoRoot, type, id);
  if (pending !== undefined) {
    if (pending === null) {
      throw Object.assign(new Error(`ENOENT: ${type} ${id} was deleted in this transaction`), {
        code: 'ENOENT',
        path: filePath,
      });
    }
    return pending;
  }
  const raw = await readFile(filePath, 'utf8');
  return parseFrontmatter(raw);
}
