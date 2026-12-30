import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newPersonId, newSourceId } from '../ids/index.js';
import { newFrontmatterBase } from '../canonical-store/write.js';
import type { EntityFile } from '../types/frontmatter.js';
import { IndexDatabase, getBacklinksWithDisplayNames, upsertEntity } from './index.js';

/**
 * Story 8.4 AC #5 — Backlinks page-load completes within 200ms p95 even for
 * entities with 50+ backlinks (PRD NFR2; PRD line 499).
 *
 * Seeds the in-memory SQLite index with one target Person, 75 source entities
 * with an explicit `[[person:P-…]]` body reference (drives the
 * `entity_backlinks` UNION half), and 25 source entities sharing a single
 * non-category tag with the target (drives the `entity_tags` self-join UNION
 * half — see `TAG_MATCH_CATEGORY_EXCLUSION` in `query.ts`).
 *
 * Verifies:
 *   1. The query returns 100 unique rows (75 + 25). No source appears twice;
 *      the explicit-AND-tag-match suppression clause is NOT exercised by this
 *      seed (no source has BOTH an explicit reference AND a shared tag), so
 *      this test asserts UNIQUENESS, not the suppression branch. The
 *      suppression branch is covered by `index.test.ts` Story 6.4 case.
 *   2. Slowest of 10 warm runs is ≤ 200ms.
 *
 * Test runs the actual `better-sqlite3` query — do NOT mock the DB. The 200ms
 * budget guards against:
 *   - missing indexes on `entity_backlinks(target_id, link_kind)` or
 *     `entity_tags(tag, entity_id)`
 *   - accidental N+1 LEFT JOIN on `entities` for `display_name`
 *   - regressions in the tag-match exclusion logic that would force a
 *     full-corpus scan
 */

const NOW = '2026-05-19T12:00:00.000Z';

function personFile(displayName: string, tags: string[] = [], body = ''): EntityFile {
  return {
    frontmatter: {
      ...newFrontmatterBase({
        id: newPersonId(),
        type: 'person',
        schemaVersion: 1,
        now: NOW,
        by: { kind: 'human' },
      }),
      display_name: displayName,
      tags,
    },
    body,
  };
}

function sourceFile(displayName: string, tags: string[] = [], body = ''): EntityFile {
  return {
    frontmatter: {
      ...newFrontmatterBase({
        id: newSourceId(),
        type: 'source',
        schemaVersion: 1,
        now: NOW,
        by: { kind: 'human' },
      }),
      display_name: displayName,
      tags,
    },
    body,
  };
}

describe('getBacklinksWithDisplayNames — 50+ backlinks budget (Story 8.4 AC #5)', () => {
  let idx: IndexDatabase;

  beforeEach(async () => {
    idx = await IndexDatabase.openInMemory();
  });

  afterEach(() => {
    idx.close();
  });

  it('returns the 75 direct links (25 tag-sharing sources add nothing since Rootline 2.0) under 200ms p100 over 10 warm runs', () => {
    // ── Seed target ──
    // Target Person carries one non-category tag so the 25 tag-match sources
    // can join. Plain tag, NOT `category:*` (excluded by the SQL).
    const targetFile = personFile('Otto Reppot (target)', ['kohl-research-2026']);
    const targetId = targetFile.frontmatter.id;
    upsertEntity(idx, { type: 'person', filePath: `people/${targetId}.md`, file: targetFile });

    // ── Seed 75 explicit-backlink sources ──
    // Each is a Source whose body cites the target via [[person:…]]. The
    // upsert path parses bodies for [[type:ID]] and writes `entity_backlinks`
    // rows on the explicit half.
    for (let i = 0; i < 75; i += 1) {
      const f = sourceFile(
        `Explicit Source #${i}`,
        [],
        `# Source ${i}\n\nThis Source explicitly cites [[person:${targetId}]] in its body.\n`,
      );
      upsertEntity(idx, { type: 'source', filePath: `sources/${f.frontmatter.id}.md`, file: f });
    }

    // ── Seed 25 tag-match sources ──
    // Each shares the target's `kohl-research-2026` tag but does NOT cite the
    // target's id in body. The SQL self-join surfaces these via the tag-match
    // UNION half. (No `category:*` — would be filtered by exclusion clause.)
    for (let i = 0; i < 25; i += 1) {
      const f = sourceFile(
        `Tag-match Source #${i}`,
        ['kohl-research-2026'],
        `# Source ${i}\n\nShares a research tag but no explicit reference.\n`,
      );
      upsertEntity(idx, { type: 'source', filePath: `sources/${f.frontmatter.id}.md`, file: f });
    }

    // ── Warm up: cache the query plan ──
    const warmup = getBacklinksWithDisplayNames(idx, targetId);
    expect(warmup.length).toBe(75);

    // ── Measure: 10 runs, record max ──
    const times: number[] = [];
    let lastResult: ReturnType<typeof getBacklinksWithDisplayNames> = [];
    for (let i = 0; i < 10; i += 1) {
      const start = performance.now();
      lastResult = getBacklinksWithDisplayNames(idx, targetId);
      times.push(performance.now() - start);
    }
    const slowest = Math.max(...times);

    // Story 8.4 AC #5 budget: 200ms p95. Asserting p100 over 10 runs is a
    // tighter guard (the 95th percentile of 10 samples is effectively the
    // 9th-largest; the max is strictly stricter).
    expect(slowest).toBeLessThanOrEqual(200);

    // ── Result-shape invariants ──
    expect(lastResult.length).toBe(75);
    const explicitCount = lastResult.filter((r) => r.linkKind === 'explicit').length;
    const tagMatchCount = lastResult.filter((r) => (r.linkKind as string) === 'tag_match').length;
    expect(explicitCount).toBe(75);
    expect(tagMatchCount).toBe(0); // Rootline 2.0: tag matches are no longer computed

    // Every row carries a `displayName` (none of the seeded sources had a
    // null name, and the JOIN to `entities` finds all rows).
    const nullNames = lastResult.filter((r) => r.displayName === null);
    expect(nullNames).toHaveLength(0);

    // No duplicates: each source appears exactly once (the SQL's NOT EXISTS
    // clause prevents a source from appearing as BOTH explicit and tag-match
    // — explicit wins).
    const seen = new Set<string>();
    for (const row of lastResult) {
      expect(seen.has(row.sourceId)).toBe(false);
      seen.add(row.sourceId);
    }
  });
});
