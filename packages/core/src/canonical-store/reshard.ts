import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import type { EntityType } from '../types/id.js';
import { writeRepoLayout } from './layout.js';
import { ENTITY_DIRECTORIES, InvalidEntityIdError, entityRelPath, scanEntityFiles } from './paths.js';

export interface ReshardPlan {
  /** Repo-relative `[from, to]` moves, flat → bucket. */
  moves: Array<[string, string]>;
  /** Files the 26.6 scan reports as misplaced or duplicated: a reshard refuses while any exist. */
  problems: Array<{ path: string; problem: 'misplaced' | 'duplicate' | 'unbucketable' }>;
}

/**
 * Story 26.7 — the moves that put every flat entity file into its bucket
 * (26.6 rule: `<dir>/<last char of the ID>/<ID>.md`). Read-only.
 */
export async function planReshard(root: string): Promise<ReshardPlan> {
  const moves: Array<[string, string]> = [];
  const problems: ReshardPlan['problems'] = [];
  for (const type of Object.keys(ENTITY_DIRECTORIES) as EntityType[]) {
    const scan = await scanEntityFiles(root, type);
    // Both lists hold repo-relative paths already.
    for (const m of scan.misplaced) problems.push({ path: m, problem: 'misplaced' });
    for (const d of scan.duplicates) problems.push({ path: d.ignored, problem: 'duplicate' });
    for (const f of scan.files) {
      if (f.layout !== 'flat') continue;
      try {
        moves.push([f.relPath, entityRelPath(type, f.id, 'bucketed-v1')]);
      } catch (err) {
        // An id-shaped name whose last character is no bucket (26.6 rule).
        if (err instanceof InvalidEntityIdError) problems.push({ path: f.relPath, problem: 'unbucketable' });
        else throw err;
      }
    }
  }
  return { moves, problems };
}

/**
 * Story 26.7 — apply a reshard plan on disk (rename only; content unchanged)
 * and write the `bucketed-v1` marker. The caller commits (stage C commits
 * the moves and the marker together).
 */
export async function applyReshard(root: string, plan: ReshardPlan): Promise<number> {
  if (plan.problems.length > 0) throw new Error(`reshard: ${plan.problems.length} misplaced, duplicate or unbucketable entity file(s); fix them first`);
  for (const [from, to] of plan.moves) {
    const dest = path.join(root, ...to.split('/'));
    await mkdir(path.dirname(dest), { recursive: true });
    await rename(path.join(root, ...from.split('/')), dest);
  }
  await writeRepoLayout(root, 'bucketed-v1');
  return plan.moves.length;
}
