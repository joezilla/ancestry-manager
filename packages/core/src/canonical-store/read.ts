import { readFile } from 'node:fs/promises';
import type { EntityFile } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { entityPathCandidates } from './paths.js';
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
  // 26.6 review: the candidates never throw for an odd id (a non-bucketable
  // id can only be flat), so a missing entity is always ENOENT.
  const candidates = entityPathCandidates(dataRepoRoot, type, id);
  const filePath = candidates[0]!;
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
  // Story 26.6: wherever it is — the repo's layout first, then the other one
  // (one read on a hit, as before).
  let raw: string | null = null;
  let miss: unknown = null;
  for (const candidate of candidates) {
    try {
      raw = await readFile(candidate, 'utf8');
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err;
      miss ??= err;
    }
  }
  if (raw === null) throw miss ?? Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT', path: filePath });
  return parseFrontmatter(raw);
}
