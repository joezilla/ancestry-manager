import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import type { EntityType } from '../types/id.js';
import { writeRepoLayout } from './layout.js';
import { ENTITY_DIRECTORIES, entityRelPath, scanEntityFiles } from './paths.js';

/**
 * Story 26.6 — TEST HELPER ONLY (not exported from the package index): move a
 * repo's flat entity files into their buckets and write the marker, so tests
 * can run the same scenario in both layouts. The real, committed move is
 * Story 26.7's stage C. The caller commits if it needs to.
 */
export async function reshardForTests(root: string): Promise<number> {
  let moved = 0;
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
    for (const f of (await scanEntityFiles(root, type)).files) {
      if (f.layout !== 'flat') continue;
      const to = path.join(root, ...entityRelPath(type, f.id, 'bucketed-v1').split('/'));
      await mkdir(path.dirname(to), { recursive: true });
      await rename(f.absPath, to);
      moved += 1;
    }
  }
  await writeRepoLayout(root, 'bucketed-v1');
  return moved;
}
