import { applyReshard, planReshard } from './reshard.js';

/**
 * TEST HELPER ONLY (not exported from the package index): move a
 * repo's flat entity files into their buckets and write the marker, so tests
 * can run the same scenario in both layouts. The real, committed move is
 * the blob migration's stage C. The caller commits if it needs to.
 */
export async function reshardForTests(root: string): Promise<number> {
  // The same moves as the real stage C (canonical-store/reshard.ts).
  return applyReshard(root, await planReshard(root));
}
