import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { EntityFile, FrontmatterBase, Provenance } from '../types/frontmatter.js';
import type { EntityType } from '../types/id.js';
import { entityFilePath, ENTITY_DIRECTORIES } from './paths.js';
import { serializeFrontmatter } from './parse-frontmatter.js';

/**
 * Write an entity file to the canonical store.
 *
 * This is the LOW-LEVEL writer — it writes the file to disk but does NOT
 * commit to git, validate against schemas, or update the derived index. The
 * `withTransaction()` wrapper in Story 1.6 composes all four into atomic
 * logical operations.
 *
 * Direct callers of writeEntityFile() are forbidden outside core. See
 * project-context.md Top 10 Rule 1: "Never write to the canonical store
 * outside core/withTransaction()."
 *
 * The parent directory is created on demand (mkdir -p semantics).
 */
export async function writeEntityFile(
  dataRepoRoot: string,
  type: EntityType,
  id: string,
  file: EntityFile,
): Promise<string> {
  const filePath = entityFilePath(dataRepoRoot, type, id);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, serializeFrontmatter(file), 'utf8');
  return filePath;
}

/**
 * Initialize the canonical-store directory structure under a fresh data repo.
 * Creates every entity folder (`ENTITY_DIRECTORIES`), `inbox/`, `staging/`,
 * `attachments/{img,doc}/` and `reports/` per SPEC.md § 2. A new repo
 * starts in the flat layout (no `.ancestry-layout.json`); Story 26.7's
 * reshard is the one switch to buckets. Bucket folders are created on
 * demand by writes.
 *
 * Idempotent — safe to call against an existing initialized repo.
 */
export async function initializeDataRepo(dataRepoRoot: string): Promise<void> {
  const directories = [
    ...Object.values(ENTITY_DIRECTORIES),
    'inbox',
    'staging',
    path.join('attachments', 'img'),
    path.join('attachments', 'doc'),
    'reports',
  ];
  for (const dir of directories) {
    await mkdir(path.join(dataRepoRoot, dir), { recursive: true });
  }
}

/**
 * Build a minimal valid FrontmatterBase for a new entity. The returned object
 * has all required fields populated with sensible defaults; per-entity-type
 * extension fields are added by the caller.
 *
 * Uses an explicit `now` parameter so tests are deterministic. Production
 * callers pass `new Date().toISOString()`.
 */
export function newFrontmatterBase(args: {
  id: string;
  type: EntityType;
  schemaVersion: number;
  now: string;
  by: Provenance;
}): FrontmatterBase {
  return {
    id: args.id,
    type: args.type,
    schema_version: args.schemaVersion,
    created: args.now,
    created_by: args.by,
    updated: args.now,
    updated_by: args.by,
    visibility: 'private',
    tags: [],
  };
}
