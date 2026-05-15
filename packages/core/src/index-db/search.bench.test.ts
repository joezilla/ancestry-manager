/**
 * NFR3 / Story 8.1 AC5 — FTS5 search p95 budget.
 *
 * Story 8.1 AC5 budget: a 5,000-entity index returns search hits with a
 * p95 latency under 500 ms. This bench seeds an in-memory index with
 * 4,000 persons + 500 sources + 300 artifacts + 200 places (each with a
 * ~500-char templated body), times 100 sequential `search(idx, 'john*',
 * { limit: 50 })` calls, and asserts the 95th-percentile call duration
 * is below 500 ms.
 *
 * Skipped by default so `pnpm test` stays fast. Runnable via:
 *   SKIP_BENCH=0 pnpm --filter @ancestry-manager/core test search.bench
 *
 * Local-only — no CI gate (matches Story 7.7 AC5).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IndexDatabase } from './database.js';
import { upsertEntity } from './upsert.js';
import { search } from './search.js';
import { newPersonId, newSourceId, newArtifactId, newPlaceId } from '../ids/index.js';
import type { EntityType } from '../types/id.js';
import type { EntityFile } from '../types/frontmatter.js';

const RUN_BENCH = process.env.SKIP_BENCH === '0';

const FIRST_NAMES = [
  'Otto',
  'John',
  'Maria',
  'Anna',
  'Friedrich',
  'Wilhelm',
  'Karl',
  'Heinrich',
  'Margaret',
  'Elise',
  'Johanna',
  'Klaus',
  'Hermann',
  'Greta',
  'Ingrid',
  'Lukas',
];
const SURNAMES = [
  'Reppot',
  'Schmidt',
  'Meyer',
  'Mueller',
  'Becker',
  'Fischer',
  'Koch',
  'Weber',
  'Wagner',
  'Hoffmann',
];
const PLACES = [
  'Cologne',
  'Berlin',
  'Hamburg',
  'Munich',
  'Frankfurt',
  'Dresden',
  'Stuttgart',
  'Leipzig',
];
const EVENTS = ['born', 'married', 'died', 'emigrated', 'baptized', 'arrived'];

function pick<T>(arr: readonly T[], seed: number): T {
  return arr[seed % arr.length]!;
}

function templateBody(seed: number): string {
  const parts: string[] = [];
  // ~500-1000 chars: 8-10 short sentences referencing names/places/events.
  for (let i = 0; i < 10; i++) {
    const k = seed + i * 13;
    parts.push(
      `${pick(FIRST_NAMES, k)} ${pick(SURNAMES, k + 1)} was ${pick(EVENTS, k + 2)} in ${pick(PLACES, k + 3)}.`,
    );
  }
  return parts.join(' ');
}

function entityFile(id: string, type: EntityType, displayName: string, body: string): EntityFile {
  return {
    frontmatter: {
      id,
      type,
      schema_version: 1,
      visibility: 'private',
      created: '2026-05-01T00:00:00.000Z',
      updated: '2026-05-01T00:00:00.000Z',
      created_by: { kind: 'human' },
      updated_by: { kind: 'human' },
      display_name: displayName,
    },
    body,
  };
}

// Story 8.1 open question 8 — verify FTS5's `porter unicode61` tokenizer
// strips diacritics so `koln` matches a body containing `Köln`. This is a
// correctness assertion (not a performance bench), so it runs unconditionally
// — keeping it in this file matches the spec's "verify this in the bench
// fixture" wording.
describe('search FTS5 tokenizer — diacritic handling (Story 8.1 open question 8)', () => {
  let idx: IndexDatabase;

  beforeAll(async () => {
    idx = await IndexDatabase.openInMemory();
    const pid = newPersonId();
    upsertEntity(idx, {
      type: 'person',
      filePath: `people/${pid}.md`,
      file: entityFile(pid, 'person', 'Otto Müller', 'Otto Müller was born in Köln in 1850.'),
    });
  });

  afterAll(() => {
    idx.close();
  });

  it('matches `Köln` body via the diacritic-stripped query `koln`', () => {
    const hits = search(idx, 'koln', { limit: 5 });
    expect(hits.length).toBeGreaterThan(0);
  });

  it('matches `Müller` body via the diacritic-stripped query `muller`', () => {
    const hits = search(idx, 'muller', { limit: 5 });
    expect(hits.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!RUN_BENCH)('search NFR3/AC5 benchmark (gated by SKIP_BENCH=0)', () => {
  let idx: IndexDatabase;

  beforeAll(async () => {
    idx = await IndexDatabase.openInMemory();
    // Seed: 4,000 P + 500 S + 300 A + 200 PL = 5,000 entities. Bodies use a
    // deterministic templated vocabulary so multi-word and prefix matches
    // have realistic hit counts.
    let seed = 0;
    idx.transaction(() => {
      for (let i = 0; i < 4000; i++) {
        const pid = newPersonId();
        const displayName = `${pick(SURNAMES, seed + 7)}, ${pick(FIRST_NAMES, seed + 11)}`;
        upsertEntity(idx, {
          type: 'person',
          filePath: `people/${pid}.md`,
          file: entityFile(pid, 'person', displayName, templateBody(seed)),
        });
        seed += 1;
      }
      for (let i = 0; i < 500; i++) {
        const sid = newSourceId();
        const displayName = `${pick(PLACES, seed)} ${pick(EVENTS, seed)} record`;
        upsertEntity(idx, {
          type: 'source',
          filePath: `sources/${sid}.md`,
          file: entityFile(sid, 'source', displayName, templateBody(seed)),
        });
        seed += 1;
      }
      for (let i = 0; i < 300; i++) {
        const aid = newArtifactId();
        upsertEntity(idx, {
          type: 'artifact',
          filePath: `artifacts/${aid}.md`,
          file: entityFile(aid, 'artifact', `Artifact ${i}`, templateBody(seed)),
        });
        seed += 1;
      }
      for (let i = 0; i < 200; i++) {
        const plid = newPlaceId();
        upsertEntity(idx, {
          type: 'place',
          filePath: `places/${plid}.md`,
          file: entityFile(plid, 'place', `${pick(PLACES, seed)}`, templateBody(seed)),
        });
        seed += 1;
      }
    });
  });

  afterAll(() => {
    idx.close();
  });

  it('p95 over 100 prefix-search calls is under 500 ms (AC5)', () => {
    const N = 100;
    const times: number[] = [];
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      const hits = search(idx, 'john*', { limit: 50 });
      const dt = performance.now() - t0;
      times.push(dt);
      // Sanity: ensure the bench actually hits something so the SQL plan
      // matches a production workload (no shortcut for empty rows).
      expect(hits.length).toBeGreaterThan(0);
    }
    times.sort((a, b) => a - b);
    // Percentile index uses `(N - 1) * p` so p99 of N=100 is index 98 (the
    // 99th of 100 sorted values), not 99 (which would be the max).
    const pct = (p: number): number => times[Math.floor((times.length - 1) * p)]!;
    const p50 = pct(0.5);
    const p95 = pct(0.95);
    const p99 = pct(0.99);
    const min = times[0]!;
    const max = times[times.length - 1]!;

    // eslint-disable-next-line no-console
    console.log(
      `[bench/search] N=${N}  min=${min.toFixed(2)}ms  p50=${p50.toFixed(2)}ms  p95=${p95.toFixed(2)}ms  p99=${p99.toFixed(2)}ms  max=${max.toFixed(2)}ms`,
    );

    expect(p95).toBeLessThan(500);
  }, 60_000);
});
