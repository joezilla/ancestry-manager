/**
 * Story 35.5 — a read-only count of the artifact files a data repo holds, by
 * id prefix. New artifacts get `AR-`; artifacts created before 35.5 may carry
 * the legacy `A-`, which stays valid forever (ids never change, NFR13). The
 * count tells the owner how many legacy ids an archive has; it never renames,
 * rewrites or prints an id.
 */
import { isValidId } from '../ids/index.js';
import { listEntityFiles } from './paths.js';

export interface ArtifactPrefixCounts {
  /** `AR-<ULID>` files (the prefix new artifacts get). */
  ar: number;
  /** `A-<ULID>` files (the legacy prefix, still valid). */
  legacy_a: number;
  /** Files in `artifacts/` whose name is neither (e.g. a hand-made id). */
  other: number;
}

/** Counts the artifact files the store reads (both layouts, one per id, misplaced files left out). */
export async function countArtifactIdPrefixes(dataRepoRoot: string): Promise<ArtifactPrefixCounts> {
  const out: ArtifactPrefixCounts = { ar: 0, legacy_a: 0, other: 0 };
  for await (const { id } of listEntityFiles(dataRepoRoot, 'artifact')) {
    if (isValidId(id, 'AR')) out.ar++;
    else if (isValidId(id, 'A')) out.legacy_a++;
    else out.other++;
  }
  return out;
}
